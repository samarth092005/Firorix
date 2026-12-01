/**
 * FioriX — Custom Evidence Contract (Sprint 5)
 *
 * Customer-provided evidence for a modernisation project: screenshots,
 * documents, spreadsheets and other artifacts. Files are accepted and stored
 * as immutable originals. Interpreting them (document parsing, vision, OCR)
 * is Sprint 6 and is NOT required to accept an upload.
 */

import crypto from 'node:crypto';
import path from 'node:path';

export const EVIDENCE_CONTRACT_VERSION = '1.0';

export const EVIDENCE_CATEGORIES = Object.freeze({
  SCREENSHOT: 'SCREENSHOT',
  PROCESS_DOCUMENT: 'PROCESS_DOCUMENT',
  FUNCTIONAL_SPECIFICATION: 'FUNCTIONAL_SPECIFICATION',
  FIELD_DEFINITIONS: 'FIELD_DEFINITIONS',
  BUSINESS_RULES: 'BUSINESS_RULES',
  TEST_SCENARIOS: 'TEST_SCENARIOS',
  SAMPLE_DATA: 'SAMPLE_DATA',
  TECHNICAL_ARTIFACT: 'TECHNICAL_ARTIFACT',
  OTHER: 'OTHER'
});

/** Review lifecycle of an evidence item. The original file never changes. */
export const EVIDENCE_REVIEW_STATUSES = Object.freeze({
  UNREVIEWED: 'UNREVIEWED',
  IN_REVIEW: 'IN_REVIEW',
  ACCEPTED: 'ACCEPTED',
  NEEDS_CLARIFICATION: 'NEEDS_CLARIFICATION',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN'
});

const R = EVIDENCE_REVIEW_STATUSES;
export const EVIDENCE_REVIEW_TRANSITIONS = Object.freeze({
  [R.UNREVIEWED]: [R.IN_REVIEW, R.ACCEPTED, R.NEEDS_CLARIFICATION, R.REJECTED, R.WITHDRAWN],
  [R.IN_REVIEW]: [R.ACCEPTED, R.NEEDS_CLARIFICATION, R.REJECTED, R.WITHDRAWN],
  [R.NEEDS_CLARIFICATION]: [R.IN_REVIEW, R.ACCEPTED, R.REJECTED, R.WITHDRAWN],
  [R.ACCEPTED]: [R.NEEDS_CLARIFICATION, R.WITHDRAWN],
  [R.REJECTED]: [R.IN_REVIEW, R.WITHDRAWN],
  [R.WITHDRAWN]: []
});

/** Transitions that must carry a written reason. */
export const REASON_REQUIRED_STATUSES = Object.freeze([R.NEEDS_CLARIFICATION, R.REJECTED, R.WITHDRAWN]);

/** Interpretation state. Sprint 5 only receives files. */
export const EVIDENCE_PROCESSING_STATUSES = Object.freeze({
  NOT_PROCESSED: 'NOT_PROCESSED'
});

/**
 * Supported file types. Detection is by content (magic bytes / structure);
 * the declared extension must agree with the detected type.
 */
export const SUPPORTED_EVIDENCE_TYPES = Object.freeze({
  PNG: { extensions: ['.png'], mimeType: 'image/png', family: 'IMAGE' },
  JPEG: { extensions: ['.jpg', '.jpeg'], mimeType: 'image/jpeg', family: 'IMAGE' },
  WEBP: { extensions: ['.webp'], mimeType: 'image/webp', family: 'IMAGE' },
  PDF: { extensions: ['.pdf'], mimeType: 'application/pdf', family: 'DOCUMENT' },
  DOCX: {
    extensions: ['.docx'],
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    family: 'DOCUMENT'
  },
  XLSX: {
    extensions: ['.xlsx'],
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    family: 'SPREADSHEET'
  },
  CSV: { extensions: ['.csv'], mimeType: 'text/csv', family: 'SPREADSHEET' },
  TXT: { extensions: ['.txt', '.md'], mimeType: 'text/plain', family: 'TEXT' }
});

export const DEFAULT_EVIDENCE_LIMITS = Object.freeze({
  maxFileBytes: 15 * 1024 * 1024,
  maxFilesPerProject: 200,
  maxTotalBytesPerProject: 250 * 1024 * 1024
});

export function resolveEvidenceLimits(env = process.env) {
  const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
  };
  return {
    maxFileBytes: num(env.FIORIX_EVIDENCE_MAX_FILE_BYTES, DEFAULT_EVIDENCE_LIMITS.maxFileBytes),
    maxFilesPerProject: num(env.FIORIX_EVIDENCE_MAX_FILES, DEFAULT_EVIDENCE_LIMITS.maxFilesPerProject),
    maxTotalBytesPerProject: num(env.FIORIX_EVIDENCE_MAX_PROJECT_BYTES, DEFAULT_EVIDENCE_LIMITS.maxTotalBytesPerProject)
  };
}

function evidenceError(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Makes an uploaded filename safe to store and display. Path components,
 * control characters and unusual symbols are removed; the result is never
 * used as a storage path (storage uses the generated evidence ID).
 */
export function sanitizeEvidenceFilename(rawName) {
  const base = path.basename(String(rawName || '').replace(/\\/g, '/'));
  const cleaned = base
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._ ()\-]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim();
  if (!cleaned) return null;
  if (cleaned.length <= 120) return cleaned;
  const ext = path.extname(cleaned).slice(0, 10);
  return cleaned.slice(0, 120 - ext.length) + ext;
}

function isValidUtf8Text(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 64 * 1024));
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample);
    return true;
  } catch {
    // A sample cut in the middle of a multi-byte character is not an error.
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, Math.max(0, sample.length - 3)));
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Detects the file type from content. Returns { type, notes } or
 * { type: null, reason } when the content is not a supported type.
 */
export function detectEvidenceType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { type: null, reason: 'The file is empty.' };
  }
  const head = buffer.subarray(0, 16);
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { type: 'PNG', notes: [] };
  }
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return { type: 'JPEG', notes: [] };
  }
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { type: 'WEBP', notes: [] };
  }
  if (buffer.subarray(0, 1024).toString('latin1').includes('%PDF-')) {
    const notes = [];
    const tail = buffer.subarray(Math.max(0, buffer.length - 256 * 1024)).toString('latin1');
    if (/\/Encrypt\b/.test(tail) || /\/Encrypt\b/.test(buffer.subarray(0, 256 * 1024).toString('latin1'))) {
      notes.push('PDF_ENCRYPTED: the document appears to be encrypted; later text extraction may not be possible.');
    }
    return { type: 'PDF', notes };
  }
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
    // Office Open XML: entry names are stored uncompressed in the ZIP headers.
    const latin = buffer.toString('latin1');
    if (latin.includes('word/document.xml')) return { type: 'DOCX', notes: [] };
    if (latin.includes('xl/workbook.xml')) return { type: 'XLSX', notes: [] };
    return { type: null, reason: 'ZIP archives are not accepted as evidence. Upload the individual DOCX, XLSX, PDF or image files.' };
  }
  if (head.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    return {
      type: null,
      reason: 'Legacy Office formats (.doc, .xls) and password-protected Office files are not supported. Save the file as .docx or .xlsx without a password and upload it again.'
    };
  }
  if (isValidUtf8Text(buffer)) {
    return { type: 'TEXT', notes: [] };
  }
  return { type: null, reason: 'The file content is not a supported type (PNG, JPEG, WEBP, PDF, DOCX, XLSX, CSV, TXT).' };
}

/**
 * Validates upload content against the declared filename. Text content is
 * resolved to CSV or TXT from the extension.
 */
export function classifyUpload({ buffer, filename, limits = DEFAULT_EVIDENCE_LIMITS }) {
  const safeFilename = sanitizeEvidenceFilename(filename);
  if (!safeFilename) {
    throw evidenceError('VALIDATION_ERROR', 'A file name is required (send it in the X-Evidence-Filename header).');
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw evidenceError('VALIDATION_ERROR', 'The uploaded file is empty.');
  }
  if (buffer.length > limits.maxFileBytes) {
    throw evidenceError(
      'PAYLOAD_TOO_LARGE',
      `The file is ${buffer.length} bytes; the maximum per evidence file is ${limits.maxFileBytes} bytes.`
    );
  }

  const ext = path.extname(safeFilename).toLowerCase();
  const detected = detectEvidenceType(buffer);
  if (!detected.type) {
    throw evidenceError('UNSUPPORTED_MEDIA_TYPE', detected.reason);
  }

  let type = detected.type;
  if (type === 'TEXT') {
    if (SUPPORTED_EVIDENCE_TYPES.CSV.extensions.includes(ext)) type = 'CSV';
    else if (SUPPORTED_EVIDENCE_TYPES.TXT.extensions.includes(ext)) type = 'TXT';
    else {
      throw evidenceError(
        'UNSUPPORTED_MEDIA_TYPE',
        `Text content was uploaded with the extension "${ext || '(none)'}". Text evidence is accepted as .csv, .txt or .md.`
      );
    }
  }

  const spec = SUPPORTED_EVIDENCE_TYPES[type];
  if (!spec.extensions.includes(ext)) {
    throw evidenceError(
      'UNSUPPORTED_MEDIA_TYPE',
      `The file content is ${type}, but the file name ends in "${ext || '(no extension)'}". Rename the file to ${spec.extensions.join(' or ')} or upload the intended file.`
    );
  }

  return {
    safeFilename,
    extension: ext,
    detectedType: type,
    mimeType: spec.mimeType,
    family: spec.family,
    notes: detected.notes || [],
    sizeBytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex')
  };
}

export function defaultCategoryForFamily(family) {
  if (family === 'IMAGE') return EVIDENCE_CATEGORIES.SCREENSHOT;
  if (family === 'SPREADSHEET') return EVIDENCE_CATEGORIES.FIELD_DEFINITIONS;
  if (family === 'DOCUMENT') return EVIDENCE_CATEGORIES.PROCESS_DOCUMENT;
  return EVIDENCE_CATEGORIES.OTHER;
}

export function createEmptyEvidenceRegister() {
  return {
    contractVersion: EVIDENCE_CONTRACT_VERSION,
    revision: 1,
    items: [],
    updatedAt: new Date().toISOString()
  };
}

/**
 * The 12 requirement capture areas for a custom transaction and the
 * requirement / evidence categories that cover each of them.
 */
export const CAPTURE_AREAS = Object.freeze([
  { id: 'BUSINESS_PURPOSE', label: 'Business purpose and current process', requirementCategories: ['BUSINESS', 'PROCESS'], evidenceCategories: ['PROCESS_DOCUMENT', 'FUNCTIONAL_SPECIFICATION'] },
  { id: 'TRANSACTION_CONTEXT', label: 'Transaction code and SAP context', requirementCategories: ['TECHNICAL'], evidenceCategories: ['TECHNICAL_ARTIFACT', 'SCREENSHOT'] },
  { id: 'PERSONAS', label: 'User roles and personas', requirementCategories: ['PERSONA'], evidenceCategories: [] },
  { id: 'SCREENS', label: 'Screen and page inventory', requirementCategories: ['SCREEN', 'UI_INTERACTION'], evidenceCategories: ['SCREENSHOT'] },
  { id: 'FIELDS_TABLES', label: 'Field and table descriptions', requirementCategories: ['FIELD', 'TABLE', 'DATA_READ', 'DATA_CREATE', 'DATA_UPDATE', 'DATA_DELETE'], evidenceCategories: ['FIELD_DEFINITIONS'] },
  { id: 'ACTIONS', label: 'Actions and expected outcomes', requirementCategories: ['ACTION'], evidenceCategories: [] },
  { id: 'VALIDATIONS_CALCULATIONS', label: 'Validations and calculations', requirementCategories: ['VALIDATION', 'CALCULATION', 'BUSINESS_RULE', 'DETERMINATION'], evidenceCategories: ['BUSINESS_RULES'] },
  { id: 'WORKFLOW', label: 'Workflow, approvals and status lifecycle', requirementCategories: ['WORKFLOW', 'STATUS_LIFECYCLE'], evidenceCategories: [] },
  { id: 'DATA_SOURCES_OUTPUTS', label: 'Data sources and expected outputs', requirementCategories: ['DATA_SOURCE', 'REPORTING'], evidenceCategories: ['SAMPLE_DATA'] },
  { id: 'EXCEPTIONS', label: 'Exception scenarios', requirementCategories: ['ERROR_HANDLING'], evidenceCategories: [] },
  { id: 'INTEGRATIONS_AUTHORIZATION', label: 'Integrations and authorization expectations', requirementCategories: ['INTEGRATION', 'AUTHORIZATION'], evidenceCategories: [] },
  { id: 'ACCEPTANCE', label: 'Acceptance scenarios and sample data', requirementCategories: ['ACCEPTANCE_SCENARIO'], evidenceCategories: ['TEST_SCENARIOS', 'SAMPLE_DATA'] }
]);
