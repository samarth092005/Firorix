/**
 * Fiorify — GEN-05: CDS View Entity Generator
 *
 * Synthesizes Clean Core ABAP CDS View Entities (define view entity)
 * separating Interface views (ZI_*), Consumption projection views (ZC_*),
 * and Metadata Extensions (.mde) for S/4HANA 2023.
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { RAP_PROFILES } from '../architecture/architectureContract.js';
import { toDdicFieldName } from './persistenceTableGenerator.js';
import { buildAppSpec } from '../spec/appSpecBuilder.js';

export function formatCdsViewName(prefixTag, rawName) {
  const clean = String(rawName || 'ENTITY')
    .replace(/^Z_[IRC]_/i, '')
    .replace(/^Z[IRC]_/i, '')
    .replace(/[^a-zA-Z0-9_]/g, '');
  const maxBody = 30 - prefixTag.length;
  const body = clean.length > maxBody ? clean.slice(0, maxBody) : clean;
  return `${prefixTag}${body}`;
}

export function formatChildCdsViewName(prefixTag, rootName, childName) {
  const cleanRoot = String(rootName || 'ROOT')
    .replace(/^Z_[IRC]_/i, '')
    .replace(/^Z[IRC]_/i, '')
    .replace(/[^a-zA-Z0-9_]/g, '');
  const cleanChild = String(childName || 'ITEM')
    .replace(/^Z_[IRC]_/i, '')
    .replace(/^Z[IRC]_/i, '')
    .replace(/[^a-zA-Z0-9_]/g, '');
  const rootPrefix = cleanRoot.replace(/(Header|Head|Hdr|Root|Doc|Order)$/i, '');
  const combined = rootPrefix.length >= 3 && cleanChild.toUpperCase().startsWith(rootPrefix.toUpperCase())
    ? `${prefixTag}${cleanChild}`
    : `${prefixTag}${cleanRoot}_${cleanChild}`;
  return combined.slice(0, 30);
}

function sanitizeBpKey(raw) {
  return String(raw || '')
    .replace(/^Z_?[IC]_/i, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase();
}

/**
 * Single naming resolver (#10) shared by CDS, BDEF, SRVD, SRVB, and BP class.
 * Looks up blueprint entities by sanitized name (never raw name) so both
 * S21-style ("Z_I_ZMMSTOCKADJ") and user-style ("StockAdj") resolve identically.
 */
export function resolveBlueprintEntityNames(ent, isRoot, prefix, blueprint) {
  const bpResolved = blueprint?.naming?.resolved || null;
  const bpEntities = blueprint?.entities || [];
  const rawName = String(ent?.name || 'Entity');
  const cleanKey = sanitizeBpKey(rawName);
  const bpEnt =
    (isRoot ? bpEntities.find((e) => e.role === 'root') || bpEntities[0] : null) ||
    bpEntities.find((e) => sanitizeBpKey(e.name) === cleanKey) ||
    bpEntities.find((e) => sanitizeBpKey(e.entitySet) === cleanKey) ||
    null;
  const resolvedEntry = bpEnt ? bpResolved?.entity?.[bpEnt.name] : null;
  return {
    interfaceName: resolvedEntry?.interfaceCds || (isRoot ? formatCdsViewName('ZI_', prefix) : formatChildCdsViewName('ZI_', prefix, rawName)),
    projectionName: resolvedEntry?.projectionCds || (isRoot ? formatCdsViewName('ZC_', prefix) : formatChildCdsViewName('ZC_', prefix, rawName)),
    entitySet: bpEnt?.entitySet || rawName,
    serviceDefinition: bpResolved?.app?.serviceDefinition || formatCdsViewName('ZUI_', prefix).toUpperCase(),
    serviceBinding: bpResolved?.app?.serviceBinding || `${bpResolved?.app?.serviceDefinition || formatCdsViewName('ZUI_', prefix).toUpperCase()}_O4`.slice(0, 26),
  };
}

export function generateCdsEntities(project, architecture) {
  const artifacts = [];
  const appSpec = buildAppSpec(project);
  const entities = appSpec.entities?.length ? appSpec.entities : (project.dataModelSpec?.entities || []);
  const relationships = project.dataModelSpec?.relationships || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return artifacts;

  const confirmedReqs = (project.requirementsSpec?.items || []).filter((r) => r.status === 'CONFIRMED');
  const rootConfirmedReqIds = confirmedReqs.map((r) => r.requirementId);

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const bp = architecture?.blueprint || project.blueprintSpec || null;
  const rootResolved = resolveBlueprintEntityNames(rootEntity, true, prefix, bp);
  const rootInterfaceName = rootResolved.interfaceName;
  const rootProjectionName = rootResolved.projectionName;

  // Helper map for entity interface and projection names (unified via blueprint resolver — #10)
  const entityNames = new Map();
  for (const ent of entities) {
    if (ent.entityType === 'REFERENCE') continue; // #5: REFERENCE entities stay associations/value helps, never child views
    const isRoot = ent.entityId === rootEntity.entityId;
    const resolved = resolveBlueprintEntityNames(ent, isRoot, prefix, bp);
    entityNames.set(ent.entityId, {
      interfaceName: resolved.interfaceName,
      projectionName: resolved.projectionName,
      entitySet: resolved.entitySet,
      tableName: (isRoot ? architecture.rootEntity?.tableName : architecture.childEntities?.find((c) => c.entityId === ent.entityId)?.tableName) || ent.tableName || `Z${ent.name.toUpperCase().slice(0, 15)}`
    });
  }

  // -----------------------------------------------------------
  // 1. Generate Interface View Entities (ZI_*)
  // -----------------------------------------------------------
  for (const ent of entities) {
    if (ent.entityType === 'REFERENCE') continue; // #5: REFERENCE entities stay associations/value helps, never child views
    const isRoot = ent.entityId === rootEntity.entityId;
    const names = entityNames.get(ent.entityId);
    const viewName = names.interfaceName;
    const tableName = names.tableName.toLowerCase();

    // Outgoing compositions & associations
    const outgoingRels = relationships.filter((r) => r.sourceEntityId === ent.entityId);
    const incomingCompositions = relationships.filter((r) => r.targetEntityId === ent.entityId && r.relationshipType === 'COMPOSITION');
    const parentRel = incomingCompositions[0] || null;

    const sizeCategory = (ent.fields?.length || 0) > 25 ? '#L' : ((ent.fields?.length || 0) > 10 ? '#M' : '#S');
    const dataClass = architecture.selectedProfile === RAP_PROFILES.READ_ONLY_QUERY ? '#MASTER' : '#TRANSACTIONAL';
    const serviceQuality = isRoot ? '#X' : '#A';

    let cds = `@AccessControl.authorizationCheck: #CHECK\n`;
    cds += `@VDM.viewType: #BASIC\n`;
    cds += `@EndUserText.label: '${ent.businessName || ent.name} Interface View'\n`;
    cds += `@Metadata.ignorePropagatedAnnotations: true\n`;
    cds += `@ObjectModel.usageType: {\n`;
    cds += `  serviceQuality: ${serviceQuality},\n`;
    cds += `  sizeCategory: ${sizeCategory},\n`;
    cds += `  dataClass: ${dataClass}\n`;
    cds += `}\n`;

    if (isRoot) {
      cds += `define root view entity ${viewName}\n`;
    } else {
      cds += `define view entity ${viewName}\n`;
    }

    cds += `  as select from ${tableName}\n`;

    // Add associations and compositions headers
    const entityFieldNames = new Set((ent.fields || []).map((f) => f.name));
    const exposedAssocs = [];
    for (const rel of outgoingRels) {
      const targetNames = entityNames.get(rel.targetEntityId);
      const targetCds = targetNames ? targetNames.interfaceName : (rel.targetEntity || 'I_Currency');
      const relName = rel.name.startsWith('_') ? rel.name : `_${rel.name}`;

      if (rel.relationshipType === 'COMPOSITION') {
        cds += `  composition [0..*] of ${targetCds} as ${relName}\n`;
        exposedAssocs.push(relName);
      } else {
        const card = rel.cardinality || '[0..1]';
        const sourceF = rel.mapping?.[0]?.sourceField;
        const targetF = rel.mapping?.[0]?.targetField || sourceF;
        if (!sourceF || !entityFieldNames.has(sourceF)) continue;
        cds += `  association ${card} to ${targetCds} as ${relName}\n`;
        cds += `    on $projection.${sourceF} = ${relName}.${targetF}\n`;
        exposedAssocs.push(relName);
      }
    }

    // Task 3.2: If child/grandchild, associate to IMMEDIATE parent (_Parent) AND to root (_Root) for 3+ levels
    if (!isRoot && parentRel) {
      const parentEnt = entities.find((e) => e.entityId === parentRel.sourceEntityId) || rootEntity;
      const parentNames = entityNames.get(parentEnt.entityId);
      const parentCds = parentNames?.interfaceName || rootInterfaceName;
      const parentUuidField = (parentEnt.fields || []).find((f) => f.type === 'sysuuid_x16' || /uuid$/i.test(f.name))?.name
        || (parentEnt.fields || []).find((f) => f.isKey)?.name
        || `${parentEnt.name}UUID`;
      const childParentKey = (ent.fields || []).find((f) => f.semanticRole === 'PARENT_KEY' || /^parent_?uuid$/i.test(f.name))?.name || 'ParentUUID';
      const mappedSource = parentRel.mapping?.[0]?.sourceField;
      const mappedTarget = parentRel.mapping?.[0]?.targetField;
      const isBadItemJoin = mappedTarget && (/itemno|itemid|lineitem|bookingid/i.test(mappedTarget) || (/uuid/i.test(parentUuidField) && !/uuid/i.test(mappedTarget)));
      const parentField = (!mappedSource || isBadItemJoin) ? parentUuidField : mappedSource;
      const childField = (!mappedTarget || isBadItemJoin) ? childParentKey : mappedTarget;
      cds += `  association to parent ${parentCds} as _${parentEnt.name}\n`;
      cds += `    on $projection.${childField} = _${parentEnt.name}.${parentField}\n`;
      if (parentEnt.entityId !== rootEntity.entityId) {
        const rootUuidField = (rootEntity.fields || []).find((f) => f.type === 'sysuuid_x16' || /uuid$/i.test(f.name))?.name
          || (rootEntity.fields || []).find((f) => f.isKey)?.name
          || `${rootEntity.name}UUID`;
        const childRootKey = (ent.fields || []).find((f) => /^root_?uuid$/i.test(f.name))?.name || 'RootUUID';
        cds += `  association [1..1] to ${rootInterfaceName} as _${rootEntity.name}\n`;
        cds += `    on $projection.${childRootKey} = _${rootEntity.name}.${rootUuidField}\n`;
      }
    }

    cds += `{\n`;

    // Fields (skip audit columns emitted unconditionally below to prevent G3 duplicate CDS elements)
    const AUDIT_COLS = new Set([
      'created_by', 'createdby', 'created_at', 'createdat',
      'last_changed_by', 'lastchangedby', 'last_changed_at', 'lastchangedat',
      'local_last_changed_at', 'locallastchangedat'
    ]);
    const emittedAliases = new Set();
    for (const f of ent.fields || []) {
      const colName = toDdicFieldName(f.name);
      const alias = f.name;
      if (AUDIT_COLS.has(colName) || AUDIT_COLS.has(String(alias || '').toLowerCase()) || emittedAliases.has(String(alias || '').toLowerCase())) {
        continue;
      }
      emittedAliases.add(String(alias || '').toLowerCase());
      const isKey = f.isKey;
      const keyPrefix = isKey ? 'key ' : '    ';

      // Check semantic currency / unit annotations (by semanticRole OR DDIC type)
      if (f.semanticRole === 'AMOUNT' || f.type === 'abap.curr') {
        const ref = f.cukyField || f.currencyRef || 'CurrencyCode';
        cds += `  @Semantics.amount.currencyCode: '${ref}'\n`;
      } else if (f.semanticRole === 'QUANTITY' || f.type === 'abap.quan') {
        const ref = f.unitField || f.unitRef || 'UnitCode';
        cds += `  @Semantics.quantity.unitOfMeasure: '${ref}'\n`;
      }

      cds += `  ${keyPrefix}${colName.padEnd(20)} as ${alias},\n`;
    }

    // Administrative audit fields
    cds += `  /* Audit fields */\n`;
    cds += `  @Semantics.user.createdBy: true\n`;
    cds += `  created_by           as CreatedBy,\n`;
    cds += `  @Semantics.systemDateTime.createdAt: true\n`;
    cds += `  created_at           as CreatedAt,\n`;
    cds += `  @Semantics.user.lastChangedBy: true\n`;
    cds += `  last_changed_by      as LastChangedBy,\n`;
    cds += `  @Semantics.systemDateTime.lastChangedAt: true\n`;
    cds += `  last_changed_at      as LastChangedAt,\n`;
    cds += `  @Semantics.systemDateTime.localInstanceLastChangedAt: true\n`;
    cds += `  local_last_changed_at as LocalLastChangedAt,\n\n`;

    // Association exposures
    if (exposedAssocs.length > 0 || (!isRoot && parentRel)) {
      cds += `  /* Associations & Compositions */\n`;
      for (const relName of exposedAssocs) {
        cds += `  ${relName},\n`;
      }
      if (!isRoot && parentRel) {
        cds += `  _${rootEntity.name}\n`;
      } else {
        cds = cds.replace(/,(\s*)$/, '$1');
      }
    } else {
      cds = cds.replace(/,(\s*)$/, '$1');
    }

    cds += `}\n`;

    artifacts.push(createAbapArtifact({
      projectId: project.projectId,
      artifactType: isRoot ? ABAP_ARTIFACT_TYPES.CDS_INTERFACE_VIEW : ABAP_ARTIFACT_TYPES.CDS_CHILD_VIEW,
      objectName: viewName,
      filePath: `src/cds/${viewName.toLowerCase()}.ddls.asddls`,
      content: cds,
      sourceEntityIds: [ent.entityId],
      sourceRequirementIds: isRoot ? rootConfirmedReqIds : [],
      dependencies: [tableName.toUpperCase()]
    }));
  }

  // -----------------------------------------------------------
  // 2. Generate Consumption / Projection Views (ZC_*)
  // -----------------------------------------------------------
  for (const ent of entities) {
    if (ent.entityType === 'REFERENCE') continue; // #5: REFERENCE entities stay associations/value helps, never child views
    const isRoot = ent.entityId === rootEntity.entityId;
    const names = entityNames.get(ent.entityId);
    const projName = names.projectionName;
    const ifaceName = names.interfaceName;

    const outgoingRels = relationships.filter((r) => r.sourceEntityId === ent.entityId);
    const incomingCompositions = relationships.filter((r) => r.targetEntityId === ent.entityId && r.relationshipType === 'COMPOSITION');
    const parentRel = incomingCompositions[0] || null;

    // #26: Ensure @Search.searchable: true is ONLY emitted when at least one non-UUID field has @Search.defaultSearchElement: true
    const isUuidFieldFn = (fld) => fld.type === 'sysuuid_x16' || /uuid$/i.test(fld.name || '');
    const explicitSearchFields = (ent.fields || []).filter(
      (fld) => !isUuidFieldFn(fld) && (fld.semanticRole === 'DOCUMENT_NUMBER' || fld.semanticRole === 'TITLE' || fld.isKey || /^(description|name|title)$/i.test(fld.name || ''))
    );
    const fallbackSearchField = explicitSearchFields.length === 0
      ? (ent.fields || []).find((fld) => !isUuidFieldFn(fld) && !/curr|quan|dats|tims|bool/i.test(String(fld.type || '')))
      : null;
    const searchFieldNames = new Set(
      (explicitSearchFields.length > 0 ? explicitSearchFields : (fallbackSearchField ? [fallbackSearchField] : [])).map((fld) => fld.name)
    );

    let projCds = `@AccessControl.authorizationCheck: #CHECK\n`;
    projCds += `@VDM.viewType: #CONSUMPTION\n`;
    projCds += `@EndUserText.label: '${ent.businessName || ent.name} Projection View'\n`;
    projCds += `@Metadata.allowExtensions: true\n`;
    if (searchFieldNames.size > 0) {
      projCds += `@Search.searchable: true\n`;
    }

    if (isRoot) {
      projCds += `define root view entity ${projName}\n`;
      if (architecture.selectedProfile !== RAP_PROFILES.READ_ONLY_QUERY) {
        projCds += `  provider contract transactional_query\n`;
      }
    } else {
      projCds += `define view entity ${projName}\n`;
    }

    projCds += `  as projection on ${ifaceName}\n`;
    projCds += `{\n`;

    // Projected fields
    for (const f of ent.fields || []) {
      const isKey = f.isKey;
      const keyPrefix = isKey ? 'key ' : '    ';
      const alias = f.name;

      if (searchFieldNames.has(f.name)) {
        projCds += `  @Search.defaultSearchElement: true\n`;
        projCds += `  @Search.fuzzinessThreshold: 0.8\n`;
      }
      if (f.semanticRole === 'AMOUNT' || f.type === 'abap.curr') {
        const ref = f.cukyField || f.currencyRef || 'CurrencyCode';
        projCds += `  @Semantics.amount.currencyCode: '${ref}'\n`;
      } else if (f.semanticRole === 'QUANTITY' || f.type === 'abap.quan') {
        const ref = f.unitField || f.unitRef || 'UnitCode';
        projCds += `  @Semantics.quantity.unitOfMeasure: '${ref}'\n`;
      }

      // Check requirement-bound VALUE_HELP_BINDING ruleSpec first, then SAP C1 defaults
      const reqVh = (project.requirementsSpec?.items || []).find(
        (r) => r.status === 'CONFIRMED' && r.ruleSpec?.ruleType === 'VALUE_HELP_BINDING' &&
               String(r.ruleSpec?.targetField || '').toLowerCase() === String(f.name || '').toLowerCase()
      );
      if (reqVh?.ruleSpec?.valueHelpEntity) {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: '${reqVh.ruleSpec.valueHelpEntity}', element: '${reqVh.ruleSpec.valueHelpElement || f.name}' } }]\n`;
      } else if (f.valueHelpEntity) {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: '${f.valueHelpEntity}', element: '${f.valueHelpElement || f.name}' } }]\n`;
      } else if (f.type === 'abap.cuky' || f.semanticRole === 'CURRENCY_CODE') {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: 'I_CurrencyStdVH', element: 'Currency' } }]\n`;
      } else if (f.type === 'abap.unit' || f.semanticRole === 'UNIT_CODE') {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: 'I_UnitOfMeasureStdVH', element: 'UnitOfMeasure' } }]\n`;
      } else if (/companycode|bukrs/i.test(f.name)) {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: 'I_CompanyCodeStdVH', element: 'CompanyCode' } }]\n`;
      } else if (/supplier|vendor|lifnr/i.test(f.name) && !/name/i.test(f.name)) {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: 'I_SupplierStdVH', element: 'Supplier' } }]\n`;
      } else if (/customer|kunnr/i.test(f.name) && !/name/i.test(f.name)) {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: 'I_CustomerStdVH', element: 'Customer' } }]\n`;
      } else if (/plant|werks/i.test(f.name)) {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: 'I_PlantStdVH', element: 'Plant' } }]\n`;
      } else if (/material|product|matnr/i.test(f.name) && !/name|desc/i.test(f.name)) {
        projCds += `  @Consumption.valueHelpDefinition: [{ entity: { name: 'I_ProductStdVH', element: 'Product' } }]\n`;
      }

      if (f.textElement) {
        projCds += `  @ObjectModel.text.element: ['${f.textElement}']\n`;
      }

      projCds += `  ${keyPrefix}${alias},\n`;
    }

    projCds += `  LocalLastChangedAt,\n\n`;

    // Compositions redirected to child projections
    for (const rel of outgoingRels) {
      const relName = rel.name.startsWith('_') ? rel.name : `_${rel.name}`;
      const targetNames = entityNames.get(rel.targetEntityId);

      if (rel.relationshipType === 'COMPOSITION' && targetNames) {
        projCds += `  /* Redirected Composition */\n`;
        projCds += `  ${relName} : redirected to composition child ${targetNames.projectionName},\n`;
      } else {
        projCds += `  ${relName},\n`;
      }
    }

    if (!isRoot && parentRel) {
      projCds += `  /* Redirected Parent */\n`;
      projCds += `  _${rootEntity.name} : redirected to parent ${rootProjectionName}\n`;
    } else {
      projCds = projCds.replace(/,(\s*)$/, '$1');
    }

    projCds += `}\n`;

    artifacts.push(createAbapArtifact({
      projectId: project.projectId,
      artifactType: ABAP_ARTIFACT_TYPES.CDS_PROJECTION_VIEW,
      objectName: projName,
      filePath: `src/cds/${projName.toLowerCase()}.ddls.asddls`,
      content: projCds,
      sourceEntityIds: [ent.entityId],
      sourceRequirementIds: isRoot ? rootConfirmedReqIds : [],
      dependencies: [ifaceName]
    }));

    // -----------------------------------------------------------
    // 3. Generate Metadata Extension (ZC_*.mde)
    // -----------------------------------------------------------
    let mde = `@Metadata.layer: #CORE\n`;
    const isUuid = (fld) => fld?.type === 'sysuuid_x16' || /uuid$/i.test(fld?.name || '');
    mde += `/* Annotation owner: aligned with AppBlueprint v2 (#12) — review before activating on S21 (VERIFY_ON_S21) */\n`;
    mde += `@UI: {\n`;
    mde += `  headerInfo: {\n`;
    mde += `    typeName: '${ent.businessName || ent.name}',\n`;
    mde += `    typeNamePlural: '${ent.businessName || ent.name}s',\n`;
    const titleField = (ent.fields || []).find((f) => !isUuid(f) && (f.semanticRole === 'DOCUMENT_NUMBER' || f.isKey))?.name
      || (ent.fields || []).find((f) => !isUuid(f))?.name
      || ent.fields?.[0]?.name
      || 'ID';
    mde += `    title: { type: #STANDARD, value: '${titleField}' }\n`;
    mde += `  }\n`;
    mde += `}\n`;
    mde += `annotate view ${projName} with {\n`;

    // Facet annotations for Object Page
    if (isRoot) {
      mde += `  @UI.facet: [\n`;
      mde += `    { id: 'GeneralData', purpose: #STANDARD, type: #IDENTIFICATION_REFERENCE, label: 'General Information', position: 10 }\n`;
      const childRels = outgoingRels.filter((r) => r.relationshipType === 'COMPOSITION');
      let facetPos = 20;
      for (const cr of childRels) {
        const targetEnt = entities.find((e) => e.entityId === cr.targetEntityId);
        const relName = cr.name.startsWith('_') ? cr.name : `_${cr.name}`;
        const facetId = childRels.length === 1 ? 'ItemsData' : `ItemsData_${targetEnt?.name || facetPos}`;
        mde += `   ,{ id: '${facetId}', purpose: #STANDARD, type: #LINEITEM_REFERENCE, label: '${targetEnt?.businessName || 'Items'}', position: ${facetPos}, targetElement: '${relName}' }\n`;
        facetPos += 10;
      }
      mde += `  ]\n\n`;
    }

    const mdeActions = [];
    if (isRoot) {
      const seenMdeActions = new Set();
      const confirmedActionReqs = (project.requirementsSpec?.items || []).filter(
        (r) => (r.status === 'CONFIRMED' || r.status === 'APPROVED') && r.category === 'ACTION'
      );
      const customUiActs = project.requirementsSpec?.uiPreferences?.customActions || [];
      for (const actEntry of [
        ...confirmedActionReqs.map((r) => r.title),
        ...customUiActs.map((a) => (typeof a === 'string' ? a : (a?.label || a?.title || a?.name || '')))
      ]) {
        if (!actEntry) continue;
        let clean = String(actEntry)
          .replace(/^(action|validation|determination)\s*:\s*/i, '')
          .replace(/[^a-zA-Z0-9]/g, '');
        if (clean.toLowerCase().startsWith('execute')) clean = clean.slice(7);
        const dataAction = `execute${clean || 'Action'}`.slice(0, 30);
        if (seenMdeActions.has(dataAction.toUpperCase())) continue;
        seenMdeActions.add(dataAction.toUpperCase());
        mdeActions.push({ dataAction, label: String(actEntry).replace(/'/g, "''") });
      }
    }

    let lineItemPos = 10;
    let identPos = 10;
    for (const f of ent.fields || []) {
      const hiddenTechKey = isUuid(f);
      const isStatus = f.semanticRole === 'STATUS' || /status/i.test(f.name || '');
      const actionEntries = isRoot && !hiddenTechKey && lineItemPos === 10 && mdeActions.length > 0
        ? mdeActions.map((a, idx) => `, { position: ${lineItemPos + idx + 1}, type: #FOR_ACTION, dataAction: '${a.dataAction}', label: '${a.label}' }`).join('')
        : '';
      const critEntry = isStatus ? `, criticality: '${f.name}Criticality'` : '';
      if (hiddenTechKey) {
        mde += `  @UI.hidden: true\n`;
      } else {
        mde += `  @UI: {\n`;
        mde += `    lineItem: [ { position: ${lineItemPos}, label: '${f.label || f.name}'${critEntry} }${actionEntries} ],\n`;
        mde += `    identification: [ { position: ${identPos}, label: '${f.label || f.name}'${critEntry} }${actionEntries} ]\n`;
        if (f.semanticRole === 'DOCUMENT_NUMBER' || f.isKey || isStatus || lineItemPos <= 20) {
          mde += `   ,selectionField: [ { position: ${lineItemPos} } ]\n`;
        }
        mde += `  }\n`;
        lineItemPos += 10;
        identPos += 10;
      }
      mde += `  ${f.name};\n\n`;
    }

    mde += `}\n`;

    artifacts.push(createAbapArtifact({
      projectId: project.projectId,
      artifactType: ABAP_ARTIFACT_TYPES.CDS_METADATA_EXTENSION,
      objectName: `${projName}_MDE`,
      filePath: `src/mde/${projName.toLowerCase()}.ddlx.asddlxs`,
      content: mde,
      sourceEntityIds: [ent.entityId],
      dependencies: [projName]
    }));
  }

  return artifacts;
}
