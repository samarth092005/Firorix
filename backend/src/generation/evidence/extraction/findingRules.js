/**
 * FioriX — evidence findings (Sprint 6).
 *
 * Turns provider-neutral content blocks (native extraction, OCR text or a
 * vision provider's structured screen description) into typed findings.
 * Every finding carries: source evidence + location, the rule or provider
 * that produced it, a confidence score and explicit uncertainty notes.
 *
 * Findings are OBSERVATIONS. They never become business rules by themselves:
 * a customer confirms them, usually by promoting them into requirements.
 */

import crypto from 'node:crypto';

export const FINDING_TYPES = Object.freeze({
  PURPOSE_STATEMENT: 'PURPOSE_STATEMENT',
  ROLE: 'ROLE',
  FIELD_DEFINITION: 'FIELD_DEFINITION',
  SCREEN_FIELD: 'SCREEN_FIELD',
  SAMPLE_RECORD_SET: 'SAMPLE_RECORD_SET',
  BUSINESS_RULE_STATEMENT: 'BUSINESS_RULE_STATEMENT',
  STATUS_VALUE: 'STATUS_VALUE',
  STATUS_TRANSITION_HINT: 'STATUS_TRANSITION_HINT',
  SCREEN: 'SCREEN',
  ACTION_CANDIDATE: 'ACTION_CANDIDATE',
  NAVIGATION_HINT: 'NAVIGATION_HINT',
  TABLE_COLUMNS: 'TABLE_COLUMNS'
});

export const FINDING_REVIEW_STATUSES = Object.freeze({
  PROPOSED: 'PROPOSED',
  ACCEPTED: 'ACCEPTED',
  CORRECTED: 'CORRECTED',
  REJECTED: 'REJECTED'
});

export function confidenceLevel(score) {
  if (score >= 0.8) return 'HIGH';
  if (score >= 0.55) return 'MEDIUM';
  if (score > 0) return 'LOW';
  return 'NONE';
}

function findingId(evidenceId, type, key) {
  const h = crypto.createHash('sha256').update(`${evidenceId}|${type}|${key}`).digest('hex').slice(0, 12).toUpperCase();
  return `FND-${h}`;
}

function make(evidenceId, method, type, key, value, { location, confidence, rule, uncertainty = [], text = null, provenance = 'INFERRED' }) {
  return {
    findingId: findingId(evidenceId, type, key),
    evidenceId,
    type,
    value,
    text,
    location,
    method,
    rule,
    provenance,
    confidence: Math.round(confidence * 100) / 100,
    confidenceLevel: confidenceLevel(confidence),
    uncertainty,
    reviewStatus: FINDING_REVIEW_STATUSES.PROPOSED
  };
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Normalises a type cell ("Decimal(13,2)", "CHAR10", "date") to semantic types. */
export function normalizeTypeCell(typeCell, lengthCell) {
  const raw = String(typeCell || '').trim();
  const t = raw.toLowerCase();
  const out = { type: null, length: null, precision: null, scale: null, sourceType: raw || null };
  const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
  const dec = t.match(/^(decimal|dec|curr|quan|numeric|number)\s*\(?\s*(\d+)\s*[,.]\s*(\d+)\s*\)?$/);
  if (dec) return { ...out, type: 'Decimal', precision: Number(dec[2]), scale: Number(dec[3]) };
  if (/^(decimal|dec|curr|quan|numeric|amount)/.test(t)) return { ...out, type: 'Decimal', precision: 15, scale: 2 };
  const ch = t.match(/^(string|char|varchar|text|numc|cuky|unit)\s*\(?\s*(\d+)?\s*\)?$/);
  if (ch) return { ...out, type: 'String', length: ch[2] ? Number(ch[2]) : num(lengthCell) };
  if (/^(int|integer|int4|int2|number)$/.test(t)) return { ...out, type: 'Integer' };
  if (/^(int8|int64|bigint)$/.test(t)) return { ...out, type: 'Integer64' };
  if (/^(date|dats)$/.test(t)) return { ...out, type: 'Date' };
  if (/^(datetime|timestamp|tims|timestampl)$/.test(t)) return { ...out, type: 'DateTime' };
  if (/^(time)$/.test(t)) return { ...out, type: 'Time' };
  if (/^(bool|boolean|flag|abap_bool)$/.test(t)) return { ...out, type: 'Boolean' };
  if (/^(uuid|guid|raw16|sysuuid)$/.test(t)) return { ...out, type: 'UUID' };
  return out;
}

function headerIndex(header, patterns) {
  return header.findIndex((h) => patterns.some((p) => p.test(String(h).trim())));
}

const YES = /^(yes|y|x|true|mandatory|required|1)$/i;

function tableFindings(evidenceId, method, block, baseConfidence, out) {
  const rows = block.rows || [];
  if (rows.length < 2) return;
  const header = rows[0];
  const loc = (r) => ({ ...block.location, row: (block.location?.firstRow || 1) + r });
  const iField = headerIndex(header, [/^(field|field ?name|technical ?name|name|column)$/i]);
  const iType = headerIndex(header, [/^(type|data ?type|ddic ?type)$/i]);
  const iLabel = headerIndex(header, [/^(label|description|text|field ?label)$/i]);
  const iLen = headerIndex(header, [/^(length|len|size)$/i]);
  const iReq = headerIndex(header, [/^(required|mandatory|obligatory)$/i]);
  const iEntity = headerIndex(header, [/^(entity|table|object|structure)$/i]);
  const iStatus = headerIndex(header, [/^status$/i]);
  const iRole = headerIndex(header, [/^(role|persona|user ?role)$/i]);

  if (iField >= 0 && (iType >= 0 || iLabel >= 0)) {
    rows.slice(1).forEach((row, r) => {
      const name = String(row[iField] || '').trim();
      if (!name) return;
      const t = iType >= 0 ? normalizeTypeCell(row[iType], iLen >= 0 ? row[iLen] : null) : { type: null };
      const uncertainty = [];
      if (!t.type) uncertainty.push(iType >= 0 ? `Type "${row[iType]}" could not be mapped to a semantic type.` : 'No type column; type unknown.');
      if (iReq < 0) uncertainty.push('No required/mandatory column; optionality unknown.');
      const value = {
        entity: iEntity >= 0 ? String(row[iEntity] || '').trim() || null : null,
        name,
        label: iLabel >= 0 ? String(row[iLabel] || '').trim() || null : null,
        type: t.type,
        sourceType: t.sourceType,
        length: t.length ?? null,
        precision: t.precision ?? null,
        scale: t.scale ?? null,
        required: iReq >= 0 ? YES.test(String(row[iReq] || '').trim()) : null
      };
      const conf = uncertainty.length ? baseConfidence - 0.15 : baseConfidence;
      out.push(make(evidenceId, method, FINDING_TYPES.FIELD_DEFINITION, `${value.entity || ''}.${name}`, value, {
        location: loc(r + 1), confidence: conf, rule: 'TABLE_WITH_FIELD_AND_TYPE_COLUMNS', uncertainty, provenance: 'EXTRACTED_FROM_TABLE'
      }));
    });
    return;
  }

  if (iStatus === 0 && rows.length >= 2) {
    rows.slice(1).forEach((row, r) => {
      const code = String(row[0] || '').trim();
      if (!code) return;
      out.push(make(evidenceId, method, FINDING_TYPES.STATUS_VALUE, code.toUpperCase(), { code: code.toUpperCase(), meaning: String(row[1] || '').trim() || null }, {
        location: loc(r + 1), confidence: baseConfidence, rule: 'STATUS_TABLE', provenance: 'EXTRACTED_FROM_TABLE'
      }));
    });
    return;
  }

  if (iRole === 0 && rows.length >= 2) {
    rows.slice(1).forEach((row, r) => {
      const role = String(row[0] || '').trim();
      if (!role) return;
      out.push(make(evidenceId, method, FINDING_TYPES.ROLE, norm(role), { role, responsibility: String(row[1] || '').trim() || null }, {
        location: loc(r + 1), confidence: baseConfidence, rule: 'ROLE_TABLE', provenance: 'EXTRACTED_FROM_TABLE'
      }));
    });
    return;
  }

  // Tabular data with a header and data rows: sample records (CSV / sheets).
  const dataRows = rows.slice(1).filter((r) => r.some((c) => String(c).trim()));
  const headerLooksLikeColumns = header.every((h) => String(h).trim()) && header.length >= 2;
  if (headerLooksLikeColumns && dataRows.length >= 1 && (method === 'NATIVE_CSV' || method === 'NATIVE_XLSX')) {
    out.push(make(evidenceId, method, FINDING_TYPES.SAMPLE_RECORD_SET, `${block.section || 'csv'}`, {
      sheet: block.section || null,
      columns: header.map((h) => String(h).trim()),
      rowCount: dataRows.length,
      rows: dataRows.slice(0, 200)
    }, {
      location: block.location, confidence: 0.8, rule: 'TABULAR_SAMPLE_DATA', provenance: 'EXTRACTED_FROM_TABLE',
      uncertainty: ['Column-to-field mapping must be confirmed against the specification.']
    }));
  }
}

const RULE_LANGUAGE = /\b(must|must not|shall|required|requires|require|mandatory|cannot|can not|may not|only if|at least|at most|greater than|less than|not be|above|below|exceed)\b/i;

/** Structured hints for common rule phrasings. Hints, never facts. */
export function parseRuleHints(statement) {
  const s = statement;
  const hints = {};
  let m;
  if ((m = s.match(/\b(?:the\s+)?([a-z][a-z ]{1,40}?)\s+must be greater than\s+(-?[\d,.]+)/i))) {
    Object.assign(hints, { field: m[1].trim(), operator: 'GT', threshold: Number(m[2].replace(/,/g, '')) });
  } else if ((m = s.match(/\b(?:the\s+)?([a-z][a-z ]{1,40}?)\s+must not be in the future/i))) {
    Object.assign(hints, { field: m[1].trim(), operator: 'NOT_FUTURE' });
  } else if ((m = s.match(/above\s+([\d,.]+)\s*([A-Z]{3})?\s+requires?\s+(?:a|an)?\s*([a-z][a-z ]{1,40})/i))) {
    Object.assign(hints, { operator: 'REQUIRED_IF', conditionOperator: 'GT', conditionValue: Number(m[1].replace(/,/g, '')), currency: m[2] || null, field: m[3].trim() });
  } else if ((m = s.match(/\b(?:a|an|the)?\s*([a-z]+)\s+must include\s+(?:a|an)\s+([a-z ]+?)[.]?$/i))) {
    Object.assign(hints, { context: m[1].trim(), operator: 'MANDATORY_PARAMETER', field: m[2].trim() });
  } else if ((m = s.match(/\b([a-z][a-z ]{1,40}?)\s+is always\s+([A-Z]{2,5})\b/i))) {
    Object.assign(hints, { field: m[1].trim(), operator: 'DEFAULT_VALUE', value: m[2] });
  }
  return hints;
}

function paragraphFindings(evidenceId, method, block, baseConfidence, out, state) {
  const text = block.text;
  const section = block.section || '';
  if (/purpose|overview|introduction/i.test(section) && text.length > 40 && !state.purposeTaken) {
    state.purposeTaken = true;
    out.push(make(evidenceId, method, FINDING_TYPES.PURPOSE_STATEMENT, 'purpose', { statement: text }, {
      location: block.location, confidence: baseConfidence - 0.1, rule: 'PURPOSE_SECTION', text, provenance: 'EXTRACTED_VERBATIM'
    }));
  }
  const screenSection = section.match(/^screen\s*[:\-]\s*(.+)$/i);
  if (screenSection) {
    const screenName = screenSection[1].trim();
    const buttons = text.match(/buttons?\s*:\s*([^.]+)/i);
    if (buttons) {
      buttons[1].split(/,|\band\b/).map((b) => b.trim()).filter(Boolean).forEach((label) => {
        out.push(make(evidenceId, method, FINDING_TYPES.ACTION_CANDIDATE, `${norm(screenName)}.${norm(label)}`, { label, screen: screenName }, {
          location: block.location, confidence: 0.6, rule: 'BUTTON_LIST_IN_SCREEN_SECTION', text,
          uncertainty: ['A button label does not define the action’s business effect; the outcome must be confirmed.']
        }));
      });
    }
    const nav = text.match(/the\s+(.+?)\s+button\s+(?:opens|navigates to|shows|displays)\s+(.+?)[.]?$/i);
    if (nav) {
      out.push(make(evidenceId, method, FINDING_TYPES.NAVIGATION_HINT, `${norm(screenName)}>${norm(nav[2])}`, { fromScreen: screenName, trigger: nav[1].trim(), toScreen: nav[2].trim() }, {
        location: block.location, confidence: 0.55, rule: 'BUTTON_OPENS_SCREEN', text,
        uncertainty: ['Navigation described in text; treat as a hypothesis until confirmed.']
      }));
    }
    const lists = text.match(/lists?\s+\w+\s+with\s+(.+?)[.]/i);
    if (lists) {
      const cols = lists[1].split(/,|\band\b/).map((c) => c.trim()).filter(Boolean);
      out.push(make(evidenceId, method, FINDING_TYPES.TABLE_COLUMNS, `${norm(screenName)}.columns`, { screen: screenName, columns: cols }, {
        location: block.location, confidence: 0.6, rule: 'LIST_WITH_COLUMNS', text
      }));
    }
  }
  if (RULE_LANGUAGE.test(text) && text.length < 400) {
    const hints = parseRuleHints(text);
    out.push(make(evidenceId, method, FINDING_TYPES.BUSINESS_RULE_STATEMENT, norm(text).slice(0, 80), { statement: text, hints }, {
      location: block.location, confidence: Object.keys(hints).length ? 0.6 : 0.45, rule: 'RULE_LANGUAGE', text, provenance: 'EXTRACTED_VERBATIM',
      uncertainty: ['Natural-language rule. It must be confirmed by the customer and expressed as a structured rule before it can be implemented.']
    }));
  }
  const transition = text.match(/status\s+(?:changes\s+to|is\s+set\s+to)\s+([A-Z_]{3,})|\(status\s+([A-Z_]{3,})\)/g);
  if (transition) {
    const actor = (text.match(/\b(?:the\s+)?(AP\s+\w+|[A-Z][a-z]+\s+(?:Clerk|Approver|Manager|User))\b/) || [])[1] || null;
    for (const t of transition) {
      const code = (t.match(/([A-Z_]{3,})/) || [])[1];
      if (!code) continue;
      out.push(make(evidenceId, method, FINDING_TYPES.STATUS_TRANSITION_HINT, `${norm(text).slice(0, 40)}>${code}`, { toStatus: code, actor, statement: text }, {
        location: block.location, confidence: 0.45, rule: 'STATUS_CHANGE_PHRASE', text,
        uncertainty: ['Source status and trigger must be confirmed.']
      }));
    }
  }
}

/**
 * Converts an extraction result into findings. `baseConfidence` reflects the
 * extraction method (native parsing > OCR text).
 */
export function deriveFindings({ evidenceId, method, blocks = [], baseConfidence = 0.9 }) {
  const out = [];
  const state = {};
  for (const block of blocks) {
    if (block.kind === 'TABLE') {
      tableFindings(evidenceId, method, block, baseConfidence, out);
      if (block.section && /^screen\s*[:\-]/i.test(block.section)) {
        // tables inside screen sections are also screen evidence
      }
    } else if (block.kind === 'HEADING') {
      const screen = block.text.match(/^screen\s*[:\-]\s*(.+)$/i);
      if (screen) {
        out.push(make(evidenceId, method, FINDING_TYPES.SCREEN, norm(screen[1]), { name: screen[1].trim() }, {
          location: block.location, confidence: baseConfidence - 0.15, rule: 'SCREEN_HEADING', text: block.text
        }));
      }
    } else if (block.kind === 'PARAGRAPH') {
      paragraphFindings(evidenceId, method, block, baseConfidence, out, state);
    }
  }
  // De-duplicate by findingId (same rule on same key)
  const seen = new Map();
  for (const f of out) if (!seen.has(f.findingId)) seen.set(f.findingId, f);
  return [...seen.values()];
}

/**
 * Validates and converts a vision provider's screen description into
 * findings. Unknown or malformed parts are dropped and reported, never guessed.
 */
export function findingsFromVision({ evidenceId, providerId, screen }) {
  const out = [];
  const warnings = [];
  const method = `VISION:${providerId}`;
  if (!screen || typeof screen !== 'object') {
    return { findings: [], warnings: ['Vision provider returned no structured screen description.'] };
  }
  const clamp = (n) => Math.max(0, Math.min(1, Number(n)));
  const conf = (c, d) => (Number.isFinite(Number(c)) ? clamp(c) : d);
  const bbox = (b) => (Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(Number(n))) ? b.map(Number) : null);
  const title = typeof screen.screenTitle === 'string' ? screen.screenTitle.trim() : '';
  if (title) {
    out.push(make(evidenceId, method, FINDING_TYPES.SCREEN, norm(title), { name: title }, {
      location: { image: true }, confidence: conf(screen.titleConfidence, 0.7), rule: 'VISION_SCREEN_TITLE',
      uncertainty: ['Read from an image by a vision model.']
    }));
  } else warnings.push('No screen title recognised.');
  for (const f of Array.isArray(screen.fields) ? screen.fields : []) {
    if (!f || typeof f.label !== 'string' || !f.label.trim()) { warnings.push('Dropped a field without a label.'); continue; }
    out.push(make(evidenceId, method, FINDING_TYPES.SCREEN_FIELD, `${norm(title)}.${norm(f.label)}`, {
      screen: title || null,
      label: f.label.trim(),
      sampleValue: typeof f.value === 'string' ? f.value : null,
      controlType: typeof f.controlType === 'string' ? f.controlType : null
    }, {
      location: { region: bbox(f.bbox) }, confidence: conf(f.confidence, 0.65), rule: 'VISION_FIELD',
      uncertainty: ['Visible label only: technical name, type and optionality are unknown.']
    }));
  }
  for (const b of Array.isArray(screen.buttons) ? screen.buttons : []) {
    if (!b || typeof b.label !== 'string' || !b.label.trim()) continue;
    out.push(make(evidenceId, method, FINDING_TYPES.ACTION_CANDIDATE, `${norm(title)}.${norm(b.label)}`, { label: b.label.trim(), screen: title || null }, {
      location: { region: bbox(b.bbox) }, confidence: conf(b.confidence, 0.6), rule: 'VISION_BUTTON',
      uncertainty: ['A visible button does not define the action’s business effect.']
    }));
  }
  for (const t of Array.isArray(screen.tables) ? screen.tables : []) {
    if (!t || !Array.isArray(t.columns) || t.columns.length === 0) continue;
    out.push(make(evidenceId, method, FINDING_TYPES.TABLE_COLUMNS, `${norm(title)}.${norm(t.title || 'table')}`, { screen: title || null, columns: t.columns.map(String) }, {
      location: { region: bbox(t.bbox) }, confidence: conf(t.confidence, 0.6), rule: 'VISION_TABLE'
    }));
  }
  for (const n of Array.isArray(screen.navigationHints) ? screen.navigationHints : []) {
    if (!n || typeof n.toScreen !== 'string') continue;
    out.push(make(evidenceId, method, FINDING_TYPES.NAVIGATION_HINT, `${norm(title)}>${norm(n.toScreen)}`, { fromScreen: title || null, trigger: n.trigger || null, toScreen: n.toScreen }, {
      location: { image: true }, confidence: conf(n.confidence, 0.4), rule: 'VISION_NAVIGATION',
      uncertainty: ['Navigation inferred from a single image; hypothesis only.']
    }));
  }
  return { findings: out, warnings };
}
