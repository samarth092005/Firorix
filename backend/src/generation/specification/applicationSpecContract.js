/**
 * FioriX — Canonical Application Specification contract (Sprint 7)
 *
 * One versioned contract for both transaction paths:
 *   STANDARD — built from StandardTransactionAnalysis (DDIC, ABAP signals)
 *   CUSTOM   — built from confirmed requirements and reviewed evidence findings
 * Every downstream generator (design, semantic model, CDS, CAP) consumes the
 * APPROVED version of this contract.
 *
 * Every element carries provenance:
 *   CUSTOMER_CONFIRMED   confirmed/approved requirement with a structured spec
 *   EVIDENCE_ACCEPTED    reviewed (accepted/corrected) evidence finding
 *   SAP_DDIC             DDIC metadata from StandardTransactionAnalysis (status of that source kept)
 *   DESIGN_DEFAULT       technical decision by FioriX (e.g. UUID key) — never business behaviour
 */

import crypto from 'node:crypto';

export const APP_SPEC_CONTRACT_VERSION = '1.0';

export const APP_SPEC_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  IN_REVIEW: 'IN_REVIEW',
  APPROVED: 'APPROVED',
  SUPERSEDED: 'SUPERSEDED'
});

export const SEMANTIC_TYPES = Object.freeze(['UUID', 'String', 'Integer', 'Integer64', 'Decimal', 'Date', 'DateTime', 'Time', 'Boolean', 'LargeString']);

export const VALIDATION_OPERATORS = Object.freeze([
  'MANDATORY', 'GT', 'GE', 'LT', 'LE', 'BETWEEN', 'IN', 'MAX_LENGTH', 'PATTERN', 'NOT_FUTURE', 'REQUIRED_IF'
]);

export const ENTITY_KINDS = Object.freeze(['TRANSACTIONAL', 'MASTER', 'REFERENCE']);
export const CRUD_GRANTS = Object.freeze(['READ', 'CREATE', 'UPDATE', 'DELETE']);

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;

export function stableHash(value) {
  const sort = (v) => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') return Object.keys(v).sort().reduce((o, k) => { o[k] = sort(v[k]); return o; }, {});
    return v;
  };
  return crypto.createHash('sha256').update(JSON.stringify(sort(value))).digest('hex');
}

/** Content that defines the application (excludes status/approval metadata). */
export function specContent(spec) {
  const { status, approval, generatedAt, generatedBy, contentHash, version, reviewHistory, validation, approvalReadiness, ...content } = spec;
  return content;
}

/**
 * Structural validation. Returns { valid, errors[] }. Errors block approval
 * and downstream generation; they never get "fixed" silently.
 */
export function validateApplicationSpec(spec) {
  const errors = [];
  const add = (path, message) => errors.push({ path, message });
  if (!spec || typeof spec !== 'object') return { valid: false, errors: [{ path: '', message: 'Specification is missing.' }] };
  if (spec.contractVersion !== APP_SPEC_CONTRACT_VERSION) add('contractVersion', `Unsupported contract version ${spec.contractVersion}.`);
  if (!spec.identity?.projectId) add('identity.projectId', 'Project ID is required.');
  if (!['STANDARD', 'CUSTOM'].includes(spec.identity?.transactionPath)) add('identity.transactionPath', 'transactionPath must be STANDARD or CUSTOM.');

  const entities = Array.isArray(spec.entities) ? spec.entities : [];
  if (entities.length === 0) add('entities', 'At least one entity is required.');
  const entityNames = new Set();
  const fieldsByEntity = new Map();
  entities.forEach((e, i) => {
    const p = `entities[${i}]`;
    if (!IDENT.test(e.name || '')) add(`${p}.name`, `Entity name "${e.name}" is not a valid identifier.`);
    if (entityNames.has(e.name)) add(`${p}.name`, `Duplicate entity "${e.name}".`);
    entityNames.add(e.name);
    if (!ENTITY_KINDS.includes(e.kind)) add(`${p}.kind`, `Unknown entity kind "${e.kind}".`);
    const names = new Set();
    (e.fields || []).forEach((f, j) => {
      const fp = `${p}.fields[${j}]`;
      if (!IDENT.test(f.name || '')) add(`${fp}.name`, `Field name "${f.name}" is not a valid identifier.`);
      if (names.has(f.name)) add(`${fp}.name`, `Duplicate field "${e.name}.${f.name}".`);
      names.add(f.name);
      if (!SEMANTIC_TYPES.includes(f.type)) add(`${fp}.type`, `Field "${e.name}.${f.name}" has unsupported type "${f.type}".`);
      if (f.type === 'Decimal' && !(Number.isInteger(f.precision) && Number.isInteger(f.scale) && f.precision > f.scale)) add(`${fp}.precision`, `Decimal field "${e.name}.${f.name}" needs precision > scale.`);
      if (f.type === 'String' && f.length !== null && f.length !== undefined && !(Number.isInteger(f.length) && f.length > 0 && f.length <= 5000)) add(`${fp}.length`, `String field "${e.name}.${f.name}" has invalid length.`);
    });
    if ((e.fields || []).length === 0) add(`${p}.fields`, `Entity "${e.name}" has no fields.`);
    if (!Array.isArray(e.keys) || e.keys.length === 0 || !e.keys.every((k) => names.has(k))) add(`${p}.keys`, `Entity "${e.name}" keys must reference its own fields.`);
    fieldsByEntity.set(e.name, names);
  });
  entities.forEach((e, i) => {
    if (e.parent) {
      if (!entityNames.has(e.parent.entity)) add(`entities[${i}].parent`, `Parent "${e.parent.entity}" of "${e.name}" does not exist.`);
      if (!['ONE_TO_MANY', 'ONE_TO_ONE'].includes(e.parent.cardinality)) add(`entities[${i}].parent.cardinality`, 'Cardinality must be ONE_TO_MANY or ONE_TO_ONE.');
    }
  });
  // composition cycles
  const parentOf = new Map(entities.filter((e) => e.parent).map((e) => [e.name, e.parent.entity]));
  for (const start of parentOf.keys()) {
    const seen = new Set([start]);
    let cur = parentOf.get(start);
    while (cur) {
      if (seen.has(cur)) { add('entities', `Composition cycle involving "${start}".`); break; }
      seen.add(cur);
      cur = parentOf.get(cur);
    }
  }

  const hasField = (entity, field) => fieldsByEntity.get(entity)?.has(field);
  (spec.validations || []).forEach((v, i) => {
    const p = `validations[${i}]`;
    if (!VALIDATION_OPERATORS.includes(v.operator)) add(`${p}.operator`, `Unsupported operator "${v.operator}".`);
    if (!hasField(v.entity, v.field)) add(`${p}.field`, `Validation targets unknown field "${v.entity}.${v.field}".`);
    if (['GT', 'GE', 'LT', 'LE'].includes(v.operator) && !Number.isFinite(Number(v.threshold))) add(`${p}.threshold`, `Operator ${v.operator} needs a numeric threshold.`);
    if (v.operator === 'IN' && !(Array.isArray(v.values) && v.values.length)) add(`${p}.values`, 'IN needs a list of values.');
    if (v.operator === 'REQUIRED_IF' && !(v.condition && hasField(v.entity, v.condition.field))) add(`${p}.condition`, 'REQUIRED_IF needs a condition on a field of the same entity.');
  });

  const roleNames = new Set((spec.roles || []).map((r) => r.roleId));
  const statusByEntity = new Map();
  (spec.statusModels || []).forEach((s, i) => {
    const p = `statusModels[${i}]`;
    if (!hasField(s.entity, s.field)) add(`${p}.field`, `Status field "${s.entity}.${s.field}" does not exist.`);
    const codes = new Set((s.values || []).map((v) => v.code));
    if (codes.size === 0) add(`${p}.values`, 'A status model needs values.');
    if (s.initial && !codes.has(s.initial)) add(`${p}.initial`, `Initial status "${s.initial}" is not a status value.`);
    statusByEntity.set(s.entity, { field: s.field, codes });
  });
  const actionKeys = new Set();
  (spec.actions || []).forEach((a, i) => {
    const p = `actions[${i}]`;
    if (!IDENT.test(a.name || '')) add(`${p}.name`, `Action name "${a.name}" is not a valid identifier.`);
    if (!entityNames.has(a.entity)) add(`${p}.entity`, `Action "${a.name}" targets unknown entity "${a.entity}".`);
    if (actionKeys.has(`${a.entity}.${a.name}`)) add(`${p}.name`, `Duplicate action "${a.entity}.${a.name}".`);
    actionKeys.add(`${a.entity}.${a.name}`);
    const sm = statusByEntity.get(a.entity);
    if (a.toStatus || (a.fromStatuses || []).length) {
      if (!sm) add(`${p}`, `Action "${a.name}" changes status but entity "${a.entity}" has no status model.`);
      else {
        if (a.toStatus && !sm.codes.has(a.toStatus)) add(`${p}.toStatus`, `Unknown status "${a.toStatus}".`);
        for (const s of a.fromStatuses || []) if (!sm.codes.has(s)) add(`${p}.fromStatuses`, `Unknown status "${s}".`);
      }
    }
    (a.parameters || []).forEach((prm, j) => {
      if (!IDENT.test(prm.name || '') || !SEMANTIC_TYPES.includes(prm.type)) add(`${p}.parameters[${j}]`, `Invalid parameter "${prm.name}".`);
    });
    for (const r of a.roles || []) if (!roleNames.has(r)) add(`${p}.roles`, `Action "${a.name}" references unknown role "${r}".`);
    for (const x of a.assignments || []) {
      if (!hasField(a.entity, x.field)) add(`${p}.assignments`, `Action "${a.name}" assigns unknown field "${a.entity}.${x.field}".`);
      if (!(a.parameters || []).some((prm) => prm.name === x.fromParameter)) add(`${p}.assignments`, `Action "${a.name}" assigns from unknown parameter "${x.fromParameter}".`);
    }
  });
  (spec.authorizations || []).forEach((g, i) => {
    const p = `authorizations[${i}]`;
    if (!roleNames.has(g.role)) add(`${p}.role`, `Unknown role "${g.role}".`);
    if (!entityNames.has(g.entity)) add(`${p}.entity`, `Unknown entity "${g.entity}".`);
    for (const x of g.grants || []) if (!CRUD_GRANTS.includes(x)) add(`${p}.grants`, `Unknown grant "${x}".`);
  });

  // Optional SAP Functional Extensions (workflowSpec, cdsConsumptionSpec) — backward compatible
  if (spec.workflowSpec && typeof spec.workflowSpec === 'object') {
    const allowedWorkflowModes = ['STANDARD_FLEXIBLE', 'FLEXIBLE_WITH_BADI', 'CAP_APPROVAL', 'CLASSIC_SWDD', 'NONE'];
    if (spec.workflowSpec.scenarioType && !allowedWorkflowModes.includes(spec.workflowSpec.scenarioType)) {
      add('workflowSpec.scenarioType', `Unsupported workflow scenarioType "${spec.workflowSpec.scenarioType}".`);
    }
    if (Array.isArray(spec.workflowSpec.approvalLevels)) {
      spec.workflowSpec.approvalLevels.forEach((lvl, idx) => {
        if (!lvl || (!lvl.level && lvl.level !== 0)) add(`workflowSpec.approvalLevels[${idx}].level`, 'Approval level number is required.');
        if (!lvl?.agentType) add(`workflowSpec.approvalLevels[${idx}].agentType`, 'Approval agentType is required.');
      });
    }
  }
  if (spec.cdsConsumptionSpec && typeof spec.cdsConsumptionSpec === 'object') {
    const allowedPaths = ['ANALYTICAL_KPI', 'FIORI_LIST_OBJECT', 'EXTERNAL_API'];
    if (spec.cdsConsumptionSpec.consumptionPath && !allowedPaths.includes(spec.cdsConsumptionSpec.consumptionPath)) {
      add('cdsConsumptionSpec.consumptionPath', `Unsupported consumptionPath "${spec.cdsConsumptionSpec.consumptionPath}".`);
    }
  }

  return { valid: errors.length === 0, errors };
}
