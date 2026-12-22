/**
 * Fiorify — GEN-05: DCL Access Control Generator (Sprint 13.3 / REM-GEN-03)
 *
 * Generates ABAP CDS Access Control (DCL) for Root Interface View
 * enforcing domain-realistic Clean Core PFCG authorization checks.
 *
 * Domain Mappings:
 * - Sales Order (VA01 / SD): V_VBAK_VKO (Sales Org: VKORG)
 * - Purchase Order (ME21N / MM): M_BEST_EKO (Purchasing Org: EKORG)
 * - Material Master (MM01 / MM): M_MATE_WRK (Plant: WERKS)
 * - Journal Entry / Finance (FB01 / FI): F_BKPF_BUK (Company Code: BUKRS)
 * - Generic Fallback: S_TABU_DIS (Table Authorization Group)
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { formatCdsViewName } from './cdsViewEntityGenerator.js';

function findFieldByNames(entity, candidates) {
  if (!Array.isArray(entity.fields)) return null;
  for (const candidate of candidates) {
    const found = entity.fields.find(
      (f) => f.name?.toLowerCase() === candidate.toLowerCase() ||
             f.sapField?.toLowerCase() === candidate.toLowerCase() ||
             f.businessName?.toLowerCase() === candidate.toLowerCase()
    );
    const resolved = String(found?.name || '').replace(/[^a-zA-Z0-9_]/g, '').trim();
    if (resolved) return resolved;
  }
  return null;
}

export function generateDclAccessControl(project, architecture) {
  const entities = project.dataModelSpec?.entities || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return [];

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const rootInterfaceName = formatCdsViewName('ZI_', prefix);
  const dclRoleName = `${formatCdsViewName('Z_', prefix).slice(0, 26)}_DCL`.toUpperCase();

  const tcode = (project.sourceTransactionCode || project.transactionCode || project.baseTransaction || '').toUpperCase();
  const entityName = (rootEntity.name || '').toUpperCase();
  const businessName = (rootEntity.businessName || '').toUpperCase();
  const combinedContext = `${tcode} ${entityName} ${businessName}`;

  const isReadOnly = architecture?.selectedProfile === 'READ_ONLY_QUERY';
  // #20: CDS read DCL always checks display activity '03' (write activities belong in RAP BDEF authorizations)
  const actvtClause = `ACTVT = '03'`;
  const configuredAuthObj = project.securitySpec?.authObject || architecture?.security?.authObject || null;

  let authObject = 'S_TABU_DIS';
  let mappingStatus = 'GENERIC_FALLBACK_REQUIRES_MAPPING';
  let aspectSnippet = '';
  let rationale = '';

  if (configuredAuthObj) {
    authObject = String(configuredAuthObj).toUpperCase().trim();
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const dclField = project.securitySpec?.dclField || architecture?.security?.dclField || null;
    const matchedField = dclField ? findFieldByNames(rootEntity, [dclField]) : null;
    aspectSnippet = matchedField
      ? `( ${matchedField} ) = aspect pfcg_auth( ${authObject}, ${matchedField.toUpperCase()}, ${actvtClause} );`
      : `/* VERIFY_ON_S21: Map org-level field for ${authObject} before activation */\n    aspect pfcg_auth( ${authObject}, ${actvtClause} );`;
    rationale = `Mapped to configured authorization object ${authObject}.`;
  }
  // 1. Purchasing Domain (ME21N, ME51N, Purchase Order/Requisition, MM-PUR)
  else if (tcode.startsWith('ME') || combinedContext.includes('PURCHAS') || combinedContext.includes('BUY') || combinedContext.includes('PROCURE')) {
    authObject = 'M_BEST_EKO';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = findFieldByNames(rootEntity, ['PurchasingOrganization', 'PurchasingOrg', 'ekorg', 'Purch_Org']);
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( M_BEST_EKO, EKORG, ${actvtClause} );`
      : `aspect pfcg_auth( M_BEST_EKO, ${actvtClause} );`;
    rationale = 'Mapped to Purchasing Organization authorization object M_BEST_EKO (MM-PUR).';
  }
  // 2. Sales & Shipping Domain (VA01, VL01N, Sales Order / Outbound Delivery, SD)
  else if (/^(VA|VL)/i.test(tcode) || combinedContext.includes('SALES') || combinedContext.includes('DELIVER') || combinedContext.includes('SHIPPING')) {
    authObject = tcode.startsWith('VL') ? 'V_LIKP_VST' : 'V_VBAK_VKO';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = tcode.startsWith('VL')
      ? findFieldByNames(rootEntity, ['ShippingPoint', 'vstel'])
      : findFieldByNames(rootEntity, ['SalesOrganization', 'SalesOrg', 'vkorg', 'Sales_Org']);
    const orgDim = tcode.startsWith('VL') ? 'VSTEL' : 'VKORG';
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( ${authObject}, ${orgDim}, ${actvtClause} );`
      : `aspect pfcg_auth( ${authObject}, ${actvtClause} );`;
    rationale = `Mapped to SD authorization object ${authObject}.`;
  }
  // 3. Warehouse Management Domain (LT01, LI04, LE-WM)
  else if (/^(LT|LI)/i.test(tcode) || combinedContext.includes('WAREHOUSE') || combinedContext.includes('TRANSFERORDER')) {
    authObject = 'L_LGNUM_LGT';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = findFieldByNames(rootEntity, ['WarehouseNumber', 'lgnum']);
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( L_LGNUM_LGT, LGNUM, ${actvtClause} );`
      : `aspect pfcg_auth( L_LGNUM_LGT, ${actvtClause} );`;
    rationale = 'Mapped to Warehouse Management authorization object L_LGNUM_LGT (LE-WM).';
  }
  // 4. Invoice Verification & Material Domain (MIRO, MM01, MIGO)
  else if (/^(MM|MI)/i.test(tcode) || combinedContext.includes('MATERIAL') || combinedContext.includes('INVOICE') || combinedContext.includes('PRODUCT')) {
    authObject = tcode.startsWith('MI') ? 'M_RECH_WRK' : 'M_MATE_WRK';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = findFieldByNames(rootEntity, ['Plant', 'werks', 'Factory', 'Site']);
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( ${authObject}, WERKS, ${actvtClause} );`
      : `aspect pfcg_auth( ${authObject}, ${actvtClause} );`;
    rationale = `Mapped to Plant authorization object ${authObject} (MM).`;
  }
  // 5. Production & Plant Maintenance (CO01, IW31)
  else if (/^(CO|IW)/i.test(tcode) || combinedContext.includes('PRODUCTION') || combinedContext.includes('MAINTENANCE')) {
    authObject = tcode.startsWith('CO') ? 'C_AFKO_AWK' : 'I_SWERK';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = findFieldByNames(rootEntity, ['Plant', 'werks', 'MaintenancePlant', 'swerk']);
    const orgDim = tcode.startsWith('CO') ? 'WERKS' : 'SWERK';
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( ${authObject}, ${orgDim}, ${actvtClause} );`
      : `aspect pfcg_auth( ${authObject}, ${actvtClause} );`;
    rationale = `Mapped to ${authObject} (${tcode.startsWith('CO') ? 'PP' : 'PM'}).`;
  }
  // 6. Financial Domain (FB01, FD11, FK10N, F-53, Journal Entry, FI-GL/AR/AP)
  else if (/^(FB|FD|FK|F-|FBL)/i.test(tcode) || combinedContext.includes('JOURNAL') || combinedContext.includes('FINANCE') || combinedContext.includes('ACCOUNTING')) {
    authObject = 'F_BKPF_BUK';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = findFieldByNames(rootEntity, ['CompanyCode', 'bukrs', 'Company_Code']);
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( F_BKPF_BUK, BUKRS, ${actvtClause} );`
      : `aspect pfcg_auth( F_BKPF_BUK, ${actvtClause} );`;
    rationale = 'Mapped to Company Code authorization object F_BKPF_BUK (FI).';
  }
  // 7. Basis RFC / Connectivity Domain (SM59)
  else if (tcode === 'SM59' || combinedContext.includes('RFCDEST')) {
    authObject = 'S_RFC_ADM';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = findFieldByNames(rootEntity, ['ConnectionType', 'rfctype']);
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( S_RFC_ADM, RFCTYPE, ${actvtClause} );`
      : `aspect pfcg_auth( S_RFC_ADM, ${actvtClause} );`;
    rationale = 'Mapped to RFC Administration authorization object S_RFC_ADM (Basis).';
  }
  // 8. User / Role Administration Domain (SU01, PFCG)
  else if (tcode === 'SU01' || tcode === 'PFCG' || combinedContext.includes('USERACCOUNT')) {
    authObject = 'S_USER_GRP';
    mappingStatus = 'REALISTIC_DOMAIN_MAPPED';
    const field = findFieldByNames(rootEntity, ['UserGroup', 'class']);
    aspectSnippet = field
      ? `( ${field} ) = aspect pfcg_auth( S_USER_GRP, CLASS, ${actvtClause} );`
      : `aspect pfcg_auth( S_USER_GRP, ${actvtClause} );`;
    rationale = 'Mapped to User Master Maintenance authorization object S_USER_GRP (Security).';
  }
  // 9. Generic Fallback
  else {
    authObject = 'S_TABU_DIS';
    mappingStatus = 'GENERIC_FALLBACK_REQUIRES_MAPPING';
    aspectSnippet = `aspect pfcg_auth( S_TABU_DIS, ${actvtClause}, DICBERCLS = '&NC&' );`;
    rationale = 'Fallback S_TABU_DIS authorization check applied.';
  }

  // Guard against empty left-hand tuple `( ) = aspect pfcg_auth`
  aspectSnippet = String(aspectSnippet || '').replace(/\(\s*\)\s*=\s*/g, '').trim();

  let dcl = `@EndUserText.label: 'Access Control for ${rootEntity.businessName || rootEntity.name}'\n`;
  dcl += `@MappingRole: true\n`;
  dcl += `define role ${dclRoleName} {\n`;
  dcl += `  grant\n`;
  dcl += `    select\n`;
  dcl += `      on\n`;
  dcl += `        ${rootInterfaceName}\n`;
  dcl += `          where\n`;
  dcl += `            ${aspectSnippet}\n`;
  dcl += `}\n`;

  const limitations = mappingStatus === 'REALISTIC_DOMAIN_MAPPED'
    ? [`Generated realistic domain authorization object ${authObject}. Review PFCG role assignments in target SAP client.`]
    : [
        'Enforces default S_TABU_DIS generic authorization check.',
        'Requires ABAP security review in Eclipse ADT to configure specific domain authorization objects.'
      ];

  return [
    createAbapArtifact({
      projectId: project.projectId,
      artifactType: ABAP_ARTIFACT_TYPES.DCL_ACCESS_CONTROL,
      objectName: dclRoleName,
      filePath: `src/dcl/${dclRoleName.toLowerCase()}.dcls.asdcls`,
      content: dcl,
      sourceEntityIds: [rootEntity.entityId],
      dependencies: [rootInterfaceName],
      limitations,
      authorizationMappingStatus: mappingStatus,
      authorizationObject: authObject,
      authorizationRationale: rationale
    })
  ];
}
