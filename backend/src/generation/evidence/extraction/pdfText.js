/**
 * FioriX — internal PDF text extraction (no external service, no OCR).
 *
 * Reads searchable PDFs directly: walks the page tree, inflates content
 * streams (FlateDecode), and decodes text-showing operators (Tj, TJ, ', ").
 * Pages with no decodable text but with image XObjects are reported as
 * IMAGE_ONLY so OCR/vision can be applied selectively. Hex-encoded text in
 * composite (Type0/Identity-H) fonts cannot be decoded without the font's
 * CMap; such pages are reported as UNDECODABLE_FONT rather than guessed.
 *
 * Supported: unencrypted PDFs with classic xref or object streams absent.
 * Object streams (/ObjStm) are decoded as well. Encrypted PDFs are refused.
 */

import zlib from 'node:zlib';

export const PDF_PARSER_LIMITS = Object.freeze({
  maxStreamOutputBytes: 16 * 1024 * 1024,
  maxTotalStreamBytes: 64 * 1024 * 1024,
  maxObjects: 20000,
  maxPages: 500
});

function inflate(buf) {
  const opts = { maxOutputLength: PDF_PARSER_LIMITS.maxStreamOutputBytes };
  try {
    return zlib.inflateSync(buf, opts);
  } catch {
    try {
      return zlib.inflateRawSync(buf, opts);
    } catch {
      return null;
    }
  }
}

function ascii85Decode(buf) {
  const text = buf.toString('latin1').replace(/\s+/g, '').replace(/^<~/, '');
  const end = text.indexOf('~>');
  const data = end >= 0 ? text.slice(0, end) : text;
  const out = [];
  let group = [];
  for (const ch of data) {
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const code = ch.charCodeAt(0) - 33;
    if (code < 0 || code > 84) continue;
    group.push(code);
    if (group.length === 5) {
      let value = 0;
      for (const g of group) value = value * 85 + g;
      out.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
      group = [];
    }
  }
  if (group.length > 0) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let value = 0;
    for (const g of group) value = value * 85 + g;
    const bytes = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    out.push(...bytes.slice(0, n - 1));
  }
  return Buffer.from(out);
}

function asciiHexDecode(buf) {
  const hex = buf.toString('latin1').replace(/[^0-9A-Fa-f>]/g, '');
  const end = hex.indexOf('>');
  let data = end >= 0 ? hex.slice(0, end) : hex;
  if (data.length % 2) data += '0';
  return Buffer.from(data, 'hex');
}

/**
 * Applies the stream's /Filter chain. Image codecs (DCT, JPX, CCITT, JBIG2)
 * are left undecoded: they never contain text operators.
 */
function applyFilters(raw, dict) {
  const filterEntry = (dict.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/) || [])[1] || '';
  const filters = filterEntry.match(/\/[A-Za-z0-9]+/g) || [];
  let data = raw;
  for (const f of filters) {
    if (f === '/FlateDecode' || f === '/Fl') data = inflate(data);
    else if (f === '/ASCII85Decode' || f === '/A85') data = ascii85Decode(data);
    else if (f === '/ASCIIHexDecode' || f === '/AHx') data = asciiHexDecode(data);
    else if (/DCT|JPX|CCITT|JBIG2|RunLength|LZW/.test(f)) return Buffer.alloc(0);
    if (!data) return Buffer.alloc(0);
  }
  return data;
}

function parseDict(text) {
  return text;
}

/** Collects indirect objects: number -> { dict, stream (Buffer|null) }. */
function collectObjects(buffer) {
  const latin = buffer.toString('latin1');
  const objects = new Map();
  let totalStreamBytes = 0;
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(latin)) !== null) {
    if (objects.size >= PDF_PARSER_LIMITS.maxObjects) break;
    const num = Number(m[1]);
    const start = m.index + m[0].length;
    const end = latin.indexOf('endobj', start);
    if (end < 0) break;
    const body = latin.slice(start, end);
    let dict = body;
    let stream = null;
    const sIdx = body.indexOf('stream');
    if (sIdx >= 0 && /^\s*<</.test(body)) {
      dict = body.slice(0, sIdx);
      let dataStart = start + sIdx + 'stream'.length;
      if (latin[dataStart] === '\r') dataStart += 1;
      if (latin[dataStart] === '\n') dataStart += 1;
      const lenMatch = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
      let dataEnd = latin.indexOf('endstream', dataStart);
      if (lenMatch) {
        const declared = Number(lenMatch[1]);
        if (dataStart + declared <= buffer.length) dataEnd = dataStart + declared;
      }
      if (totalStreamBytes < PDF_PARSER_LIMITS.maxTotalStreamBytes) {
        stream = applyFilters(buffer.subarray(dataStart, dataEnd), dict);
        if (stream) totalStreamBytes += stream.length;
      }
    }
    objects.set(num, { dict: parseDict(dict), stream });
    re.lastIndex = end;
  }

  // Objects packed inside object streams (/Type /ObjStm)
  for (const [, obj] of [...objects]) {
    if (!obj.stream || !/\/Type\s*\/ObjStm/.test(obj.dict)) continue;
    const n = Number((obj.dict.match(/\/N\s+(\d+)/) || [])[1] || 0);
    const first = Number((obj.dict.match(/\/First\s+(\d+)/) || [])[1] || 0);
    const content = obj.stream.toString('latin1');
    const header = content.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i += 1) {
      const num = header[i * 2];
      const off = header[i * 2 + 1];
      const nextOff = i + 1 < n ? header[(i + 1) * 2 + 1] : content.length - first;
      const body = content.slice(first + off, first + nextOff);
      if (!objects.has(num)) objects.set(num, { dict: body, stream: null });
    }
  }
  return objects;
}

function refs(text) {
  const out = [];
  const re = /(\d+)\s+\d+\s+R/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push(Number(m[1]));
  return out;
}

function getEntry(dict, key) {
  const m = dict.match(new RegExp(`/${key}\\s*(\\[[^\\]]*\\]|\\d+\\s+\\d+\\s+R|<<[\\s\\S]*?>>|/[A-Za-z0-9]+)`));
  return m ? m[1] : null;
}

function orderedPages(objects, latin) {
  const rootRef = (latin.match(/\/Root\s+(\d+)\s+\d+\s+R/) || [])[1];
  const pages = [];
  const visit = (num, depth = 0) => {
    if (depth > 50 || pages.length >= PDF_PARSER_LIMITS.maxPages) return;
    const obj = objects.get(num);
    if (!obj) return;
    if (/\/Type\s*\/Pages\b/.test(obj.dict)) {
      const kids = getEntry(obj.dict, 'Kids');
      for (const k of refs(kids || '')) visit(k, depth + 1);
    } else if (/\/Type\s*\/Page\b/.test(obj.dict)) {
      pages.push(num);
    }
  };
  if (rootRef && objects.get(Number(rootRef))) {
    const pagesRef = refs(getEntry(objects.get(Number(rootRef)).dict, 'Pages') || '')[0];
    if (pagesRef) visit(pagesRef);
  }
  if (pages.length === 0) {
    for (const [num, obj] of objects) {
      if (/\/Type\s*\/Page\b/.test(obj.dict)) pages.push(num);
    }
  }
  return pages;
}

function decodeLiteral(s) {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = s[i + 1];
    i += 1;
    if (n === 'n') out += '\n';
    else if (n === 'r') out += '\r';
    else if (n === 't') out += '\t';
    else if (n === 'b' || n === 'f') out += '';
    else if (n === '(' || n === ')' || n === '\\') out += n;
    else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(s[i + 1])) {
        oct += s[i + 1];
        i += 1;
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (n === '\n' || n === '\r') {
      // line continuation
    } else out += n;
  }
  return out;
}

function readLiteral(content, start) {
  let depth = 0;
  let i = start;
  for (; i < content.length; i += 1) {
    const c = content[i];
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (c === '(') depth += 1;
    else if (c === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return { raw: content.slice(start + 1, i), end: i + 1 };
}

/** Extracts text lines from one decoded content stream. */
function textFromContent(content) {
  const lines = [];
  let line = '';
  let hexOnly = 0;
  let literalCount = 0;
  const flush = () => {
    const t = line.replace(/\s+/g, ' ').trim();
    if (t) lines.push(t);
    line = '';
  };
  let i = 0;
  while (i < content.length) {
    const c = content[i];
    if (c === '(') {
      const { raw, end } = readLiteral(content, i);
      line += decodeLiteral(raw);
      literalCount += 1;
      i = end;
      continue;
    }
    if (c === '<' && content[i + 1] !== '<') {
      const end = content.indexOf('>', i);
      if (end > i) hexOnly += 1;
      i = end > i ? end + 1 : i + 1;
      continue;
    }
    // Operators that start a new line or block
    if (/\s/.test(c)) {
      const rest = content.slice(i + 1, i + 4);
      if (/^(Td|TD|T\*|ET)\b/.test(rest) || /^'\s/.test(rest) || /^"\s/.test(rest)) flush();
      i += 1;
      continue;
    }
    if (c === ']') {
      i += 1;
      continue;
    }
    i += 1;
  }
  flush();
  return { lines, hexOnly, literalCount };
}

export function extractPdfText(buffer) {
  const latin = buffer.toString('latin1');
  if (/\/Encrypt\b/.test(latin)) {
    return { status: 'UNSUPPORTED', reason: 'ENCRYPTED_PDF', pages: [] };
  }
  const objects = collectObjects(buffer);
  const pageNums = orderedPages(objects, latin);
  const pages = pageNums.map((pageNum, index) => {
    const page = objects.get(pageNum);
    const contentsEntry = getEntry(page.dict, 'Contents') || '';
    const contentRefs = refs(contentsEntry);
    let lines = [];
    let hexOnly = 0;
    let literalCount = 0;
    for (const ref of contentRefs) {
      const obj = objects.get(ref);
      if (!obj) continue;
      if (obj.stream) {
        const r = textFromContent(obj.stream.toString('latin1'));
        lines = lines.concat(r.lines);
        hexOnly += r.hexOnly;
        literalCount += r.literalCount;
      } else {
        // An array of content streams
        for (const inner of refs(obj.dict)) {
          const innerObj = objects.get(inner);
          if (innerObj?.stream) {
            const r = textFromContent(innerObj.stream.toString('latin1'));
            lines = lines.concat(r.lines);
            hexOnly += r.hexOnly;
            literalCount += r.literalCount;
          }
        }
      }
    }
    // Image XObjects reachable from the page (resources), excluding the parent tree.
    const pageDictNoParent = page.dict.replace(/\/Parent\s+\d+\s+\d+\s+R/, '');
    const seen = new Set(contentRefs);
    const isImage = (num) => /\/Subtype\s*\/Image/.test(objects.get(num)?.dict || '');
    let hasImage = false;
    let frontier = refs(pageDictNoParent).filter((r) => !seen.has(r));
    for (let depth = 0; depth < 3 && !hasImage && frontier.length; depth += 1) {
      const next = [];
      for (const r of frontier) {
        if (seen.has(r)) continue;
        seen.add(r);
        if (isImage(r)) { hasImage = true; break; }
        const d = objects.get(r)?.dict || '';
        if (!/\/Type\s*\/(Page|Pages|Font)\b/.test(d)) next.push(...refs(d));
      }
      frontier = next;
    }

    let pageStatus = 'TEXT';
    if (lines.length === 0) {
      if (hexOnly > 0 && literalCount === 0) pageStatus = 'UNDECODABLE_FONT';
      else if (hasImage) pageStatus = 'IMAGE_ONLY';
      else pageStatus = 'EMPTY';
    }
    return { pageNumber: index + 1, status: pageStatus, lines, hasImage };
  });

  const textPages = pages.filter((p) => p.status === 'TEXT').length;
  let status = 'EXTRACTED';
  if (pages.length === 0) status = 'FAILED';
  else if (textPages === 0) status = 'NO_TEXT';
  else if (textPages < pages.length) status = 'PARTIAL';
  return { status, pages };
}
