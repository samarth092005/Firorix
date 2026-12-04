/**
 * FioriX — Business Rule Contract & Validator (Sprint 16, S16-04)
 *
 * Validates structured business rule definitions (ruleSpec) for:
 *   1. Definition validity (supported operators, operand types, AND/OR conditions, severity/outcome)
 *   2. Configuration validity (linked business requirement existence, entity field checks)
 *   3. Execution boundary (distinguishes deterministic engine-supported rules from non-executable metadata)
 *
 * Preserves full backward compatibility with legacy FIELD_VALIDATION, WORKFLOW_ACTION,
 * VALUE_HELP_BINDING, and DERIVATION_DETERMINATION ruleSpecs.
 */

export const RULE_CATEGORIES = Object.freeze([
  'FIELD_VALIDATION',
  'WORKFLOW_ACTION',
  'VALUE_HELP_BINDING',
  'DERIVATION_DETERMINATION',
  'BUSINESS_RULE'
]);

export const RULE_OPERATORS = Object.freeze([
  'EQUALS',
  'NOT_EQUALS',
  'GREATER_THAN',
  'LESS_THAN',
  'GREATER_THAN_OR_EQUAL',
  'LESS_THAN_OR_EQUAL',
  'CONTAINS',
  'NOT_CONTAINS',
  'IS_EMPTY',
  'IS_NOT_EMPTY',
  'IN',
  'NOT_IN',
  // Legacy deterministic operators preserved for backward compatibility
  'MANDATORY',
  'POSITIVE',
  'MAX_VALUE'
]);

const OPERATOR_ALIASES = Object.freeze({
  EQ: 'EQUALS',
  NEQ: 'NOT_EQUALS',
  GT: 'GREATER_THAN',
  LT: 'LESS_THAN',
  GTE: 'GREATER_THAN_OR_EQUAL',
  LTE: 'LESS_THAN_OR_EQUAL'
});

const NUMERIC_TYPES = new Set(['decimal', 'integer', 'integer64', 'number', 'int', 'int4', 'int2', 'curr', 'quan', 'dec']);
const DATE_TYPES = new Set(['date', 'datetime', 'time', 'dats', 'timestamp']);
const STRING_TYPES = new Set(['string', 'char', 'varchar', 'text', 'numc']);
const BOOLEAN_TYPES = new Set(['boolean', 'bool', 'abap_bool', 'flag']);

const NUMERIC_OR_DATE_OPS = new Set(['GREATER_THAN', 'LESS_THAN', 'GREATER_THAN_OR_EQUAL', 'LESS_THAN_OR_EQUAL']);
const STRING_ONLY_OPS = new Set(['CONTAINS', 'NOT_CONTAINS']);
const NO_VALUE_OPS = new Set(['IS_EMPTY', 'IS_NOT_EMPTY', 'MANDATORY', 'POSITIVE']);
const LIST_OPS = new Set(['IN', 'NOT_IN']);
const VALUE_OPS = new Set(['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'GREATER_THAN_OR_EQUAL', 'LESS_THAN_OR_EQUAL', 'CONTAINS', 'NOT_CONTAINS']);

export const RULE_OUTCOMES = Object.freeze(['BLOCK_SAVE', 'WARN', 'DERIVE', 'TRIGGER_ACTION']);
export const RULE_SEVERITIES = Object.freeze(['ERROR', 'WARNING', 'INFO']);

function normalizeOperator(op) {
  const raw = String(op || '').trim().toUpperCase();
  return OPERATOR_ALIASES[raw] || raw;
}

function normalizeType(t) {
  return String(t || '').trim().toLowerCase();
}

function validateCondition(cond, idx, fieldTypeMap, errors) {
  if (!cond || typeof cond !== 'object' || Array.isArray(cond)) {
    errors.push(`Condition #${idx + 1} must be an object.`);
    return null;
  }
  const field = String(cond.field || cond.targetField || '').trim();
  if (!field) {
    errors.push(`Condition #${idx + 1} is missing a target field.`);
  }
  const op = normalizeOperator(cond.operator);
  if (!op || !RULE_OPERATORS.includes(op)) {
    errors.push(`Condition #${idx + 1} uses unsupported operator "${cond.operator || ''}".`);
    return null;
  }

  const fType = normalizeType(cond.fieldType || fieldTypeMap.get(field.toLowerCase()) || '');
  if (fType) {
    if (NUMERIC_OR_DATE_OPS.has(op) && (BOOLEAN_TYPES.has(fType) || STRING_TYPES.has(fType))) {
      errors.push(`Operator "${op}" is incompatible with field "${field}" of type "${fType}".`);
    }
    if (STRING_ONLY_OPS.has(op) && (BOOLEAN_TYPES.has(fType) || NUMERIC_TYPES.has(fType) || DATE_TYPES.has(fType))) {
      errors.push(`Operator "${op}" is only compatible with text/string fields, not "${fType}".`);
    }
  }

  if (LIST_OPS.has(op)) {
    const vals = Array.isArray(cond.values) ? cond.values : (Array.isArray(cond.value) ? cond.value : null);
    if (!vals || vals.length === 0) {
      errors.push(`Operator "${op}" on "${field || 'field'}" requires a non-empty list of comparison values.`);
    }
  } else if (VALUE_OPS.has(op)) {
    const val = cond.value !== undefined ? cond.value : cond.threshold;
    if (val === undefined || val === null || String(val).trim() === '') {
      errors.push(`Operator "${op}" on "${field || 'field'}" requires a comparison value.`);
    } else if (NUMERIC_OR_DATE_OPS.has(op) && fType && NUMERIC_TYPES.has(fType) && Number.isNaN(Number(val))) {
      errors.push(`Operator "${op}" on numeric field "${field}" requires a numeric comparison value.`);
    }
  } else if (op === 'MAX_VALUE') {
    const threshold = cond.threshold !== undefined ? cond.threshold : cond.value;
    if (threshold === undefined || threshold === null || Number.isNaN(Number(threshold))) {
      errors.push(`Operator "MAX_VALUE" on "${field || 'field'}" requires a numeric threshold.`);
    }
  }

  return {
    field,
    ...(fType ? { fieldType: cond.fieldType || fType } : {}),
    operator: op,
    ...(cond.value !== undefined ? { value: cond.value } : {}),
    ...(cond.threshold !== undefined ? { threshold: cond.threshold } : {}),
    ...(Array.isArray(cond.values) ? { values: cond.values } : {})
  };
}

/**
 * Validates a business rule specification against contract, type compatibility,
 * logical grouping, requirement references, and execution boundaries.
 */
export function validateBusinessRule(ruleSpec, { requirements = [], entityFields = [] } = {}) {
  const errors = [];
  const warnings = [];

  if (!ruleSpec || typeof ruleSpec !== 'object' || Array.isArray(ruleSpec)) {
    return {
      valid: false,
      definitionValid: false,
      configurationValid: false,
      executable: false,
      errors: ['ruleSpec must be a non-null object.'],
      warnings: [],
      normalizedRuleSpec: null
    };
  }

  const ruleCategory = String(ruleSpec.ruleCategory || ruleSpec.ruleType || 'FIELD_VALIDATION').trim().toUpperCase();
  if (!RULE_CATEGORIES.includes(ruleCategory)) {
    errors.push(`Unsupported ruleCategory/ruleType "${ruleCategory}".`);
  }

  const logic = ruleSpec.logic !== undefined ? String(ruleSpec.logic).trim().toUpperCase() : 'AND';
  if (!['AND', 'OR'].includes(logic)) {
    errors.push(`Logical grouping "logic" must be AND or OR, got "${ruleSpec.logic}".`);
  }

  const severity = ruleSpec.severity !== undefined ? String(ruleSpec.severity).trim().toUpperCase() : 'ERROR';
  if (!RULE_SEVERITIES.includes(severity)) {
    errors.push(`Severity must be one of ${RULE_SEVERITIES.join(', ')}.`);
  }

  const outcome = ruleSpec.outcome !== undefined
    ? String(ruleSpec.outcome).trim().toUpperCase()
    : (ruleCategory === 'WORKFLOW_ACTION' ? 'TRIGGER_ACTION' : ruleCategory === 'DERIVATION_DETERMINATION' ? 'DERIVE' : severity === 'WARNING' ? 'WARN' : 'BLOCK_SAVE');
  if (!RULE_OUTCOMES.includes(outcome)) {
    errors.push(`Validation outcome must be one of ${RULE_OUTCOMES.join(', ')}.`);
  }

  const fieldTypeMap = new Map();
  for (const ef of Array.isArray(entityFields) ? entityFields : []) {
    if (ef && ef.name && ef.type) fieldTypeMap.set(String(ef.name).toLowerCase(), String(ef.type));
  }

  let normalizedConditions = [];
  if (ruleSpec.conditions !== undefined) {
    if (!Array.isArray(ruleSpec.conditions) || ruleSpec.conditions.length === 0) {
      errors.push('When "conditions" is provided, it must be a non-empty array.');
    } else {
      normalizedConditions = ruleSpec.conditions
        .map((c, i) => validateCondition(c, i, fieldTypeMap, errors))
        .filter(Boolean);
    }
  } else if (ruleCategory === 'FIELD_VALIDATION' || ruleCategory === 'BUSINESS_RULE' || ruleSpec.operator) {
    const single = validateCondition({
      field: ruleSpec.targetField || ruleSpec.field,
      fieldType: ruleSpec.fieldType,
      operator: ruleSpec.operator,
      value: ruleSpec.value,
      threshold: ruleSpec.threshold,
      values: ruleSpec.values
    }, 0, fieldTypeMap, errors);
    if (single) normalizedConditions = [single];
  } else if (ruleCategory === 'VALUE_HELP_BINDING') {
    if (!String(ruleSpec.targetField || '').trim()) errors.push('VALUE_HELP_BINDING requires a targetField.');
    if (!String(ruleSpec.valueHelpEntity || '').trim()) errors.push('VALUE_HELP_BINDING requires a valueHelpEntity.');
  } else if (ruleCategory === 'WORKFLOW_ACTION' || ruleCategory === 'DERIVATION_DETERMINATION') {
    if (!String(ruleSpec.targetField || '').trim()) errors.push(`${ruleCategory} requires a targetField.`);
    if (!String(ruleSpec.targetValue || '').trim()) errors.push(`${ruleCategory} requires a targetValue.`);
  }

  const definitionValid = errors.length === 0;

  // Configuration validation (requirement reference & entity field checks)
  const configErrors = [];
  const reqId = ruleSpec.requirementId ? String(ruleSpec.requirementId).trim() : null;
  if (reqId && Array.isArray(requirements) && requirements.length > 0) {
    const linked = requirements.find((r) => r.requirementId === reqId);
    if (!linked) {
      configErrors.push(`Referenced requirement "${reqId}" does not exist in this project.`);
    } else if (linked.isSuperseded || linked.status === 'REJECTED') {
      configErrors.push(`Referenced requirement "${reqId}" is ${linked.isSuperseded ? 'superseded' : 'REJECTED'} and cannot anchor an active rule.`);
    }
  }

  if (fieldTypeMap.size > 0) {
    for (const c of normalizedConditions) {
      if (c.field && !fieldTypeMap.has(c.field.toLowerCase())) {
        warnings.push(`Target field "${c.field}" is not yet defined on the project entity.`);
      }
    }
  }

  const allErrors = [...errors, ...configErrors];
  const configurationValid = configErrors.length === 0;

  // Execution boundary: only deterministic single-condition or legacy rules map to ABAP/CAP codegen today.
  const deterministicOps = new Set(['MANDATORY', 'POSITIVE', 'MAX_VALUE', 'EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'GREATER_THAN_OR_EQUAL', 'LESS_THAN_OR_EQUAL', 'IS_EMPTY', 'IS_NOT_EMPTY']);
  const executable = definitionValid && (
    ['WORKFLOW_ACTION', 'VALUE_HELP_BINDING', 'DERIVATION_DETERMINATION'].includes(ruleCategory) ||
    (ruleCategory === 'FIELD_VALIDATION' && normalizedConditions.length === 1 && deterministicOps.has(normalizedConditions[0].operator))
  );
  if (definitionValid && !executable) {
    warnings.push('Rule definition is valid for specification and governance, but multi-condition or list/substring operators are not auto-compiled into ABAP/CAP handlers yet.');
  }

  const active = ruleSpec.active === undefined ? true : Boolean(ruleSpec.active);
  const normalizedRuleSpec = {
    ...ruleSpec,
    ruleType: ruleSpec.ruleType || ruleCategory,
    ruleCategory,
    logic,
    severity,
    outcome,
    active,
    ...(normalizedConditions.length ? { conditions: normalizedConditions } : {}),
    ...(reqId ? { requirementId: reqId } : {})
  };

  return {
    valid: allErrors.length === 0,
    definitionValid,
    configurationValid,
    executable,
    errors: allErrors,
    warnings,
    normalizedRuleSpec
  };
}
