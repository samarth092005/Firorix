/**
 * Fiorify — Data Model Service (GEN-04)
 *
 * Implements CRUD operations, relationship modeling, and validation
 * orchestration for Generation Studio CDS data models.
 */

import {
  createEntityRecord,
  createFieldRecord,
  createRelationshipRecord,
  ENTITY_TYPES,
  PERSISTENCE_STRATEGIES,
  RELATIONSHIP_TYPES,
  CARDINALITIES
} from './dataModelContract.js';
import { defaultDataModelValidator } from './dataModelValidator.js';
import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { LIFECYCLE_STATUSES } from '../contracts/generationProjectContract.js';
import { semanticArchetypeEngine } from './semanticArchetypeEngine.js';
import { defaultDomainIntelligenceEngine } from '../domain/domainIntelligenceEngine.js';
import { defaultCapCdsGenerator } from '../cap/capCdsGenerator.js';
import { defaultCapCdsValidator } from '../cap/capCdsValidator.js';
import { ArtifactRegistry } from '../artifacts/artifactRegistry.js';

/**
 * Converts a CAP-oriented domainModelSpec into canonical dataModelSpec format
 * so ABAP/RAP and Fiori Elements generators share the same entity/field model.
 */
export function domainModelToDataModelSpec(domainModelSpec) {
  if (!domainModelSpec || !Array.isArray(domainModelSpec.entities) || domainModelSpec.entities.length === 0) {
    return null;
  }

  const nameToId = new Map();
  const entities = domainModelSpec.entities.map((ent, idx) => {
    const isRoot = ent.role === 'PRIMARY' || idx === 0;
    const entityId = `ENT-SYNC-${idx + 1}`;
    nameToId.set(ent.name, entityId);
    const fields = (ent.attributes || []).map((attr, fIdx) => ({
      fieldId: `FLD-SYNC-${idx + 1}-${fIdx + 1}`,
      name: attr.name,
      label: attr.label || attr.name,
      type: attr.type || 'abap.char',
      length: attr.length,
      precision: attr.precision,
      scale: attr.scale,
      isKey: Boolean(attr.isKey),
      isMandatory: Boolean(attr.mandatory || attr.isKey),
      semanticRole: attr.semanticRole || (attr.isKey ? 'KEY' : 'GENERAL')
    }));
    if (fields.length > 0 && !fields.some((f) => f.isKey)) {
      fields.unshift({
        fieldId: `FLD-SYNC-${idx + 1}-0`,
        name: `${ent.name}UUID`,
        label: `${ent.name} UUID`,
        type: 'sysuuid_x16',
        isKey: true,
        isMandatory: true,
        semanticRole: 'KEY'
      });
    }
    return {
      entityId,
      name: ent.name,
      businessName: ent.businessName || ent.label || ent.name,
      entityType: isRoot ? ENTITY_TYPES.ROOT : ENTITY_TYPES.CHILD,
      isRoot,
      tableName: `Z${String(ent.name || 'ENT').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 15)}`,
      fields,
      provenance: ent.provenance || 'SYNCED_FROM_DOMAIN_MODEL'
    };
  });

  const relationships = (domainModelSpec.relationships || [])
    .filter((rel) => nameToId.has(rel.from) && nameToId.has(rel.to))
    .map((rel, rIdx) => ({
      relationshipId: `REL-SYNC-${rIdx + 1}`,
      name: rel.name || `_${rel.to}`,
      sourceEntityId: nameToId.get(rel.from),
      targetEntityId: nameToId.get(rel.to),
      relationshipType: rel.type === 'ASSOCIATION' ? RELATIONSHIP_TYPES.ASSOCIATION : RELATIONSHIP_TYPES.COMPOSITION,
      cardinality: rel.cardinality || '[0..*]'
    }));

  return { entities, relationships };
}

function toPascalIdentifier(raw, fallback = 'Field') {
  const cleaned = String(raw || '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `F${cleaned}` : cleaned.slice(0, 30);
}

function inferFieldMetaFromLabel(label, rawMeta = {}, mandatoryHints = '') {
  const name = toPascalIdentifier(rawMeta.name || label, 'CustomField');
  const lower = `${label} ${name}`.toLowerCase();
  const explicitType = String(rawMeta.abapType || rawMeta.type || '').toLowerCase();
  let type = 'abap.char';
  let length = Number(rawMeta.length) || 60;
  let semanticRole = 'GENERAL';

  if (explicitType.includes('int') || /(days|count|age)($|[^a-z])/.test(lower)) {
    type = 'abap.int4';
    length = 10;
    semanticRole = 'GENERAL';
  } else if (/^(plant|werks|storageloc|storagelocation|lgort|companycode|bukrs|salesorg|vkorg)$/.test(name.toLowerCase())) {
    type = 'abap.char';
    length = 4;
    semanticRole = 'GENERAL';
  } else if (/^(vendor|supplier|lifnr|customer|kunnr|purchaseorder|ebeln|po|batch|charg)$/.test(name.toLowerCase()) || /\b(vendor|supplier|purchase order|batch)\b/.test(lower)) {
    type = 'abap.char';
    length = 10;
    semanticRole = /vendor|supplier|customer/.test(lower) ? 'BUSINESS_PARTNER' : 'GENERAL';
  } else if (/^(material|matnr)$/.test(name.toLowerCase()) || /\bmaterial\b/.test(lower)) {
    type = 'abap.char';
    length = 40;
    semanticRole = 'GENERAL';
  } else if (explicitType.includes('dats') || explicitType === 'date' || /date|dob|birth|joining|returndue|duedate|validfrom|validto/.test(lower)) {
    type = 'abap.dats';
    length = 8;
    semanticRole = 'DATE';
  } else if (explicitType.includes('tims') || explicitType === 'time') {
    type = 'abap.tims';
    length = 6;
    semanticRole = 'TIME';
  } else if (explicitType.includes('cuky') || /^(currency|waers)$/.test(name.toLowerCase())) {
    type = 'abap.cuky';
    length = 5;
    semanticRole = 'CURRENCY_KEY';
  } else if (explicitType.includes('unit') || /^(uom|meins|unit|unitofmeasure)$/.test(name.toLowerCase())) {
    type = 'abap.unit';
    length = 3;
    semanticRole = 'UNIT_KEY';
  } else if (/serial|vehicle/.test(lower)) {
    type = 'abap.char';
    length = Number(rawMeta.length) || (/vehicle/.test(lower) ? 15 : 30);
    semanticRole = 'GENERAL';
  } else if (explicitType.includes('quan') || /\b(qty|quantity|weight|gross|tare|net|deduction|acceptedqty)\b|\((kg|to|ea|pcs|mt)\)/i.test(lower)) {
    type = 'abap.quan';
    length = 13;
    semanticRole = 'QUANTITY';
  } else if (explicitType.includes('int') || /\b(capacity|occupied|seats|count|passengers)\b/i.test(lower)) {
    type = 'abap.int4';
    length = 10;
  } else if (explicitType.includes('dec') || /grade|score|rate|balance|diff|limit|lower|upper|tolerance|pct|percent/.test(lower) || /%/.test(String(label || ''))) {
    type = 'abap.dec';
    length = 5;
  } else if (explicitType.includes('curr') || /amount|salary|price|valuation|value|airfare|fare|total/.test(lower)) {
    type = 'abap.curr';
    length = 15;
    semanticRole = 'AMOUNT';
  } else if (explicitType.includes('numc') || /(^|[^a-z])(id|number|year|code|no)($|[^a-z])/.test(lower)) {
    type = 'abap.numc';
    length = Number(rawMeta.length) || (/year/.test(lower) ? 4 : 10);
    semanticRole = /(id|no)$/.test(lower) ? 'BUSINESS_KEY' : 'GENERAL';
  } else if (/status/.test(lower)) {
    type = 'abap.char';
    length = 20;
    semanticRole = 'STATUS';
  } else if (/email|address|description|institute|degree|title|purpose|reason/.test(lower)) {
    type = 'abap.char';
    length = 120;
  }

  const isKey = Boolean(rawMeta.isKey);
  const isConditionalField = /closure|reason|comment|remark/.test(lower);
  const isMandatory =
    isKey ||
    Boolean(rawMeta.required || rawMeta.mandatory) ||
    (!isConditionalField && mandatoryHints.length > 0 && mandatoryHints.includes(lower.replace(/[^a-z0-9]/g, '')));

  return {
    name,
    label: String(label || name),
    type,
    length,
    isKey,
    isMandatory,
    isReadOnly: Boolean(rawMeta.readonly || rawMeta.controlType === 'display'),
    semanticRole,
    provenance: 'EVIDENCE_EXTRACTED'
  };
}

function ensureReferenceFields(fields) {
  const out = [...fields];
  const hasCurr = out.some((f) => String(f.type || '').toLowerCase() === 'abap.curr');
  if (hasCurr) {
    let cuky = out.find((f) => String(f.type || '').toLowerCase() === 'abap.cuky' || /^(currency|currencycode|waers)$/i.test(f.name || ''));
    if (!cuky) {
      cuky = {
        name: 'Currency',
        label: 'Currency',
        type: 'abap.cuky',
        length: 5,
        isKey: false,
        isMandatory: true,
        semanticRole: 'CURRENCY_KEY',
        provenance: 'INFERRED_PATTERN'
      };
      out.push(cuky);
    }
    for (const f of out) {
      if (String(f.type || '').toLowerCase() === 'abap.curr' && !f.cukyField) {
        f.cukyField = cuky.name;
      }
    }
  }
  const hasQuan = out.some((f) => String(f.type || '').toLowerCase() === 'abap.quan');
  if (hasQuan) {
    let unit = out.find((f) => String(f.type || '').toLowerCase() === 'abap.unit');
    if (!unit) {
      unit = {
        name: 'UoM',
        label: 'Unit of Measure',
        type: 'abap.unit',
        length: 3,
        isKey: false,
        isMandatory: false,
        semanticRole: 'UNIT_KEY',
        provenance: 'INFERRED_PATTERN'
      };
      out.push(unit);
    }
    for (const f of out) {
      if (String(f.type || '').toLowerCase() === 'abap.quan' && !f.unitField) {
        f.unitField = unit.name;
      }
    }
  }
  return out;
}

export function buildEvidenceModelFromRegister(evidenceRegister, cleanTcode, confirmedReqs = [], uiColumns = []) {
  const items = Array.isArray(evidenceRegister?.items) ? evidenceRegister.items : [];
  const findings = items
    .flatMap((it) => (it?.extraction?.findings || []).map((f) => ({ ...f, _screenTitle: it?.title || it?.fileName || '' })))
    .filter((f) => f && f.reviewStatus !== 'REJECTED');

  if (findings.length === 0) return null;

  const mandatoryHints = confirmedReqs
    .filter((r) => /mandatory|required/i.test(`${r.title || ''} ${r.description || ''}`))
    .map((r) => `${r.title || ''} ${r.description || ''}`.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .join(' ');

  const rootName = `Z_I_${cleanTcode}Header`;
  const rootFieldsMap = new Map();
  const childTables = [];

  for (const f of findings) {
    const v = f.correctedValue || f.value || {};
    if (f.type === 'SCREEN_FIELD' || f.type === 'FIELD_DEFINITION' || f.type === 'FIELD' || f.type === 'FORM_FIELD' || f.type === 'INPUT_FIELD') {
      const label = v.label || v.name;
      if (!label) continue;
      const meta = inferFieldMetaFromLabel(label, v, mandatoryHints);
      const key = meta.name.toUpperCase();
      if (!rootFieldsMap.has(key)) {
        rootFieldsMap.set(key, meta);
      }
    } else if (f.type === 'TABLE_COLUMNS' && Array.isArray(v.columns) && v.columns.length > 0) {
      const rawTableTitle = String(v.tableName || v.title || v.screen || f._screenTitle || '');
      const isReportTable = /\b(report|alv|list|overview|register|overdue)\b/i.test(rawTableTitle);
      if (isReportTable) {
        // ALV/report tables list header records — merge columns into Header instead of creating a bogus child entity
        for (const col of v.columns) {
          if (!col || !String(col).trim()) continue;
          const meta = inferFieldMetaFromLabel(col, {}, mandatoryHints);
          const key = meta.name.toUpperCase();
          if (!rootFieldsMap.has(key)) {
            rootFieldsMap.set(key, meta);
          }
        }
        continue;
      }
      const cleanChildSuffix = /qualif/i.test(rawTableTitle)
        ? 'Qual'
        : /vehic/i.test(rawTableTitle)
          ? 'Vehicle'
          : `Item${childTables.length > 0 ? childTables.length + 1 : ''}`;
      const childName = `Z_I_${cleanTcode}${cleanChildSuffix}`;
      const childFieldsMap = new Map();
      for (const col of v.columns) {
        if (!col || !String(col).trim()) continue;
        const meta = inferFieldMetaFromLabel(col, {}, mandatoryHints);
        const key = meta.name.toUpperCase();
        if (!childFieldsMap.has(key)) {
          childFieldsMap.set(key, meta);
        }
      }
      if (childFieldsMap.size > 0) {
        childTables.push({
          name: childName,
          label: cleanChildSuffix === 'Qual' ? 'Qualifications' : `${cleanTcode} Items`,
          fields: [...childFieldsMap.values()]
        });
      }
    }
  }

  if (Array.isArray(uiColumns)) {
    for (const col of uiColumns) {
      const lbl = String(col || '').trim();
      if (!lbl) continue;
      const meta = inferFieldMetaFromLabel(lbl, {}, mandatoryHints);
      const key = meta.name.toUpperCase();
      if (!rootFieldsMap.has(key)) {
        rootFieldsMap.set(key, meta);
      }
    }
  }

  if (rootFieldsMap.size === 0 && childTables.length === 0) return null;

  const rootFields = ensureReferenceFields([...rootFieldsMap.values()]);
  const hasExplicitKey = rootFields.some((fld) => fld.isKey);
  if (!hasExplicitKey) {
    rootFields.unshift({
      name: `${cleanTcode.slice(0, 14)}UUID`,
      label: `${cleanTcode} Technical Key`,
      type: 'sysuuid_x16',
      length: 16,
      isKey: true,
      isMandatory: true,
      semanticRole: 'KEY',
      provenance: 'INFERRED_PATTERN'
    });
  }

  const tblPrefix = `Z${cleanTcode.replace(/^Z/i, '').slice(0, 11).toUpperCase()}`;
  const rootEntity = createEntityRecord({
    name: rootName,
    label: `${cleanTcode} Header`,
    entityType: 'ROOT',
    tableName: `${tblPrefix}_HDR`,
    fields: rootFields.map((fld) => createFieldRecord(fld))
  });
  const entities = [rootEntity];

  const relationships = [];
  childTables.forEach((ct, idx) => {
    const childKey = {
      name: `${ct.name.replace(/^Z_I_/i, '').slice(0, 14)}UUID`,
      label: 'Item Technical Key',
      type: 'sysuuid_x16',
      length: 16,
      isKey: true,
      isMandatory: true,
      semanticRole: 'KEY',
      provenance: 'INFERRED_PATTERN'
    };
    const childName = entities.some((e) => e.name === ct.name) ? `${ct.name}${idx + 1}` : ct.name;
    const childFields = ensureReferenceFields([childKey, ...ct.fields]);
    const childEntity = createEntityRecord({
      name: childName,
      label: ct.label,
      entityType: 'CHILD',
      tableName: `${tblPrefix}_ITM${idx > 0 ? idx + 1 : ''}`.slice(0, 16),
      fields: childFields.map((fld) => createFieldRecord(fld))
    });
    entities.push(childEntity);
    relationships.push(
      createRelationshipRecord({
        name: `_${toPascalIdentifier(ct.label, `Items${idx + 1}`).slice(0, 18)}`,
        sourceEntityId: rootEntity.entityId,
        targetEntityId: childEntity.entityId,
        type: 'COMPOSITION',
        cardinality: '0..*'
      })
    );
  });

  return {
    entities,
    relationships,
    hasExplicitKey,
    hasMandatoryField: rootFields.some((f) => !f.isKey && f.isMandatory),
    hasChildTable: childTables.length > 0
  };
}

/**
 * Converts live S21 ADT DDIC table extractions into canonical entities & relationships
 * with explicit `source: 'DDIC'` and `provenance: 'LIVE_SAP_S21_ADT_READ'`.
 */
export function extractDdicTablesFromStandardAnalysis(standardAnalysis = null) {
  if (!standardAnalysis || typeof standardAnalysis !== 'object') return [];
  const ddicObjects = Array.isArray(standardAnalysis.ddicObjects) ? standardAnalysis.ddicObjects : [];
  const tables = ddicObjects
    .filter((d) => d && d.objectName && Array.isArray(d.fields) && d.fields.length > 0)
    .map((d) => ({
      tableName: String(d.objectName).toUpperCase(),
      fields: d.fields
    }));

  // If no DDIC fields were accessible, synthesize a single table from verified Dynpro screen fields
  const dynproFields = Array.isArray(standardAnalysis.dynproInfo?.fields) ? standardAnalysis.dynproInfo.fields : [];
  if (tables.length === 0 && dynproFields.length > 0) {
    const tcode = String(standardAnalysis.transactionCode || 'APP').replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'APP';
    tables.push({
      tableName: `${tcode}_SCREEN`,
      fields: dynproFields.map((f, idx) => ({
        name: String(f.name || f.fieldName || `FIELD_${idx + 1}`).toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
        label: f.label || f.text || f.name || `Field ${idx + 1}`,
        abapType: f.abapType || 'abap.char',
        length: f.length || 40,
        isKey: Boolean(f.isKey || idx === 0),
        isMandatory: Boolean(f.mandatory || f.required)
      }))
    });
  }
  return tables;
}

const MASTER_OR_CHECK_TABLE_RE = /^(T00\d[A-Z0-9]*|T\d{3}[A-Z0-9]*|DD\d{2}[A-Z]|MARA|MAKT|MARC|MBEW|MVKE|LFA1|LFB1|LFM1|KNA1|KNB1|KNVV|BUT\d+|CSKS|SKA1|SKAT|BNKA|TCUR[A-Z]*|NRIV)$/i;

function isMasterOrCheckTable(tbl) {
  const name = String(tbl?.tableName || tbl?.name || '').toUpperCase().trim();
  const cat = String(tbl?.tableCategory || tbl?.tableType || tbl?.role || '').toUpperCase();
  if (cat === 'CHECK' || cat === 'TEXT' || cat === 'MASTER' || cat === 'VALUE_HELP' || cat === 'CUSTOMIZING') {
    return true;
  }
  return MASTER_OR_CHECK_TABLE_RE.test(name);
}

export function buildEntitiesFromS21DdicTables(s21Tables = [], cleanTcode = 'APP') {
  const validTables = (Array.isArray(s21Tables) ? s21Tables : []).filter(
    (t) => t && t.tableName && Array.isArray(t.fields) && t.fields.length > 0
  );
  if (validTables.length === 0) return null;

  // Prefer a transactional/document table as ROOT over check/master lookup tables (#5)
  const sortedTables = [
    ...validTables.filter((t) => !isMasterOrCheckTable(t)),
    ...validTables.filter((t) => isMasterOrCheckTable(t))
  ];
  let childSeq = 0;

  const entities = sortedTables.map((tbl, idx) => {
    const isRef = idx > 0 && isMasterOrCheckTable(tbl);
    const isRoot = idx === 0;
    const tblUpper = String(tbl.tableName).toUpperCase();
    const suffix = isRoot ? '' : (isRef ? `_VH_${tblUpper.slice(0, 6)}` : `_ITM${++childSeq === 1 ? '' : childSeq}`);
    const entityName = `Z_I_${cleanTcode}${suffix}`;
    return createEntityRecord({
      name: entityName,
      label: `${tblUpper} (${isRoot ? 'Header' : isRef ? 'Reference / Value Help' : 'Item'})`,
      entityType: isRoot ? 'ROOT' : (isRef ? 'REFERENCE' : 'CHILD'),
      dataSource: tblUpper,
      persistenceStrategy: 'EXISTING_TABLE',
      sourceProvenance: 'LIVE_SAP_S21',
      fields: tbl.fields.map((fld) =>
        createFieldRecord({
          ...fld,
          sourceFieldReference: `${tblUpper}.${fld.name}`
        })
      )
    });
  });

  const rootEntity = entities[0];
  const relationships = entities.slice(1).map((target) => {
    const isRef = target.entityType === 'REFERENCE';
    return createRelationshipRecord({
      name: `_${target.name}`,
      sourceEntityId: rootEntity.entityId,
      targetEntityId: target.entityId,
      relationshipType: isRef ? 'ASSOCIATION' : 'COMPOSITION',
      cardinality: isRef ? '0..1' : '0..*'
    });
  });

  return { entities, relationships };
}

export class DataModelService {
  constructor(options = {}) {
    this.projectStore = options.projectStore || defaultGenerationProjectStore;
    this.validator = options.validator || defaultDataModelValidator;
    this.domainEngine = options.domainEngine || defaultDomainIntelligenceEngine;
    this.capCdsGenerator = options.capCdsGenerator || defaultCapCdsGenerator;
    this.capCdsValidator = options.capCdsValidator || defaultCapCdsValidator;
  }

  /**
   * Central mutation gate: loads project and enforces non-stale approved Requirements Specification.
   */
  async _loadProjectForMutation(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    this.domainEngine.assertRequirementsApproved(project);
    return project;
  }

  /**
   * Sprint 3A: Derives and persists a structured, traceable Domain Model Specification
   * from an APPROVED Requirements Specification (enforces non-stale approval gate).
   */
  async deriveDomainModel(projectId, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const domainModelSpec = this.domainEngine.buildDomainModel(project);
    const updatePayload = { domainModelSpec };
    if (!project.dataModelSpec?.entities || project.dataModelSpec.entities.length === 0) {
      const synced = domainModelToDataModelSpec(domainModelSpec);
      if (synced) {
        updatePayload.dataModelSpec = synced;
      }
    }
    const updated = await this.projectStore.updateProject(
      projectId,
      updatePayload,
      userContext
    );

    return {
      success: true,
      projectId,
      domainModel: updated.domainModelSpec
    };
  }

  /**
   * Sprint 3A: Retrieves persisted Domain Model Specification.
   */
  async getDomainModel(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    return {
      success: true,
      projectId,
      domainModel: project.domainModelSpec || null
    };
  }

  /**
   * Sprint 3B + 3C: Generates, compiler-validates, and persists SAP CAP CDS artifacts.
   */
  async generateCapCds(projectId, options = {}, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const domainModelSpec = project.domainModelSpec || this.domainEngine.buildDomainModel(project);
    const currentReqVer = project.requirementsSpec?.specVersion || 1;
    if (domainModelSpec.sourceRequirementsSpecVersion && domainModelSpec.sourceRequirementsSpecVersion !== currentReqVer) {
      const err = new Error(
        `Cannot generate CAP CDS: domainModelSpec is stale (built for requirements specVersion=${domainModelSpec.sourceRequirementsSpecVersion}, current=${currentReqVer}). Re-derive domainModelSpec first.`
      );
      err.code = 'STALE_DOMAIN_MODEL';
      throw err;
    }

    const { artifacts, warnings: genWarnings } = this.capCdsGenerator.generate(project, domainModelSpec);
    const validationResult = await this.capCdsValidator.validate({
      artifacts,
      domainModelSpec,
      requirementsSpec: project.requirementsSpec
    });

    if (genWarnings.length > 0) {
      validationResult.findings = [...genWarnings, ...(validationResult.findings || [])];
      validationResult.warningsCount = validationResult.findings.filter((f) => f.severity === 'WARNING').length;
      validationResult.totalFindings = validationResult.findings.length;
    }

    const registry = ArtifactRegistry.getRegistry(project);

    // If compiler failed, record FAILED run and do NOT publish invalid artifacts
    if (!validationResult.isValid) {
      registry.generationRuns.push({
        runId: `RUN-CDS-FAIL-${Date.now()}`,
        projectId,
        phase: 'SPRINT_3C_CAP_CDS',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        result: 'FAILED',
        compilerVersion: validationResult.compilerVersion,
        errors: validationResult.findings.filter((f) => f.severity === 'ERROR'),
        warnings: validationResult.findings.filter((f) => f.severity === 'WARNING')
      });
      await this.projectStore.updateProject(
        projectId,
        { artifactRegistry: registry, cdsValidationReport: validationResult },
        userContext
      );
      const err = new Error(`CAP CDS compiler validation failed with ${validationResult.errorsCount} error(s).`);
      err.code = 'CDS_VALIDATION_FAILED';
      err.issues = validationResult.findings;
      throw err;
    }

    // Check if manual edits exist and handle safely via ArtifactRegistry
    const runRecord = ArtifactRegistry.commitArtifacts(project, artifacts, {
      forceOverwrite: options.forceOverwrite === true,
      phase: 'SPRINT_3B_CAP_CDS'
    });
    runRecord.compilerVersion = validationResult.compilerVersion;
    runRecord.validationStatus = validationResult.status;

    for (const artId of runRecord.generatedArtifactIds) {
      const art = project.artifactRegistry.artifacts[artId];
      if (art) {
        art.validationStatus = validationResult.status;
        art.compilerVersion = validationResult.compilerVersion;
      }
    }

    const updated = await this.projectStore.updateProject(
      projectId,
      {
        domainModelSpec,
        artifactRegistry: project.artifactRegistry,
        cdsValidationReport: validationResult
      },
      userContext
    );

    const committedArtifacts = Object.values(updated.artifactRegistry?.artifacts || {}).filter(
      (a) => a.artifactType === 'CAP_CDS_SCHEMA' || String(a.filePath || '').endsWith('.cds')
    );

    return {
      success: true,
      projectId,
      artifacts: committedArtifacts,
      validation: validationResult,
      runRecord
    };
  }

  /**
   * Sprint 3C: Validates CAP CDS artifacts via @sap/cds compiler.
   */
  async validateCapCds(projectId, options = {}, userContext = null) {
    const project = options.persist === true
      ? await this._loadProjectForMutation(projectId, userContext)
      : await this.projectStore.getProject(projectId, userContext);

    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const artifacts = Array.isArray(options.artifacts)
      ? options.artifacts
      : Object.values(project.artifactRegistry?.artifacts || {}).filter(
          (a) => a.artifactType === 'CAP_CDS_SCHEMA' || String(a.filePath || '').endsWith('.cds')
        );

    const validationResult = await this.capCdsValidator.validate({
      artifacts,
      domainModelSpec: project.domainModelSpec || null,
      requirementsSpec: project.requirementsSpec || null
    });

    if (options.persist === true) {
      await this.projectStore.updateProject(projectId, { cdsValidationReport: validationResult }, userContext);
    }

    return {
      success: true,
      projectId,
      validation: validationResult
    };
  }

  async getCapCdsArtifacts(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const artifacts = Object.values(project.artifactRegistry?.artifacts || {}).filter(
      (a) => a.artifactType === 'CAP_CDS_SCHEMA' || String(a.filePath || '').endsWith('.cds')
    );
    return { success: true, projectId, artifacts };
  }

  async getCapCdsValidation(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    return { success: true, projectId, validation: project.cdsValidationReport || null };
  }

  async getCapCdsHistory(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const runs = (project.artifactRegistry?.generationRuns || []).filter(
      (r) => String(r.phase || '').includes('CAP_CDS')
    );
    return { success: true, projectId, history: runs };
  }

  /**
   * Retrieves the current data model specification for a project.
   */
  async getDataModel(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const rawSpec = project.dataModelSpec || {};
    const entities = (Array.isArray(rawSpec.entities) ? rawSpec.entities : []).map((ent) => ({
      ...ent,
      fields: (Array.isArray(ent.fields) ? ent.fields : []).map((f) => ({
        ...f,
        fieldId: f.fieldId || f.id || `FLD-${String(f.name || '').toUpperCase()}`
      }))
    }));
    const spec = {
      specVersion: rawSpec.specVersion || 1,
      rootEntity: rawSpec.rootEntity || null,
      entities,
      relationships: Array.isArray(rawSpec.relationships) ? rawSpec.relationships : [],
      validationReport: rawSpec.validationReport || null,
      status: rawSpec.status || 'EMPTY'
    };

    return {
      success: true,
      projectId,
      dataModel: spec
    };
  }

  /**
   * Saves the entire data model specification atomically.
   */
  async saveDataModel(projectId, dataModelSpec = {}, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [], relationships: [] };

    const rawEntities = Array.isArray(dataModelSpec.entities) ? dataModelSpec.entities : currentSpec.entities || [];
    const entities = rawEntities.map((e) => createEntityRecord(e));

    const rawRelationships = Array.isArray(dataModelSpec.relationships) ? dataModelSpec.relationships : currentSpec.relationships || [];
    const relationships = rawRelationships.map((r) => createRelationshipRecord(r));

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      entities,
      relationships,
      status: entities.length > 0 ? 'DRAFT_IN_PROGRESS' : 'EMPTY'
    };

    const patch = { dataModelSpec: nextSpec };

    // Advance lifecycle to DATA_MODEL_IN_PROGRESS if currently REQUIREMENTS_CONFIRMED
    if (project.lifecycleStatus === LIFECYCLE_STATUSES.REQUIREMENTS_CONFIRMED) {
      patch.lifecycleStatus = LIFECYCLE_STATUSES.DATA_MODEL_IN_PROGRESS;
      patch.currentPhase = 'PHASE_3_DATA_MODEL';
    }

    await this.projectStore.updateProject(projectId, patch, userContext);

    return {
      success: true,
      dataModel: nextSpec
    };
  }

  /**
   * Generates a suggested CDS Data Model from verified discovery evidence,
   * distinguishing proven DDIC fields from inferred patterns and explicitly
   * listing missing evidence.
   */
  async suggestDataModel(projectId, options = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    // Sprint 3A: Enforce non-stale approved Requirements Specification before modelling
    this.domainEngine.assertRequirementsApproved(project);

    const tcode = (project.sourceTransactionCode || options.tcode || '').toUpperCase().trim();
    const cleanTcode = tcode.replace(/[^A-Z0-9]/gi, '') || 'APP';
    const assessmentContext = project.assessmentContext || {};
    const businessDomain = assessmentContext.businessDomain || 'Core Enterprise Process';
    const programName = assessmentContext.programName || null;
    const packageName = assessmentContext.packageName || null;

    const missingEvidence = [];
    let entities = [];
    let relationships = [];

    const s21DdicTables = (options.s21Tables?.length ? options.s21Tables : null)
      || (assessmentContext.s21Tables?.length ? assessmentContext.s21Tables : null)
      || (project.discoveryResult?.transaction?.s21Extraction?.tables?.length ? project.discoveryResult.transaction.s21Extraction.tables : null)
      || extractDdicTablesFromStandardAnalysis(assessmentContext.standardTransactionAnalysis)
      || [];
    const s21DdicModel = buildEntitiesFromS21DdicTables(s21DdicTables, cleanTcode);

    const hasDdicProgram = Boolean(programName) || Boolean(s21DdicModel);
    const hasDdicPackage = Boolean(packageName);

    if (!hasDdicProgram) {
      missingEvidence.push('Direct ABAP program metadata was not verified via ADT DDIC search. Entity structure inferred from transaction business process.');
    }
    if (!hasDdicPackage) {
      missingEvidence.push('Source package was not resolved; clean core Tier 2 Z-package suggested.');
    }

    // Build entities directly from confirmed requirements (entitySpec / fieldSpec) when present
    const confirmedReqs = (project.requirementsSpec?.items || []).filter(
      (r) => !r.isSuperseded && (r.status === 'CONFIRMED' || r.status === 'APPROVED')
    );
    const reqEntityMap = new Map();
    const defaultRootName = `Z_I_${cleanTcode}`;

    for (const r of confirmedReqs) {
      if (r.entitySpec?.name) {
        const eName = String(r.entitySpec.name).replace(/[^A-Za-z0-9_]/g, '') || defaultRootName;
        if (!reqEntityMap.has(eName)) {
          reqEntityMap.set(eName, {
            name: eName,
            label: r.entitySpec.label || eName,
            entityType: r.entitySpec.parent ? 'CHILD' : 'ROOT',
            parentEntity: r.entitySpec.parent?.entity || null,
            fields: []
          });
        }
      }
      if (r.fieldSpec?.name) {
        const rawName = String(r.fieldSpec.name).trim();
        const dotIdx = rawName.indexOf('.');
        const eName = (r.fieldSpec.entity || (dotIdx > 0 ? rawName.slice(0, dotIdx) : defaultRootName)).replace(/[^A-Za-z0-9_]/g, '') || defaultRootName;
        const fName = (dotIdx > 0 ? rawName.slice(dotIdx + 1) : rawName).replace(/[^A-Za-z0-9_]/g, '');
        if (!fName) continue;
        if (!reqEntityMap.has(eName)) {
          reqEntityMap.set(eName, {
            name: eName,
            label: eName,
            entityType: reqEntityMap.size === 0 ? 'ROOT' : 'CHILD',
            parentEntity: null,
            fields: []
          });
        }
        const t = String(r.fieldSpec.type || 'String').toLowerCase();
        const abapType = t === 'uuid' ? 'sysuuid_x16'
          : t === 'decimal' ? 'abap.dec'
          : t === 'integer' || t === 'integer64' ? 'abap.int4'
          : t === 'date' ? 'abap.dats'
          : t === 'time' ? 'abap.tims'
          : t === 'datetime' ? 'abap.utclong'
          : t === 'boolean' ? 'abap.boolean'
          : String(r.fieldSpec.abapType || '').toUpperCase() === 'NUMC' ? 'abap.numc'
          : 'abap.char';
        reqEntityMap.get(eName).fields.push({
          name: fName,
          label: r.fieldSpec.label || fName,
          type: abapType,
          length: r.fieldSpec.length || (abapType === 'sysuuid_x16' ? 16 : abapType === 'abap.char' ? 60 : undefined),
          isKey: Boolean(r.fieldSpec.isKey),
          isMandatory: Boolean(r.fieldSpec.mandatory || r.fieldSpec.required),
          provenance: 'CUSTOMER_CONFIRMED'
        });
      }
    }

    const evidenceModel = reqEntityMap.size === 0
      ? buildEvidenceModelFromRegister(
          project.evidenceRegister,
          cleanTcode,
          confirmedReqs,
          project.requirementsSpec?.uiPreferences?.visibleColumns || []
        )
      : null;

    if (s21DdicModel && reqEntityMap.size === 0) {
      entities = s21DdicModel.entities;
      relationships = s21DdicModel.relationships;
    } else if (s21DdicModel && reqEntityMap.size > 0) {
      // #3: Preserve live S21 DDIC model as base and MERGE confirmed user/requirement entities & fields
      const mergedEntities = s21DdicModel.entities.map((e) => ({ ...e, fields: [...(e.fields || [])] }));
      const mergedRelationships = [...(s21DdicModel.relationships || [])];
      const findMatchingEntity = (reqEnt, idx) => {
        const reqLower = String(reqEnt.name || '').toLowerCase();
        return (
          mergedEntities.find((me) => String(me.name || '').toLowerCase() === reqLower) ||
          (idx === 0 ? mergedEntities.find((me) => me.entityType === 'ROOT') || mergedEntities[0] : null)
        );
      };
      const reqList = [...reqEntityMap.values()];
      reqList.forEach((reqEnt, idx) => {
        const target = findMatchingEntity(reqEnt, idx);
        if (target) {
          for (const rf of reqEnt.fields || []) {
            const rfLower = String(rf.name || '').toLowerCase();
            const existingIdx = target.fields.findIndex((ef) => String(ef.name || '').toLowerCase() === rfLower);
            if (existingIdx >= 0) {
              target.fields[existingIdx] = {
                ...target.fields[existingIdx],
                ...rf,
                sourceProvenance: 'USER_CONFIRMED_OVER_S21'
              };
            } else {
              target.fields.push(createFieldRecord({ ...rf, provenance: rf.provenance || 'USER_CONFIRMED' }));
            }
          }
        } else {
          const added = createEntityRecord({
            name: reqEnt.name,
            label: reqEnt.label,
            entityType: 'CHILD',
            sourceProvenance: 'USER_CONFIRMED',
            fields: (reqEnt.fields || []).map((fld) => createFieldRecord(fld))
          });
          mergedEntities.push(added);
          const rootEnt = mergedEntities.find((me) => me.entityType === 'ROOT') || mergedEntities[0];
          mergedRelationships.push(createRelationshipRecord({
            name: `_${added.name}`,
            sourceEntityId: rootEnt.entityId,
            targetEntityId: added.entityId,
            relationshipType: 'COMPOSITION',
            cardinality: '0..*'
          }));
        }
      });
      entities = mergedEntities;
      relationships = mergedRelationships;
    } else if (reqEntityMap.size > 0) {
      const reqEntitiesList = [...reqEntityMap.values()];
      const rootName = reqEntitiesList[0].name;
      entities = reqEntitiesList.map((ent, idx) => {
        const hasKey = ent.fields.some((f) => f.isKey);
        const keyField = hasKey ? [] : [{
          name: `${ent.name.replace(/^Z_I_/i, '').slice(0, 14)}UUID`,
          label: 'Technical Key',
          type: 'sysuuid_x16',
          length: 16,
          isKey: true,
          isMandatory: true,
          semanticRole: 'KEY',
          provenance: 'VERIFIED_LOCAL_METADATA'
        }];
        return createEntityRecord({
          name: ent.name,
          label: ent.label,
          entityType: idx === 0 ? 'ROOT' : 'CHILD',
          fields: [...keyField, ...ent.fields].map((fld) => createFieldRecord(fld))
        });
      });
      relationships = reqEntitiesList.slice(1).map((child) =>
        createRelationshipRecord({
          name: `${child.name}Assoc`,
          sourceEntity: child.parentEntity || rootName,
          targetEntity: child.name,
          type: 'COMPOSITION',
          cardinality: '0..*'
        })
      );
    } else if (evidenceModel) {
      entities = evidenceModel.entities;
      relationships = evidenceModel.relationships;
      if (!evidenceModel.hasExplicitKey) {
        missingEvidence.push('Primary business key or number-range field was not explicitly marked in uploaded evidence; technical UUID key added — confirm your business key.');
      }
      if (!evidenceModel.hasMandatoryField) {
        missingEvidence.push('No mandatory field rules were explicitly marked on extracted fields; confirm required fields for Create validation.');
      }
      if (!evidenceModel.hasChildTable) {
        missingEvidence.push('No child table was detected in uploaded evidence; confirm whether a single-entity or header-item composition is needed.');
      }
    } else {
      // Synthesize domain archetype when no confirmed entity/field requirements or screenshot fields exist
      const reqText = confirmedReqs.map((r) => `${r.title || ''} ${r.description || ''}`).join(' ');
      const archetype = semanticArchetypeEngine.synthesizeArchetype({
        tcode,
        description: `${project.projectName || project.description || ''} ${reqText}`.trim(),
        businessArea: businessDomain,
        targetRelease: project.targetRelease || 'SAP S/4HANA 2023 Private Edition'
      });

      const starterModel = archetype.starterDataModel || {};
      entities = (starterModel.entities || []).map((ent) =>
        createEntityRecord({
          ...ent,
          fields: (ent.fields || []).map((fld) =>
            createFieldRecord({
              ...fld,
              provenance: fld.isKey ? 'VERIFIED_LOCAL_METADATA' : (hasDdicProgram ? 'LIVE_SAP_S21' : 'CURATED_REFERENCE')
            })
          )
        })
      );

      relationships = (starterModel.relationships || []).map((rel) =>
        createRelationshipRecord(rel)
      );
      missingEvidence.push('No screenshot fields or explicit field requirements were provided; starter entities were inferred from domain context — review and adjust fields before Build.');
    }

    // 1. MASTER_DETAIL (2-Tier Header + Item Composition)
    const masterDetailModel = {
      specVersion: 1,
      rootEntity: entities[0]?.name || 'RootEntity',
      entities,
      relationships,
      missingEvidence
    };

    // 2. FLAT_OBJECT (1-Tier Flat Normalized Entity)
    const rootEnt = entities[0] || { name: 'RootEntity', fields: [] };
    const childEnt = entities[1];
    const flatFields = [...(rootEnt.fields || [])];
    const existingFieldNames = new Set(flatFields.map((f) => f.name.toUpperCase()));

    if (childEnt && Array.isArray(childEnt.fields)) {
      for (const f of childEnt.fields) {
        let fName = f.name;
        if (existingFieldNames.has(fName.toUpperCase())) {
          fName = `Item${fName}`;
        }
        if (!existingFieldNames.has(fName.toUpperCase())) {
          existingFieldNames.add(fName.toUpperCase());
          flatFields.push(
            createFieldRecord({
              ...f,
              fieldId: `FLD-${fName.toUpperCase()}`,
              name: fName,
              isKey: false,
              provenance: f.provenance || 'INFERRED_PATTERN'
            })
          );
        }
      }
    }

    const flatEntity = createEntityRecord({
      ...rootEnt,
      entityId: `ENT-${rootEnt.name.toUpperCase()}-FLAT`,
      name: rootEnt.name,
      description: `${rootEnt.description || rootEnt.name} (Single Object Flat Model)`,
      fields: flatFields
    });

    const flatObjectModel = {
      specVersion: 1,
      rootEntity: flatEntity.name,
      entities: [flatEntity],
      relationships: [],
      missingEvidence
    };

    // 3. ANALYTICAL (Analytical Reporting Cube with Dimensions & Measures)
    const cubeFields = [];
    for (const f of rootEnt.fields || []) {
      if (f.isKey || ['CompanyCode', 'FiscalYear', 'Status', 'CreatedAt', 'PostingDate', 'Plant', 'SalesOrganization'].includes(f.name)) {
        cubeFields.push(createFieldRecord({ ...f }));
      }
    }
    // Ensure CurrencyCode and UnitOfMeasure references exist
    if (!cubeFields.some((f) => f.name.toUpperCase() === 'CURRENCYCODE')) {
      cubeFields.push(
        createFieldRecord({
          fieldId: 'FLD-CUKY-REF',
          name: 'CurrencyCode',
          type: 'abap.cuky',
          length: 5,
          isKey: false,
          isNullable: true,
          semanticRole: 'CURRENCY_KEY',
          provenance: 'INFERRED_PATTERN'
        })
      );
    }
    if (!cubeFields.some((f) => f.name.toUpperCase() === 'UNITOFMEASURE')) {
      cubeFields.push(
        createFieldRecord({
          fieldId: 'FLD-UNIT-REF',
          name: 'UnitOfMeasure',
          type: 'abap.unit',
          length: 3,
          isKey: false,
          isNullable: true,
          semanticRole: 'UNIT_KEY',
          provenance: 'INFERRED_PATTERN'
        })
      );
    }
    // Add Measure fields
    cubeFields.push(
      createFieldRecord({
        fieldId: 'FLD-MEASURE-AMOUNT',
        name: 'TotalAmount',
        type: 'abap.curr',
        length: 15,
        scale: 2,
        isKey: false,
        isNullable: true,
        cukyField: 'CurrencyCode',
        semanticRole: 'MEASURE',
        provenance: 'INFERRED_PATTERN'
      }),
      createFieldRecord({
        fieldId: 'FLD-MEASURE-QTY',
        name: 'TotalQuantity',
        type: 'abap.quan',
        length: 13,
        scale: 3,
        isKey: false,
        isNullable: true,
        unitField: 'UnitOfMeasure',
        semanticRole: 'MEASURE',
        provenance: 'INFERRED_PATTERN'
      })
    );

    const cubeEntity = createEntityRecord({
      ...rootEnt,
      entityId: `ENT-${rootEnt.name.toUpperCase()}-CUBE`,
      name: `${rootEnt.name.slice(0, 25)}_Cube`,
      description: `${rootEnt.description || rootEnt.name} (Analytical Reporting Cube)`,
      fields: cubeFields
    });

    const analyticalModel = {
      specVersion: 1,
      rootEntity: cubeEntity.name,
      entities: [cubeEntity],
      relationships: [],
      missingEvidence
    };

    const variants = {
      MASTER_DETAIL: masterDetailModel,
      FLAT_OBJECT: flatObjectModel,
      ANALYTICAL: analyticalModel
    };

    const suggestedDataModel = {
      ...masterDetailModel,
      variants,
      provenanceSummary: {
        verifiedCount: entities.flatMap((e) => e.fields).filter((f) => f.provenance === 'LIVE_SAP_S21' || f.provenance === 'VERIFIED_LOCAL_METADATA').length,
        inferredCount: entities.flatMap((e) => e.fields).filter((f) => f.provenance !== 'LIVE_SAP_S21' && f.provenance !== 'VERIFIED_LOCAL_METADATA').length,
        missingEvidenceCount: missingEvidence.length
      }
    };

    return {
      success: true,
      projectId,
      suggestedDataModel
    };
  }

  /**
   * Adds a new entity to the project data model.
   */
  async addEntity(projectId, entityPayload = {}, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [], relationships: [] };
    const entities = [...(currentSpec.entities || [])];
    const relationships = [...(currentSpec.relationships || [])];

    const newEntity = createEntityRecord(entityPayload);

    // If defining a new ROOT entity, replace any placeholder starter archetype entities
    if (newEntity.entityType === ENTITY_TYPES.ROOT || newEntity.isRoot) {
      const isStarter = entities.some((e) => e.id?.includes('-HDR') || e.id?.endsWith('-ROOT') || e.name.startsWith('Z_I_'));
      if (isStarter) {
        entities.length = 0;
        relationships.length = 0;
      }
    }

    // If no fields provided and entity is ROOT, provide standard key and admin fields
    if (newEntity.fields.length === 0) {
      if (newEntity.entityType === ENTITY_TYPES.ROOT) {
        newEntity.fields.push(
          createFieldRecord({ name: `${newEntity.name}ID`, label: 'Identifier', type: 'abap.char', length: 10, isKey: true, semanticRole: 'KEY' }),
          createFieldRecord({ name: 'Description', label: 'Description', type: 'abap.char', length: 60, semanticRole: 'DESCRIPTION' }),
          createFieldRecord({ name: 'Status', label: 'Overall Status', type: 'abap.char', length: 2, semanticRole: 'STATUS' }),
          createFieldRecord({ name: 'CreatedAt', label: 'Created At', type: 'abap.utclong', isReadOnly: true, semanticRole: 'ADMIN_CREATED_AT' }),
          createFieldRecord({ name: 'CreatedBy', label: 'Created By', type: 'abap.char', length: 12, isReadOnly: true, semanticRole: 'ADMIN_CREATED_BY' })
        );
      } else if (newEntity.entityType === ENTITY_TYPES.CHILD) {
        newEntity.fields.push(
          createFieldRecord({ name: 'ItemNumber', label: 'Item Number', type: 'abap.numc', length: 4, isKey: true, semanticRole: 'KEY' }),
          createFieldRecord({ name: 'Material', label: 'Material Code', type: 'abap.char', length: 18, isMandatory: true }),
          createFieldRecord({ name: 'Quantity', label: 'Quantity', type: 'abap.quan', length: 13, precision: 13, scale: 3, unitField: 'UnitOfMeasure', semanticRole: 'QUANTITY' }),
          createFieldRecord({ name: 'UnitOfMeasure', label: 'Base Unit', type: 'abap.char', length: 3 }),
          createFieldRecord({ name: 'NetPrice', label: 'Net Price', type: 'abap.curr', length: 15, precision: 15, scale: 2, cukyField: 'Currency', semanticRole: 'AMOUNT' }),
          createFieldRecord({ name: 'Currency', label: 'Currency Key', type: 'abap.char', length: 5 })
        );
      }
    }

    const existingIndex = entities.findIndex(
      (e) => e.name.toUpperCase() === newEntity.name.toUpperCase() || ((newEntity.isRoot || newEntity.entityType === ENTITY_TYPES.ROOT) && (e.isRoot || e.entityType === ENTITY_TYPES.ROOT))
    );
    if (existingIndex !== -1) {
      entities[existingIndex] = newEntity;
    } else {
      entities.push(newEntity);
    }

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      entities,
      relationships,
      status: 'DRAFT_IN_PROGRESS'
    };

    const patch = { dataModelSpec: nextSpec };
    if (project.lifecycleStatus === LIFECYCLE_STATUSES.REQUIREMENTS_CONFIRMED) {
      patch.lifecycleStatus = LIFECYCLE_STATUSES.DATA_MODEL_IN_PROGRESS;
      patch.currentPhase = 'PHASE_3_DATA_MODEL';
    }

    await this.projectStore.updateProject(projectId, patch, userContext);
    return newEntity;
  }

  /**
   * Updates an existing entity.
   */
  async updateEntity(projectId, entityId, patch = {}, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [] };
    const entities = [...(currentSpec.entities || [])];
    const index = entities.findIndex((e) => e.entityId === entityId);

    if (index === -1) {
      const err = new Error(`Entity "${entityId}" was not found in project "${projectId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const existing = entities[index];
    const updated = {
      ...existing,
      ...patch,
      entityId: existing.entityId, // Immutable
      updatedAt: new Date().toISOString()
    };

    entities[index] = updated;

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      entities
    };

    await this.projectStore.updateProject(projectId, { dataModelSpec: nextSpec }, userContext);
    return updated;
  }

  /**
   * Deletes an entity and cleans up associated relationships.
   */
  async deleteEntity(projectId, entityId, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [], relationships: [] };
    const entities = currentSpec.entities || [];
    const relationships = currentSpec.relationships || [];

    const index = entities.findIndex((e) => e.entityId === entityId);
    if (index === -1) {
      const err = new Error(`Entity "${entityId}" was not found in project "${projectId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    // Remove entity and any relationship where this entity is source or target
    const removedEntity = entities.splice(index, 1)[0];
    const survivingRelationships = relationships.filter(
      (r) => r.sourceEntityId !== entityId && r.targetEntityId !== entityId
    );

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      entities,
      relationships: survivingRelationships,
      status: entities.length > 0 ? currentSpec.status : 'EMPTY'
    };

    await this.projectStore.updateProject(projectId, { dataModelSpec: nextSpec }, userContext);
    return {
      success: true,
      deletedEntityId: entityId,
      remainingEntitiesCount: entities.length,
      remainingRelationshipsCount: survivingRelationships.length
    };
  }

  /**
   * Adds a field to an entity.
   */
  async addField(projectId, entityId, fieldPayload = {}, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [] };
    const entities = [...(currentSpec.entities || [])];
    const entity = entities.find((e) => e.entityId === entityId);

    if (!entity) {
      const err = new Error(`Entity "${entityId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const newField = createFieldRecord(fieldPayload);
    entity.fields = [...(entity.fields || []), newField];
    entity.updatedAt = new Date().toISOString();

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      entities
    };

    await this.projectStore.updateProject(projectId, { dataModelSpec: nextSpec }, userContext);
    return newField;
  }

  /**
   * Updates a field in an entity.
   */
  async updateField(projectId, entityId, fieldId, patch = {}, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [] };
    const entities = [...(currentSpec.entities || [])];
    const entity = entities.find((e) => e.entityId === entityId);

    if (!entity) {
      const err = new Error(`Entity "${entityId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const fields = [...(entity.fields || [])];
    const fIdx = fields.findIndex((f) => f.fieldId === fieldId);
    if (fIdx === -1) {
      const err = new Error(`Field "${fieldId}" was not found in entity "${entityId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const existing = fields[fIdx];
    const RESERVED_FIELD_MAP = {
      date: 'RecordDate',
      time: 'RecordTime',
      mode: 'EntryMode',
      type: 'RecordType',
      order: 'OrderNo',
      group: 'GroupCode',
      key: 'KeyCode'
    };
    const nextPatch = { ...patch };
    if (nextPatch.name !== undefined) {
      const candidate = String(nextPatch.name || '').trim();
      nextPatch.name = RESERVED_FIELD_MAP[candidate.toLowerCase()] || candidate || existing.name;
    }
    const updated = {
      ...existing,
      ...nextPatch,
      fieldId: existing.fieldId // Immutable
    };

    fields[fIdx] = updated;
    if (String(updated.type || '').toLowerCase() === 'abap.curr' || updated.semanticRole === 'AMOUNT') {
      let cuky = fields.find((f) => String(f.type || '').toLowerCase() === 'abap.cuky' || /^(currency|currencycode|waers)$/i.test(f.name || ''));
      if (!cuky) {
        cuky = createFieldRecord({
          name: 'Currency',
          label: 'Currency',
          type: 'abap.cuky',
          length: 5,
          isKey: false,
          isMandatory: true,
          semanticRole: 'CURRENCY_KEY',
          provenance: 'INFERRED_PATTERN'
        });
        fields.push(cuky);
      }
      updated.cukyField = cuky.name;
    }
    entity.fields = fields;
    entity.updatedAt = new Date().toISOString();

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      entities
    };

    await this.projectStore.updateProject(projectId, { dataModelSpec: nextSpec }, userContext);
    return updated;
  }

  /**
   * Deletes a field from an entity.
   */
  async deleteField(projectId, entityId, fieldId, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [] };
    const entities = [...(currentSpec.entities || [])];
    const entity = entities.find((e) => e.entityId === entityId);

    if (!entity) {
      const err = new Error(`Entity "${entityId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const fields = entity.fields || [];
    const fIdx = fields.findIndex((f) => f.fieldId === fieldId || f.id === fieldId);
    if (fIdx === -1) {
      const err = new Error(`Field "${fieldId}" was not found in entity "${entityId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    fields.splice(fIdx, 1);
    const hasRemainingAmount = fields.some((f) => String(f.type || '').toLowerCase() === 'abap.curr' || f.semanticRole === 'AMOUNT');
    if (!hasRemainingAmount) {
      const orphanIdx = fields.findIndex((f) => f.provenance === 'INFERRED_PATTERN' && String(f.type || '').toLowerCase() === 'abap.cuky');
      if (orphanIdx !== -1) fields.splice(orphanIdx, 1);
    }
    entity.updatedAt = new Date().toISOString();

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      entities
    };

    await this.projectStore.updateProject(projectId, { dataModelSpec: nextSpec }, userContext);
    return {
      success: true,
      deletedFieldId: fieldId,
      remainingFieldsCount: fields.length
    };
  }

  /**
   * Adds a relationship between entities.
   */
  async addRelationship(projectId, relationshipPayload = {}, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, entities: [], relationships: [] };
    const entities = currentSpec.entities || [];
    const relationships = [...(currentSpec.relationships || [])];

    const payload = { ...relationshipPayload };
    if (payload.sourceEntityId) {
      const found = entities.find(e => e.entityId === payload.sourceEntityId || e.name === payload.sourceEntityId);
      if (found) payload.sourceEntityId = found.entityId;
    } else if (payload.sourceEntity || payload.sourceEntityName) {
      const srcName = payload.sourceEntity || payload.sourceEntityName;
      const found = entities.find(e => e.entityId === srcName || e.name === srcName);
      if (found) payload.sourceEntityId = found.entityId;
    }

    if (payload.targetEntityId) {
      const found = entities.find(e => e.entityId === payload.targetEntityId || e.name === payload.targetEntityId);
      if (found) payload.targetEntityId = found.entityId;
    } else if (payload.targetEntity || payload.targetEntityName) {
      const tgtName = payload.targetEntity || payload.targetEntityName;
      const found = entities.find(e => e.entityId === tgtName || e.name === tgtName);
      if (found) payload.targetEntityId = found.entityId;
    }

    if (!payload.mapping && (payload.fieldMappings || payload.mappings)) {
      payload.mapping = payload.fieldMappings || payload.mappings;
    }

    const newRel = createRelationshipRecord(payload);

    // Check for circular composition
    if (newRel.relationshipType === 'COMPOSITION') {
      const compGraph = new Map();
      for (const rel of relationships) {
        if (rel.relationshipType === 'COMPOSITION') {
          if (!compGraph.has(rel.sourceEntityId)) compGraph.set(rel.sourceEntityId, []);
          compGraph.get(rel.sourceEntityId).push(rel.targetEntityId);
        }
      }
      if (!compGraph.has(newRel.sourceEntityId)) compGraph.set(newRel.sourceEntityId, []);
      compGraph.get(newRel.sourceEntityId).push(newRel.targetEntityId);

      // Check if targetEntityId can reach sourceEntityId
      const visited = new Set();
      const canReach = (current, target) => {
        if (current === target) return true;
        visited.add(current);
        const nexts = compGraph.get(current) || [];
        for (const n of nexts) {
          if (!visited.has(n) && canReach(n, target)) return true;
        }
        return false;
      };

      if (canReach(newRel.targetEntityId, newRel.sourceEntityId)) {
        const err = new Error(`Circular composition detected between entity "${newRel.sourceEntityId}" and "${newRel.targetEntityId}".`);
        err.code = 'VALIDATION_ERROR';
        throw err;
      }
    }

    relationships.push(newRel);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      relationships
    };

    await this.projectStore.updateProject(projectId, { dataModelSpec: nextSpec }, userContext);
    return newRel;
  }

  /**
   * Deletes a relationship.
   */
  async deleteRelationship(projectId, relationshipId, userContext = null) {
    const project = await this._loadProjectForMutation(projectId, userContext);

    const currentSpec = project.dataModelSpec || { specVersion: 1, relationships: [] };
    const relationships = currentSpec.relationships || [];
    const rIdx = relationships.findIndex((r) => r.relationshipId === relationshipId);

    if (rIdx === -1) {
      const err = new Error(`Relationship "${relationshipId}" was not found in project "${projectId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    relationships.splice(rIdx, 1);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      relationships
    };

    await this.projectStore.updateProject(projectId, { dataModelSpec: nextSpec }, userContext);
    return {
      success: true,
      deletedRelationshipId: relationshipId,
      remainingCount: relationships.length
    };
  }

  /**
   * Runs the full validation engine over the project's data model.
   * If validation produces zero blocking errors, marks lifecycle as DATA_MODEL_VALIDATED.
   */
  async validateDataModel(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const spec = project.dataModelSpec || { entities: [], relationships: [] };
    const requirements = project.requirementsSpec?.items || [];

    const report = this.validator.validate(spec, { requirements, project });

    const nextSpec = {
      ...spec,
      validationReport: report,
      status: report.status
    };

    const patch = {
      dataModelSpec: nextSpec,
      validationReport: report
    };

    // If validation succeeds without blocking errors:
    if (report.summary.blockingCount === 0 && (project.lifecycleStatus === LIFECYCLE_STATUSES.DATA_MODEL_IN_PROGRESS || project.lifecycleStatus === LIFECYCLE_STATUSES.REQUIREMENTS_CONFIRMED)) {
      patch.lifecycleStatus = LIFECYCLE_STATUSES.DATA_MODEL_VALIDATED;
    }

    await this.projectStore.updateProject(projectId, patch, userContext);

    return {
      success: true,
      projectId,
      report,
      validationReport: report
    };
  }
}

export const defaultDataModelService = new DataModelService();
