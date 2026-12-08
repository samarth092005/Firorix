import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const LOCAL_TESSDATA_DIR = path.resolve(__dirname, 'tessdata');
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_CONCURRENCY = 2;

let activeWorkers = 0;
const waitQueue = [];

async function acquireSlot() {
  if (activeWorkers < MAX_CONCURRENCY) {
    activeWorkers++;
    return;
  }
  await new Promise((resolve) => waitQueue.push(resolve));
  activeWorkers++;
}

function releaseSlot() {
  activeWorkers = Math.max(0, activeWorkers - 1);
  const next = waitQueue.shift();
  if (next) next();
}

const ACTION_VERBS = new Set([
  'submit',
  'approve',
  'reject',
  'save',
  'create',
  'delete',
  'display',
  'edit',
  'cancel',
  'search',
  'filter',
  'export',
  'add',
  'close',
  'back'
]);

const STATUS_TOKENS = new Set([
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'REJECTED',
  'OPEN',
  'CLOSED',
  'PENDING',
  'IN_REVIEW',
  'COMPLETED',
  'ACTIVE',
  'INACTIVE'
]);

function makeFindingId(evidenceId, type, key) {
  const hash = crypto
    .createHash('sha1')
    .update(`${evidenceId}|LOCAL_OCR|${type}|${key}`)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
  return `FND-${hash}`;
}

function toBbox(b) {
  if (!b || typeof b !== 'object') return undefined;
  const x0 = Math.max(0, Math.round(b.x0 || 0));
  const y0 = Math.max(0, Math.round(b.y0 || 0));
  const x1 = Math.max(x0, Math.round(b.x1 || x0));
  const y1 = Math.max(y0, Math.round(b.y1 || y0));
  return [x0, y0, x1 - x0, y1 - y0];
}

/**
 * Pure heuristic parser converting OCR lines/words into structured SAP GUI / Fiori findings.
 * Exported separately so tests can verify heuristics deterministically as well.
 */
export function extractOcrFindingsFromResult({ evidenceId, sourceFilename, data }) {
  const findings = [];
  const seen = new Set();
  const lines = Array.isArray(data?.lines) ? data.lines : [];
  const rawText = String(data?.text || '').trim();

  const textLines = lines.length > 0
    ? lines.map((l) => ({ text: String(l.text || '').trim(), bbox: toBbox(l.bbox) })).filter((l) => l.text)
    : rawText.split(/\r?\n/).map((t) => ({ text: t.trim(), bbox: undefined })).filter((l) => l.text);

  const pushFinding = (type, value, bbox, key) => {
    const dedup = `${type}:${key.toLowerCase()}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    findings.push({
      findingId: makeFindingId(evidenceId, type, key),
      evidenceId,
      type,
      method: 'LOCAL_OCR',
      provenance: 'LOCAL_OCR',
      confidenceScore: 0.65,
      confidenceLevel: 'MEDIUM',
      confidence: 0.65,
      value,
      uncertainty: ['OCR — please verify'],
      reviewStatus: 'PROPOSED',
      location: {
        ...(bbox ? { bbox } : {}),
        source: sourceFilename,
        page: 1
      }
    });
  };

  textLines.forEach((line, idx) => {
    const text = line.text;
    // 1. Title bar / Screen name (top prominent line)
    if (idx === 0 && text.length >= 3 && text.length <= 80 && !text.includes(':')) {
      pushFinding('SCREEN', { name: text }, line.bbox, text);
    }

    // 2. "Label: value" or "Label *" -> FIELD_DEFINITION with inferred semantic type
    const labelMatch = text.match(/^([A-Za-z][A-Za-z0-9\s/()&-]{1,40})\s*:\s*(.*)$/);
    if (labelMatch) {
      const label = labelMatch[1].trim();
      if (label.length >= 2 && !/^(http|https)$/i.test(label)) {
        const inferredType = /date|created\s*on|valid/i.test(label)
          ? 'Date'
          : /amount|price|total|balance|net|gross|tax/i.test(label)
            ? 'Decimal'
            : /qty|quantity|count|items/i.test(label)
              ? 'Integer'
              : 'String';
        pushFinding(
          'FIELD_DEFINITION',
          { label, name: label.replace(/[^A-Za-z0-9]/g, ''), type: inferredType },
          line.bbox,
          label
        );
      }
    }

    // 3. Status tokens (DRAFT, SUBMITTED, APPROVED, REJECTED, ...)
    const upperTokens = text.match(/\b[A-Z][A-Z_]{2,20}\b/g) || [];
    for (const tok of upperTokens) {
      if (STATUS_TOKENS.has(tok)) {
        pushFinding('STATUS_VALUE', { code: tok }, line.bbox, tok);
      }
    }

    // 4. Action buttons / common verbs
    const words = text.split(/[\s|•·]+/).map((w) => w.replace(/[^A-Za-z]/g, '')).filter(Boolean);
    for (const w of words) {
      if (ACTION_VERBS.has(w.toLowerCase()) && /^[A-Z]/.test(w)) {
        const label = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
        pushFinding('ACTION_CANDIDATE', { label, actionName: label }, line.bbox, label);
      }
    }

    // 5. Table header row (3+ separated column-like tokens)
    const cols = text.split(/\s{2,}|\s*\|\s*/).map((c) => c.trim()).filter((c) => c.length >= 2 && c.length <= 32);
    if (cols.length >= 3 && !text.includes(':')) {
      pushFinding('TABLE_COLUMNS', { columns: cols }, line.bbox, cols.join('|'));
    }
  });

  return findings;
}

/**
 * Validates image magic bytes before handing a buffer to tesseract.js/Leptonica
 * so corrupt or non-image payloads fail cleanly instead of crashing native decoders.
 */
export function isSupportedImageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // GIF: GIF8
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return true;
  // BMP: BM
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return true;
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

/**
 * Runs offline tesseract.js OCR on a PNG/JPEG/WEBP buffer using bundled local tessdata.
 * Enforces concurrency limit (2) and per-file timeout (60s).
 */
export async function runLocalScreenshotOcr(
  buffer,
  { evidenceId, sourceFilename = 'screenshot.png', timeoutMs = DEFAULT_TIMEOUT_MS, langPath = LOCAL_TESSDATA_DIR } = {}
) {
  if (!isSupportedImageBuffer(buffer)) {
    throw new Error(`Unsupported or corrupt image buffer for OCR (${sourceFilename}).`);
  }
  await acquireSlot();
  let worker = null;
  let timer = null;
  try {
    const runPromise = (async () => {
      let rejectWorkerError;
      const workerErrorPromise = new Promise((_, rej) => {
        rejectWorkerError = rej;
      });
      const { createWorker } = await import('tesseract.js');
      worker = await createWorker('eng', 1, {
        langPath,
        cachePath: os.tmpdir(),
        gzip: true,
        errorHandler: (e) => rejectWorkerError(e instanceof Error ? e : new Error(String(e)))
      });
      const result = await Promise.race([worker.recognize(buffer), workerErrorPromise]);
      return extractOcrFindingsFromResult({
        evidenceId,
        sourceFilename,
        data: result?.data || {}
      });
    })();

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`OCR timed out after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
    });

    return await Promise.race([runPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (worker) {
      await worker.terminate().catch(() => {});
    }
    releaseSlot();
  }
}
