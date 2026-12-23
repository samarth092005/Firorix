/**
 * Fiorify — GEN-05: RAP Behavior Definition Generator
 *
 * Generates ABAP RAP Behavior Definitions (BDEF) supporting Managed with Draft,
 * Managed without Draft, and Read-Only Query profiles in compliance with S/4HANA 2023.
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { RAP_PROFILES } from '../architecture/architectureContract.js';
import { formatCdsViewName, resolveBlueprintEntityNames } from './cdsViewEntityGenerator.js';
import { toDdicFieldName } from './persistenceTableGenerator.js';
import { resolveProjectRuleSpecs } from '../requirements/ruleSpecEngine.js';
import { buildAppSpec } from '../spec/appSpecBuilder.js';

function buildMappingBlock(entity, tableName) {
  const SKIP_ADMIN_FIELDS = new Set([
    'client', 'mandt',
    'createdby', 'created_by',
    'createdat', 'created_at',
    'lastchangedby', 'last_changed_by',
    'lastchangedat', 'last_changed_at',
    'locallastchangedat', 'local_last_changed_at'
  ]);
  let block = `\n  mapping for ${tableName.toLowerCase()}\n  {\n`;
  for (const f of entity.fields || []) {
    if (SKIP_ADMIN_FIELDS.has(String(f.name || '').toLowerCase())) continue;
    block += `    ${f.name.padEnd(20)} = ${toDdicFieldName(f.name)};\n`;
  }
  const isExisting = entity.persistenceStrategy === 'EXISTING_TABLE';
  const existingNames = new Set((entity.fields || []).map((f) => String(f.name || '').toLowerCase()));
  const auditPairs = [
    ['CreatedBy', 'created_by'],
    ['CreatedAt', 'created_at'],
    ['LastChangedBy', 'last_changed_by'],
    ['LastChangedAt', 'last_changed_at'],
    ['LocalLastChangedAt', 'local_last_changed_at']
  ];
  for (const [cdsName, dbCol] of auditPairs) {
    if (!isExisting || existingNames.has(cdsName.toLowerCase()) || existingNames.has(dbCol)) {
      block += `    ${cdsName.padEnd(20)} = ${dbCol};\n`;
    }
  }
  block += `  }\n`;
  return block;
}

function toAbapMethodName(prefix, title) {
  let clean = (title || 'Action')
    .replace(/^(action|validation|determination)\s*:\s*/i, '')
    .replace(/[^a-zA-Z0-9]/g, '');
  if (clean.toLowerCase().startsWith(prefix.toLowerCase())) {
    clean = clean.slice(prefix.length);
  }
  return `${prefix}${clean}`.slice(0, 30);
}

export function generateBehaviorDefinition(project, architecture) {
  const artifacts = [];
  const appSpec = buildAppSpec(project);
  const entities = appSpec.entities?.length ? appSpec.entities : (project.dataModelSpec?.entities || []);
  const relationships = project.dataModelSpec?.relationships || [];
  const requirements = project.requirementsSpec?.items || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return artifacts;

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const bp = architecture?.blueprint || project.blueprintSpec || null;
  const rootResolved = resolveBlueprintEntityNames(rootEntity, true, prefix, bp);
  const rootInterfaceName = rootResolved.interfaceName;
  const rootProjectionName = rootResolved.projectionName;
  const rootImplClass = formatCdsViewName('ZBP_I_', prefix).toUpperCase();

  const isReadOnly = architecture.selectedProfile === RAP_PROFILES.READ_ONLY_QUERY;

  if (isReadOnly) {
    // Read-only queries do not generate transactional BDEF
    return artifacts;
  }

  const isUnmanaged = architecture.selectedProfile === RAP_PROFILES.UNMANAGED_RAP;
  const draftEnabled = architecture.draftDecision?.enabled === true && !isUnmanaged;

  // 1. Root Entity Behavior Definition
  const implType = isUnmanaged ? 'unmanaged' : 'managed';
  let bdef = `${implType} implementation in class ${rootImplClass.toLowerCase()} unique;\n`;
  bdef += `strict ( 2 );\n`;
  if (draftEnabled) {
    bdef += `with draft;\n`;
  }
  bdef += `\n`;

  const rootTable = rootEntity.persistenceStrategy === 'EXISTING_TABLE' && rootEntity.tableName
    ? rootEntity.tableName
    : (architecture.rootEntity?.tableName || rootEntity.tableName || `Z${rootEntity.name.toUpperCase()}`);
  const rootDraftTable = architecture.rootEntity?.draftTableName;
  const isExistingTable = rootEntity.persistenceStrategy === 'EXISTING_TABLE';
  const rootFieldNames = new Set((rootEntity.fields || []).map((f) => String(f.name || '').toLowerCase()));
  const hasLastChangedAt = !isExistingTable || rootFieldNames.has('lastchangedat') || rootFieldNames.has('last_changed_at');
  const hasLocalLastChangedAt = !isExistingTable || rootFieldNames.has('locallastchangedat') || rootFieldNames.has('local_last_changed_at');

  bdef += `define behavior for ${rootInterfaceName} alias ${rootEntity.name}\n`;
  if (!isUnmanaged) {
    bdef += `persistent table ${rootTable.toLowerCase()}\n`;
  }
  if (draftEnabled && rootDraftTable) {
    bdef += `draft table ${rootDraftTable.toLowerCase()}\n`;
    bdef += hasLastChangedAt ? `lock master total etag LastChangedAt\n` : `lock master\n`;
  } else {
    bdef += `lock master\n`;
  }
  bdef += `authorization master ( instance )\n`;
  if (hasLocalLastChangedAt) {
    bdef += `etag master LocalLastChangedAt\n`;
  }
  bdef += `{\n`;

  // Standard CRUD operations
  bdef += `  create;\n`;
  bdef += `  update;\n`;
  bdef += `  delete;\n\n`;

  // Read-only / Mandatory fields
  const keyField = (rootEntity.fields || []).find((f) => f.isKey);
  if (keyField) {
    if (keyField.type === 'sysuuid_x16' && !isUnmanaged) {
      bdef += `  field ( readonly, numbering : managed ) ${keyField.name};\n`;
    } else if (isUnmanaged) {
      bdef += `  field ( readonly ) ${keyField.name};\n`;
    } else {
      bdef += `  field ( mandatory : create, readonly : update ) ${keyField.name};\n`;
    }
  }
  const { rules: resolvedRules, actionRules } = resolveProjectRuleSpecs(project);
  const calcReadonlyFields = resolvedRules
    .filter((r) => r.ruleType === 'CALCULATION' && r.readOnly && r.targetField && rootFieldNames.has(String(r.targetField).toLowerCase()))
    .map((r) => r.targetField);
  const auditReadonly = isExistingTable
    ? ['CreatedBy', 'CreatedAt', 'LastChangedBy', 'LastChangedAt', 'LocalLastChangedAt'].filter((af) => rootFieldNames.has(af.toLowerCase()))
    : ['CreatedBy', 'CreatedAt', 'LastChangedBy', 'LastChangedAt', 'LocalLastChangedAt'];
  const allReadonly = [...new Set([...auditReadonly, ...calcReadonlyFields])];
  if (allReadonly.length > 0) {
    bdef += `  field ( readonly ) ${allReadonly.join(', ')};\n\n`;
  } else {
    bdef += `\n`;
  }

  const isValidationReq = (r) =>
    (r.status === 'CONFIRMED' || r.status === 'APPROVED') &&
    (String(r.category || '').toUpperCase().includes('VALIDATION') ||
      Boolean(r.ruleSpec) ||
      /\b(validate|validation|mandatory field|must not be empty)\b/i.test(r.title || ''));
  const confirmedValReqs = requirements.filter(isValidationReq);
  const hasMandatoryModelFields = (rootEntity?.fields || []).some((f) => f.isMandatory && !f.isKey);
  const hasExplicitMandatoryVal = confirmedValReqs.some((r) => /mandatory|required/i.test(`${r.title || ''} ${r.description || ''}`));
  const autoMandatoryMethod = hasMandatoryModelFields && !hasExplicitMandatoryVal ? 'validateMandatoryFields' : null;

  // Draft lifecycle actions
  if (draftEnabled) {
    bdef += `  /* Draft Management Actions */\n`;
    bdef += `  draft action Edit;\n`;
    bdef += `  draft action Activate optimized;\n`;
    bdef += `  draft action Discard;\n`;
    bdef += `  draft action Resume;\n`;
    bdef += `  draft determine action Prepare\n`;
    bdef += `  {\n`;

    // Map confirmed validations to prepare phase
    for (const val of confirmedValReqs) {
      const valMethod = toAbapMethodName('validate', val.title);
      bdef += `    validation ${valMethod};\n`;
    }
    if (autoMandatoryMethod) {
      bdef += `    validation ${autoMandatoryMethod};\n`;
    }

    bdef += `  }\n\n`;
  }

  // Validations derived from confirmed requirements
  for (const v of confirmedValReqs) {
    const valMethod = toAbapMethodName('validate', v.title);
    bdef += `  /* REQ: ${v.requirementId} - ${v.title} */\n`;
    bdef += `  validation ${valMethod} on save { create; update; }\n`;
  }
  if (autoMandatoryMethod) {
    bdef += `  /* Auto-derived from mandatory data model fields */\n`;
    bdef += `  validation ${autoMandatoryMethod} on save { create; update; }\n`;
  }

  // Determinations derived from confirmed requirements
  const confirmedDetReqs = requirements.filter((r) => (r.status === 'CONFIRMED' || r.status === 'APPROVED') && r.category === 'DETERMINATION');
  for (const d of confirmedDetReqs) {
    const detMethod = toAbapMethodName('calculate', d.title);
    bdef += `  /* REQ: ${d.requirementId} - ${d.title} */\n`;
    bdef += `  determination ${detMethod} on modify { create; update; }\n`;
  }

  // Actions derived from confirmed requirements + UI customActions
  const getActionRule = (label) =>
    actionRules.find((x) => String(x.actionLabel || '').toLowerCase() === String(label || '').toLowerCase());
  const isActionForEntity = (label, entName) => {
    const ar = getActionRule(label);
    if (!ar?.targetEntity) return entName === rootEntity.name;
    return ar.targetEntity === entName;
  };
  const hasInstanceFeature = (label) => {
    const ar = getActionRule(label);
    return Boolean(ar && (ar.allowedFrom?.length || ar.blockedFrom?.length || ar.blockedFromFlag));
  };
  const abstractParamEntities = new Map();
  const resolveParamClause = (label) => {
    const ar = getActionRule(label);
    if (!ar?.parameters?.length) return '';
    const stem = toAbapMethodName('', label).replace(/[^A-Za-z0-9]/g, '').slice(0, 18) || 'Action';
    const paramEntityName = `ZA_${stem}Param`;
    if (!abstractParamEntities.has(paramEntityName)) {
      abstractParamEntities.set(paramEntityName, { paramEntityName, label, parameters: ar.parameters });
    }
    return ` parameter ${paramEntityName}`;
  };
  const emittedActions = new Set();
  const confirmedActions = requirements.filter((r) => (r.status === 'CONFIRMED' || r.status === 'APPROVED') && r.category === 'ACTION');
  for (const a of confirmedActions) {
    if (!isActionForEntity(a.title, rootEntity.name)) continue;
    const actMethod = toAbapMethodName('execute', a.title);
    emittedActions.add(actMethod.toUpperCase());
    const featClause = hasInstanceFeature(a.title) ? ' ( features : instance )' : '';
    const paramClause = resolveParamClause(a.title);
    bdef += `  /* REQ: ${a.requirementId} - ${a.title} */\n`;
    bdef += `  action${featClause} ${actMethod}${paramClause} result [1] $self;\n`;
  }
  const customUiActions = project.requirementsSpec?.uiPreferences?.customActions || [];
  for (const actEntry of customUiActions) {
    const actLabel = typeof actEntry === 'string'
      ? actEntry
      : (actEntry?.label || actEntry?.title || actEntry?.name || '');
    if (!actLabel || !isActionForEntity(actLabel, rootEntity.name)) continue;
    const actMethod = toAbapMethodName('execute', actLabel);
    if (actMethod && !emittedActions.has(actMethod.toUpperCase())) {
      emittedActions.add(actMethod.toUpperCase());
      const featClause = hasInstanceFeature(actLabel) ? ' ( features : instance )' : '';
      const paramClause = resolveParamClause(actLabel);
      bdef += `  /* UI Custom Action: ${actLabel} */\n`;
      bdef += `  action${featClause} ${actMethod}${paramClause} result [1] $self;\n`;
    }
  }

  // Compositions to children
  const outgoingComps = relationships.filter((r) => r.sourceEntityId === rootEntity.entityId && r.relationshipType === 'COMPOSITION');
  for (const comp of outgoingComps) {
    const relName = comp.name.startsWith('_') ? comp.name : `_${comp.name}`;
    bdef += `\n  association ${relName} { create;`;
    if (draftEnabled) {
      bdef += ` with draft;`;
    }
    bdef += ` }\n`;
  }

  // Side effects for Fiori Elements UI auto-refresh
  if (confirmedActions.length > 0 || confirmedDetReqs.length > 0) {
    bdef += `\n  side effects {\n`;
    for (const a of confirmedActions) {
      const actMethod = toAbapMethodName('execute', a.title);
      bdef += `    action ${actMethod} affects $self;\n`;
    }
    if (confirmedDetReqs.length > 0 && keyField) {
      bdef += `    field ${keyField.name} affects $self;\n`;
    }
    bdef += `  }\n`;
  }

  if (!isUnmanaged) {
    bdef += buildMappingBlock(rootEntity, rootTable);
  }

  bdef += `}\n\n`;

  // 2. Child Entity Behavior Definitions (exclude REFERENCE check/master entities — #5, and secondary independent ROOT BOs — Task 3.2)
  const childEntities = entities.filter(
    (e) => e.entityId !== rootEntity.entityId && e.entityType !== 'REFERENCE' && e.entityType !== 'ROOT' && !e.isRoot
  );
  for (const child of childEntities) {
    const childNames = architecture.childEntities?.find((c) => c.entityId === child.entityId);
    const childViewName = resolveBlueprintEntityNames(child, false, prefix, bp).interfaceName;
    const childTable = childNames?.tableName || child.tableName || `Z${child.name.toUpperCase()}`;
    const childDraftTable = childNames?.draftTableName;

    bdef += `define behavior for ${childViewName} alias ${child.name}\n`;
    if (!isUnmanaged) {
      bdef += `persistent table ${childTable.toLowerCase()}\n`;
    }
    if (draftEnabled && childDraftTable) {
      bdef += `draft table ${childDraftTable.toLowerCase()}\n`;
    }
    bdef += `lock dependent by _${rootEntity.name}\n`;
    bdef += `authorization dependent by _${rootEntity.name}\n`;
    bdef += `etag master LocalLastChangedAt\n`;
    bdef += `{\n`;
    bdef += `  update;\n`;
    bdef += `  delete;\n`;
    // Task 3.2: Emit composition create association for grandchild nodes (e.g. Item -> ScheduleLine)
    const childOutgoingComps = relationships.filter(
      (r) => r.sourceEntityId === child.entityId && r.relationshipType === 'COMPOSITION'
    );
    for (const gComp of childOutgoingComps) {
      const gName = gComp.name?.startsWith('_') ? gComp.name : `_${gComp.name || 'SubItem'}`;
      bdef += `  association ${gName} { create;${draftEnabled ? ' with draft;' : ''} }\n`;
    }
    bdef += `\n`;

    const childKey = (child.fields || []).find((f) => f.isKey);
    if (childKey) {
      if (childKey.type === 'sysuuid_x16' && !isUnmanaged) {
        bdef += `  field ( readonly, numbering : managed ) ${childKey.name};\n`;
      } else if (isUnmanaged) {
        bdef += `  field ( readonly ) ${childKey.name};\n`;
      } else {
        bdef += `  field ( mandatory : create, readonly : update ) ${childKey.name};\n`;
      }
    }
    bdef += `  field ( readonly ) CreatedBy, CreatedAt, LastChangedBy, LastChangedAt, LocalLastChangedAt;\n`;
    const childEmitted = new Set();
    for (const a of confirmedActions) {
      if (!isActionForEntity(a.title, child.name)) continue;
      const actMethod = toAbapMethodName('execute', a.title);
      childEmitted.add(actMethod.toUpperCase());
      const featClause = hasInstanceFeature(a.title) ? ' ( features : instance )' : '';
      const paramClause = resolveParamClause(a.title);
      bdef += `  /* REQ: ${a.requirementId} - ${a.title} */\n`;
      bdef += `  action${featClause} ${actMethod}${paramClause} result [1] $self;\n`;
    }
    for (const actEntry of customUiActions) {
      const actLabel = typeof actEntry === 'string'
        ? actEntry
        : (actEntry?.label || actEntry?.title || actEntry?.name || '');
      if (!actLabel || !isActionForEntity(actLabel, child.name)) continue;
      const actMethod = toAbapMethodName('execute', actLabel);
      if (actMethod && !childEmitted.has(actMethod.toUpperCase())) {
        childEmitted.add(actMethod.toUpperCase());
        const featClause = hasInstanceFeature(actLabel) ? ' ( features : instance )' : '';
        const paramClause = resolveParamClause(actLabel);
        bdef += `  /* UI Custom Action: ${actLabel} */\n`;
        bdef += `  action${featClause} ${actMethod}${paramClause} result [1] $self;\n`;
      }
    }
    bdef += `  association _${rootEntity.name}`;
    if (draftEnabled) {
      bdef += ` { with draft; }`;
    }
    bdef += `;\n`;
    if (!isUnmanaged) {
      bdef += buildMappingBlock(child, childTable);
    }
    bdef += `}\n\n`;
  }

  artifacts.push(createAbapArtifact({
    projectId: project.projectId,
    artifactType: ABAP_ARTIFACT_TYPES.RAP_BEHAVIOR_DEFINITION,
    objectName: rootInterfaceName,
    filePath: `src/bdef/${rootInterfaceName.toLowerCase()}.bdef.asbdef`,
    content: bdef,
    sourceEntityIds: entities.map((e) => e.entityId),
    sourceRequirementIds: requirements.filter((r) => r.status === 'CONFIRMED').map((r) => r.requirementId),
    dependencies: [rootInterfaceName]
  }));

  // 3. Projection Behavior Definition (ZC_*)
  let projBdef = `projection;\n`;
  projBdef += `strict ( 2 );\n`;
  if (draftEnabled) {
    projBdef += `use draft;\n`;
  }
  projBdef += `\n`;
  projBdef += `define behavior for ${rootProjectionName} alias ${rootEntity.name}\n`;
  projBdef += `use etag\n`;
  projBdef += `{\n`;
  projBdef += `  use create;\n`;
  projBdef += `  use update;\n`;
  projBdef += `  use delete;\n\n`;

  if (draftEnabled) {
    projBdef += `  use action Edit;\n`;
    projBdef += `  use action Activate;\n`;
    projBdef += `  use action Discard;\n`;
    projBdef += `  use action Resume;\n`;
    projBdef += `  use action Prepare;\n\n`;
  }

  const projEmittedActions = new Set();
  for (const a of confirmedActions) {
    if (!isActionForEntity(a.title, rootEntity.name)) continue;
    const actMethod = toAbapMethodName('execute', a.title);
    projEmittedActions.add(actMethod.toUpperCase());
    projBdef += `  use action ${actMethod};\n`;
  }
  for (const actEntry of customUiActions) {
    const actLabel = typeof actEntry === 'string'
      ? actEntry
      : (actEntry?.label || actEntry?.title || actEntry?.name || '');
    if (!actLabel || !isActionForEntity(actLabel, rootEntity.name)) continue;
    const actMethod = toAbapMethodName('execute', actLabel);
    if (actMethod && !projEmittedActions.has(actMethod.toUpperCase())) {
      projEmittedActions.add(actMethod.toUpperCase());
      projBdef += `  use action ${actMethod};\n`;
    }
  }

  for (const comp of outgoingComps) {
    const relName = comp.name.startsWith('_') ? comp.name : `_${comp.name}`;
    projBdef += `  use association ${relName} { create;`;
    if (draftEnabled) projBdef += ` with draft;`;
    projBdef += ` }\n`;
  }
  projBdef += `}\n\n`;

  for (const child of childEntities) {
    const childProjName = resolveBlueprintEntityNames(child, false, prefix, bp).projectionName;
    projBdef += `define behavior for ${childProjName} alias ${child.name}\n`;
    projBdef += `use etag\n`;
    projBdef += `{\n`;
    projBdef += `  use update;\n`;
    projBdef += `  use delete;\n\n`;
    const childProjEmitted = new Set();
    for (const a of confirmedActions) {
      if (!isActionForEntity(a.title, child.name)) continue;
      const actMethod = toAbapMethodName('execute', a.title);
      childProjEmitted.add(actMethod.toUpperCase());
      projBdef += `  use action ${actMethod};\n`;
    }
    for (const actEntry of customUiActions) {
      const actLabel = typeof actEntry === 'string'
        ? actEntry
        : (actEntry?.label || actEntry?.title || actEntry?.name || '');
      if (!actLabel || !isActionForEntity(actLabel, child.name)) continue;
      const actMethod = toAbapMethodName('execute', actLabel);
      if (actMethod && !childProjEmitted.has(actMethod.toUpperCase())) {
        childProjEmitted.add(actMethod.toUpperCase());
        projBdef += `  use action ${actMethod};\n`;
      }
    }
    projBdef += `  use association _${rootEntity.name}`;
    if (draftEnabled) projBdef += ` { with draft; }`;
    projBdef += `;\n`;
    projBdef += `}\n\n`;
  }

  artifacts.push(createAbapArtifact({
    projectId: project.projectId,
    artifactType: ABAP_ARTIFACT_TYPES.RAP_BEHAVIOR_DEFINITION,
    objectName: rootProjectionName,
    filePath: `src/bdef/${rootProjectionName.toLowerCase()}.bdef.asbdef`,
    content: projBdef,
    sourceEntityIds: entities.map((e) => e.entityId),
    dependencies: [rootProjectionName, rootInterfaceName]
  }));

  for (const { paramEntityName, label, parameters } of abstractParamEntities.values()) {
    const fieldLines = parameters.map((p) => {
      const pName = String(p.name || 'ParamValue').replace(/[^A-Za-z0-9_]/g, '').slice(0, 30) || 'ParamValue';
      const pLabel = String(p.label || pName).replace(/'/g, "''");
      const pType = p.type === 'abap.dats'
        ? 'abap.dats'
        : p.type === 'abap.int4'
          ? 'abap.int4'
          : String(p.type || '').startsWith('abap.dec(')
            ? p.type
            : p.type === 'abap.dec'
              ? 'abap.dec(13,3)'
              : 'abap.char(120)';
      return `  @EndUserText.label: '${pLabel}'\n  ${pName} : ${pType};`;
    }).join('\n');
    const abstractCds = `@EndUserText.label: 'Action Parameters: ${String(label || '').replace(/'/g, "''")}'\ndefine abstract entity ${paramEntityName}\n{\n${fieldLines}\n}\n`;
    artifacts.push(createAbapArtifact({
      projectId: project.projectId,
      artifactType: ABAP_ARTIFACT_TYPES.CDS_INTERFACE_VIEW,
      objectName: paramEntityName,
      filePath: `src/cds/${paramEntityName.toLowerCase()}.ddls.asddls`,
      content: abstractCds,
      sourceEntityIds: [rootEntity.entityId],
      dependencies: []
    }));
  }

  return artifacts;
}
