/**
 * Fiorify — GEN-05: Persistence Table Generator
 *
 * Generates ABAP Dictionary table definitions (define table) for Root, Child,
 * and Draft tables in compliance with SAP S/4HANA 2023 Clean Core standards.
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';

export function toDdicFieldName(name) {
  const clean = String(name || 'FIELD')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^[^a-z]+/, 'z_');
  if (clean === 'parentuuid') return 'parent_uuid';
  if (clean.length <= 16) return clean || 'z_field';
  if (clean.endsWith('uuid')) {
    return `${clean.slice(0, 11)}_uuid`;
  }
  return clean.slice(0, 16);
}

function mapAbapTypeToDictionary(type, length, precision, scale) {
  switch (type) {
    case 'abap.char':
      return `abap.char(${length || 30})`;
    case 'abap.numc':
      return `abap.numc(${length || 10})`;
    case 'abap.int4':
      return 'abap.int4';
    case 'abap.int8':
      return 'abap.int8';
    case 'abap.dec': {
      const p = Math.min(31, Number(precision) || 15);
      const rawScale = Number(scale);
      const s = Math.min(Math.max(0, p - 1), Number.isFinite(rawScale) ? rawScale : 2);
      return `abap.dec(${p},${s})`;
    }
    case 'abap.curr': {
      const p = Math.min(31, Number(precision) || 15);
      const rawScale = Number(scale);
      const s = Math.min(Math.max(0, p - 1), Number.isFinite(rawScale) ? rawScale : 2);
      return `abap.curr(${p},${s})`;
    }
    case 'abap.quan': {
      const p = Math.min(31, Number(precision) || 13);
      const rawScale = Number(scale);
      const s = Math.min(Math.max(0, p - 1), Number.isFinite(rawScale) ? rawScale : 3);
      return `abap.quan(${p},${s})`;
    }
    case 'abap.cuky':
      return 'abap.cuky(5)';
    case 'abap.unit':
      return 'abap.unit(3)';
    case 'abap.dats':
      return 'abap.dats';
    case 'abap.tims':
      return 'abap.tims';
    case 'abap.utclong':
      return 'abap.utclong';
    case 'abap.boolean':
      return 'abap_boolean';
    case 'sysuuid_x16':
      return 'sysuuid_x16';
    default:
      return `abap.char(${length || 40})`;
  }
}

export function generatePersistenceTables(project, architecture) {
  const artifacts = [];
  const entities = project.dataModelSpec?.entities || [];
  const draftEnabled = architecture.draftDecision?.enabled === true;
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  const rootKeys = (rootEntity?.fields || []).filter((f) => f.isKey);

  const usedTableNames = new Set();
  for (const entity of entities) {
    // #5: Never generate persistent Z-tables or draft tables for REFERENCE/check/master entities
    if (entity.entityType === 'REFERENCE') continue;
    const isRoot = entity.entityType === 'ROOT' || entity.isRoot;
    const archEntity = isRoot
      ? architecture.rootEntity
      : architecture.childEntities?.find((c) => c.entityId === entity.entityId);

    const rawTableName = (archEntity?.tableName || entity.tableName || `Z${entity.name.toUpperCase()}`)
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '')
      .replace(/^ZZ+/, 'Z')
      .replace(/^([ZY])_+/, '$1');
    let tableName = (rawTableName.startsWith('Z') || rawTableName.startsWith('Y') ? rawTableName : `Z${rawTableName}`).slice(0, 16);
    if (usedTableNames.has(tableName)) {
      tableName = `${tableName.slice(0, 14)}_${usedTableNames.size}`.slice(0, 16);
    }
    usedTableNames.add(tableName);
    const lowerTable = tableName.toLowerCase();
    const rawFields = entity.fields || [];

    // Ensure child tables carry parent_uuid (sysuuid_x16) key + child uuid key + parent key columns
    let fields = [...rawFields];
    const isTechUuidKey = (f) => Boolean(f?.isKey && (f.type === 'sysuuid_x16' || /uuid$/i.test(f.name || '')));
    const effectiveRootKeys = rootKeys.some((f) => f.isKey && !isTechUuidKey(f))
      ? rootKeys.filter((f) => !isTechUuidKey(f))
      : rootKeys;
    if (!isRoot) {
      const existingCols = new Set(fields.map((f) => toDdicFieldName(f.name)));
      if (!existingCols.has('parent_uuid')) {
        fields.unshift({
          name: 'ParentUUID',
          label: 'Parent UUID',
          type: 'sysuuid_x16',
          length: 16,
          isKey: true,
          isMandatory: true,
          semanticRole: 'PARENT_KEY'
        });
        existingCols.add('parent_uuid');
      }
      const hasChildUuidKey = fields.some((f) => f.isKey && (f.type === 'sysuuid_x16' || /uuid$/i.test(f.name || '')) && toDdicFieldName(f.name) !== 'parent_uuid');
      if (!hasChildUuidKey) {
        const childUuidName = `${entity.name.replace(/^Z_I_/i, '').slice(0, 14)}UUID`;
        if (!existingCols.has(toDdicFieldName(childUuidName))) {
          fields.splice(1, 0, {
            name: childUuidName,
            label: `${entity.businessName || entity.name} UUID`,
            type: 'sysuuid_x16',
            length: 16,
            isKey: true,
            isMandatory: true,
            semanticRole: 'KEY'
          });
        }
      }
      for (const pk of effectiveRootKeys) {
        // #25: Do not duplicate parent UUID column when parent_uuid is already present
        if (isTechUuidKey(pk)) continue;
        if (!existingCols.has(toDdicFieldName(pk.name))) {
          fields.push({ ...pk, isKey: false, isMandatory: true });
        }
      }
    } else if (fields.some((f) => f.isKey && !isTechUuidKey(f))) {
      fields = fields.filter((f) => !isTechUuidKey(f));
    }

    // Ensure every @Semantics currency/unit reference actually exists as a column in the table
    const colSet = new Set(fields.map((f) => toDdicFieldName(f.name)));
    for (const f of [...fields]) {
      if (f.type === 'abap.curr' || f.semanticRole === 'AMOUNT') {
        const cukyCol = toDdicFieldName(f.cukyField || f.currencyRef || 'currency_code');
        if (!colSet.has(cukyCol)) {
          colSet.add(cukyCol);
          fields.push({ name: f.cukyField || f.currencyRef || 'CurrencyCode', type: 'abap.cuky', length: 5 });
        }
      } else if (f.type === 'abap.quan' || f.semanticRole === 'QUANTITY') {
        const unitCol = toDdicFieldName(f.unitField || f.unitRef || 'unit_code');
        if (!colSet.has(unitCol)) {
          colSet.add(unitCol);
          fields.push({ name: f.unitField || f.unitRef || 'UnitCode', type: 'abap.unit', length: 3 });
        }
      }
    }

    // 1. Generate Persistent Database Table DDL
    const ADMIN_AND_CLIENT_COLS = new Set([
      'client', 'mandt',
      'created_by', 'createdby', 'created_at', 'createdat',
      'last_changed_by', 'lastchangedby', 'last_changed_at', 'lastchangedat',
      'local_last_changed_at', 'locallastchangedat'
    ]);
    const seenCols = new Set(['client']);

    let ddl = `@EndUserText.label : '${entity.businessName || entity.name} Active Table'\n`;
    ddl += `@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE\n`;
    ddl += `@AbapCatalog.tableCategory : #TRANSPARENT\n`;
    ddl += `@AbapCatalog.deliveryClass : #A\n`;
    ddl += `@AbapCatalog.dataMaintenance : #RESTRICTED\n`;
    ddl += `define table ${lowerTable} {\n`;
    ddl += `  key client            : abap.clnt not null;\n`;

    fields = [...fields.filter((f) => f.isKey), ...fields.filter((f) => !f.isKey)];

    for (const field of fields) {
      const fieldName = toDdicFieldName(field.name);
      if (ADMIN_AND_CLIENT_COLS.has(fieldName) || seenCols.has(fieldName)) continue;
      seenCols.add(fieldName);
      const isKey = field.isKey;
      const isBlueprintStatus = Boolean(
        architecture?.blueprint?.codeLists?.length &&
        (field.semanticRole === 'STATUS' || /status$/i.test(field.name || ''))
      );
      const effLength = isBlueprintStatus ? 2 : field.length;
      const dictType = mapAbapTypeToDictionary(field.type, effLength, field.precision, field.scale ?? field.decimals);
      const notNull = isKey || field.isMandatory ? ' not null;' : ';';
      const keyPrefix = isKey ? 'key ' : '    ';
      if (field.type === 'abap.curr' || field.semanticRole === 'AMOUNT') {
        const cukyRef = toDdicFieldName(field.cukyField || field.currencyRef || 'currency_code');
        ddl += `  @Semantics.amount.currencyCode : '${lowerTable}.${cukyRef}'\n`;
      } else if (field.type === 'abap.quan' || field.semanticRole === 'QUANTITY') {
        const unitRef = toDdicFieldName(field.unitField || field.unitRef || 'unit_code');
        ddl += `  @Semantics.quantity.unitOfMeasure : '${lowerTable}.${unitRef}'\n`;
      }
      ddl += `  ${keyPrefix}${fieldName.padEnd(18)}: ${dictType}${notNull}\n`;
    }

    // Administrative audit fields for ETag and change tracking (VERIFY_ON_S21: standard *_tstmpl data elements)
    ddl += `  /* Administrative & ETag Tracking Fields */\n`;
    ddl += `  created_by            : abp_creation_user;\n`;
    ddl += `  created_at            : abp_creation_tstmpl;\n`;
    ddl += `  last_changed_by       : abp_lastchange_user;\n`;
    ddl += `  last_changed_at       : abp_lastchange_tstmpl;\n`;
    ddl += `  local_last_changed_at : abp_locinst_lastchange_tstmpl;\n`;
    ddl += `}\n`;

    artifacts.push(createAbapArtifact({
      projectId: project.projectId,
      artifactType: ABAP_ARTIFACT_TYPES.DDL_SOURCE,
      objectName: tableName.toUpperCase(),
      filePath: `src/tables/${lowerTable}.tabl.sql`,
      content: ddl,
      sourceEntityIds: [entity.entityId],
      dependencies: []
    }));

    // 2. Generate Draft Persistence Table DDL if Draft is enabled
    if (draftEnabled && archEntity?.draftTableName) {
      const rawDraft = String(archEntity.draftTableName).toUpperCase().replace(/[^A-Z0-9_]/g, '').replace(/^ZZ+/, 'Z');
      const draftTableName = rawDraft.length <= 16 ? rawDraft : `${tableName.slice(0, 14)}_D`;
      const lowerDraft = draftTableName.toLowerCase();
      let draftDdl = `@EndUserText.label : '${entity.businessName || entity.name} Draft Table'\n`;
      draftDdl += `@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE\n`;
      draftDdl += `@AbapCatalog.tableCategory : #TRANSPARENT\n`;
      draftDdl += `@AbapCatalog.deliveryClass : #A\n`;
      draftDdl += `@AbapCatalog.dataMaintenance : #RESTRICTED\n`;
      draftDdl += `define table ${lowerDraft} {\n`;
      draftDdl += `  key client                : abap.clnt not null;\n`;

      const seenDraftCols = new Set(['client', 'draftuuid']);
      fields = [...fields.filter((f) => f.isKey), ...fields.filter((f) => !f.isKey)];

    for (const field of fields) {
        const fieldName = toDdicFieldName(field.name);
        if (ADMIN_AND_CLIENT_COLS.has(fieldName) || seenDraftCols.has(fieldName)) continue;
        seenDraftCols.add(fieldName);
        const isDraftStatus = Boolean(
          architecture?.blueprint?.codeLists?.length &&
          (field.semanticRole === 'STATUS' || /status$/i.test(field.name || ''))
        );
        const dictType = mapAbapTypeToDictionary(field.type, isDraftStatus ? 2 : field.length, field.precision, field.scale ?? field.decimals);
        const keyPrefix = field.isKey ? 'key ' : '    ';
        const notNull = field.isKey ? ' not null;' : ';';
        if (field.type === 'abap.curr' || field.semanticRole === 'AMOUNT') {
          const cukyRef = toDdicFieldName(field.cukyField || field.currencyRef || 'currency_code');
          draftDdl += `  @Semantics.amount.currencyCode : '${lowerDraft}.${cukyRef}'\n`;
        } else if (field.type === 'abap.quan' || field.semanticRole === 'QUANTITY') {
          const unitRef = toDdicFieldName(field.unitField || field.unitRef || 'unit_code');
          draftDdl += `  @Semantics.quantity.unitOfMeasure : '${lowerDraft}.${unitRef}'\n`;
        }
        draftDdl += `  ${keyPrefix}${fieldName.padEnd(22)}: ${dictType}${notNull}\n`;
      }

      draftDdl += `  /* Administrative & ETag Tracking Fields (mirrors active table for draft BDEF mapping — G5, VERIFY_ON_S21) */\n`;
      draftDdl += `  created_by                : abp_creation_user;\n`;
      draftDdl += `  created_at                : abp_creation_tstmpl;\n`;
      draftDdl += `  last_changed_by           : abp_lastchange_user;\n`;
      draftDdl += `  last_changed_at           : abp_lastchange_tstmpl;\n`;
      draftDdl += `  local_last_changed_at     : abp_locinst_lastchange_tstmpl;\n`;
      draftDdl += `  /* Draft Administrative Key & Operational Flags */\n`;
      draftDdl += `  draftuuid                 : sysuuid_x16;\n`;
      draftDdl += `  "%admin"                  : include sych_bdl_draft_admin_inc;\n`;
      draftDdl += `}\n`;

      artifacts.push(createAbapArtifact({
        projectId: project.projectId,
        artifactType: ABAP_ARTIFACT_TYPES.DDL_SOURCE,
        objectName: draftTableName.toUpperCase(),
        filePath: `src/tables/${lowerDraft}.tabl.sql`,
        content: draftDdl,
        sourceEntityIds: [entity.entityId],
        dependencies: [tableName.toUpperCase()]
      }));
    }
  }

  return artifacts;
}
