/**
 * Fiorify — Phase 4: Context Fingerprint, Evidence-to-Context Matcher & Fixed Functional Checklist
 *
 * Principles:
 *   1. S21 DDIC table names + field labels / data element texts are the PRIMARY matching signal.
 *   2. The lightweight SAP Domain Lexicon is used strictly as a TIE-BREAKER when DDIC signals are sparse.
 *   3. CONTEXT_MISMATCH auto-excludes the file from extraction/auto-promote; hard block only when basis === 'MINIMAL'.
 *   4. FIXED_FUNCTIONAL_CHECKLIST captures SAP enterprise gaps (#21, #36-#38) deterministically before AI phrasing.
 */

export const CONTEXT_VERDICTS = Object.freeze({
  CONTEXT_MATCH: 'CONTEXT_MATCH',
  PARTIAL_MATCH: 'PARTIAL_MATCH',
  CONTEXT_MISMATCH: 'CONTEXT_MISMATCH',
  INSUFFICIENT_CONTEXT: 'INSUFFICIENT_CONTEXT',
});

export const FIXED_FUNCTIONAL_CHECKLIST = Object.freeze([
  {
    id: 'FC_APPROVAL',
    question: 'Does this process require multi-step approval (SAP Flexible Workflow / My Inbox)?',
    handoverRef: '#37',
    defaultManual: true,
  },
  {
    id: 'FC_NUMBER_RANGE',
    question: 'Is a business document number generated automatically via SNRO number range?',
    handoverRef: '#21',
    defaultManual: true,
  },
  {
    id: 'FC_STANDARD_POSTING',
    question: 'Should saving/posting create a standard SAP document (e.g. I_MaterialDocumentTP / BAPI_GOODSMVT_CREATE)?',
    handoverRef: '#36',
    defaultManual: true,
  },
  {
    id: 'FC_ORG_AUTH',
    question: 'Which org-level authorization fields must be enforced (e.g. Plant/WERKS, CompanyCode/BUKRS, SalesOrg/VKORG)?',
    handoverRef: '#19',
    defaultManual: true,
  },
  {
    id: 'FC_CHANGE_DOCS',
    question: 'Are formal SAP Change Documents / audit history logs required?',
    handoverRef: '#38',
    defaultManual: true,
  },
  {
    id: 'FC_OUTPUT_ATTACH',
    question: 'Are printable outputs (Adobe/Output Management) or file attachments required?',
    handoverRef: '#39/#40',
    defaultManual: true,
  },
]);

// Lightweight SAP domain lexicon — used STRICTLY as a tie-breaker when DDIC field matches are absent/sparse.
const DOMAIN_LEXICON = Object.freeze({
  'MM-IM': ['stock', 'inventory', 'counted', 'book', 'storage', 'sloc', 'movement', 'matdoc', 'mard', 'mseg', 'bin', 'cycle'],
  'MM-PUR': ['vendor', 'supplier', 'po', 'purchase', 'purchasing', 'ebeln', 'ekorg', 'ekgrp', 'netprice', 'requisition', 'rfq'],
  SD: ['sales', 'customer', 'quotation', 'delivery', 'shipping', 'vkorg', 'vtweg', 'vstel', 'billing', 'so'],
  FI: ['journal', 'ledger', 'gl', 'debit', 'credit', 'bukrs', 'fiscal', 'posting', 'invoice', 'reconciliation'],
  PP: ['production', 'bom', 'routing', 'workcenter', 'capacity', 'confirmation', 'shopfloor'],
  PM: ['maintenance', 'equipment', 'funcloc', 'breakdown', 'notification', 'workorder'],
  WM: ['warehouse', 'lgnum', 'quant', 'transfer', 'putaway', 'picking'],
  QM: ['inspection', 'lot', 'defect', 'usage', 'quality'],
  HR: ['employee', 'payroll', 'leave', 'attendance', 'personnel', 'pernr'],
});

function tokenize(value) {
  return String(value || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

function detectDominantLexiconDomain(tokens) {
  const tokenSet = new Set(tokens);
  let best = { domain: null, hits: 0 };
  for (const [domain, words] of Object.entries(DOMAIN_LEXICON)) {
    const hits = words.filter((w) => tokenSet.has(w)).length;
    if (hits > best.hits) best = { domain, hits };
  }
  return best.hits >= 2 ? best : { domain: null, hits: 0 };
}

/**
 * Builds a deterministic context fingerprint for any project.
 * Primary signal: S21 DDIC tables & field labels / data element texts.
 */
export function buildContextFingerprint(project = {}) {
  const tcode = String(
    project.sourceTransactionCode || project.sourceTcode || project.tcode || ''
  ).trim().toUpperCase();

  const ddicTables = project.s21Extraction?.tables || project.ddicTables || [];
  const hasS21 = Array.isArray(ddicTables) && ddicTables.length > 0;

  const expectedTables = new Set();
  const expectedFields = new Set();
  const expectedActions = new Set();
  const expectedDomainTokens = new Set();

  for (const t of ddicTables) {
    const tName = typeof t === 'string' ? t : t?.tableName || t?.name;
    if (tName) expectedTables.add(String(tName).toUpperCase());
    if (t && Array.isArray(t.fields)) {
      for (const f of t.fields) {
        for (const tok of tokenize(f.fieldName || f.name)) expectedFields.add(tok);
        for (const tok of tokenize(f.label || f.shortText || f.dataElementText)) {
          expectedFields.add(tok);
          expectedDomainTokens.add(tok);
        }
      }
    }
  }

  for (const e of project.dataModelSpec?.entities || project.entities || []) {
    for (const f of e.fields || []) {
      for (const tok of tokenize(f.fieldName || f.name)) expectedFields.add(tok);
      for (const tok of tokenize(f.label || f.businessName)) {
        expectedFields.add(tok);
        expectedDomainTokens.add(tok);
      }
    }
  }

  for (const r of project.requirementsSpec?.items || project.requirements || []) {
    if (r?.isSuperseded) continue;
    for (const tok of tokenize(r.title || r.statement || r.description)) {
      expectedDomainTokens.add(tok);
    }
    if (r.category === 'ACTION') {
      for (const tok of tokenize(r.title)) expectedActions.add(tok);
    }
  }

  for (const tok of tokenize(`${project.projectName || project.title || ''} ${project.projectDescription || project.description || ''}`)) {
    expectedDomainTokens.add(tok);
  }

  const hasReqOrEntities = expectedFields.size >= 3 || expectedDomainTokens.size >= 4;
  const basis = hasS21 ? 'S21_VERIFIED' : hasReqOrEntities ? 'REQUIREMENTS_ONLY' : 'MINIMAL';
  const expectedDomain = detectDominantLexiconDomain([...expectedDomainTokens, ...expectedFields]).domain;

  return {
    tcode,
    module: /^[ZY]?([A-Z]{2})/.exec(tcode)?.[1] || String(project.module || '').toUpperCase().slice(0, 2) || null,
    basis,
    expectedTables: [...expectedTables],
    expectedFields: [...expectedFields],
    expectedActions: [...expectedActions],
    expectedDomainTokens: [...expectedDomainTokens],
    expectedDomain,
  };
}

/**
 * Evaluates whether an uploaded evidence item (screenshot OCR/Vision or doc findings)
 * matches the project's business context.
 */
export function evaluateContextMatch(findings = [], screenMeta = null, fingerprint = null) {
  const fp = fingerprint || { tcode: '', basis: 'MINIMAL', expectedFields: [], expectedActions: [], expectedDomainTokens: [], expectedDomain: null };
  const reasons = [];

  const extractedTokens = [];
  const extractedFieldTokens = new Set();
  const extractedActionTokens = new Set();

  for (const f of Array.isArray(findings) ? findings : []) {
    const raw = f?.value?.label || f?.value?.name || f?.value?.statement || f?.text || '';
    const toks = tokenize(raw);
    extractedTokens.push(...toks);
    if (f?.type === 'FIELD' || f?.type === 'COLUMN') {
      toks.forEach((t) => extractedFieldTokens.add(t));
    } else if (f?.type === 'ACTION' || f?.type === 'BUTTON') {
      toks.forEach((t) => extractedActionTokens.add(t));
    }
  }

  if (screenMeta?.screenTitle) extractedTokens.push(...tokenize(screenMeta.screenTitle));

  const screenTcode = String(screenMeta?.transactionCode || '').trim().toUpperCase();
  const tcodeConflict = Boolean(fp.tcode && screenTcode && fp.tcode !== screenTcode);

  // Insufficient data on either side
  if (fp.basis === 'MINIMAL' && !tcodeConflict) {
    return {
      verdict: CONTEXT_VERDICTS.INSUFFICIENT_CONTEXT,
      score: 0,
      basis: fp.basis,
      autoExclude: false,
      hardBlock: true,
      reasons: ['Project context is MINIMAL (no S21 DDIC tables or requirements yet). Add requirements/DDIC context before validating evidence.'],
      suggestedAction: 'ADD_CONTEXT',
    };
  }

  if (extractedTokens.length < 2 && !tcodeConflict) {
    return {
      verdict: CONTEXT_VERDICTS.INSUFFICIENT_CONTEXT,
      score: 0,
      basis: fp.basis,
      autoExclude: false,
      hardBlock: false,
      reasons: ['Too little text/fields extracted from evidence to verify business context.'],
      suggestedAction: 'REVIEW_FIELDS',
    };
  }

  // Primary signal: DDIC/entity field label overlap
  const expectedFieldSet = new Set(fp.expectedFields || []);
  const fieldHits = [...extractedFieldTokens].filter((t) => expectedFieldSet.has(t)).length;
  const fieldRatio = extractedFieldTokens.size > 0 && expectedFieldSet.size > 0
    ? fieldHits / Math.min(extractedFieldTokens.size, Math.max(3, expectedFieldSet.size))
    : 0;

  // Secondary signal: action overlap
  const expectedActionSet = new Set(fp.expectedActions || []);
  const actionHits = [...extractedActionTokens].filter((t) => expectedActionSet.has(t)).length;

  // Tie-breaker: domain lexicon conflict (only triggers when DDIC field overlap is weak)
  const detected = detectDominantLexiconDomain(extractedTokens);
  const domainConflict = Boolean(
    fp.expectedDomain &&
    detected.domain &&
    fp.expectedDomain !== detected.domain &&
    fieldRatio < 0.25
  );

  let score = 50;
  if (fp.tcode && screenTcode && fp.tcode === screenTcode) {
    score += 25;
    reasons.push(`T-code matches "${fp.tcode}".`);
  } else if (tcodeConflict) {
    score -= 60;
    reasons.push(`T-code mismatch: evidence shows "${screenTcode}" instead of "${fp.tcode}".`);
  }

  if (fieldHits > 0) {
    score += Math.min(35, Math.round(fieldRatio * 40));
    reasons.push(`Matched ${fieldHits} expected field/DDIC label token(s).`);
  }
  if (actionHits > 0) {
    score += Math.min(10, actionHits * 5);
    reasons.push(`Matched ${actionHits} expected action token(s).`);
  }
  if (domainConflict) {
    score -= 45;
    reasons.push(`Domain mismatch (tie-breaker): evidence resembles ${detected.domain} while project context resembles ${fp.expectedDomain}.`);
  }

  score = Math.max(0, Math.min(100, score));

  let verdict = CONTEXT_VERDICTS.PARTIAL_MATCH;
  let suggestedAction = 'REVIEW_FIELDS';
  let autoExclude = false;

  if (tcodeConflict || domainConflict || score < 35) {
    verdict = CONTEXT_VERDICTS.CONTEXT_MISMATCH;
    suggestedAction = 'MARK_AS_REFERENCE';
    autoExclude = true;
  } else if (score >= 70) {
    verdict = CONTEXT_VERDICTS.CONTEXT_MATCH;
    suggestedAction = 'KEEP';
  }

  return {
    verdict,
    score,
    basis: fp.basis,
    autoExclude,
    hardBlock: false,
    fieldHits,
    actionHits,
    detectedDomain: detected.domain,
    expectedDomain: fp.expectedDomain,
    reasons,
    suggestedAction,
  };
}
