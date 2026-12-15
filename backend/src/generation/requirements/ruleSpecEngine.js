/**
 * Fiorify — Unified Structured Rule Engine (ruleSpec)
 *
 * Single source of truth that normalizes functional requirements (explicit ruleSpec
 * or natural-language rules) into deterministic, machine-executable specs consumed by:
 *   1. RAP Behavior Definition (rapBehaviorGenerator.js)
 *   2. ABAP Behavior Pool (behaviorClassGenerator.js)
 *   3. Fiori Horizon Live Preview (fioriHorizonTemplate.js)
 */

function findField(fields, patterns) {
  for (const pat of patterns) {
    const found = fields.find((f) => pat.test(String(f.name || '')) || pat.test(String(f.label || '')));
    if (found) return found.name;
  }
  return null;
}

function findAllFields(fields, patterns) {
  const out = [];
  const seen = new Set();
  for (const pat of patterns) {
    for (const f of fields) {
      if (!seen.has(f.name) && (pat.test(String(f.name || '')) || pat.test(String(f.label || '')))) {
        seen.add(f.name);
        out.push(f.name);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Generic (domain-independent) rule parsing
// Turns plain requirement wording such as
//   "Free Seats = Max Capacity - Occupied"
//   "Occupancy % = Occupied / Max Capacity * 100"
//   "Occupied must not exceed Max Capacity"
// into CALCULATION / CROSS_FIELD_COMPARE rules on the real data model fields.
// ---------------------------------------------------------------------------
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const tokens = (s) => String(s || '').toLowerCase().replace(/%/g, ' pct ').split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Maps a phrase from requirement text ("Max Capacity", "Occupied", "Occupancy %")
 * to the best matching entity field name. Returns null when nothing matches well.
 */
export function matchPhraseToField(phrase, fields = []) {
  const p = norm(String(phrase).replace(/%/g, 'pct'));
  const pTokens = tokens(phrase);
  if (!p || fields.length === 0) return null;
  let best = null;
  let bestScore = 0;
  for (const f of fields) {
    const candidates = [f.name, f.label].filter(Boolean);
    for (const c of candidates) {
      const n = norm(c);
      if (!n) continue;
      let score = 0;
      if (n === p) score = 1;
      else if (n.startsWith(p) || p.startsWith(n)) score = 0.85;
      else if (n.includes(p) || p.includes(n)) score = 0.75;
      else {
        const cTokens = tokens(c);
        const hit = pTokens.filter((t) => cTokens.some((ct) => ct === t || ct.startsWith(t) || t.startsWith(ct))).length;
        score = pTokens.length ? (hit / Math.max(pTokens.length, cTokens.length)) * 0.7 : 0;
      }
      if (score > bestScore) {
        bestScore = score;
        best = f.name;
      }
    }
  }
  return bestScore >= 0.5 ? best : null;
}

const COMPARE_PATTERNS = [
  { re: /\b(?:must not|should not|cannot|can ?not|may not)\s+(?:exceed|be (?:greater|more|higher) than)\b/i, op: '<=' },
  { re: /\bmust be (?:less than or equal to|at most|<=)\b/i, op: '<=' },
  { re: /\bmust be (?:less than|lower than|below|<)\b/i, op: '<' },
  { re: /\bmust be (?:greater than or equal to|at least|>=)\b|\b(?:must not|cannot) be (?:less|lower) than\b/i, op: '>=' },
  { re: /\bmust be (?:greater than|more than|higher than|above|>)\b/i, op: '>' }
];

const OP_TEXT = { '<=': 'cannot exceed', '<': 'must be less than', '>=': 'must be at least', '>': 'must be greater than' };

/**
 * Parses generic calculation / comparison wording into rules.
 * Returns [] when the text is not a recognisable formula or comparison.
 */
export function parseGenericRules(req, entityFields = []) {
  const rules = [];
  const sources = [req.title, req.description].filter(Boolean).map((s) => String(s).replace(/\s+/g, ' ').trim());

  for (const src of sources) {
    // ---- Calculation: "<Target> = <A> <op> <B> [* 100]"
    const eq = src.match(/^(.+?)\s*=\s*(.+?)\.?$/);
    if (eq && rules.length === 0) {
      const target = matchPhraseToField(eq[1].replace(/\(.*?\)/g, ''), entityFields);
      const expr = eq[2].replace(/\(.*?\)/g, ' ').trim();
      let m;
      let rule = null;
      if ((m = expr.match(/^(.+?)\s*\/\s*(.+?)\s*[*x×]\s*100\b/i))) {
        rule = { formula: 'PERCENT_RATIO', l: m[1], r: m[2] };
      } else if ((m = expr.match(/^(.+?)\s*[-−–]\s*(.+)$/))) {
        rule = { formula: 'SUBTRACT', l: m[1], r: m[2] };
      } else if ((m = expr.match(/^(.+?)\s*\+\s*(.+)$/))) {
        rule = { formula: 'ADD', l: m[1], r: m[2] };
      } else if ((m = expr.match(/^(.+?)\s*[*x×]\s*(.+)$/i))) {
        rule = { formula: 'MULTIPLY', l: m[1], r: m[2] };
      } else if ((m = expr.match(/^(.+?)\s*\/\s*(.+)$/))) {
        rule = { formula: 'DIVIDE', l: m[1], r: m[2] };
      }
      if (rule && target) {
        const leftField = matchPhraseToField(rule.l, entityFields);
        const rightField = matchPhraseToField(rule.r, entityFields);
        if (leftField && rightField && leftField !== target && rightField !== target) {
          rules.push({
            ruleType: 'CALCULATION',
            requirementId: req.requirementId,
            title: req.title,
            targetField: target,
            formula: rule.formula,
            leftField,
            rightField,
            readOnly: true,
            source: 'GENERIC_FORMULA'
          });
        }
      }
    }

    // ---- Comparison: "<A> must not exceed <B>"
    if (rules.length === 0) {
      for (const { re, op } of COMPARE_PATTERNS) {
        const m = src.match(re);
        if (!m) continue;
        const left = src.slice(0, m.index).trim();
        const right = src.slice(m.index + m[0].length).replace(/[.;,].*$/, '').trim();
        const leftField = matchPhraseToField(left, entityFields);
        const rightField = matchPhraseToField(right, entityFields);
        if (leftField && rightField && leftField !== rightField) {
          rules.push({
            ruleType: 'CROSS_FIELD_COMPARE',
            requirementId: req.requirementId,
            title: req.title,
            leftField,
            operator: op,
            rightField,
            errorMessage: `${leftField} ${OP_TEXT[op]} ${rightField}.`,
            source: 'GENERIC_COMPARE'
          });
        }
        break;
      }
    }
    if (rules.length > 0) break;
  }
  return rules;
}

/**
 * Resolves a single requirement item into one or more structured ruleSpec objects.
 */
export function resolveRequirementRules(req, entityFields = []) {
  if (!req) return [];
  const rules = [];

  if (req.ruleSpec && req.ruleSpec.ruleType) {
    rules.push({ ...req.ruleSpec, requirementId: req.requirementId, title: req.title });
    return rules;
  }

  const generic = parseGenericRules(req, entityFields);
  if (generic.length) return generic;

  const text = `${req.title || ''} ${req.description || ''}`.toLowerCase();
  const statusField = findField(entityFields, [/^status$/i, /approvalstatus/i, /status/i]) || 'Status';
  const grossField = findField(entityFields, [/^gross/i, /grossweight/i]);
  const tareField = findField(entityFields, [/^tare/i, /tareweight/i]);
  const netField = findField(entityFields, [/^net/i, /netweight/i]);
  const challanQtyField = findField(entityFields, [/challan.*qty/i, /challanquantity/i, /expected.*qty/i]);
  const diffField = findField(entityFields, [/^diff/i, /variance/i, /tolerance.*diff/i]);
  const vehicleField = findField(entityFields, [/^vehicleno$/i, /vehicle/i]);
  const firstTimeField = findField(entityFields, [/first.*time/i, /gateintime/i, /passdate/i]);
  const secondTimeField = findField(entityFields, [/second.*time/i, /gateouttime/i, /returndue/i, /expreturndate/i]);
  const manualReasonField = findField(entityFields, [/manual.*reason/i, /entryreason/i]);
  const manualFlagField = findField(entityFields, [/manual.*mode/i, /capturemode/i, /ismanual/i]);
  const qcField = findField(entityFields, [/qc.*decision/i, /qcstatus/i]);

  // 1. Calculation rules (Net = Gross - Tare, Diff % = (Net - Challan) / Challan * 100)
  if ((req.category === 'DETERMINATION' || /\bcalculat|net\s*=|gross\s*-\s*tare|read-?only\b/i.test(text)) && netField && grossField && tareField) {
    rules.push({
      ruleType: 'CALCULATION',
      requirementId: req.requirementId,
      title: req.title,
      targetField: netField,
      formula: 'SUBTRACT',
      leftField: grossField,
      rightField: tareField,
      readOnly: true
    });
    if (diffField && challanQtyField) {
      rules.push({
        ruleType: 'CALCULATION',
        requirementId: req.requirementId,
        title: `${req.title} (Diff %)`,
        targetField: diffField,
        formula: 'PERCENT_DIFF',
        leftField: netField,
        rightField: challanQtyField,
        readOnly: true
      });
    }
  }

  // 2. Weight value rules (Gross > 0, Tare > 0, Gross > Tare)
  if (/\bgross\s*>\s*tare|weight\s*values|gross\s*>\s*0|tare\s*>\s*0/i.test(text) && grossField && tareField) {
    rules.push({
      ruleType: 'POSITIVE_VALUE',
      requirementId: req.requirementId,
      title: req.title,
      fields: [grossField, tareField],
      errorMessage: `${grossField} and ${tareField} must be greater than 0.`
    });
    rules.push({
      ruleType: 'CROSS_FIELD_COMPARE',
      requirementId: req.requirementId,
      title: req.title,
      leftField: grossField,
      operator: '>',
      rightField: tareField,
      errorMessage: `${grossField} must be greater than ${tareField}.`
    });
  }

  // 3. Time / Date order validation (SecondTime > FirstTime or ReturnDue >= PassDate)
  if (/\border of weighing|later than|earlier than|return.*date|second.*after.*first\b/i.test(text) && firstTimeField && secondTimeField) {
    rules.push({
      ruleType: 'CROSS_FIELD_COMPARE',
      requirementId: req.requirementId,
      title: req.title,
      leftField: secondTimeField,
      operator: '>=',
      rightField: firstTimeField,
      errorMessage: `${secondTimeField} cannot be earlier than ${firstTimeField}.`
    });
  }

  // 4. Tolerance check (|Diff %| > threshold -> Exception)
  const tolMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (/\btolerance|exception\b/i.test(text) && (diffField || tolMatch)) {
    const maxAbsPercent = tolMatch ? Number(tolMatch[1]) : 0.5;
    rules.push({
      ruleType: 'TOLERANCE_THRESHOLD',
      requirementId: req.requirementId,
      title: req.title,
      field: diffField || 'Diff',
      maxAbsPercent,
      statusField,
      exceptionStatus: 'Exception',
      errorMessage: `Tolerance exceeded (+/- ${maxAbsPercent}%): status set to Exception.`
    });
  }

  // 5. Conditional mandatory (Manual entry -> Manual reason)
  if (/\bmanual.*reason|closure.*reason\b/i.test(text) && manualReasonField) {
    rules.push({
      ruleType: 'CONDITIONAL_MANDATORY',
      requirementId: req.requirementId,
      title: req.title,
      targetField: manualReasonField,
      conditionField: manualFlagField || null,
      conditionValue: 'Manual',
      errorMessage: `${manualReasonField} is mandatory for manual entry.`
    });
  }

  // 6. Duplicate vehicle check
  if (/\bduplicate\s*vehicle|two\s*open\b/i.test(text) && vehicleField) {
    rules.push({
      ruleType: 'DUPLICATE_CHECK',
      requirementId: req.requirementId,
      title: req.title,
      field: vehicleField,
      statusField,
      closedStatuses: ['GR Posted', 'Cancelled', 'Closed', 'POSTED'],
      errorMessage: `Vehicle already has an open record.`
    });
  }

  // 7. QC Decision Rejected blocks Post GR
  if (/\bqc\s*decision|rejected\b/i.test(text) && qcField) {
    rules.push({
      ruleType: 'ACTION_PRECONDITION',
      requirementId: req.requirementId,
      title: req.title,
      actionKeyword: 'post',
      field: qcField,
      blockedValues: ['Rejected', 'R'],
      errorMessage: 'Cannot Post Goods Receipt when QC Decision is Rejected.'
    });
  }

  // 8. Range check (Lower <= Value <= Upper -> NOK)
  const lowerField = findField(entityFields, [/lower.*limit/i, /^min/i, /minval/i]);
  const upperField = findField(entityFields, [/upper.*limit/i, /^max/i, /maxval/i]);
  const measuredField = findField(entityFields, [/lab.*val/i, /measured/i, /actual.*val/i, /value/i]);
  const resultField = findField(entityFields, [/char.*result/i, /^result$/i, /overall.*result/i]);
  if (/\b(outside|within|lower|upper|limit|range|spec)\b/i.test(text) && lowerField && upperField && measuredField) {
    rules.push({
      ruleType: 'RANGE',
      requirementId: req.requirementId,
      title: req.title,
      targetField: measuredField,
      lowerField,
      upperField,
      resultField: resultField || 'Result',
      failValue: 'NOK',
      errorMessage: `${measuredField} is outside [${lowerField}, ${upperField}].`
    });
  }

  // 9. Aggregate check (Any child NOK -> Overall NOT OK)
  if (/\b(any\s+nok|overall.*not\s*ok|aggregate)\b/i.test(text)) {
    rules.push({
      ruleType: 'AGGREGATE',
      requirementId: req.requirementId,
      title: req.title,
      childField: resultField || 'Result',
      failToken: 'NOK',
      targetField: findField(entityFields, [/overall.*result/i, /overall/i]) || 'OverallResult',
      targetValue: 'NOT OK',
      errorMessage: 'Overall Result is NOT OK because one or more items are NOK.'
    });
  }

  // 10. Sum equals total check (Unrestricted + Blocked + Return = Total)
  if (/\bunrestricted.*blocked.*total|sum\s*equals|stock\s*split\b/i.test(text)) {
    const parts = findAllFields(entityFields, [/unrestricted/i, /blocked/i, /return/i]);
    const totalF = findField(entityFields, [/^total/i, /totalqty/i]);
    if (parts.length >= 2 && totalF) {
      rules.push({
        ruleType: 'SUM_EQUALS',
        requirementId: req.requirementId,
        title: req.title,
        fields: parts,
        targetField: totalF,
        errorMessage: `Sum of ${parts.join(' + ')} must equal ${totalF}.`
      });
    }
  }

  // 11. Mandatory fields rule
  if (/\bmandatory|required\b/i.test(text) && !/\bmanual.*reason|closure.*reason\b/i.test(text)) {
    const mandatoryModelFields = entityFields.filter((f) => !f.isKey && f.type !== 'sysuuid_x16' && f.isMandatory).map((f) => f.name);
    const namedFields = findAllFields(entityFields, [
      /plant/i, /weighbridge/i, /movement/i, /vehicle/i, /vendor/i, /purpose/i, /department/i, /challan/i, /tcno/i, /tcdate/i, /heatno/i, /grade/i
    ]);
    const fields = [...new Set([...mandatoryModelFields, ...namedFields])];
    if (fields.length > 0) {
      rules.push({
        ruleType: 'MANDATORY',
        requirementId: req.requirementId,
        title: req.title,
        fields,
        errorMessage: 'Required business fields must not be empty.'
      });
    }
  }

  return rules;
}

/**
 * Builds default action transition rules from UI customActions + confirmed ACTION/LIFECYCLE requirements.
 */
export function resolveActionLifecycleRules(project, entityFields = []) {
  const entities = project.dataModelSpec?.entities || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  const childEntities = entities.filter((e) => rootEntity && e.entityId !== rootEntity.entityId);
  const customActions = project.requirementsSpec?.uiPreferences?.customActions || [];
  const reqActionItems = (project.requirementsSpec?.items || [])
    .filter((r) => (r.status === 'CONFIRMED' || r.status === 'APPROVED') && r.category === 'ACTION');
  const reqDescByLabel = new Map();
  for (const r of reqActionItems) {
    if (r.title) reqDescByLabel.set(String(r.title).toLowerCase(), r.description || '');
  }
  const reqActions = reqActionItems.map((r) => r.title);
  const allLabels = [...new Set([
    ...reqActions,
    ...customActions.map((a) => (typeof a === 'string' ? a : (a?.label || a?.title || a?.name || ''))).filter(Boolean)
  ])];

  const statusField = findField(entityFields, [/^status$/i, /approvalstatus/i, /status/i]) || 'Status';
  const qcField = findField(entityFields, [/qc.*decision/i, /qcstatus/i]);
  const grossField = findField(entityFields, [/gross.*weight/i, /grosswt/i, /gross/i]);
  const tareField = findField(entityFields, [/tare.*weight/i, /tarewt/i, /tare/i]);

  return allLabels.map((label) => {
    const lower = label.toLowerCase();
    const desc = reqDescByLabel.get(lower) || '';
    const fullText = `${label} ${desc}`.trim();
    const fullLower = fullText.toLowerCase();

    // Detect if action targets a child entity by name, label, or "on the <Child> page" / "child of"
    let targetEntity = null;
    let targetFields = entityFields;
    for (const child of childEntities) {
      const cName = String(child.name || '').replace(/^Z_[IC]_/i, '');
      const cLabel = String(child.businessName || child.label || '');
      const candidates = [cName, cLabel, child.name].filter((s) => s && s.length >= 3);
      if (
        candidates.some((c) => new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(fullText)) ||
        /\bon\s+the\s+child\b|\bchild\s+of\b/i.test(fullText)
      ) {
        targetEntity = child.name;
        targetFields = child.fields || entityFields;
        break;
      }
    }
    if (lower.includes('first weight')) {
      return {
        actionLabel: label,
        statusField,
        allowedFrom: ['Draft', 'Gate In', 'Open'],
        targetStatus: 'First Weighed',
        promptFields: grossField ? [grossField] : [],
        blockedMessage: 'Capture First Weight is only allowed from Gate In / Draft.'
      };
    }
    if (lower.includes('second weight')) {
      return {
        actionLabel: label,
        statusField,
        allowedFrom: ['First Weighed'],
        targetStatus: 'Second Weighed',
        promptFields: tareField ? [tareField] : [],
        blockedMessage: 'Capture Second Weight is only allowed after First Weighed.'
      };
    }
    if (lower.includes('override')) {
      return {
        actionLabel: label,
        statusField,
        allowedFrom: ['Exception'],
        targetStatus: 'Second Weighed',
        promptFields: ['ApprovedBy', 'OverrideReason'],
        parameters: [
          { name: 'ApprovedBy', label: 'Approved By', type: 'abap.char(40)', mandatory: true },
          { name: 'OverrideReason', label: 'Override Reason', type: 'abap.char(120)', mandatory: true }
        ],
        blockedMessage: 'Override Tolerance is only allowed when Status is Exception.'
      };
    }
    if (lower.includes('post') && (lower.includes('gr') || lower.includes('goods'))) {
      return {
        actionLabel: label,
        statusField,
        allowedFrom: ['Second Weighed', 'Approved', 'Gate In'],
        blockedFrom: ['Draft', 'First Weighed', 'Exception', 'GR Posted', 'Cancelled'],
        qcField,
        targetStatus: 'GR Posted',
        blockedMessage: 'Post Goods Receipt requires Second Weighed (within tolerance / overridden) and QC Accepted.'
      };
    }
    if (lower.includes('submit')) {
      return { actionLabel: label, statusField, allowedFrom: ['Draft'], targetStatus: 'Pending Approval', blockedMessage: 'Submit is only allowed from Draft.' };
    }
    if (lower.includes('deviation')) {
      return {
        actionLabel: label,
        statusField,
        allowedFrom: ['UD_PENDING', 'Pending Approval', 'Draft'],
        targetStatus: 'Accepted with Deviation',
        promptFields: ['DeviationReason', 'QaHeadApproval'],
        parameters: [
          { name: 'DeviationReason', label: 'Deviation Reason', type: 'abap.char(120)', mandatory: true },
          { name: 'QaHeadApproval', label: 'QA Head Approver', type: 'abap.char(40)', mandatory: true }
        ],
        blockedMessage: 'Accept with Deviation requires Deviation Reason and QA Head approval.'
      };
    }
    if (lower.includes('approve')) {
      return { actionLabel: label, statusField, allowedFrom: ['Pending Approval', 'Draft'], targetStatus: 'Approved', blockedMessage: 'Approve is only allowed from Pending Approval.' };
    }
    if (lower.includes('reject')) {
      return {
        actionLabel: label,
        statusField,
        allowedFrom: ['Pending Approval', 'UD_PENDING', 'Draft'],
        targetStatus: 'Rejected',
        promptFields: ['RejectionReason'],
        parameters: [
          { name: 'RejectionReason', label: 'Rejection Reason', type: 'abap.char(120)', mandatory: true }
        ],
        blockedMessage: 'Reject requires a mandatory Rejection Reason.'
      };
    }
    if (lower.includes('close')) {
      return { actionLabel: label, statusField, blockedFrom: ['Draft', 'Closed', 'Cancelled'], targetStatus: 'Closed', blockedMessage: 'Cannot close a record that is still in Draft or already Closed.' };
    }
    if (lower.includes('cancel')) {
      const flagMatch = fullText.match(/(?:sets?|marks?)\s+([a-z0-9_ ]+?)\s*=\s*['"]?([a-z0-9_]+)['"]?/i);
      const flagField = flagMatch
        ? (matchPhraseToField(flagMatch[1], targetFields) || findField(targetFields, [/cancel/i, /status/i]))
        : findField(targetFields, [/is.*cancel|cancelled/i]);
      const rawFlagVal = flagMatch ? flagMatch[2] : (flagField && /cancel/i.test(flagField) ? 'abap_true' : null);
      const flagValue = rawFlagVal && /^(true|x|abap_true)$/i.test(rawFlagVal) ? 'abap_true' : rawFlagVal;
      const decrementParentField = targetEntity
        ? findField(entityFields, [/occupied.*econ/i, /occupied/i, /booked/i])
        : null;
      if (flagField && flagValue) {
        return {
          actionLabel: label,
          statusField,
          targetEntity,
          flagField,
          flagValue,
          ...(decrementParentField ? { decrementParentField } : {}),
          blockedFromFlag: { field: flagField, value: flagValue },
          targetStatus: flagValue,
          blockedMessage: `${label} is disabled when ${flagField} is already ${flagValue}.`
        };
      }
      return { actionLabel: label, statusField, targetEntity, blockedFrom: ['GR Posted', 'POSTED', 'Closed', 'Cancelled'], targetStatus: 'Cancelled', blockedMessage: 'Cannot cancel a record after GR Posted / Closed.' };
    }

    // Generic fallback: percent/input parameters, percent reduce/increase, or flag-setting actions
    let targetField = null;
    let formula = null;
    if (/(?:reduc|decreas|discount|lower)/i.test(fullLower) && /percent|%|discount/i.test(fullLower)) {
      targetField = matchPhraseToField(fullText, targetFields)
        || findField(targetFields, [/airfare|price|amount|fare|total|cost|rate/i]);
      formula = 'PERCENT_REDUCE';
    } else if (/(?:increas|rais|markup)/i.test(fullLower) && /percent|%/i.test(fullLower)) {
      targetField = matchPhraseToField(fullText, targetFields)
        || findField(targetFields, [/airfare|price|amount|fare|total|cost|rate/i]);
      formula = 'PERCENT_INCREASE';
    }

    const needsPercentParam = Boolean(formula === 'PERCENT_REDUCE' || formula === 'PERCENT_INCREASE' || /\bpercent\b|%|\benters?\b|\binput\b/i.test(fullLower));
    const parameters = needsPercentParam
      ? [{ name: 'Percent', label: 'Percent', type: 'abap.dec(5,2)', mandatory: true }]
      : undefined;

    const flagMatch = fullText.match(/(?:sets?|marks?)\s+([a-z0-9_ ]+?)\s*=\s*['"]?([a-z0-9_]+)['"]?/i);
    const flagField = flagMatch ? matchPhraseToField(flagMatch[1], targetFields) : null;
    const flagValue = flagMatch ? flagMatch[2] : null;

    return {
      actionLabel: label,
      statusField,
      targetEntity,
      ...(parameters ? { parameters } : {}),
      ...(targetField ? { targetField } : {}),
      ...(formula ? { formula } : {}),
      ...(flagField && flagValue ? { flagField, flagValue, blockedFromFlag: { field: flagField, value: flagValue } } : {}),
      allowedFrom: null,
      blockedFrom: null,
      targetStatus: flagValue || 'Processed',
      blockedMessage: `Action ${label} is not allowed in current state.`
    };
  });
}

/**
 * Resolves all structured rules for a project.
 */
export function resolveProjectRuleSpecs(project) {
  const entities = project.dataModelSpec?.entities || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  const entityFields = rootEntity?.fields || [];
  const confirmedReqs = (project.requirementsSpec?.items || []).filter(
    (r) => r.status === 'CONFIRMED' || r.status === 'APPROVED'
  );
  const rules = confirmedReqs.flatMap((r) => resolveRequirementRules(r, entityFields));
  const actionRules = resolveActionLifecycleRules(project, entityFields);
  return { rules, actionRules, entityFields, rootEntity };
}

/**
 * Auto-synthesizes structured As-Is requirements & Open Questions from extracted screenshot findings
 * so rules/validations/statuses flow directly into Requirements without manual typing.
 */
export function synthesizeAsIsRequirements(findings = [], entityFields = [], existingItems = []) {
  const existingKeys = new Set(
    existingItems.map((r) => String(r.evidenceKey || r.title || '').toLowerCase().replace(/[^a-z0-9]/g, ''))
  );
  const newRequirements = [];
  const openQuestions = [];

  // 1. Mandatory fields from screenshot markers
  const mandatoryLabels = [];
  for (const f of findings) {
    if ((f.type === 'SCREEN_FIELD' || f.type === 'FIELD_DEFINITION') && f.value?.mandatory && f.value?.label) {
      mandatoryLabels.push(String(f.value.label).trim());
    }
  }
  const uniqueMandatory = [...new Set(mandatoryLabels)];
  if (uniqueMandatory.length > 0) {
    const key = `asismandatory${uniqueMandatory.join('').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40)}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      newRequirements.push({
        requirementId: `REQ-ASIS-MND-${newRequirements.length + 1}`,
        title: `Mandatory fields: ${uniqueMandatory.join(', ')}`,
        description: `Auto-extracted from screenshot required field markers.`,
        category: 'VALIDATION',
        priority: 'MUST_HAVE',
        status: 'DRAFT',
        sourceType: 'SCREENSHOT',
        evidenceKey: key,
        ruleSpec: { ruleType: 'MANDATORY', fields: uniqueMandatory, source: 'SCREENSHOT' }
      });
    }
  }

  // 2. Validation messages from screenshot status bars / warning lines (skip SAP runtime/system errors)
  const SAP_RUNTIME_ERR_RE = /status\s+\w+\s+of\s+(the\s+)?user\s+interface.*missing|gui\s+status.*missing|dynpro\s+\d+.*not\s+found|runtime\s+error|short\s+dump/i;
  for (const f of findings) {
    if (f.type !== 'VALIDATION_MESSAGE') continue;
    const msg = String(f.value?.text || f.text || '').trim();
    if (!msg || SAP_RUNTIME_ERR_RE.test(msg)) continue;
    const key = msg.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    const parsed = resolveRequirementRules({ requirementId: 'TMP', title: msg, description: msg, category: 'VALIDATION' }, entityFields);
    newRequirements.push({
      requirementId: `REQ-ASIS-VAL-${newRequirements.length + 1}`,
      title: msg,
      description: `Auto-extracted from screenshot ${f.location?.screenshot || 'evidence'} (${f.value?.severity || 'WARNING'}).`,
      category: 'VALIDATION',
      priority: 'MUST_HAVE',
      status: 'DRAFT',
      sourceType: 'SCREENSHOT',
      evidenceKey: key,
      ...(parsed[0] ? { ruleSpec: parsed[0] } : {})
    });
  }

  // 2b. Display & Filter / Value Help / Action requirements from screenshot fields, tables & buttons
  const screenFieldLabels = [...new Set(
    findings
      .filter((f) => (f.type === 'SCREEN_FIELD' || f.type === 'FIELD_DEFINITION') && f.value?.label)
      .map((f) => String(f.value.label).trim())
      .filter(Boolean)
  )];
  const tableColumns = [...new Set(
    findings
      .filter((f) => f.type === 'TABLE' && Array.isArray(f.value?.columns))
      .flatMap((f) => f.value.columns)
      .map((c) => String(c || '').trim())
      .filter(Boolean)
  )];
  const allDataLabels = [...new Set([...screenFieldLabels, ...tableColumns])].slice(0, 14);
  if (allDataLabels.length > 0) {
    const key = `asisdisplay${allDataLabels.slice(0, 4).join('').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40)}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      newRequirements.push({
        requirementId: `REQ-ASIS-DISP-${newRequirements.length + 1}`,
        title: `Display & Filter Screen Data (${allDataLabels.slice(0, 4).join(', ')})`,
        description: `Display and filter extracted screen/table fields: ${allDataLabels.join(', ')}.`,
        category: 'FUNCTIONAL',
        priority: 'MUST_HAVE',
        status: 'DRAFT',
        sourceType: 'SCREENSHOT',
        evidenceKey: key,
        acceptanceCriteria: [
          `Fiori UI exposes ${allDataLabels.slice(0, 6).join(', ')} with search and filtering.`
        ]
      });
    }
  }

  const f4Labels = [...new Set(
    findings
      .filter((f) => (f.type === 'SCREEN_FIELD' || f.type === 'FIELD_DEFINITION') && f.value?.f4Help && f.value?.label)
      .map((f) => String(f.value.label).trim())
      .filter(Boolean)
  )];
  if (f4Labels.length > 0) {
    const key = `asisf4${f4Labels.join('').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40)}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      newRequirements.push({
        requirementId: `REQ-ASIS-F4-${newRequirements.length + 1}`,
        title: `Value Help (F4) for ${f4Labels.join(', ')}`,
        description: `Provide F4 search/value help selection for ${f4Labels.join(', ')}.`,
        category: 'UI',
        priority: 'SHOULD_HAVE',
        status: 'DRAFT',
        sourceType: 'SCREENSHOT',
        evidenceKey: key,
        acceptanceCriteria: [`Value help dialog or dropdown available for ${f4Labels.join(', ')}.`]
      });
    }
  }

  const actionLabels = [...new Set(
    findings
      .filter((f) => f.type === 'ACTION_CANDIDATE' && (f.value?.label || f.text))
      .map((f) => String(f.value?.label || f.text).trim())
      .filter(Boolean)
  )];
  for (const actLabel of actionLabels) {
    const key = `asisaction${actLabel.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40)}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    newRequirements.push({
      requirementId: `REQ-ASIS-ACT-${newRequirements.length + 1}`,
      title: actLabel,
      description: `Execute "${actLabel}" action captured from SAP GUI toolbar/screen.`,
      category: 'ACTION',
      priority: 'MUST_HAVE',
      status: 'DRAFT',
      sourceType: 'SCREENSHOT',
      evidenceKey: key,
      acceptanceCriteria: [`Action "${actLabel}" executes cleanly and persists updated state.`]
    });
  }

  // 3. Status lifecycle & Open Questions from status indicators
  const statusTokens = [...new Set(
    findings
      .filter((f) => f.type === 'STATUS_VALUE' || f.type === 'STATUS_INDICATOR')
      .map((f) => String(f.value?.status || f.value?.value || f.value?.label || '').trim())
      .filter(Boolean)
  )];
  if (statusTokens.length > 0) {
    openQuestions.push({
      questionId: 'OQ-STATUS-ORDER',
      question: `Confirm exact status lifecycle order for detected statuses: ${statusTokens.join(', ')}?`,
      options: ['Sequential strict lifecycle', 'Allow direct jump / cancel before final posting'],
      source: 'SCREENSHOT'
    });
  }

  return { newRequirements, openQuestions };
}
