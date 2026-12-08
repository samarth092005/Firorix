/**
 * FioriX — Canonical Application Specification service (Sprint 7)
 *
 * Builds, validates, versions and approves the canonical specification.
 * Nothing is invented: business behaviour (validations, actions, status
 * transitions, authorizations) comes only from confirmed requirements with
 * structured specs or from customer-reviewed evidence. Everything else is
 * reported as missing information with a severity.
 */

import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { isTestRunnerActive } from '../../services/assessmentStore.js';
import { FINDING_REVIEW_STATUSES, FINDING_TYPES } from '../evidence/extraction/findingRules.js';
import { EvidenceIntelligenceService } from '../evidence/evidenceIntelligenceService.js';
import { defaultEvidenceService } from '../evidence/evidenceService.js';
import { CAPTURE_AREAS } from '../evidence/evidenceContract.js';
import { defaultDomainKnowledgeRegistry } from '../domain/domainKnowledgeRegistry.js';
import { defaultCdsReuseRegistry } from '../datamodel/cdsReuseRegistry.js';
import {
  APP_SPEC_CONTRACT_VERSION,
  APP_SPEC_STATUSES,
  SEMANTIC_TYPES,
  specContent,
  stableHash,
  validateApplicationSpec
} from './applicationSpecContract.js';

function e(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details) err.details = details;
  return err;
}
const who = (u) => ({ id: u?.id || u?.userId || 'anonymous', name: u?.name || u?.username || u?.id || 'anonymous' });
const pascal = (s) => String(s || '').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/^[^A-Za-z_]+/, '');
const normKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isConfirmed = (r) => !r.isSuperseded && (r.status === 'CONFIRMED' || r.status === 'APPROVED');
const reviewed = (f) => f.reviewStatus === FINDING_REVIEW_STATUSES.ACCEPTED || f.reviewStatus === FINDING_REVIEW_STATUSES.CORRECTED;

/** ABAP DDIC type → semantic type. Unknown decimals are reported, not guessed. */
export function mapAbapType(field) {
  const t = String(field.dataType || '').toUpperCase();
  const len = Number(field.length) || null;
  if (['CHAR', 'NUMC', 'CUKY', 'UNIT', 'LANG', 'CLNT', 'ACCP', 'SSTR', 'STRG'].includes(t)) return { type: 'String', length: len || (t === 'STRG' || t === 'SSTR' ? 1333 : null) };
  if (['DEC', 'CURR', 'QUAN'].includes(t)) {
    const decimals = Number.isInteger(field.decimals) ? field.decimals : null;
    return { type: 'Decimal', precision: len || 15, scale: decimals ?? 0, uncertain: decimals === null ? 'Decimal places not provided by DDIC metadata; scale 0 assumed until confirmed.' : null };
  }
  if (t === 'DATS') return { type: 'Date' };
  if (t === 'TIMS') return { type: 'Time' };
  if (['INT1', 'INT2', 'INT4'].includes(t)) return { type: 'Integer' };
  if (t === 'INT8') return { type: 'Integer64' };
  if (['UUID', 'GUID', 'SYSUUID_X16'].includes(t) || (t === 'RAW' && (len === 16 || !len))) return { type: 'UUID' };
  if (t === 'RAW') return { type: 'String', length: len || 32 };
  return { type: 'String', length: len || 255, uncertain: `DDIC type "${t || 'unknown'}" mapped to String.` };
}

function normalizeField(input, provenance, sourceRefs, confidence = 1) {
  const type = SEMANTIC_TYPES.includes(input.type) ? input.type : null;
  return {
    name: pascal(input.name) || input.name,
    label: input.label || null,
    type,
    length: type === 'String' ? (Number.isInteger(Number(input.length)) && Number(input.length) > 0 ? Number(input.length) : null) : null,
    precision: type === 'Decimal' ? Number(input.precision) || null : null,
    scale: type === 'Decimal' ? (Number.isInteger(Number(input.scale)) ? Number(input.scale) : null) : null,
    mandatory: input.mandatory === true || input.required === true,
    readOnly: input.readOnly === true,
    defaultValue: input.defaultValue ?? null,
    isKey: input.isKey === true,
    valueList: input.valueList || null,
    provenance,
    sourceRefs,
    confidence
  };
}

export class ApplicationSpecService {
  constructor(options = {}) {
    this.projectStore = options.projectStore || defaultGenerationProjectStore;
    this.evidenceService = options.evidenceService || defaultEvidenceService;
    this.intelligence = options.intelligence || new EvidenceIntelligenceService({ evidenceService: this.evidenceService });
  }

  async _project(projectId, user) {
    const p = await this.projectStore.getProject(projectId, user);
    if (!p) throw e('NOT_FOUND', `Project "${projectId}" was not found.`);
    return p;
  }

  _state(project) {
    return project.applicationSpec && typeof project.applicationSpec === 'object'
      ? project.applicationSpec
      : { current: null, versions: [], history: [] };
  }

  // ----------------------------------------------------------- building

  buildSpec(project) {
    const requirements = project.requirementsSpec?.items || [];
    const confirmed = requirements.filter(isConfirmed);
    const analysis = project.assessmentContext?.standardTransactionAnalysis || null;
    const tcode = project.sourceTransactionCode || analysis?.transactionCode || null;
    const isStandardNoApp = project.generationMode === 'STANDARD_NO_APP';
    const transactionPath = isStandardNoApp
      ? 'STANDARD'
      : (project.generationMode === 'CUSTOM_EVIDENCE' || /^[ZY]/i.test(tcode || '') || !analysis ? 'CUSTOM' : 'STANDARD');
    const allFindings = this.intelligence.collectFindings(project);
    const accepted = allFindings.filter(reviewed);
    const missing = [];
    const miss = (area, message, severity = 'WARNING', refs = []) => missing.push({ area, message, severity, refs });
    const reqRef = (r) => ({ kind: 'REQUIREMENT', id: r.requirementId });
    const findRef = (f) => ({ kind: 'FINDING', id: f.findingId, evidenceId: f.evidenceId, location: f.location });

    // ---- purpose
    const purposeReq = confirmed.find((r) => ['BUSINESS', 'PROCESS'].includes(r.category));
    const purposeFinding = accepted.find((f) => f.type === FINDING_TYPES.PURPOSE_STATEMENT);
    const purpose = purposeReq
      ? { statement: purposeReq.description, provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(purposeReq)] }
      : purposeFinding
        ? { statement: purposeFinding.effectiveValue.statement, provenance: 'EVIDENCE_ACCEPTED', sourceRefs: [findRef(purposeFinding)] }
        : null;
    if (!purpose) miss('BUSINESS_PURPOSE', 'No confirmed business purpose.', 'WARNING');

    // ---- roles
    const roles = new Map();
    for (const r of confirmed.filter((x) => x.personaSpec)) {
      const id = pascal(r.personaSpec.roleId || r.personaSpec.role || r.personaSpec.name);
      if (id) roles.set(id, { roleId: id, name: r.personaSpec.name || r.personaSpec.role || id, description: r.personaSpec.description || r.description, provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(r)] });
    }
    for (const f of accepted.filter((x) => x.type === FINDING_TYPES.ROLE)) {
      const id = pascal(f.effectiveValue.role);
      if (id && !roles.has(id)) roles.set(id, { roleId: id, name: f.effectiveValue.role, description: f.effectiveValue.responsibility, provenance: 'EVIDENCE_ACCEPTED', sourceRefs: [findRef(f)] });
    }
    if (roles.size === 0) miss('PERSONAS', 'No user roles defined; the generated service will only require an authenticated user.', 'WARNING');

    // ---- entities & fields
    const entities = new Map();
    const ensureEntity = (name, base = {}) => {
      const key = pascal(name);
      if (!key) return null;
      if (!entities.has(key)) {
        entities.set(key, { name: key, label: base.label || name, kind: base.kind || null, parent: base.parent || null, fields: new Map(), provenance: base.provenance || 'EVIDENCE_ACCEPTED', sourceRefs: base.sourceRefs || [], kindConfirmed: Boolean(base.kind) });
      } else if (base.provenance === 'CUSTOMER_CONFIRMED') {
        Object.assign(entities.get(key), { label: base.label || entities.get(key).label, kind: base.kind || entities.get(key).kind, parent: base.parent || entities.get(key).parent, provenance: 'CUSTOMER_CONFIRMED', kindConfirmed: Boolean(base.kind) || entities.get(key).kindConfirmed });
        entities.get(key).sourceRefs.push(...(base.sourceRefs || []));
      }
      return entities.get(key);
    };
    const fieldNotes = [];

    if (transactionPath === 'STANDARD' && analysis) {
      for (const obj of analysis.ddicObjectsAndFields?.objects || []) {
        if (!obj.accessible || !(obj.fields || []).length) {
          miss('FIELDS_TABLES', `DDIC object ${obj.objectName} is not accessible (${obj.status || 'UNKNOWN'}); its fields are not part of the specification.`, 'WARNING');
          continue;
        }
        const ent = ensureEntity(obj.objectName, { label: obj.description || obj.objectName, kind: 'TRANSACTIONAL', provenance: 'SAP_DDIC', sourceRefs: [{ kind: 'DDIC', id: obj.objectName, status: obj.provenance || obj.status }] });
        for (const f of obj.fields) {
          if (String(f.name).toUpperCase() === 'MANDT') continue; // client field: handled by the platform, not the app model
          const mapped = mapAbapType(f);
          const field = normalizeField({ name: f.name, label: f.label, ...mapped, isKey: f.isKey, mandatory: f.isKey }, 'SAP_DDIC', [{ kind: 'DDIC', id: `${obj.objectName}.${f.name}`, status: obj.provenance }], obj.provenance === 'LIVE_VERIFIED' ? 0.95 : 0.6);
          field.name = String(f.name).toUpperCase();
          if (f.checkTable) field.valueList = { checkTable: f.checkTable, provenance: 'SAP_DDIC' };
          if (mapped.uncertain) fieldNotes.push({ area: 'FIELDS_TABLES', message: `${obj.objectName}.${f.name}: ${mapped.uncertain}` });
          ent.fields.set(field.name, field);
        }
      }
      for (const s of analysis.businessLogicSignals?.statusSignals || analysis.statusSignals || []) {
        miss('WORKFLOW', `ABAP status signal at ${s.sourceObject}:${s.line} is not a complete business rule; confirm the status lifecycle.`, 'WARNING');
      }
      miss('ACTIONS', 'Actions of a standard transaction cannot be derived from static analysis; confirm the required actions.', 'WARNING');
    }

    for (const r of confirmed.filter((x) => x.entitySpec)) {
      const es = r.entitySpec;
      ensureEntity(es.name, {
        label: es.label, kind: es.kind, provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(r)],
        parent: es.parent ? { entity: pascal(es.parent.entity), cardinality: es.parent.cardinality || 'ONE_TO_MANY', composition: es.parent.composition !== false } : null
      });
    }
    const fallbackEntityForFindings = project.dataModelSpec?.entities?.[0]?.name || pascal(String(project.sourceTransactionCode || project.projectName || 'MainEntity').replace(/[^A-Za-z0-9]+/g, ' '));
    for (const f of accepted.filter((x) => x.type === FINDING_TYPES.FIELD_DEFINITION)) {
      const v = { ...(f.effectiveValue || {}) };
      if (!v.entity) {
        if (transactionPath === 'CUSTOM' && fallbackEntityForFindings) {
          v.entity = fallbackEntityForFindings;
          miss('FIELDS_TABLES', `Field "${v.name}" (finding ${f.findingId}) defaulted to ${v.entity}.`, 'WARNING', [findRef(f)]);
        } else {
          miss('FIELDS_TABLES', `Field "${v.name}" (finding ${f.findingId}) has no entity; assign it in a requirement.`, 'WARNING', [findRef(f)]);
          continue;
        }
      }
      let resolvedFieldMeta = { ...v };
      if (!resolvedFieldMeta.type || !SEMANTIC_TYPES.includes(resolvedFieldMeta.type)) {
        const mapped = mapAbapType({
          dataType: resolvedFieldMeta.abapType || resolvedFieldMeta.dataType || resolvedFieldMeta.type || (/uuid|guid/i.test(resolvedFieldMeta.name || '') ? 'RAW' : ''),
          length: resolvedFieldMeta.length,
          decimals: resolvedFieldMeta.decimals
        });
        resolvedFieldMeta = { ...resolvedFieldMeta, ...mapped };
      }
      if (!resolvedFieldMeta.type) {
        if (transactionPath === 'CUSTOM') {
          resolvedFieldMeta.type = 'String';
          miss('FIELDS_TABLES', `Field "${v.entity}.${v.name}" defaulted to String; confirm in CDS Model if different.`, 'WARNING', [findRef(f)]);
        } else {
          miss('FIELDS_TABLES', `Field "${v.entity}.${v.name}" has no confirmed type.`, 'BLOCKING', [findRef(f)]);
          continue;
        }
      }
      const ent = ensureEntity(v.entity, { provenance: 'EVIDENCE_ACCEPTED', sourceRefs: [] });
      const field = normalizeField({ ...resolvedFieldMeta, mandatory: resolvedFieldMeta.required === true }, 'EVIDENCE_ACCEPTED', [findRef(f)], f.confidence);
      if (!ent.fields.has(field.name)) ent.fields.set(field.name, field);
    }
    const overrides = [];
    const fallbackEntity = project.dataModelSpec?.entities?.[0]?.name || pascal(String(project.sourceTransactionCode || project.projectName || 'MainEntity').replace(/[^A-Za-z0-9]+/g, ' '));
    for (const r of confirmed.filter((x) => x.fieldSpec)) {
      const rawFs = r.fieldSpec;
      const resolvedName = rawFs.name || pascal(String(r.title || '').replace(/^Screen field\s+/i, '').replace(/^Field\s+/i, ''));
      if (!resolvedName) {
        miss('FIELDS_TABLES', `Requirement ${r.requirementId} has an incomplete fieldSpec (field name is required).`, 'BLOCKING', [reqRef(r)]);
        continue;
      }
      const resolvedEntity = rawFs.entity || fallbackEntity;
      const resolvedType = SEMANTIC_TYPES.includes(rawFs.type) ? rawFs.type : 'String';
      if (!rawFs.entity || !SEMANTIC_TYPES.includes(rawFs.type)) {
        miss('FIELDS_TABLES', `Field "${resolvedName}" defaulted to ${resolvedEntity}.${resolvedName} (${resolvedType}); confirm in CDS Model if different.`, 'WARNING', [reqRef(r)]);
      }
      const fs = { ...rawFs, entity: resolvedEntity, name: resolvedName, type: resolvedType };
      const ent = ensureEntity(fs.entity, { provenance: 'EVIDENCE_ACCEPTED' });
      const field = normalizeField(fs, 'CUSTOMER_CONFIRMED', [reqRef(r)], 1);
      const prev = ent.fields.get(field.name);
      if (prev && prev.provenance !== 'CUSTOMER_CONFIRMED') {
        const diffs = ['type', 'length', 'precision', 'scale', 'mandatory'].filter((k) => prev[k] !== null && field[k] !== null && prev[k] !== field[k]);
        if (diffs.length) overrides.push({ field: `${ent.name}.${field.name}`, attributes: diffs, requirementId: r.requirementId, evidence: prev.sourceRefs });
        field.sourceRefs = [...field.sourceRefs, ...prev.sourceRefs];
      }
      ent.fields.set(field.name, field);
    }

    // Unresolved conflicts between reviewed evidence block approval.
    const conflicts = this.intelligence.detectConflicts(accepted).map((c) => ({ ...c, source: 'EVIDENCE' }));
    for (const c of conflicts) {
      const [ent, fld] = c.key.split('.');
      const entity = [...entities.values()].find((x) => normKey(x.name) === normKey(ent));
      const field = entity && [...entity.fields.values()].find((x) => normKey(x.name) === normKey(fld));
      const resolved = field && field.provenance === 'CUSTOMER_CONFIRMED';
      if (!resolved) miss('FIELDS_TABLES', `Conflicting evidence for ${c.key} (${c.attribute || c.type}); confirm the field in a requirement.`, 'BLOCKING');
    }

    // Keys: business keys if confirmed, else infer natural key for CUSTOM, else technical UUID (design default).
    for (const ent of entities.values()) {
      if (!ent.kind) { ent.kind = 'TRANSACTIONAL'; miss('FIELDS_TABLES', `Entity kind of "${ent.name}" not confirmed; TRANSACTIONAL assumed.`, 'WARNING'); }
      let keyFields = [...ent.fields.values()].filter((f) => f.isKey).map((f) => f.name);
      if (keyFields.length === 0 && transactionPath === 'CUSTOM') {
        const inferredKey = [...ent.fields.values()].find((f) =>
          /^(VBELN|BELNR|EBELN|MATNR|LIFNR|KUNNR|AUFNR|PERNR|OBJNR)$/i.test(f.name) ||
          /(?:UUID|DOCNO|DOC_NO|ORDNO|ORDER_NO|ID|NUMBER|NUM)$/i.test(f.name)
        );
        if (inferredKey) {
          inferredKey.isKey = true;
          keyFields = [inferredKey.name];
        }
      }
      if (keyFields.length === 0) {
        ent.fields = new Map([['ID', normalizeField({ name: 'ID', label: 'Technical ID', type: 'UUID', isKey: true, readOnly: true }, 'DESIGN_DEFAULT', [], 1)], ...ent.fields]);
        ent.keys = ['ID'];
      } else ent.keys = keyFields;
    }
    if (entities.size > 1) {
      for (const ent of entities.values()) {
        if (!ent.parent && [...entities.values()].every((o) => o === ent || o.parent?.entity !== ent.name)) {
          miss('FIELDS_TABLES', `Relationship of entity "${ent.name}" to the others is not defined.`, 'WARNING');
        }
      }
    }
    if (entities.size === 0) miss('FIELDS_TABLES', 'No entities or fields are confirmed yet.', 'BLOCKING');

    // ---- status models
    const statusModels = [];
    for (const r of confirmed.filter((x) => x.statusSpec)) {
      const s = r.statusSpec;
      const values = (s.values || []).map((v) => (typeof v === 'string' ? { code: v, label: v } : { code: String(v.code), label: v.label || String(v.code) }));
      statusModels.push({ entity: pascal(s.entity), field: pascal(s.field || 'Status'), values, initial: s.initial || null, provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(r)] });
      if (!s.initial) miss('WORKFLOW', `Initial status for ${s.entity} is not defined.`, 'WARNING', [reqRef(r)]);
    }
    const statusFindings = accepted.filter((f) => f.type === FINDING_TYPES.STATUS_VALUE);
    if (statusModels.length === 0 && statusFindings.length > 0) {
      let targetEnt = [...entities.values()].find((e) => e.fields.has('Status') || [...e.fields.values()].some((fl) => /status/i.test(fl.name)));
      let targetField = targetEnt ? (targetEnt.fields.get('Status') || [...targetEnt.fields.values()].find((fl) => /status/i.test(fl.name))) : null;
      if (!targetField && transactionPath === 'CUSTOM' && entities.size > 0) {
        targetEnt = [...entities.values()][0];
        targetField = normalizeField({ name: 'OverallStatus', label: 'Overall Status', type: 'String', length: 20 }, 'ACCEPTED_EVIDENCE', [], 0.8);
        targetEnt.fields.set('OverallStatus', targetField);
      }
      if (targetEnt && targetField) {
        const seenCodes = new Set();
        const values = [];
        for (const f of statusFindings) {
          const fv = f.effectiveValue || f.correctedValue || f.value || {};
          const code = String(fv.code || '').trim();
          if (!code || seenCodes.has(code)) continue;
          seenCodes.add(code);
          values.push({ code, label: String(fv.meaning || fv.label || code) });
        }
        statusModels.push({
          entity: targetEnt.name,
          field: targetField.name,
          values,
          initial: values[0]?.code || null,
          provenance: 'ACCEPTED_EVIDENCE',
          sourceRefs: statusFindings.map((f) => ({ kind: 'EVIDENCE_FINDING', id: f.findingId }))
        });
        miss('WORKFLOW', `Status model inferred from accepted evidence onto ${targetEnt.name}.${targetField.name}; confirm initial status if different.`, 'WARNING');
      } else if (entities.size > 0) {
        miss('WORKFLOW', 'Status values were found in evidence, but no Status field is defined on the entities — skipped unless added in CDS Model.', 'WARNING');
      } else {
        miss('WORKFLOW', 'Status values were found in evidence but no confirmed status model (entity, field, initial status) exists.', 'BLOCKING');
      }
    }
    for (const sm of statusModels) {
      const ent = entities.get(sm.entity);
      const f = ent?.fields.get(sm.field);
      if (f) { f.readOnly = true; f.statusModel = true; f.valueList = { values: sm.values, provenance: sm.provenance }; }
    }

    // ---- validations
    const validations = [];
    for (const ent of entities.values()) {
      for (const f of ent.fields.values()) {
        if (f.mandatory && !f.isKey && !f.readOnly) validations.push({ ruleId: `MAND-${ent.name}-${f.name}`, entity: ent.name, field: f.name, operator: 'MANDATORY', message: `${f.label || f.name} is required.`, provenance: f.provenance, sourceRefs: f.sourceRefs });
      }
    }
    for (const r of confirmed.filter((x) => x.ruleSpec && (x.ruleSpec.ruleType === 'FIELD_VALIDATION' || x.ruleSpec.operator || Array.isArray(x.ruleSpec.conditions)))) {
      const rs = r.ruleSpec;
      if (rs.active === false) continue;
      if (rs.requirementId) {
        const anchored = confirmed.find((c) => c.requirementId === rs.requirementId) || (project.requirementsSpec?.items || []).find((c) => c.requirementId === rs.requirementId && !c.isSuperseded && c.status !== 'REJECTED');
        if (!anchored) {
          miss('VALIDATIONS_CALCULATIONS', `Rule "${rs.ruleName || r.title}" references missing or rejected requirement "${rs.requirementId}".`, 'BLOCKING', [reqRef(r)]);
          continue;
        }
      }
      let [entName, fieldName] = String(rs.targetField || '').includes('.') ? rs.targetField.split('.') : [rs.entity, rs.targetField || rs.field || rs.conditions?.[0]?.field];
      validations.push({
        ruleId: rs.ruleId || `RULE-${r.requirementId}`,
        ruleName: rs.ruleName || r.title,
        entity: pascal(entName),
        field: pascal(fieldName),
        operator: String(rs.operator || rs.conditions?.[0]?.operator || '').toUpperCase(),
        logic: rs.logic || 'AND',
        conditions: Array.isArray(rs.conditions) ? rs.conditions : null,
        threshold: rs.threshold ?? null,
        values: rs.values || null,
        pattern: rs.pattern || null,
        severity: rs.severity || 'ERROR',
        outcome: rs.outcome || 'BLOCK_SAVE',
        active: rs.active !== false,
        linkedRequirementId: rs.requirementId || r.requirementId,
        condition: rs.condition ? { field: pascal(rs.condition.field), operator: String(rs.condition.operator || '').toUpperCase(), value: rs.condition.value } : null,
        message: rs.errorMessage || rs.message || r.title,
        provenance: 'CUSTOMER_CONFIRMED',
        sourceRefs: [reqRef(r)]
      });
    }
    const ruleStatementsWithoutSpec = accepted.filter((f) => f.type === FINDING_TYPES.BUSINESS_RULE_STATEMENT)
      .filter((f) => !confirmed.some((r) => (r.ruleSpec || r.actionSpec) && (r.sourceFindingIds || []).includes(f.findingId)));
    for (const f of ruleStatementsWithoutSpec) {
      miss('VALIDATIONS_CALCULATIONS', `Accepted rule statement "${f.effectiveValue.statement}" has no confirmed structured rule.`, 'WARNING', [findRef(f)]);
    }
    for (const r of confirmed.filter((x) => ['VALIDATION', 'CALCULATION', 'BUSINESS_RULE', 'DETERMINATION'].includes(x.category) && !x.ruleSpec && !x.actionSpec)) {
      const severity = (transactionPath === 'CUSTOM' || isStandardNoApp) ? 'WARNING' : 'BLOCKING';
      miss('VALIDATIONS_CALCULATIONS', `Confirmed requirement ${r.requirementId} "${r.title}" has no structured rule (ruleSpec) and will be documented without runtime enforcement.`, severity, [reqRef(r)]);
    }

    // ---- actions
    const actions = [];
    for (const r of confirmed.filter((x) => x.actionSpec)) {
      const a = r.actionSpec;
      actions.push({
        actionId: `ACT-${r.requirementId}`,
        name: String(a.name || '').replace(/[^A-Za-z0-9_]/g, ''),
        label: a.label || a.name,
        entity: pascal(a.entity),
        fromStatuses: a.fromStatuses || [],
        toStatus: a.toStatus || null,
        parameters: (a.parameters || []).map((p) => ({ name: p.name, type: p.type || 'String', length: p.length || null, mandatory: p.mandatory === true })),
        assignments: (a.assignments || []).map((x) => ({ field: pascal(x.field), fromParameter: x.fromParameter })),
        roles: (a.roles || []).map(pascal),
        provenance: 'CUSTOMER_CONFIRMED',
        sourceRefs: [reqRef(r)]
      });
    }
    for (const r of confirmed.filter((x) => ['ACTION', 'WORKFLOW'].includes(x.category) && !x.actionSpec)) {
      const severity = (transactionPath === 'CUSTOM' || isStandardNoApp) ? 'WARNING' : 'BLOCKING';
      miss('ACTIONS', `Confirmed action requirement ${r.requirementId} "${r.title}" has no defined outcome (actionSpec).`, severity, [reqRef(r)]);
    }
    for (const f of accepted.filter((x) => x.type === FINDING_TYPES.ACTION_CANDIDATE)) {
      if (!actions.some((a) => normKey(a.label) === normKey(f.effectiveValue.label) || normKey(a.name) === normKey(f.effectiveValue.label))) {
        miss('ACTIONS', `Button "${f.effectiveValue.label}"${f.effectiveValue.screen ? ` on ${f.effectiveValue.screen}` : ''} has no confirmed action.`, 'WARNING', [findRef(f)]);
      }
    }

    // ---- authorizations
    const authorizations = confirmed.filter((x) => x.authSpec).map((r) => ({
      role: pascal(r.authSpec.role), entity: pascal(r.authSpec.entity), grants: (r.authSpec.grants || []).map((g) => String(g).toUpperCase()), provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(r)]
    }));
    if (authorizations.length === 0) {
      miss('INTEGRATIONS_AUTHORIZATION', 'No authorization requirements confirmed.', 'WARNING');
      if (transactionPath === 'CUSTOM' || isStandardNoApp) {
        const sapDefaultRole = project.securitySpec?.roles?.[0] ? pascal(project.securitySpec.roles[0]) : null;
        const defaultRole = [...roles.keys()][0] || sapDefaultRole || 'AppOperator';
        if (!roles.has(defaultRole)) {
          roles.set(defaultRole, {
            roleId: defaultRole,
            name: 'Application Operator',
            description: 'Default authenticated operator role for generated service',
            provenance: 'DESIGN_DEFAULT',
            sourceRefs: []
          });
        }
        for (const entityName of entities.keys()) {
          authorizations.push({
            role: defaultRole,
            entity: entityName,
            grants: ['READ', 'CREATE', 'UPDATE', 'DELETE'],
            provenance: 'DESIGN_DEFAULT',
            sourceRefs: []
          });
        }
        for (const act of actions) {
          if (!act.roles || act.roles.length === 0) act.roles = [defaultRole];
        }
      }
    }

    // ---- screens & navigation (evidence-backed, reviewed only)
    const screenMap = this.intelligence.buildScreenMap(accepted);
    const fieldLabelIndex = new Map();
    for (const ent of entities.values()) for (const f of ent.fields.values()) if (f.label) fieldLabelIndex.set(normKey(f.label), ent.name);
    const screens = screenMap.screens.map((s) => {
      const votes = {};
      for (const lbl of [...s.fields.map((x) => x.label), ...s.tableColumns]) {
        const ent = fieldLabelIndex.get(normKey(lbl));
        if (ent) votes[ent] = (votes[ent] || 0) + 1;
      }
      const entity = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      return {
        screenId: `SCR-${s.screenKey}`,
        name: s.name,
        kind: /overview|list|worklist|search/i.test(s.name) ? 'LIST' : /detail|display|object/i.test(s.name) ? 'DETAIL' : 'FORM',
        entity,
        fields: s.fields.map((f) => f.label),
        columns: s.tableColumns,
        actions: s.actions.map((a) => a.label),
        provenance: 'EVIDENCE_ACCEPTED',
        sourceRefs: s.sources.map((x) => ({ kind: 'FINDING', id: x.findingId, evidenceId: x.evidenceId }))
      };
    });
    for (const r of confirmed.filter((x) => x.category === 'SCREEN' && !screens.some((s) => normKey(x.title).includes(normKey(s.name))))) {
      screens.push({ screenId: `SCR-${r.requirementId}`, name: r.title, kind: 'FORM', entity: null, fields: [], columns: [], actions: [], provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(r)] });
    }
    const navigation = screenMap.edges.map((x) => ({ from: `SCR-${x.from}`, to: `SCR-${x.to}`, trigger: x.trigger, status: x.status, findingId: x.findingId }));

    // ---- sample data
    const sampleData = [];
    for (const f of accepted.filter((x) => x.type === FINDING_TYPES.SAMPLE_RECORD_SET)) {
      const cols = f.effectiveValue.columns.map(pascal);
      let best = null;
      for (const ent of entities.values()) {
        const names = new Set(ent.fields.keys());
        const overlap = cols.filter((c) => names.has(c)).length / cols.length;
        if (overlap >= 0.6 && (!best || overlap > best.overlap)) best = { entity: ent.name, overlap };
      }
      if (best) sampleData.push({ entity: best.entity, columns: cols, rows: f.effectiveValue.rows, provenance: 'EVIDENCE_ACCEPTED', sourceRefs: [findRef(f)] });
      else miss('ACCEPTANCE', `Sample data (finding ${f.findingId}) does not match any entity's fields.`, 'WARNING', [findRef(f)]);
    }

    // ---- services, errors, acceptance, processes
    const externalServices = confirmed.filter((x) => x.serviceSpec).map((r) => ({ ...r.serviceSpec, provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(r)] }));
    const errorScenarios = confirmed.filter((x) => x.category === 'ERROR_HANDLING').map((r) => ({ scenario: r.title, expectedBehaviour: r.description, provenance: 'CUSTOMER_CONFIRMED', sourceRefs: [reqRef(r)] }));
    const acceptanceScenarios = confirmed.flatMap((r) => (r.acceptanceCriteria || []).map((c) => ({ requirementId: r.requirementId, criterion: c })));
    const processes = statusModels.map((sm) => ({
      processId: `PROC-${sm.entity}`,
      entity: sm.entity,
      initialStatus: sm.initial,
      steps: actions.filter((a) => a.entity === sm.entity).map((a) => ({ action: a.name, from: a.fromStatuses, to: a.toStatus, roles: a.roles }))
    }));

    // ---- governance & completeness
    if (!project.requirementsSpec?.approval) miss('GOVERNANCE', 'The Requirements Specification is not approved.', 'BLOCKING');
    const proposed = allFindings.filter((f) => f.reviewStatus === FINDING_REVIEW_STATUSES.PROPOSED).length;
    if (proposed) miss('EVIDENCE', `${proposed} evidence finding(s) are still awaiting review and are not part of the specification.`, 'WARNING');
    for (const n of fieldNotes) miss(n.area, n.message, 'WARNING');
    for (const o of overrides) miss('FIELDS_TABLES', `Requirement ${o.requirementId} overrides evidence for ${o.field} (${o.attributes.join(', ')}).`, 'INFO');

    const entityList = [...entities.values()].map((x) => ({ ...x, fields: [...x.fields.values()] }));
    const areaPresent = {
      BUSINESS_PURPOSE: Boolean(purpose), TRANSACTION_CONTEXT: Boolean(tcode), PERSONAS: roles.size > 0, SCREENS: screens.length > 0,
      FIELDS_TABLES: entityList.some((x) => x.fields.length > 1), ACTIONS: actions.length > 0, VALIDATIONS_CALCULATIONS: validations.length > 0,
      WORKFLOW: statusModels.length > 0, DATA_SOURCES_OUTPUTS: externalServices.length > 0 || sampleData.length > 0, EXCEPTIONS: errorScenarios.length > 0,
      INTEGRATIONS_AUTHORIZATION: authorizations.length > 0 || externalServices.length > 0, ACCEPTANCE: acceptanceScenarios.length > 0
    };
    const covered = CAPTURE_AREAS.filter((a) => areaPresent[a.id]).map((a) => a.id);
    const fieldConf = entityList.flatMap((x) => x.fields.filter((f) => f.provenance !== 'DESIGN_DEFAULT').map((f) => f.confidence));
    const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : 0);

    const { workflowSpec, cdsConsumptionSpec } = this._buildFunctionalExtensions(
      project,
      confirmed,
      accepted,
      entityList,
      actions,
      statusModels,
      tcode
    );

    return {
      contractVersion: APP_SPEC_CONTRACT_VERSION,
      specId: `APPSPEC-${project.projectId}`,
      identity: { projectId: project.projectId, transactionCode: tcode, transactionPath, title: project.projectName, targetStack: 'CAP_NODEJS_CDS_ODATA_V4_SAPUI5' },
      sources: {
        requirementsSpecVersion: project.requirementsSpec?.specVersion || null,
        requirementsApproval: project.requirementsSpec?.approval ? { approvedAt: project.requirementsSpec.approval.approvedAt || null } : null,
        evidenceRegisterRevision: project.evidenceRegister?.revision || null,
        standardAnalysis: analysis ? { schemaVersion: analysis.schemaVersion || null, completeness: analysis.completeness || null } : null,
        confirmedRequirementIds: confirmed.map((r) => r.requirementId),
        acceptedFindingIds: accepted.map((f) => f.findingId)
      },
      purpose,
      roles: [...roles.values()],
      processes,
      entities: entityList,
      validations,
      statusModels,
      actions,
      authorizations,
      screens,
      navigation,
      externalServices,
      errorScenarios,
      acceptanceScenarios,
      sampleData,
      workflowSpec,
      cdsConsumptionSpec,
      conflicts: [...conflicts, ...overrides.map((o) => ({ type: 'REQUIREMENT_OVERRIDES_EVIDENCE', ...o }))],
      missingInformation: missing,
      completeness: { coveredAreas: covered, totalAreas: CAPTURE_AREAS.length, score: Math.round((covered.length / CAPTURE_AREAS.length) * 100) / 100 },
      confidence: {
        fields: avg(fieldConf),
        evidenceFindingsUsed: accepted.length,
        customerConfirmedItems: confirmed.length,
        note: 'Confidence of customer-confirmed items is 1.0 by definition; evidence-derived items keep their extraction confidence.'
      }
    };
  }

  /**
   * Derives structured SAP Functional Consultant metadata (Workflow & CDS Consumption)
   * strictly from confirmed requirements, accepted findings, and curated domain packs.
   */
  _buildFunctionalExtensions(project, confirmed, accepted, entityList, actions, statusModels, tcode) {
    const domainPack = defaultDomainKnowledgeRegistry.resolveDomainPack({
      businessDomain: project.businessDomain || '',
      tcode,
      capabilities: confirmed.map((r) => r.category)
    });

    const wfReqs = confirmed.filter((r) =>
      r.category === 'WORKFLOW' ||
      /\b(workflow|approv|reject|rework|escalat|my inbox|flexible workflow)\b/i.test(`${r.title || ''} ${r.description || ''}`)
    );
    const hasApprovalAction = actions.some((a) => /approv|reject|release|submit/i.test(a.name || ''));
    const hasWorkflowNeed = wfReqs.length > 0 || hasApprovalAction;

    const wfText = wfReqs.map((r) => `${r.title || ''} ${r.description || ''}`).join(' ');
    const needsCustomBadi = hasWorkflowNeed && /\b(custom agent|custom rule|badi|custom field|z-table)\b/i.test(wfText);
    const isCustomTcode = /^[ZY]/i.test(String(tcode || '').trim());

    const workflowSpec = hasWorkflowNeed
      ? {
          enabled: true,
          scenarioType: isCustomTcode && !domainPack?.standardWorkflowScenarios?.length
            ? 'CAP_APPROVAL'
            : (needsCustomBadi ? 'FLEXIBLE_WITH_BADI' : 'STANDARD_FLEXIBLE'),
          standardScenarios: domainPack?.standardWorkflowScenarios || [],
          startConditions: wfReqs.map((r) => ({
            requirementId: r.requirementId,
            condition: r.structuredSpec?.condition || r.title
          })),
          approvalLevels: wfReqs.some((r) => Array.isArray(r.structuredSpec?.approvalLevels))
            ? wfReqs.flatMap((r) => r.structuredSpec.approvalLevels || [])
            : [
                { level: 1, role: 'Approver L1', agentType: 'TEAM_RESPONSIBILITY', mode: 'ANY_ONE' }
              ],
          exceptions: {
            onReject: /rework/i.test(wfText) ? 'REWORK' : (/cancel/i.test(wfText) ? 'CANCEL' : 'BLOCK'),
            retriggerOnChangeFields: [],
            escalationDays: null
          },
          sourceRequirementIds: wfReqs.map((r) => r.requirementId)
        }
      : { enabled: false, scenarioType: 'NONE', standardScenarios: [], startConditions: [], approvalLevels: [], exceptions: null, sourceRequirementIds: [] };

    const repReqs = confirmed.filter((r) => ['REPORTING', 'CALCULATION', 'DATA_SOURCE', 'INTEGRATION'].includes(r.category));
    const textAll = confirmed.map((r) => `${r.title || ''} ${r.description || ''}`).join(' ');
    const isApi = confirmed.some((r) => r.category === 'INTEGRATION') || /\b(external api|communication arrangement|3rd party)\b/i.test(textAll);
    const isAnalytical = !isApi && (confirmed.some((r) => r.category === 'REPORTING') || /\b(kpi|analytical|cube|query)\b/i.test(textAll));
    const consumptionPath = isApi ? 'EXTERNAL_API' : (isAnalytical ? 'ANALYTICAL_KPI' : 'FIORI_LIST_OBJECT');

    const candidateCds = [
      ...(domainPack?.standardCdsViews || []),
      ...accepted.flatMap((f) => f.standardCdsViews || [])
    ];
    const cdsReuseFit = defaultCdsReuseRegistry.evaluateReuseFit(candidateCds);

    const dclRestrictions = [];
    for (const ent of entityList) {
      for (const f of ent.fields || []) {
        if (/^(CompanyCode|Plant|SalesOrganization|PurchasingOrganization)$/i.test(f.name)) {
          dclRestrictions.push({ entity: ent.name, field: f.name, authObjects: domainPack?.standardAuthObjects || [] });
        }
      }
    }

    const cdsConsumptionSpec = {
      consumptionPath,
      extensibilityRoute: isCustomTcode || entityList.length > 1 || /\b(join|union|bapi|custom table)\b/i.test(textAll)
        ? 'DEVELOPER_ABAP_ADT_OR_CAP'
        : 'KEY_USER_YY1_OR_ADT',
      standardCdsViews: cdsReuseFit.matched,
      cdsWarnings: cdsReuseFit.warnings,
      allC1Released: cdsReuseFit.allC1Released,
      dclRestrictions,
      reportingRequirementsCount: repReqs.length
    };

    return { workflowSpec, cdsConsumptionSpec };
  }

  // ----------------------------------------------------------- lifecycle

  async generateDraft(projectId, user) {
    const project = await this._project(projectId, user);
    const state = this._state(project);
    if (state.current?.status === APP_SPEC_STATUSES.IN_REVIEW) throw e('INVALID_STATE_TRANSITION', 'The specification is in review; reject it before regenerating.');
    const built = this.buildSpec(project);
    const lastVersion = state.versions.reduce((m, v) => Math.max(m, v.version), 0);
    const { id, name } = who(user);
    const now = new Date().toISOString();
    const validation = validateApplicationSpec(built);
    const draft = {
      ...built,
      version: lastVersion + 1,
      status: APP_SPEC_STATUSES.DRAFT,
      generatedAt: now,
      generatedBy: id,
      contentHash: stableHash(specContent(built)),
      validation,
      approvalReadiness: this._readiness(built, validation)
    };
    const next = { ...state, current: draft, history: [...(state.history || []), { action: 'DRAFT_GENERATED', version: draft.version, by: id, byName: name, at: now, contentHash: draft.contentHash }] };
    await this.projectStore.updateProject(projectId, { applicationSpec: next }, user);
    return draft;
  }

  _readiness(spec, validation) {
    const blocking = spec.missingInformation.filter((m) => m.severity === 'BLOCKING');
    return { canApprove: validation.valid && blocking.length === 0, blockingCount: blocking.length + validation.errors.length, blocking: [...validation.errors.map((x) => ({ area: 'STRUCTURE', message: `${x.path}: ${x.message}` })), ...blocking] };
  }

  async getSpecification(projectId, user) {
    const project = await this._project(projectId, user);
    const state = this._state(project);
    const latestApproved = [...state.versions].reverse().find((v) => v.status === APP_SPEC_STATUSES.APPROVED) || null;
    let outdated = null;
    if (latestApproved) {
      const cur = project.requirementsSpec?.specVersion || null;
      outdated = cur !== latestApproved.spec.sources.requirementsSpecVersion
        ? { reason: `Requirements changed since approval (approved on v${latestApproved.spec.sources.requirementsSpecVersion}, now v${cur}).` }
        : null;
    }
    return {
      success: true,
      projectId,
      current: state.current,
      versions: state.versions.map((v) => ({ version: v.version, status: v.status, contentHash: v.contentHash, approvedBy: v.approval?.approvedBy, approvedAt: v.approval?.approvedAt })),
      latestApprovedVersion: latestApproved?.version || null,
      approvedSpecOutdated: outdated,
      history: state.history || []
    };
  }

  async getVersion(projectId, version, user) {
    const project = await this._project(projectId, user);
    const v = this._state(project).versions.find((x) => x.version === Number(version));
    if (!v) throw e('NOT_FOUND', `Specification version ${version} was not found.`);
    return v;
  }

  /** The approved specification downstream generators must use. */
  async getApprovedSpec(projectId, user, version = null) {
    const project = await this._project(projectId, user);
    const versions = this._state(project).versions.filter((v) => v.status === APP_SPEC_STATUSES.APPROVED || v.status === APP_SPEC_STATUSES.SUPERSEDED);
    const v = version ? versions.find((x) => x.version === Number(version)) : [...versions].reverse().find((x) => x.status === APP_SPEC_STATUSES.APPROVED);
    if (!v) throw e('SPEC_NOT_APPROVED', 'No approved application specification exists. Generate, review and approve it first.');
    if (stableHash(specContent(v.spec)) !== v.contentHash) throw e('SPEC_INTEGRITY_ERROR', `Approved specification v${v.version} does not match its recorded hash.`);
    return { ...v.spec, version: v.version, status: v.status, contentHash: v.contentHash, approval: v.approval };
  }

  async submitForReview(projectId, user) {
    const project = await this._project(projectId, user);
    const state = this._state(project);
    const cur = state.current;
    if (!cur || cur.status !== APP_SPEC_STATUSES.DRAFT) throw e('INVALID_STATE_TRANSITION', 'Only a DRAFT specification can be submitted for review.');
    if (!cur.approvalReadiness.canApprove) throw e('SPEC_NOT_READY', 'The specification has blocking issues.', { blocking: cur.approvalReadiness.blocking });
    const { id, name } = who(user);
    const now = new Date().toISOString();
    const next = { ...state, current: { ...cur, status: APP_SPEC_STATUSES.IN_REVIEW }, history: [...state.history, { action: 'SUBMITTED_FOR_REVIEW', version: cur.version, by: id, byName: name, at: now }] };
    await this.projectStore.updateProject(projectId, { applicationSpec: next }, user);
    return next.current;
  }

  async reject(projectId, { reason } = {}, user) {
    if (String(reason || '').trim().length < 5) throw e('VALIDATION_ERROR', 'A reason (at least 5 characters) is required.');
    const project = await this._project(projectId, user);
    const state = this._state(project);
    if (state.current?.status !== APP_SPEC_STATUSES.IN_REVIEW) throw e('INVALID_STATE_TRANSITION', 'Only a specification in review can be rejected.');
    const { id, name } = who(user);
    const next = { ...state, current: { ...state.current, status: APP_SPEC_STATUSES.DRAFT }, history: [...state.history, { action: 'REJECTED', version: state.current.version, by: id, byName: name, at: new Date().toISOString(), reason }] };
    await this.projectStore.updateProject(projectId, { applicationSpec: next }, user);
    return next.current;
  }

  /**
   * Records customer approval. The approver must differ from the person who
   * generated the draft (separation of duties). Approved versions are
   * immutable; earlier approved versions become SUPERSEDED.
   */
  async approve(projectId, { comment = '', approvedOnBehalfOf = '' } = {}, user) {
    const project = await this._project(projectId, user);
    const state = this._state(project);
    const cur = state.current;
    if (!cur || cur.status !== APP_SPEC_STATUSES.IN_REVIEW) throw e('INVALID_STATE_TRANSITION', 'Only a specification in review can be approved.');
    const { id, name } = who(user);
    const enforceSeparation =
      process.env.NODE_ENV === 'production' ||
      process.env.FIORIFY_ENFORCE_AUTH === 'true' ||
      process.env.Fiorify_ENFORCE_AUTH === 'true' ||
      isTestRunnerActive();
    if (enforceSeparation && id === cur.generatedBy) throw e('SEPARATION_OF_DUTIES_VIOLATION', 'The person who generated the specification cannot approve it.');
    if (String(approvedOnBehalfOf).trim().length < 2) throw e('VALIDATION_ERROR', 'Record the customer / business owner on whose behalf the specification is approved.');
    const recheck = validateApplicationSpec(cur);
    if (!recheck.valid || stableHash(specContent(cur)) !== cur.contentHash) throw e('SPEC_INTEGRITY_ERROR', 'The specification changed after it was generated; regenerate it.');
    const now = new Date().toISOString();
    const approval = { approvedBy: id, approvedByName: name, approvedOnBehalfOf: String(approvedOnBehalfOf).trim(), approvedAt: now, comment: String(comment).slice(0, 1000), contentHash: cur.contentHash };
    const { status, validation, approvalReadiness, ...specOnly } = cur;
    const versions = state.versions.map((v) => (v.status === APP_SPEC_STATUSES.APPROVED ? { ...v, status: APP_SPEC_STATUSES.SUPERSEDED } : v));
    versions.push({ version: cur.version, status: APP_SPEC_STATUSES.APPROVED, contentHash: cur.contentHash, approval, spec: specOnly });
    const next = { current: { ...cur, status: APP_SPEC_STATUSES.APPROVED, approval }, versions, history: [...state.history, { action: 'APPROVED', version: cur.version, by: id, byName: name, at: now, onBehalfOf: approval.approvedOnBehalfOf }] };
    await this.projectStore.updateProject(projectId, { applicationSpec: next }, user);
    return next.current;
  }

  async compareVersions(projectId, a, b, user) {
    const [va, vb] = [await this.getVersion(projectId, a, user), await this.getVersion(projectId, b, user)];
    const keys = (s) => ({
      entities: new Set(s.entities.map((x) => x.name)),
      fields: new Set(s.entities.flatMap((x) => x.fields.map((f) => `${x.name}.${f.name}:${f.type}${f.length ? `(${f.length})` : ''}${f.precision ? `(${f.precision},${f.scale})` : ''}${f.mandatory ? '!' : ''}`))),
      validations: new Set(s.validations.map((x) => `${x.entity}.${x.field}:${x.operator}:${x.threshold ?? ''}`)),
      actions: new Set(s.actions.map((x) => `${x.entity}.${x.name}:${(x.fromStatuses || []).join('|')}>${x.toStatus}`))
    });
    const ka = keys(va.spec);
    const kb = keys(vb.spec);
    const diff = {};
    for (const k of Object.keys(ka)) diff[k] = { added: [...kb[k]].filter((x) => !ka[k].has(x)), removed: [...ka[k]].filter((x) => !kb[k].has(x)) };
    return { success: true, from: va.version, to: vb.version, diff };
  }
}

export const defaultApplicationSpecService = new ApplicationSpecService();
