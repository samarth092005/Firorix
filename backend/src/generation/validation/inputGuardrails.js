/**
 * Central Input Parameter Guardrails for Custom Z* Generation
 * Ensures arbitrary customer text, field names, types, actions, and UI bounds
 * never break ABAP CDS/RAP generation or Fiori OData V4 rendering.
 */

const ABAP_SQL_RESERVED = new Set([
  'SELECT', 'TABLE', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'INSERT',
  'UPDATE', 'DELETE', 'VALUES', 'INTO', 'JOIN', 'UNION', 'HAVING'
]);

const RAP_RESERVED_ACTIONS = new Set([
  'create', 'update', 'delete', 'edit', 'activate', 'discard', 'prepare', 'resume'
]);

export function sanitizeAbapFieldName(rawName, usedSet = new Set()) {
  let clean = String(rawName || 'Field')
    .replace(/[^A-Za-z0-9_]/g, '')
    .replace(/^[^A-Za-z]+/, '');
  if (!clean) clean = 'CustomField';
  if (ABAP_SQL_RESERVED.has(clean.toUpperCase())) {
    clean = `${clean}Fld`;
  }
  clean = clean.slice(0, 30);
  let candidate = clean;
  let suffix = 2;
  while (usedSet.has(candidate.toLowerCase())) {
    const tag = `_${suffix++}`;
    candidate = `${clean.slice(0, 30 - tag.length)}${tag}`;
  }
  usedSet.add(candidate.toLowerCase());
  return candidate;
}

export function sanitizeActionName(label) {
  const clean = String(label || 'Action')
    .replace(/^(action|validation|determination)\s*:\s*/i, '')
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '');
  const base = clean ? clean[0].toUpperCase() + clean.slice(1) : 'Action';
  const candidate = `execute${base}`.slice(0, 30);
  if (RAP_RESERVED_ACTIONS.has(candidate.toLowerCase())) {
    return `custom${base}`.slice(0, 30);
  }
  return candidate;
}

export function ensureCurrencyQuantityPairs(entity) {
  if (!entity || !Array.isArray(entity.fields)) return entity;
  const fields = [...entity.fields];
  const hasCurr = fields.some((f) => f.type === 'abap.curr' || f.dataType === 'CURR');
  const hasCuky = fields.some((f) => f.type === 'abap.cuky' || f.dataType === 'CUKY');
  if (hasCurr && !hasCuky) {
    fields.push({
      fieldId: `FLD-AUTO-WAERS`,
      name: 'Currency',
      label: 'Currency',
      dataType: 'abap.cuky',
      type: 'abap.cuky',
      length: 5,
      isKey: false
    });
  }
  const hasQuan = fields.some((f) => f.type === 'abap.quan' || f.dataType === 'QUAN');
  const hasUnit = fields.some((f) => f.type === 'abap.unit' || f.dataType === 'UNIT');
  if (hasQuan && !hasUnit) {
    fields.push({
      fieldId: `FLD-AUTO-MEINS`,
      name: 'UnitOfMeasure',
      label: 'Unit',
      dataType: 'abap.unit',
      type: 'abap.unit',
      length: 3,
      isKey: false
    });
  }
  return { ...entity, fields };
}

export function sanitizeCustomDataModel(dataModelSpec) {
  if (!dataModelSpec || !Array.isArray(dataModelSpec.entities)) return dataModelSpec;
  const entities = dataModelSpec.entities.map((ent, idx) => {
    let name = String(ent.name || `Z_I_Custom${idx + 1}`).replace(/[^A-Za-z0-9_]/g, '');
    if (!/^[ZY]|^I_|^C_/i.test(name)) {
      name = `Z_I_${name}`.slice(0, 30);
    }
    const used = new Set();
    let fields = (ent.fields || []).map((f) => ({
      ...f,
      name: sanitizeAbapFieldName(f.name || f.label, used)
    }));
    if (fields.length === 0) {
      fields = [
        { fieldId: 'FLD-AUTO-UUID', name: 'DocumentUUID', label: 'Document ID', dataType: 'sysuuid_x16', type: 'sysuuid_x16', isKey: true },
        { fieldId: 'FLD-AUTO-STATUS', name: 'OverallStatus', label: 'Status', dataType: 'abap.char', type: 'abap.char', length: 20, isKey: false }
      ];
    }
    return ensureCurrencyQuantityPairs({ ...ent, name, fields });
  });
  return { ...dataModelSpec, entities };
}
