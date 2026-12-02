/**
 * FioriX — internal evidence extractors (Sprint 6).
 *
 * Native parsing first, entirely inside the FioriX process:
 *   DOCX  → headings, paragraphs, tables          (word/document.xml)
 *   XLSX  → sheets, header rows, data rows         (xlsx library)
 *   CSV   → header + rows                          (xlsx library)
 *   TXT   → lines
 *   PDF   → page text; image-only pages flagged    (pdfText.js)
 *   Image → dimensions only (interpretation needs a vision provider)
 *
 * Output: a provider-neutral content model of blocks, each with a precise
 * source location, plus a status and warnings.
 */

import XLSX from 'xlsx';
import { readZipArchive } from '../../export/zipArchiver.js';
import { extractPdfText } from './pdfText.js';

export const EXTRACTION_LIMITS = Object.freeze({
  maxUncompressedZipBytes: 80 * 1024 * 1024,
  maxRowsPerSheet: 5000,
  maxBlocks: 20000
});

function decodeXmlText(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

/** Sum of declared uncompressed sizes from the ZIP central directory. */
function declaredZipSize(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return -1; // corrupt or truncated archive
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) return -1;
    total += buffer.readUInt32LE(offset + 24);
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  return total;
}

function paragraphText(pXml) {
  const parts = [];
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g;
  let m;
  while ((m = re.exec(pXml)) !== null) {
    if (m[1] !== undefined) parts.push(decodeXmlText(m[1]));
    else parts.push(' ');
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function zipGuard(buffer) {
  const size = declaredZipSize(buffer);
  if (size < 0) return { status: 'FAILED', reason: 'CORRUPT_ARCHIVE: the file is truncated or not a valid Office document.', blocks: [] };
  if (size > EXTRACTION_LIMITS.maxUncompressedZipBytes) return { status: 'UNSUPPORTED', reason: 'ZIP_TOO_LARGE_WHEN_EXPANDED', blocks: [] };
  return null;
}

function extractDocx(buffer) {
  const guard = zipGuard(buffer);
  if (guard) return guard;
  const entries = readZipArchive(buffer, { maxUncompressedSize: EXTRACTION_LIMITS.maxUncompressedZipBytes });
  const doc = entries.find((e) => e.path === 'word/document.xml');
  if (!doc) return { status: 'FAILED', reason: 'MISSING_DOCUMENT_XML', blocks: [] };
  const xml = doc.content.toString('utf8');
  const body = (xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || xml;

  const blocks = [];
  let paragraphIndex = 0;
  let tableIndex = 0;
  let currentHeading = null;
  // Walk top-level paragraphs and tables in document order.
  const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const chunk = m[0];
    if (chunk.startsWith('<w:tbl>')) {
      tableIndex += 1;
      const rows = [];
      for (const rowXml of chunk.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []) {
        const cells = (rowXml.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []).map((c) =>
          (c.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(paragraphText).join(' ').trim()
        );
        rows.push(cells);
      }
      blocks.push({
        kind: 'TABLE',
        rows,
        section: currentHeading,
        location: { table: tableIndex, afterParagraph: paragraphIndex }
      });
      continue;
    }
    paragraphIndex += 1;
    const text = paragraphText(chunk);
    if (!text) continue;
    const style = (chunk.match(/<w:pStyle w:val="([^"]+)"/) || [])[1] || '';
    const headingLevel = /^Title$/i.test(style) ? 0 : Number((style.match(/^Heading(\d)$/i) || [])[1] || NaN);
    if (!Number.isNaN(headingLevel)) {
      currentHeading = text;
      blocks.push({ kind: 'HEADING', level: headingLevel, text, location: { paragraph: paragraphIndex } });
    } else {
      blocks.push({ kind: 'PARAGRAPH', text, section: currentHeading, location: { paragraph: paragraphIndex } });
    }
  }
  return { status: blocks.length ? 'EXTRACTED' : 'NO_TEXT', blocks };
}

function sheetRows(sheet) {
  return XLSX.utils
    .sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: false })
    .slice(0, EXTRACTION_LIMITS.maxRowsPerSheet + 1)
    .map((r) => r.map((c) => String(c ?? '').trim()));
}

function extractWorkbook(buffer, { isCsv }) {
  if (!isCsv) {
    const guard = zipGuard(buffer);
    if (guard) return guard;
  }
  const wb = isCsv
    ? XLSX.read(buffer.toString('utf8'), { type: 'string', raw: true })
    : XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellHTML: false });
  const blocks = [];
  const warnings = [];
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    const rows = sheetRows(sheet);
    if (rows.length === 0) continue;
    if (rows.length > EXTRACTION_LIMITS.maxRowsPerSheet) {
      warnings.push(`Sheet "${name}" truncated to ${EXTRACTION_LIMITS.maxRowsPerSheet} rows.`);
    }
    const formulas = Object.entries(sheet)
      .filter(([k, v]) => !k.startsWith('!') && v && v.f)
      .map(([cell, v]) => ({ cell, formula: v.f }));
    blocks.push({
      kind: 'TABLE',
      rows,
      section: isCsv ? null : name,
      formulas: formulas.slice(0, 200),
      location: isCsv ? { firstRow: 1 } : { sheet: name, firstRow: 1 }
    });
  }
  return { status: blocks.length ? 'EXTRACTED' : 'NO_TEXT', blocks, warnings };
}

function extractText(buffer) {
  const lines = buffer.toString('utf8').split(/\r?\n/);
  const blocks = [];
  lines.forEach((line, i) => {
    const text = line.trim();
    if (text) blocks.push({ kind: 'PARAGRAPH', text, location: { line: i + 1 } });
  });
  return { status: blocks.length ? 'EXTRACTED' : 'NO_TEXT', blocks };
}

function extractPdf(buffer) {
  const r = extractPdfText(buffer);
  if (r.status === 'UNSUPPORTED') return { status: 'UNSUPPORTED', reason: r.reason, blocks: [] };
  const blocks = [];
  const pagesNeedingOcr = [];
  for (const page of r.pages) {
    if (page.status !== 'TEXT') {
      if (page.status === 'IMAGE_ONLY' || page.status === 'UNDECODABLE_FONT') pagesNeedingOcr.push(page.pageNumber);
      continue;
    }
    page.lines.forEach((text, i) => {
      blocks.push({ kind: 'PARAGRAPH', text, location: { page: page.pageNumber, line: i + 1 } });
    });
  }
  return {
    status: r.status,
    blocks,
    pageCount: r.pages.length,
    pageStatuses: r.pages.map((p) => ({ page: p.pageNumber, status: p.status })),
    pagesNeedingOcr
  };
}

function imageDimensions(buffer, type) {
  try {
    if (type === 'PNG') return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    if (type === 'JPEG') {
      let i = 2;
      while (i < buffer.length) {
        if (buffer[i] !== 0xff) return null;
        const marker = buffer[i + 1];
        const len = buffer.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xc3) return { height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Runs the internal extractor for a detected evidence type. Never throws for
 * malformed content: failures are returned as status FAILED with a reason.
 */
export function extractInternally(buffer, detectedType) {
  try {
    switch (detectedType) {
      case 'DOCX':
        return { method: 'NATIVE_DOCX', ...extractDocx(buffer) };
      case 'XLSX':
        return { method: 'NATIVE_XLSX', ...extractWorkbook(buffer, { isCsv: false }) };
      case 'CSV':
        return { method: 'NATIVE_CSV', ...extractWorkbook(buffer, { isCsv: true }) };
      case 'TXT':
        return { method: 'NATIVE_TEXT', ...extractText(buffer) };
      case 'PDF':
        return { method: 'NATIVE_PDF_TEXT', ...extractPdf(buffer) };
      case 'PNG':
      case 'JPEG':
      case 'WEBP':
        return {
          method: 'IMAGE_METADATA',
          status: 'NEEDS_VISION',
          blocks: [],
          image: imageDimensions(buffer, detectedType)
        };
      default:
        return { method: 'NONE', status: 'UNSUPPORTED', reason: `No extractor for ${detectedType}.`, blocks: [] };
    }
  } catch (err) {
    return { method: `NATIVE_${detectedType}`, status: 'FAILED', reason: `Extraction failed: ${err.message}`, blocks: [] };
  }
}
