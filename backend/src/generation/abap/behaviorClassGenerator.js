/**
 * Fiorify — GEN-05: Behavior Implementation Skeleton Generator (Sprint 13.3 / REM-GEN-01)
 *
 * Generates the ABAP Class skeleton (BP_I_*) providing local handler and saver
 * implementations with defensive EML scaffolding, %tky key consistency handling,
 * and explicit developer handover markers.
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { RAP_PROFILES } from '../architecture/architectureContract.js';
import { formatCdsViewName, resolveBlueprintEntityNames } from './cdsViewEntityGenerator.js';
import { defaultAiArchitectService } from '../../services/ai/aiArchitectService.js';
import { getSapTechnicalMetadata } from '../../services/standardTransactionKnowledge.js';
import { resolveRequirementRules, resolveActionLifecycleRules } from '../requirements/ruleSpecEngine.js';
import { buildAppSpec } from '../spec/appSpecBuilder.js';

function toAbapMethodName(prefix, title) {
  let clean = (title || 'Action')
    .replace(/^(action|validation|determination)\s*:\s*/i, '')
    .replace(/[^a-zA-Z0-9]/g, '');
  if (clean.toLowerCase().startsWith(prefix.toLowerCase())) {
    clean = clean.slice(prefix.length);
  }
  return `${prefix}${clean}`.slice(0, 30);
}

function sanitizeAbapIdent(raw, fallback = 'Field') {
  let clean = String(raw || '').replace(/[^a-zA-Z0-9_]/g, '');
  if (!clean) clean = fallback;
  if (/^[0-9]/.test(clean)) clean = `F_${clean}`;
  return clean.slice(0, 30);
}

export function generateBehaviorImplementationClass(project, architecture, options = {}) {
  const aiOverrides = options.aiOverrides || {};
  const artifacts = [];
  const appSpec = buildAppSpec(project);
  const entities = appSpec.entities?.length ? appSpec.entities : (project.dataModelSpec?.entities || []);
  const requirements = project.requirementsSpec?.items || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return artifacts;

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const bp = architecture?.blueprint || project.blueprintSpec || null;
  const rootInterfaceName = resolveBlueprintEntityNames(rootEntity, true, prefix, bp).interfaceName;
  const className = formatCdsViewName('ZBP_I_', prefix).toUpperCase();

  const confirmedValidations = requirements.filter(
    (r) =>
      (r.status === 'CONFIRMED' || r.status === 'APPROVED') &&
      (String(r.category || '').toUpperCase().includes('VALIDATION') ||
        Boolean(r.ruleSpec) ||
        /\b(validate|validation|mandatory field|must not be empty)\b/i.test(r.title || ''))
  );
  const hasMandatoryModelFields = (rootEntity?.fields || []).some((f) => f.isMandatory && !f.isKey);
  const hasExplicitMandatoryVal = confirmedValidations.some((r) => /mandatory|required/i.test(`${r.title || ''} ${r.description || ''}`));
  if (hasMandatoryModelFields && !hasExplicitMandatoryVal) {
    confirmedValidations.push({
      requirementId: 'AUTO-MANDATORY',
      title: 'MandatoryFields',
      description: 'Validate mandatory fields before save.'
    });
  }
  const confirmedDeterminations = requirements.filter((r) => (r.status === 'CONFIRMED' || r.status === 'APPROVED') && r.category === 'DETERMINATION');
  const rawConfirmedActions = requirements.filter((r) => (r.status === 'CONFIRMED' || r.status === 'APPROVED') && r.category === 'ACTION');
  const seenActionMethods = new Set();
  const confirmedActions = [];
  for (const a of rawConfirmedActions) {
    const m = toAbapMethodName('execute', a.title).toUpperCase();
    if (!seenActionMethods.has(m)) {
      seenActionMethods.add(m);
      confirmedActions.push(a);
    }
  }
  const customUiActions = project.requirementsSpec?.uiPreferences?.customActions || [];
  for (const actEntry of customUiActions) {
    const actLabel = typeof actEntry === 'string'
      ? actEntry
      : (actEntry?.label || actEntry?.title || actEntry?.name || '');
    if (!actLabel) continue;
    const m = toAbapMethodName('execute', actLabel).toUpperCase();
    if (!seenActionMethods.has(m)) {
      seenActionMethods.add(m);
      confirmedActions.push({ requirementId: 'UI-ACTION', title: actLabel });
    }
  }

  const isUnmanaged = architecture?.selectedProfile === RAP_PROFILES.UNMANAGED_RAP;

  const developerCompletionMethods = ['get_instance_authorizations'];

  let code = `CLASS ${className.toLowerCase()} DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF ${rootInterfaceName.toLowerCase()}.\n`;
  code += `ENDCLASS.\n\n`;
  code += `CLASS ${className.toLowerCase()} IMPLEMENTATION.\n`;
  code += `ENDCLASS.\n\n`;

  // Local Handler Definition & Implementation
  code += `" =====================================================================\n`;
  code += `" Local Handler Definition for ${rootEntity.name}\n`;
  code += `" =====================================================================\n`;
  code += `CLASS lhc_${rootEntity.name.toLowerCase()} DEFINITION INHERITING FROM cl_abap_behavior_handler.\n`;
  const actionRules = resolveActionLifecycleRules(project, rootEntity.fields || []);
  const featureControlledActions = confirmedActions.filter((a) => {
    const ar = actionRules.find((x) => String(x.actionLabel || '').toLowerCase() === String(a.title || '').toLowerCase());
    return Boolean(ar && (ar.allowedFrom?.length || ar.blockedFrom?.length || ar.blockedFromFlag));
  });

  code += `  PRIVATE SECTION.\n`;
  code += `    METHODS get_instance_authorizations FOR INSTANCE AUTHORIZATION\n`;
  code += `      IMPORTING keys REQUEST requested_authorizations FOR ${rootEntity.name} RESULT result.\n\n`;
  if (featureControlledActions.length > 0) {
    code += `    METHODS get_instance_features FOR INSTANCE FEATURES\n`;
    code += `      IMPORTING keys REQUEST requested_features FOR ${rootEntity.name} RESULT result.\n\n`;
    developerCompletionMethods.push('get_instance_features');
  }

  if (isUnmanaged) {
    code += `    " UNMANAGED RAP CRUD Operations\n`;
    code += `    METHODS create FOR MODIFY\n`;
    code += `      IMPORTING entities FOR CREATE ${rootEntity.name}.\n\n`;
    code += `    METHODS update FOR MODIFY\n`;
    code += `      IMPORTING entities FOR UPDATE ${rootEntity.name}.\n\n`;
    code += `    METHODS delete FOR MODIFY\n`;
    code += `      IMPORTING keys FOR DELETE ${rootEntity.name} RESULT result.\n\n`;
    code += `    METHODS read FOR READ\n`;
    code += `      IMPORTING keys FOR READ ${rootEntity.name} RESULT result.\n\n`;
    code += `    METHODS lock FOR LOCK\n`;
    code += `      IMPORTING keys FOR LOCK ${rootEntity.name}.\n\n`;
    developerCompletionMethods.push('create', 'update', 'delete', 'read', 'lock');
  }

  for (const v of confirmedValidations) {
    const mName = toAbapMethodName('validate', v.title).toLowerCase();
    code += `    " Implements Requirement: ${v.requirementId}\n`;
    code += `    METHODS ${mName} FOR VALIDATE ON SAVE\n`;
    code += `      IMPORTING keys FOR ${rootEntity.name}~${mName}.\n\n`;
    developerCompletionMethods.push(mName);
  }

  for (const d of confirmedDeterminations) {
    const mName = toAbapMethodName('calculate', d.title).toLowerCase();
    code += `    " Implements Requirement: ${d.requirementId}\n`;
    code += `    METHODS ${mName} FOR DETERMINE ON MODIFY\n`;
    code += `      IMPORTING keys FOR ${rootEntity.name}~${mName}.\n\n`;
    developerCompletionMethods.push(mName);
  }

  for (const a of confirmedActions) {
    const mName = toAbapMethodName('execute', a.title).toLowerCase();
    code += `    " Implements Requirement: ${a.requirementId}\n`;
    code += `    METHODS ${mName} FOR MODIFY\n`;
    code += `      IMPORTING keys FOR ACTION ${rootEntity.name}~${mName} RESULT result.\n\n`;
    developerCompletionMethods.push(mName);
  }

  code += `ENDCLASS.\n\n`;

  // Local Handler Implementation
  code += `CLASS lhc_${rootEntity.name.toLowerCase()} IMPLEMENTATION.\n\n`;

  // get_instance_authorizations
  const resolvedAuthObject = String(
    project.securitySpec?.authObject ||
    architecture?.security?.authObject ||
    architecture?.blueprint?.naming?.resolved?.app?.authorizationObject ||
    architecture?.blueprint?.naming?.resolved?.authObject ||
    `Z${String(prefix || 'CUST').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7)}_AO`
  ).toUpperCase().slice(0, 10);
  code += `  METHOD get_instance_authorizations.\n`;
  code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
  code += `    " VERIFY_ON_S21: Create/configure SU21 auth object '${resolvedAuthObject}' & org-level fields (e.g. Plant/BUKRS)\n`;
  code += `    " SEC-RAP-01: Explicit Deny-by-Default Instance Authorization Guardrail\n`;
  code += `    LOOP AT keys ASSIGNING FIELD-SYMBOL(<ls_key>).\n`;
  code += `      DATA(lv_update_allowed) = if_abap_behv=>auth-unauthorized.\n`;
  code += `      DATA(lv_delete_allowed) = if_abap_behv=>auth-unauthorized.\n\n`;
  code += `      " Project Authorization Check (Activity 02 = Change) — VERIFY_ON_S21\n`;
  code += `      AUTHORITY-CHECK OBJECT '${resolvedAuthObject}'\n`;
  code += `        ID 'ACTVT' FIELD '02'.\n`;
  code += `      IF sy-subrc = 0.\n`;
  code += `        lv_update_allowed = if_abap_behv=>auth-allowed.\n`;
  code += `      ENDIF.\n\n`;
  code += `      " Project Authorization Check (Activity 06 = Delete) — VERIFY_ON_S21\n`;
  code += `      AUTHORITY-CHECK OBJECT '${resolvedAuthObject}'\n`;
  code += `        ID 'ACTVT' FIELD '06'.\n`;
  code += `      IF sy-subrc = 0.\n`;
  code += `        lv_delete_allowed = if_abap_behv=>auth-allowed.\n`;
  code += `      ENDIF.\n\n`;
  code += `      APPEND VALUE #( %tky = <ls_key>-%tky\n`;
  code += `                      %update = lv_update_allowed\n`;
  code += `                      %delete = lv_delete_allowed\n`;
  code += `                    ) TO result.\n`;
  code += `    ENDLOOP.\n`;
  code += `  ENDMETHOD.\n\n`;

  if (featureControlledActions.length > 0) {
    const featRules = featureControlledActions.map((fa) => actionRules.find((x) => String(x.actionLabel || '').toLowerCase() === String(fa.title || '').toLowerCase())).filter(Boolean);
    const readFieldsSet = new Set();
    const fallbackStatusField = (rootEntity.fields || []).find((f) => f.semanticRole === 'STATUS' || /status/i.test(f.name || ''))?.name || 'Status';
    for (const ar of featRules) {
      if (ar.blockedFromFlag?.field) readFieldsSet.add(sanitizeAbapIdent(ar.blockedFromFlag.field, 'Cancelled'));
      else readFieldsSet.add(fallbackStatusField);
    }
    const featReadFields = [...readFieldsSet].join(' ');
    const featEntityLower = (featRules.find((ar) => ar.targetEntity)?.targetEntity || rootEntity.name).toLowerCase();
    code += `  METHOD get_instance_features.\n`;
    code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
    code += `      ENTITY ${featEntityLower}\n`;
    code += `      FIELDS ( ${featReadFields} ) WITH CORRESPONDING #( keys )\n`;
    code += `      RESULT DATA(lt_entities).\n\n`;
    code += `    result = VALUE #( FOR ls_ent IN lt_entities (\n`;
    code += `      %tky = ls_ent-%tky\n`;
    const bpStatusValues = architecture?.blueprint?.codeLists?.find(
      (c) => c.id === architecture?.blueprint?.lifecycle?.codeList
    )?.values || [];
    const toBpStatusCode = (rawVal) => {
      const s = String(rawVal || '').trim();
      if (/^\d{2}$/.test(s)) return s;
      const up = s.toUpperCase();
      const byText = bpStatusValues.find((v) => String(v.text || '').toUpperCase().includes(up) || up.includes(String(v.text || '').toUpperCase()));
      if (byText?.code) return byText.code;
      if (up.includes('DRAFT') || up.includes('NEW') || up.includes('PREP')) return '01';
      if (up.includes('SUBMIT') || up.includes('REVIEW') || up.includes('PEND')) return '02';
      if (up.includes('APPROV') || up.includes('RELEAS') || up.includes('CONFIRM')) return '03';
      if (up.includes('COMPLET') || up.includes('POST')) return '04';
      if (up.includes('REJECT')) return '05';
      if (up.includes('CLOS')) return '06';
      if (up.includes('CANCEL')) return '07';
      return s;
    };
    for (const fa of featureControlledActions) {
      const mName = toAbapMethodName('execute', fa.title).toLowerCase();
      const ar = actionRules.find((x) => String(x.actionLabel || '').toLowerCase() === String(fa.title || '').toLowerCase());
      if (ar?.allowedFrom?.length) {
        const conds = ar.allowedFrom.map((s) => `ls_ent-${fallbackStatusField} = '${toBpStatusCode(s).replace(/'/g, "''")}'`).join(' OR ');
        code += `      %action-${mName} = COND #( WHEN ${conds} THEN if_abap_behv=>fc-o-enabled ELSE if_abap_behv=>fc-o-disabled )\n`;
      } else if (ar?.blockedFrom?.length) {
        const conds = ar.blockedFrom.map((s) => `ls_ent-${fallbackStatusField} = '${toBpStatusCode(s).replace(/'/g, "''")}'`).join(' OR ');
        code += `      %action-${mName} = COND #( WHEN ${conds} THEN if_abap_behv=>fc-o-disabled ELSE if_abap_behv=>fc-o-enabled )\n`;
      } else if (ar?.blockedFromFlag?.field && ar?.blockedFromFlag?.value) {
        const fField = sanitizeAbapIdent(ar.blockedFromFlag.field, 'Cancelled');
        const rhs = ar.blockedFromFlag.value === 'abap_true' ? 'abap_true' : `'${String(ar.blockedFromFlag.value).replace(/'/g, "''")}'`;
        code += `      %action-${mName} = COND #( WHEN ls_ent-${fField} = ${rhs} THEN if_abap_behv=>fc-o-disabled ELSE if_abap_behv=>fc-o-enabled )\n`;
      }
    }
    code += `    ) ).\n`;
    code += `  ENDMETHOD.\n\n`;
  }

  if (isUnmanaged) {
    const sapMeta = getSapTechnicalMetadata(project.sourceTransactionCode);
    const bapiName = sapMeta?.bapi || `BAPI_${prefix.toUpperCase().slice(0, 18)}_CREATE`;
    const c1ApiHint = sapMeta?.c1Api ? ` (Clean Core C1 API: ${sapMeta.c1Api})` : '';

    code += `  METHOD create.\n`;
    code += `    " ===================================================================\n`;
    code += `    " UNMANAGED RAP BAPI / C1 API INTEGRATION HOOK${c1ApiHint.padEnd(23).slice(0, 23)}\n`;
    code += `    " Target SAP Tables: ${(sapMeta?.tables || ['Standard SAP']).join(', ')}\n`;
    code += `    " ===================================================================\n`;
    code += `    DATA lt_return TYPE STANDARD TABLE OF bapiret2.\n`;
    code += `    LOOP AT entities ASSIGNING FIELD-SYMBOL(<ls_entity>).\n`;
    code += `      " Map <ls_entity> fields and invoke ${bapiName}${c1ApiHint}\n`;
    code += `      " CALL FUNCTION '${bapiName}' TABLES return = lt_return.\n`;
    code += `    ENDLOOP.\n`;
    code += `  ENDMETHOD.\n\n`;

    code += `  METHOD update.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `    " UNMANAGED_RAP requires developer buffer update logic.\n`;
    code += `  ENDMETHOD.\n\n`;

    code += `  METHOD delete.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `    " UNMANAGED_RAP requires developer buffer deletion logic.\n`;
    code += `  ENDMETHOD.\n\n`;

    code += `  METHOD read.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `    " Implement buffer and persistent database read for unmanaged entity.\n`;
    code += `  ENDMETHOD.\n\n`;

    code += `  METHOD lock.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `    " Implement unmanaged enqueue lock invocation.\n`;
    code += `  ENDMETHOD.\n\n`;
  }

  // Resolve actual root entity fields for real EML generation (no hardcoded field names or TODO stubs)
  const rootFields = rootEntity.fields || [];
  const statusFieldObj = rootFields.find((f) => f.semanticRole === 'STATUS' || /status/i.test(f.name || '')) || null;
  const statusFieldName = statusFieldObj ? statusFieldObj.name : null;
  const amountFieldObj = rootFields.find((f) => f.type === 'abap.curr' || f.semanticRole === 'AMOUNT' || /amount|price|cost|total|val/i.test(f.name || '')) || null;
  const partnerFieldObj = rootFields.find((f) => f.semanticRole === 'BUSINESS_PARTNER' || /supplier|vendor|customer|lifnr|kunnr/i.test(f.name || '')) || null;
  const dateFieldObj = rootFields.find((f) => f.type === 'abap.dats' || /date/i.test(f.name || '')) || null;
  const firstMandatoryBizField = rootFields.find((f) => !f.isKey && f.type !== 'sysuuid_x16' && f.isMandatory) || rootFields.find((f) => !f.isKey && f.type !== 'sysuuid_x16') || null;

  // Validation methods with real field-level ABAP Cloud EML
  for (const v of confirmedValidations) {
    const mName = toAbapMethodName('validate', v.title).toLowerCase();
    const titleLower = (v.title || '').toLowerCase();
    const spec = v.ruleSpec || {};
    const targetField =
      (spec.targetField && rootFields.find((f) => f.name.toLowerCase() === String(spec.targetField).toLowerCase())?.name) ||
      (titleLower.includes('supplier') || titleLower.includes('vendor') ? partnerFieldObj?.name : null) ||
      (titleLower.includes('amount') || titleLower.includes('balance') || titleLower.includes('cost') ? amountFieldObj?.name : null) ||
      (titleLower.includes('date') || titleLower.includes('schedule') ? dateFieldObj?.name : null) ||
      firstMandatoryBizField?.name ||
      rootFields[0]?.name ||
      'Mandt';
    const errMsg = String(spec.errorMessage || `Validation failed for ${targetField}: ${v.title}`).replace(/'/g, "''").slice(0, 120);

    code += `  METHOD ${mName}.\n`;
    code += `    " ===================================================================\n`;
    code += `    " REQUIREMENT: ${v.requirementId} - ${v.title}\n`;
    code += `    " ===================================================================\n`;
    if (aiOverrides[v.requirementId]?.abapBody) {
      code += `    " [Hybrid AI EML]: ${aiOverrides[v.requirementId].notes || 'Synthesized'}\n`;
      code += `${aiOverrides[v.requirementId].abapBody}\n`;
      code += `  ENDMETHOD.\n\n`;
      continue;
    }
    code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
    code += `      ENTITY ${rootEntity.name.toLowerCase()}\n`;
    code += `      ALL FIELDS WITH CORRESPONDING #( keys )\n`;
    code += `      RESULT DATA(lt_entities)\n`;
    code += `      FAILED DATA(lt_read_failed).\n\n`;
    code += `    LOOP AT lt_entities ASSIGNING FIELD-SYMBOL(<ls_entity>).\n`;

    const mandatoryNonKeyFields = rootFields.filter((f) => !f.isKey && f.type !== 'sysuuid_x16' && f.isMandatory);
    const startDateObj = rootFields.find((f) => /^(passdate|startdate|validfrom|createddate|docdate)$/i.test(f.name || ''));
    const endDateObj = rootFields.find((f) => /^(returndue|expreturndate|enddate|validto|duedate)$/i.test(f.name || ''));

    const resolvedRules = resolveRequirementRules(v, rootFields);
    const appendErr = (elemField, msg) => {
      const safeElem = sanitizeAbapIdent(elemField, targetField);
      const safeMsg = String(msg || errMsg).replace(/'/g, "''").slice(0, 120);
      code += `        APPEND VALUE #( %tky = <ls_entity>-%tky ) TO failed-${rootEntity.name.toLowerCase()}.\n`;
      code += `        APPEND VALUE #( %tky = <ls_entity>-%tky\n`;
      code += `                        %element-${safeElem} = if_abap_behv=>mk-on\n`;
      code += `                        %msg = new_message_with_text(\n`;
      code += `                                 severity = if_abap_behv_message=>severity-error\n`;
      code += `                                 text     = '${safeMsg}' )\n`;
      code += `                      ) TO reported-${rootEntity.name.toLowerCase()}.\n`;
    };

    if (resolvedRules.length > 0) {
      for (const r of resolvedRules) {
        if (r.ruleType === 'MANDATORY') {
          for (const rawMf of r.fields || []) {
            const mf = sanitizeAbapIdent(rawMf, '');
            if (!mf) continue;
            code += `      IF <ls_entity>-${mf} IS INITIAL.\n`;
            appendErr(mf, `Mandatory field ${mf} is required.`);
            code += `      ENDIF.\n`;
          }
        } else if (r.ruleType === 'CONDITIONAL_MANDATORY' && r.targetField) {
          const tField = sanitizeAbapIdent(r.targetField, targetField);
          const cField = r.conditionField ? sanitizeAbapIdent(r.conditionField, '') : '';
          if (cField) {
            code += `      IF <ls_entity>-${cField} = '${String(r.conditionValue || 'Manual').replace(/'/g, "''")}' AND <ls_entity>-${tField} IS INITIAL.\n`;
          } else {
            code += `      IF <ls_entity>-${tField} IS INITIAL.\n`;
          }
          appendErr(tField, r.errorMessage);
          code += `      ENDIF.\n`;
        } else if (r.ruleType === 'POSITIVE_VALUE') {
          for (const rawPf of r.fields || []) {
            const pf = sanitizeAbapIdent(rawPf, '');
            if (!pf) continue;
            code += `      IF <ls_entity>-${pf} <= 0.\n`;
            appendErr(pf, `${pf} must be greater than 0.`);
            code += `      ENDIF.\n`;
          }
        } else if (r.ruleType === 'CROSS_FIELD_COMPARE' && r.leftField && r.rightField) {
          const lField = sanitizeAbapIdent(r.leftField, targetField);
          const rField = sanitizeAbapIdent(r.rightField, targetField);
          const failOp = r.operator === '>' ? '<=' : (r.operator === '>=' ? '<' : (r.operator === '<' ? '>=' : '>'));
          code += `      IF <ls_entity>-${lField} IS NOT INITIAL AND <ls_entity>-${rField} IS NOT INITIAL AND <ls_entity>-${lField} ${failOp} <ls_entity>-${rField}.\n`;
          appendErr(lField, r.errorMessage);
          code += `      ENDIF.\n`;
        } else if (r.ruleType === 'TOLERANCE_THRESHOLD' && r.field) {
          const tField = sanitizeAbapIdent(r.field, targetField);
          code += `      IF abs( <ls_entity>-${tField} ) > '${r.maxAbsPercent}'.\n`;
          appendErr(tField, r.errorMessage);
          code += `      ENDIF.\n`;
        } else if (r.ruleType === 'DUPLICATE_CHECK' && r.field) {
          const dField = sanitizeAbapIdent(r.field, targetField);
          const tblName = String(rootEntity.tableName || `Z${prefix.slice(0, 10)}_HDR`).toLowerCase();
          const keyFieldName = sanitizeAbapIdent(rootFields.find((f) => f.isKey)?.name || rootFields[0]?.name, 'id');
          const closedList = (r.closedStatuses || ['GR Posted', 'Cancelled']).map((s) => `'${String(s).replace(/'/g, "''")}'`).join(', ');
          code += `      IF <ls_entity>-${dField} IS NOT INITIAL.\n`;
          code += `        SELECT SINGLE FROM ${tblName} FIELDS ${dField}\n`;
          code += `          WHERE ${dField} = @<ls_entity>-${dField}\n`;
          code += `            AND ${keyFieldName} <> @<ls_entity>-${keyFieldName}\n`;
          if (r.statusField) {
            const sField = sanitizeAbapIdent(r.statusField, 'Status');
            code += `            AND ${sField} NOT IN ( ${closedList} )\n`;
          }
          code += `          INTO @DATA(lv_dup_${dField.toLowerCase()}).\n`;
          code += `        IF sy-subrc = 0.\n`;
          appendErr(dField, r.errorMessage);
          code += `        ENDIF.\n`;
          code += `      ENDIF.\n`;
        } else {
          const safeTarget = sanitizeAbapIdent(targetField);
          code += `      IF <ls_entity>-${safeTarget} IS INITIAL.\n`;
          appendErr(safeTarget, errMsg);
          code += `      ENDIF.\n`;
        }
      }
    } else if ((titleLower.includes('mandatory') || titleLower.includes('validation')) && mandatoryNonKeyFields.length > 0) {
      for (const mf of mandatoryNonKeyFields) {
        const mfIdent = sanitizeAbapIdent(mf.name, '');
        if (!mfIdent) continue;
        code += `      IF <ls_entity>-${mfIdent} IS INITIAL.\n`;
        code += `        APPEND VALUE #( %tky = <ls_entity>-%tky ) TO failed-${rootEntity.name.toLowerCase()}.\n`;
        code += `        APPEND VALUE #( %tky = <ls_entity>-%tky\n`;
        code += `                        %element-${mfIdent} = if_abap_behv=>mk-on\n`;
        code += `                        %msg = new_message_with_text(\n`;
        code += `                                 severity = if_abap_behv_message=>severity-error\n`;
        code += `                                 text     = 'Mandatory field ${String(mf.label || mfIdent).replace(/'/g, "''")} is required.' )\n`;
        code += `                      ) TO reported-${rootEntity.name.toLowerCase()}.\n`;
        code += `      ENDIF.\n`;
      }
      if (startDateObj && endDateObj) {
        const sIdent = sanitizeAbapIdent(startDateObj.name);
        const eIdent = sanitizeAbapIdent(endDateObj.name);
        code += `      IF <ls_entity>-${eIdent} IS NOT INITIAL AND <ls_entity>-${sIdent} IS NOT INITIAL AND <ls_entity>-${eIdent} < <ls_entity>-${sIdent}.\n`;
        code += `        APPEND VALUE #( %tky = <ls_entity>-%tky ) TO failed-${rootEntity.name.toLowerCase()}.\n`;
        code += `        APPEND VALUE #( %tky = <ls_entity>-%tky\n`;
        code += `                        %element-${eIdent} = if_abap_behv=>mk-on\n`;
        code += `                        %msg = new_message_with_text(\n`;
        code += `                                 severity = if_abap_behv_message=>severity-error\n`;
        code += `                                 text     = '${String(endDateObj.label || eIdent).replace(/'/g, "''")} cannot be earlier than ${String(startDateObj.label || sIdent).replace(/'/g, "''")}.' )\n`;
        code += `                      ) TO reported-${rootEntity.name.toLowerCase()}.\n`;
        code += `      ENDIF.\n`;
      }
    } else {
      const safeTarget = sanitizeAbapIdent(targetField);
      if (spec.operator === 'MIN_VALUE' || spec.operator === 'POSITIVE' || (!spec.operator && (titleLower.includes('amount') || titleLower.includes('positive') || titleLower.includes('balance')) && amountFieldObj)) {
        const threshold = Number.isFinite(Number(spec.threshold)) ? Number(spec.threshold) : 0;
        code += `      IF <ls_entity>-${safeTarget} <= ${threshold}.\n`;
      } else if (spec.operator === 'MAX_VALUE' && Number.isFinite(Number(spec.threshold))) {
        code += `      IF <ls_entity>-${safeTarget} > ${Number(spec.threshold)}.\n`;
      } else {
        code += `      IF <ls_entity>-${safeTarget} IS INITIAL.\n`;
      }
      code += `        APPEND VALUE #( %tky = <ls_entity>-%tky ) TO failed-${rootEntity.name.toLowerCase()}.\n`;
      code += `        APPEND VALUE #( %tky = <ls_entity>-%tky\n`;
      code += `                        %element-${safeTarget} = if_abap_behv=>mk-on\n`;
      code += `                        %msg = new_message_with_text(\n`;
      code += `                                 severity = if_abap_behv_message=>severity-error\n`;
      code += `                                 text     = '${errMsg}' )\n`;
      code += `                      ) TO reported-${rootEntity.name.toLowerCase()}.\n`;
      code += `      ENDIF.\n`;
    }
    code += `    ENDLOOP.\n`;
    code += `  ENDMETHOD.\n\n`;
  }

  // Determination methods with real ABAP Cloud EML
  for (const d of confirmedDeterminations) {
    const mName = toAbapMethodName('calculate', d.title).toLowerCase();
    const spec = d.ruleSpec || {};
    const targetField =
      (spec.targetField && rootFields.find((f) => f.name.toLowerCase() === String(spec.targetField).toLowerCase())?.name) ||
      statusFieldName ||
      dateFieldObj?.name ||
      firstMandatoryBizField?.name;
    const defaultVal = String(spec.targetValue || (targetField === statusFieldName ? 'DRAFT' : 'INIT')).replace(/'/g, "''");

    code += `  METHOD ${mName}.\n`;
    code += `    " ===================================================================\n`;
    code += `    " REQUIREMENT: ${d.requirementId} - ${d.title}\n`;
    code += `    " ===================================================================\n`;
    if (aiOverrides[d.requirementId]?.abapBody) {
      code += `    " [Hybrid AI EML]: ${aiOverrides[d.requirementId].notes || 'Synthesized'}\n`;
      code += `${aiOverrides[d.requirementId].abapBody}\n`;
      code += `  ENDMETHOD.\n\n`;
      continue;
    }
    code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
    code += `      ENTITY ${rootEntity.name.toLowerCase()}\n`;
    code += `      ALL FIELDS WITH CORRESPONDING #( keys )\n`;
    code += `      RESULT DATA(lt_entities).\n\n`;
    const calcRules = resolveRequirementRules(d, rootFields).filter((r) => r.ruleType === 'CALCULATION');
    if (calcRules.length > 0) {
      const updFields = [...new Set(calcRules.map((r) => r.targetField))];
      code += `    DATA lt_updates TYPE TABLE FOR UPDATE ${rootInterfaceName.toLowerCase()}\\\\${rootEntity.name.toLowerCase()}.\n`;
      code += `    LOOP AT lt_entities ASSIGNING FIELD-SYMBOL(<ls_ent>).\n`;
      code += `      DATA(ls_upd) = VALUE #( BASE CORRESPONDING #( <ls_ent> ) %tky = <ls_ent>-%tky ).\n`;
      for (const cr of calcRules) {
        if (cr.formula === 'SUBTRACT') {
          code += `      ls_upd-${cr.targetField} = <ls_ent>-${cr.leftField} - <ls_ent>-${cr.rightField}.\n`;
        } else if (cr.formula === 'ADD') {
          code += `      ls_upd-${cr.targetField} = <ls_ent>-${cr.leftField} + <ls_ent>-${cr.rightField}.\n`;
        } else if (cr.formula === 'MULTIPLY') {
          code += `      ls_upd-${cr.targetField} = <ls_ent>-${cr.leftField} * <ls_ent>-${cr.rightField}.\n`;
        } else if (cr.formula === 'DIVIDE' || cr.formula === 'PERCENT_RATIO') {
          code += `      IF <ls_ent>-${cr.rightField} <> 0.\n`;
          if (cr.formula === 'PERCENT_RATIO') {
            code += `        ls_upd-${cr.targetField} = <ls_ent>-${cr.leftField} * 100 / <ls_ent>-${cr.rightField}.\n`;
          } else {
            code += `        ls_upd-${cr.targetField} = <ls_ent>-${cr.leftField} / <ls_ent>-${cr.rightField}.\n`;
          }
          code += `      ENDIF.\n`;
        } else if (cr.formula === 'PERCENT_DIFF') {
          code += `      IF <ls_ent>-${cr.rightField} > 0.\n`;
          code += `        ls_upd-${cr.targetField} = ( ( <ls_ent>-${cr.leftField} - <ls_ent>-${cr.rightField} ) / <ls_ent>-${cr.rightField} ) * 100.\n`;
          code += `      ENDIF.\n`;
        }
      }
      code += `      APPEND ls_upd TO lt_updates.\n`;
      code += `    ENDLOOP.\n\n`;
      code += `    IF lt_updates IS NOT INITIAL.\n`;
      code += `      MODIFY ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `        ENTITY ${rootEntity.name.toLowerCase()}\n`;
      code += `        UPDATE FIELDS ( ${updFields.join(' ')} )\n`;
      code += `        WITH lt_updates.\n`;
      code += `    ENDIF.\n`;
    } else if (targetField) {
      code += `    DATA lt_updates TYPE TABLE FOR UPDATE ${rootInterfaceName.toLowerCase()}\\\\${rootEntity.name.toLowerCase()}.\n`;
      code += `    LOOP AT lt_entities ASSIGNING FIELD-SYMBOL(<ls_ent>) WHERE ${targetField} IS INITIAL.\n`;
      code += `      APPEND VALUE #( %tky = <ls_ent>-%tky ${targetField} = '${defaultVal}' ) TO lt_updates.\n`;
      code += `    ENDLOOP.\n\n`;
      code += `    IF lt_updates IS NOT INITIAL.\n`;
      code += `      MODIFY ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `        ENTITY ${rootEntity.name.toLowerCase()}\n`;
      code += `        UPDATE FIELDS ( ${targetField} )\n`;
      code += `        WITH lt_updates.\n`;
      code += `    ENDIF.\n`;
    }
    code += `  ENDMETHOD.\n\n`;
  }

  // Action methods with real ABAP Cloud EML
  for (const a of confirmedActions) {
    const mName = toAbapMethodName('execute', a.title).toLowerCase();
    const titleLower = (a.title || '').toLowerCase();
    const spec = a.ruleSpec || {};
    const actionStatusField =
      (spec.targetField && rootFields.find((f) => f.name.toLowerCase() === String(spec.targetField).toLowerCase())?.name) ||
      statusFieldName;

    code += `  METHOD ${mName}.\n`;
    code += `    " ===================================================================\n`;
    code += `    " REQUIREMENT: ${a.requirementId} - ${a.title}\n`;
    code += `    " ===================================================================\n`;
    if (aiOverrides[a.requirementId]?.abapBody) {
      code += `    " [Hybrid AI EML]: ${aiOverrides[a.requirementId].notes || 'Synthesized'}\n`;
      code += `${aiOverrides[a.requirementId].abapBody}\n`;
      code += `  ENDMETHOD.\n\n`;
      continue;
    }
    const matchedRule = actionRules.find((ar) => String(ar.actionLabel || '').toLowerCase() === titleLower);
    const targetEntLower = String(matchedRule?.targetEntity || rootEntity.name).toLowerCase();
    code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
    code += `      ENTITY ${targetEntLower}\n`;
    code += `      ALL FIELDS WITH CORRESPONDING #( keys )\n`;
    code += `      RESULT DATA(lt_entities)\n`;
    code += `      FAILED DATA(lt_failed).\n\n`;

    const actionParams = matchedRule?.parameters || [];
    if (actionParams.length > 0) {
      for (const p of actionParams) {
        if (p.mandatory !== false) {
          const pName = String(p.name || 'ParamValue').replace(/[^A-Za-z0-9_]/g, '').slice(0, 30);
          const pLabel = String(p.label || pName).replace(/'/g, "''");
          code += `    IF keys IS NOT INITIAL AND keys[ 1 ]-%param-${pName} IS INITIAL.\n`;
          code += `      APPEND VALUE #( %tky = keys[ 1 ]-%tky ) TO failed-${targetEntLower}.\n`;
          code += `      APPEND VALUE #(\n`;
          code += `        %tky = keys[ 1 ]-%tky\n`;
          code += `        %msg = new_message_with_text( severity = if_abap_behv_message=>severity-error text = '${pLabel} is required.' )\n`;
          code += `      ) TO reported-${targetEntLower}.\n`;
          code += `      RETURN.\n`;
          code += `    ENDIF.\n\n`;
        }
      }
    }
    const statusFieldObj = rootFields.find((f) => f.name === actionStatusField);
    const hasBlueprintLifecycle = Boolean(architecture?.blueprint?.codeLists?.length);
    const usesShortStatusCode = hasBlueprintLifecycle || (Number(statusFieldObj?.length || 0) > 0 && Number(statusFieldObj?.length || 0) <= 2);
    const blueprintCodes = architecture?.blueprint?.codeLists?.find(
      (c) => c.id === architecture?.blueprint?.lifecycle?.codeList
    )?.values || [];
    const bpCodeFor = (word) => {
      const hit = blueprintCodes.find((v) => String(v.text || '').toUpperCase().includes(word));
      return hit?.code || null;
    };
    // #11: Always prefer blueprint char(2) status codes; never write display label text into status code field
    const normalizedSpecStatus = (val) => {
      if (!val) return null;
      const s = String(val).trim();
      if (/^\d{2}$/.test(s)) return s;
      if (usesShortStatusCode) {
        const up = s.toUpperCase();
        if (up.includes('NEW') || up.includes('DRAFT')) return bpCodeFor('NEW') || bpCodeFor('DRAFT') || '01';
        if (up.includes('REVIEW') || up.includes('SUBMIT') || up.includes('PENDING')) return bpCodeFor('REVIEW') || bpCodeFor('SUBMIT') || '02';
        if (up.includes('APPROV') || up.includes('RELEAS') || up.includes('CONFIRM')) return bpCodeFor('APPROV') || '03';
        if (up.includes('POST')) return bpCodeFor('POST') || '05';
        if (up.includes('REJECT')) return bpCodeFor('REJECT') || '06';
        if (up.includes('CLOS') || up.includes('COMPLET')) return bpCodeFor('CLOS') || '07';
        if (up.includes('CANCEL')) return bpCodeFor('CANCEL') || '08';
      }
      return s;
    };
    const resolvedTargetStatus = normalizedSpecStatus(spec.targetValue || matchedRule?.targetStatus) || (
      titleLower.includes('submit') ? (bpCodeFor('SUBMIT') || bpCodeFor('REVIEW') || '02')
      : (titleLower.includes('reject') ? (bpCodeFor('REJECT') || '05')
      : (titleLower.includes('approve') ? (bpCodeFor('APPROV') || '03')
      : (titleLower.includes('post') ? (bpCodeFor('POST') || bpCodeFor('COMPLET') || '04')
      : (titleLower.includes('release') ? (bpCodeFor('RELEAS') || bpCodeFor('APPROV') || '03')
      : (titleLower.includes('close') ? (bpCodeFor('CLOS') || '06')
      : (titleLower.includes('complete') ? (bpCodeFor('COMPLET') || '04')
      : (titleLower.includes('confirm') ? (bpCodeFor('CONFIRM') || bpCodeFor('APPROV') || '03')
      : (titleLower.includes('cancel') ? (bpCodeFor('CANCEL') || '07') : null))))))))
    );

    if ((matchedRule?.formula === 'PERCENT_REDUCE' || matchedRule?.formula === 'PERCENT_INCREASE') && matchedRule?.targetField) {
      const tf = sanitizeAbapIdent(matchedRule.targetField, '');
      const op = matchedRule.formula === 'PERCENT_INCREASE' ? '+' : '-';
      code += `    MODIFY ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `      ENTITY ${targetEntLower}\n`;
      code += `      UPDATE FIELDS ( ${tf} )\n`;
      code += `      WITH VALUE #( FOR ls_ent IN lt_entities (\n`;
      code += `        %tky = ls_ent-%tky\n`;
      code += `        ${tf} = ls_ent-${tf} * ( 100 ${op} keys[ 1 ]-%param-Percent ) / 100\n`;
      code += `      ) )\n`;
      code += `      FAILED DATA(lt_mod_failed)\n`;
      code += `      REPORTED DATA(lt_mod_reported).\n`;
      code += `    APPEND LINES OF lt_mod_failed-${targetEntLower} TO failed-${targetEntLower}.\n`;
      code += `    APPEND LINES OF lt_mod_reported-${targetEntLower} TO reported-${targetEntLower}.\n\n`;
      code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `      ENTITY ${targetEntLower}\n`;
      code += `      ALL FIELDS WITH CORRESPONDING #( keys )\n`;
      code += `      RESULT DATA(lt_updated_entities).\n\n`;
      code += `    result = VALUE #( FOR ls_updated IN lt_updated_entities (\n`;
      code += `      %tky = ls_updated-%tky\n`;
      code += `      %param = CORRESPONDING #( ls_updated )\n`;
      code += `    ) ).\n`;
    } else if (matchedRule?.flagField && matchedRule?.flagValue) {
      const fField = sanitizeAbapIdent(matchedRule.flagField, 'Cancelled');
      const rhs = matchedRule.flagValue === 'abap_true' ? 'abap_true' : `'${String(matchedRule.flagValue).replace(/'/g, "''")}'`;
      code += `    MODIFY ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `      ENTITY ${targetEntLower}\n`;
      code += `      UPDATE FIELDS ( ${fField} )\n`;
      code += `      WITH VALUE #( FOR ls_ent IN lt_entities (\n`;
      code += `        %tky = ls_ent-%tky\n`;
      code += `        ${fField} = ${rhs}\n`;
      code += `      ) )\n`;
      code += `      FAILED DATA(lt_mod_failed)\n`;
      code += `      REPORTED DATA(lt_mod_reported).\n`;
      code += `    APPEND LINES OF lt_mod_failed-${targetEntLower} TO failed-${targetEntLower}.\n`;
      code += `    APPEND LINES OF lt_mod_reported-${targetEntLower} TO reported-${targetEntLower}.\n\n`;
      if (matchedRule.decrementParentField && matchedRule.targetEntity) {
        const decField = sanitizeAbapIdent(matchedRule.decrementParentField, 'OccupiedEcon');
        code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
        code += `      ENTITY ${targetEntLower} BY \\_${rootEntity.name.toLowerCase()}\n`;
        code += `      FIELDS ( ${decField} ) WITH CORRESPONDING #( keys )\n`;
        code += `      RESULT DATA(lt_parents).\n\n`;
        code += `    MODIFY ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
        code += `      ENTITY ${rootEntity.name.toLowerCase()}\n`;
        code += `      UPDATE FIELDS ( ${decField} )\n`;
        code += `      WITH VALUE #( FOR ls_parent IN lt_parents WHERE ( ${decField} > 0 ) (\n`;
        code += `        %tky = ls_parent-%tky\n`;
        code += `        ${decField} = ls_parent-${decField} - 1\n`;
        code += `      ) ).\n\n`;
      }
      code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `      ENTITY ${targetEntLower}\n`;
      code += `      ALL FIELDS WITH CORRESPONDING #( keys )\n`;
      code += `      RESULT DATA(lt_updated_entities).\n\n`;
      code += `    result = VALUE #( FOR ls_updated IN lt_updated_entities (\n`;
      code += `      %tky = ls_updated-%tky\n`;
      code += `      %param = CORRESPONDING #( ls_updated )\n`;
      code += `    ) ).\n`;
    } else if (actionStatusField && resolvedTargetStatus) {
      const targetStatus = resolvedTargetStatus;
      const rootFieldMap = new Map((rootEntity.fields || []).map((rf) => [String(rf.name || '').toLowerCase(), rf.name]));
      const paramFieldUpdates = actionParams
        .map((p) => {
          const pName = String(p.name || '').replace(/[^A-Za-z0-9_]/g, '');
          const matchedRootField = rootFieldMap.get(pName.toLowerCase());
          return matchedRootField ? { paramName: pName, rootField: matchedRootField } : null;
        })
        .filter(Boolean);
      const updateFieldList = [actionStatusField, ...paramFieldUpdates.map((u) => u.rootField)].join(' ');

      code += `    MODIFY ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `      ENTITY ${rootEntity.name.toLowerCase()}\n`;
      code += `      UPDATE FIELDS ( ${updateFieldList} )\n`;
      code += `      WITH VALUE #( FOR ls_ent IN lt_entities (\n`;
      code += `        %tky = ls_ent-%tky\n`;
      code += `        ${actionStatusField} = '${String(targetStatus).replace(/'/g, "''")}'\n`;
      for (const u of paramFieldUpdates) {
        code += `        ${u.rootField} = COND #( WHEN keys IS NOT INITIAL AND keys[ 1 ]-%param-${u.paramName} IS NOT INITIAL THEN keys[ 1 ]-%param-${u.paramName} ELSE ls_ent-${u.rootField} )\n`;
      }
      code += `      ) )\n`;
      code += `      FAILED DATA(lt_mod_failed)\n`;
      code += `      REPORTED DATA(lt_mod_reported).\n`;
      code += `    APPEND LINES OF lt_mod_failed-${targetEntLower} TO failed-${targetEntLower}.\n`;
      code += `    APPEND LINES OF lt_mod_reported-${targetEntLower} TO reported-${targetEntLower}.\n\n`;
      code += `    READ ENTITIES OF ${rootInterfaceName.toLowerCase()} IN LOCAL MODE\n`;
      code += `      ENTITY ${rootEntity.name.toLowerCase()}\n`;
      code += `      ALL FIELDS WITH CORRESPONDING #( keys )\n`;
      code += `      RESULT DATA(lt_updated_entities).\n\n`;
      code += `    result = VALUE #( FOR ls_updated IN lt_updated_entities (\n`;
      code += `      %tky = ls_updated-%tky\n`;
      code += `      %param = CORRESPONDING #( ls_updated )\n`;
      code += `    ) ).\n`;
    } else {
      code += `    result = VALUE #( FOR ls_ent IN lt_entities ( %tky = ls_ent-%tky %param = CORRESPONDING #( ls_ent ) ) ).\n`;
    }
    code += `  ENDMETHOD.\n\n`;
  }

  code += `ENDCLASS.\n`;

  // Local ABAP Unit Test Class (FOR TESTING)
  code += `\n" =====================================================================\n`;
  code += `" Local ABAP Unit Test Class for ${rootInterfaceName}\n`;
  code += `" =====================================================================\n`;
  code += `CLASS ltc_${rootEntity.name.toLowerCase()} DEFINITION FINAL FOR TESTING\n`;
  code += `  DURATION SHORT\n`;
  code += `  RISK LEVEL HARMLESS.\n`;
  code += `  PRIVATE SECTION.\n`;
  code += `    CLASS-DATA go_cds_env TYPE REF TO if_cds_test_environment.\n`;
  code += `    CLASS-METHODS class_setup.\n`;
  code += `    CLASS-METHODS class_teardown.\n`;
  code += `    METHODS test_create_and_read FOR TESTING.\n`;
  code += `ENDCLASS.\n\n`;
  code += `CLASS ltc_${rootEntity.name.toLowerCase()} IMPLEMENTATION.\n`;
  code += `  METHOD class_setup.\n`;
  code += `    go_cds_env = cl_cds_test_environment=>create_for_multiple_cds(\n`;
  code += `      i_for_entities = VALUE #( ( i_name = '${rootInterfaceName}' ) ) ).\n`;
  code += `  ENDMETHOD.\n\n`;
  code += `  METHOD class_teardown.\n`;
  code += `    go_cds_env->destroy( ).\n`;
  code += `  ENDMETHOD.\n\n`;
  code += `  METHOD test_create_and_read.\n`;
  code += `    " TODO (VERIFY_ON_S21 #24): Seed test records in transactional buffer double before enabling assertions.\n`;
  code += `    " Replacing empty READ assertion prevents fake-green ABAP Unit results.\n`;
  code += `    " T100 Message Class hint (#23): Replace new_message_with_text with:\n`;
  code += `    "   new_message( id = '${resolvedAuthObject.slice(0, 20)}' number = '001' severity = if_abap_behv_message=>severity-error )\n`;
  code += `    cl_abap_unit_assert=>fail( msg = 'TODO: seed RAP test data and implement assertions (VERIFY_ON_S21)' ).\n`;
  code += `  ENDMETHOD.\n`;
  code += `ENDCLASS.\n`;

  if (isUnmanaged) {
    code += `\n" =====================================================================\n`;
    code += `" Local Saver Definition for Unmanaged RAP\n`;
    code += `" =====================================================================\n`;
    code += `CLASS lsc_${rootEntity.name.toLowerCase()} DEFINITION INHERITING FROM cl_abap_behavior_saver.\n`;
    code += `  PROTECTED SECTION.\n`;
    code += `    METHODS finalize REDEFINITION.\n`;
    code += `    METHODS check_before_save REDEFINITION.\n`;
    code += `    METHODS save REDEFINITION.\n`;
    code += `    METHODS cleanup REDEFINITION.\n`;
    code += `    METHODS cleanup_finalize REDEFINITION.\n`;
    code += `ENDCLASS.\n\n`;
    code += `CLASS lsc_${rootEntity.name.toLowerCase()} IMPLEMENTATION.\n`;
    code += `  METHOD finalize.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `  ENDMETHOD.\n\n`;
    code += `  METHOD check_before_save.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `  ENDMETHOD.\n\n`;
    code += `  METHOD save.\n`;
    code += `    " ===================================================================\n`;
    code += `    " WARNING: UNMANAGED_RAP requires developer database commit logic\n`;
    code += `    " EXTENSION_HOOK: Execute BAPI commit or transactional commit\n`;
    code += `    " ===================================================================\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `    " UNMANAGED_RAP requires developer database commit logic via BAPI or COMMIT WORK.\n`;
    code += `  ENDMETHOD.\n\n`;
    code += `  METHOD cleanup.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `  ENDMETHOD.\n\n`;
    code += `  METHOD cleanup_finalize.\n`;
    code += `    " HANDOVER STATUS: SCAFFOLD GENERATED - DOMAIN LOGIC EXTENSION REQUIRED\n`;
    code += `  ENDMETHOD.\n`;
    code += `ENDCLASS.\n`;
  }

  const limitations = [
    'Contains defensive RAP behavior scaffolding with EML boilerplate.',
    'Requires real ABAP developer implementation in Eclipse ADT before activation in S21.',
    'Requires developer domain logic extension in Eclipse ADT before activation in S21.'
  ];
  if (isUnmanaged) {
    limitations.push('UNMANAGED_RAP profile requires custom developer implementation for buffer management, CRUD handlers, and commit sequence.');
  }

  artifacts.push(createAbapArtifact({
    projectId: project.projectId,
    artifactType: ABAP_ARTIFACT_TYPES.RAP_BEHAVIOR_IMPLEMENTATION,
    objectName: className,
    filePath: `src/classes/${className.toLowerCase()}.clas.abap`,
    content: code,
    sourceEntityIds: [rootEntity.entityId],
    sourceRequirementIds: [...confirmedValidations, ...confirmedDeterminations, ...confirmedActions].map((r) => r.requirementId),
    dependencies: [rootInterfaceName],
    limitations,
    requiresDeveloperCompletion: true,
    developerCompletionMethods,
    isDeployable: false
  }));

  return artifacts;
}

/**
 * Hybrid async wrapper: synthesizes targeted EML method bodies via AI when configured,
 * falling back cleanly to deterministic EML scaffolding on any error or missing key.
 */
export async function generateBehaviorImplementationClassHybrid(
  project,
  architecture,
  aiService = defaultAiArchitectService,
  options = {}
) {
  const entities = project.dataModelSpec?.entities || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return [];

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const bp = architecture?.blueprint || project.blueprintSpec || null;
  const rootInterfaceName = resolveBlueprintEntityNames(rootEntity, true, prefix, bp).interfaceName;
  const requirements = (project.requirementsSpec?.items || []).filter(
    (r) => !r.isSuperseded && (r.status === 'CONFIRMED' || r.status === 'APPROVED')
  );

  const aiOverrides = { ...(options.aiOverrides || {}) };
  if (options.useAi !== false && aiService && typeof aiService.synthesizeBehaviorMethodBody === 'function') {
    const tasks = [
      ...requirements.filter((r) => r.category === 'VALIDATION').map((r) => ({ r, type: 'VALIDATION', mPrefix: 'validate' })),
      ...requirements.filter((r) => r.category === 'DETERMINATION').map((r) => ({ r, type: 'DETERMINATION', mPrefix: 'calculate' })),
      ...requirements.filter((r) => r.category === 'ACTION').map((r) => ({ r, type: 'ACTION', mPrefix: 'execute' }))
    ];
    await Promise.all(tasks.map(async ({ r, type, mPrefix }) => {
      if (aiOverrides[r.requirementId]) return;
      try {
        const res = await aiService.synthesizeBehaviorMethodBody({
          rootInterfaceName,
          entityName: rootEntity.name,
          methodType: type,
          methodName: toAbapMethodName(mPrefix, r.title).toLowerCase(),
          requirement: r,
          fields: rootEntity.fields || [],
          apiKey: options.apiKey || null
        });
        if (res && res.abapBody) {
          aiOverrides[r.requirementId] = res;
        }
      } catch {
        // Non-fatal: deterministic EML fallback remains active
      }
    }));
  }

  return generateBehaviorImplementationClass(project, architecture, { aiOverrides });
}
