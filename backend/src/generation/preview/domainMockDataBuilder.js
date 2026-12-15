import crypto from 'node:crypto';
import { resolveProjectRuleSpecs } from '../requirements/ruleSpecEngine.js';

/**
 * Generates deterministic, UUIDv4-formatted technical keys (sysuuid_x16 compatible)
 * and domain-authentic, ABAP-type-compliant mock datasets for any SAP T-Code.
 */
function deterministicUuid(seed, index) {
  const hash = crypto.createHash('sha256').update(`${seed}:${index}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const VALUE_POOLS = {
  rfcDestinations: [
    'S4HANA_PROD_RFC', 'BTP_EVENT_MESH_HTTP', 'CPI_INTEGRATION_G', 'BW_EXTRACTOR_01',
    'EWM_WAREHOUSE_RFC', 'ARIBA_CLOUD_GW', 'SOLMAN_DIAG_RFC', 'TMS_ADM_S21',
    'ADS_RENDER_HTTP', 'PI_PO_SOAP_EXT', 'TREX_SEARCH_TCP', 'FIORI_GW_TRUSTED',
    'MDG_HUB_SYNC_RFC', 'IBP_PLANNING_HTTP', 'CONCUR_EXPENSE_G'
  ],
  rfcTypes: ['3', 'H', 'G', 'T', '3', 'H', '3', '3', 'H', 'G', 'T', '3', '3', 'H', 'G'],
  rfcHosts: [
    's4prod.internal.corp', 'api.eu30.hana.ondemand.com', 'cpi-runtime.cfapps.eu30.hana.ondemand.com',
    'bw4prod.internal.corp', 'ewm-node01.internal.corp', 'service.ariba.com', 'solman.internal.corp',
    's21app01.internal.corp', 'ads-srv.internal.corp', 'pipo.internal.corp', 'trex01.internal.corp',
    'gw-hub.internal.corp', 'mdg-hub.internal.corp', 'ibp-api.scm.ondemand.com', 'www.concursolutions.com'
  ],
  rfcStatuses: ['ACTIVE', 'ACTIVE', 'CONN_ERROR', 'ACTIVE', 'SSL_WARNING', 'ACTIVE', 'AUTH_FAILED', 'ACTIVE'],
  rfcDescriptions: [
    'Primary S/4HANA Production ABAP RFC', 'SAP BTP Event Mesh Webhook Endpoint', 'Cloud Integration iFlow Gateway',
    'BW/4HANA Operational Data Provisioning', 'Decentralized EWM Warehouse Link', 'SAP Ariba Network Procurement Gateway',
    'Solution Manager Diagnostics Agent', 'Transport Management System Domain Link', 'Adobe Document Services PDF Renderer',
    'Process Orchestration SOAP/XI Endpoint', 'Enterprise Search TREX TCP/IP Server', 'Fiori Launchpad Trusted Gateway',
    'Master Data Governance Hub Sync', 'Integrated Business Planning OData Link', 'SAP Concur Expense Integration'
  ],
  rfcOptionCats: ['Logon & Security', 'Technical Settings', 'Special Options', 'Unicode & MDMP', 'SSL / TLS'],
  rfcOptionKeys: ['SNC_MODE', 'RFC_TIMEOUT_SEC', 'LOAD_BALANCING', 'UNICODE_TARGET', 'SSL_CLIENT_PSE'],
  rfcOptionVals: ['1 (SNC Active)', '60s', 'Enabled (Group PUBLIC)', 'UTF-8', 'SSLC_ANONYM'],

  userIds: [
    'J_MUELLER', 'S_JENKINS', 'E_ROSTOVA', 'K_SATO', 'M_GARCIA',
    'A_PATEL', 'L_CHEN', 'R_THOMPSON', 'N_WEBER', 'BATCH_RFC',
    'FI_CLERK_01', 'MM_BUYER_02', 'SD_LEAD_01', 'BASIS_ADMIN', 'SEC_AUDITOR'
  ],
  fullNames: [
    'Jonas Mueller', 'Sarah Jenkins', 'Elena Rostova', 'Kenji Sato', 'Maria Garcia',
    'Aarav Patel', 'Lin Chen', 'Rachel Thompson', 'Niklas Weber', 'RFC Technical Batch',
    'Finance Clerk 01', 'Procurement Buyer 02', 'Sales Lead 01', 'Basis Administrator', 'Security Auditor'
  ],
  userTypes: ['Dialog', 'Dialog', 'Dialog', 'Dialog', 'Dialog', 'Dialog', 'Dialog', 'Dialog', 'Dialog', 'System', 'Dialog', 'Dialog', 'Dialog', 'Dialog', 'Service'],
  userGroups: ['BASIS', 'FINANCE', 'PROCUREMENT', 'SALES', 'IT_SEC', 'FINANCE', 'SUPPLY_CHAIN', 'SALES', 'BASIS', 'SYSTEM'],
  lockStatuses: ['UNLOCKED', 'UNLOCKED', 'UNLOCKED', 'LOCKED_ADMIN', 'UNLOCKED', 'UNLOCKED', 'LOCKED_PWD', 'EXPIRED'],

  roleNames: [
    'SAP_BR_ADMINISTRATOR', 'Z_FI_AP_ACCOUNTANT', 'Z_MM_STRATEGIC_BUYER', 'Z_SD_ORDER_PROCESSOR',
    'SAP_BR_GL_ACCOUNTANT', 'Z_BASIS_RFC_ADMIN', 'Z_QM_INSPECTOR', 'Z_PM_MAINT_PLANNER',
    'SAP_BR_PURCHASER', 'Z_SEC_AUDIT_READONLY', 'Z_EWM_WAREHOUSE_SUP', 'Z_PP_PROD_SCHEDULER'
  ],
  roleTypes: ['Single', 'Composite', 'Single', 'Single', 'Single', 'Single'],
  authObjects: ['S_RFC_ADM', 'S_TCODE', 'M_BEST_BSA', 'F_BKPF_BUK', 'V_VBAK_VKO', 'S_TABU_DIS', 'S_DEVELOP', 'S_USER_GRP'],

  tableNames: [
    'RFCDES', 'T001', 'EKKO', 'VBAK', 'BKPF', 'USR02', 'ZFI_TOLERANCE', 'ZMM_APPROVAL',
    'TVKO', 'T005', 'MARA', 'LFA1', 'KNA1', 'AFKO', 'QALS'
  ],
  programNames: [
    'SAPLCRFC', 'ZFI_AUTO_RECON', 'ZMM_PO_MONITOR', 'SAPMV45A', 'SAPLMEGUI',
    'SAPF110V', 'RSUSR003', 'ZSD_BILLING_DUE', 'SAPMS380', 'ZPP_MRP_DISPATCH',
    'SAPLCOKO1', 'ZQM_LOT_CERT', 'SAPLLMOB', 'ZBASIS_HEALTH_CHK', 'RSPARAM'
  ],
  includeNames: [
    'LCRFCI01', 'ZFI_AUTO_RECON_TOP', 'ZMM_PO_MONITOR_F01', 'MV45AFZZ', 'LMEGUICI1',
    'LF110O01', 'RSUSR003_FORMS', 'ZSD_BILLING_TOP', 'MS380O01', 'ZPP_MRP_F01',
    'LCOKO1I01', 'ZQM_LOT_F01', 'LLMOBI01', 'ZBASIS_CHK_TOP', 'RSPARAM_F01'
  ],
  packages: ['SRFC', 'ZFI_CORE', 'ZMM_EXT', 'VA', 'ME', 'FF', 'SUSR', 'ZSD_EXT', 'SEDI', 'ZPP_CORE'],
  jobNames: [
    'FI_DAILY_CLEARING', 'MM_MRP_RUN_01', 'SAP_REORG_SPOOL', 'ZSD_AUTO_BILLING',
    'RFC_HEALTH_PROBE', 'BW_DELTA_EXTRACT', 'SAP_COLLECTOR_PERF', 'ZFI_PAYMENT_RUN',
    'MM_PO_REMINDER', 'BASIS_LOG_ARCHIVE', 'EWM_WAVE_RELEASE', 'QM_CERT_DISPATCH'
  ],
  runtimeErrors: [
    'TSV_TNEW_PAGE_ALLOC_FAILED', 'CX_SY_OPEN_SQL_ERROR', 'TIME_OUT',
    'DYNPRO_NOT_FOUND', 'MESSAGE_TYPE_X', 'CONVT_NO_NUMBER', 'CALL_FUNCTION_NOT_FOUND'
  ],
  exceptionClasses: [
    'CX_SY_SQL_ERROR', 'CX_SY_ARITHMETIC_OVERFLOW', 'CX_SY_REF_IS_INITIAL',
    'CX_SY_DYN_CALL_ILLEGAL_FUNC', 'CX_SY_NO_HANDLER'
  ],
  clients: ['200', '100', '300', '200', '200'],
  suppliers: ['Acme Industrial Parts GmbH', 'Apex Logistics Corp', 'Titan Components SE', 'Precision Tools Ltd', 'Nordic Steel AS'],
  customers: ['Global Systems Inc.', 'Nordic Manufacturing AS', 'Bavaria Motors AG', 'Alpine Retail Group', 'Helios Energy Corp'],
  currencies: ['EUR', 'USD', 'INR', 'GBP', 'CHF'],
  plants: ['1000', '1100', '2000', '3000', '1710'],
  companies: ['1010', '1710', '2010', '3010', '1000'],
  tcodeList: ['SM59', 'ME21N', 'FB50', 'VA01', 'SU01', 'MIGO', 'VF01', 'IW31', 'QA01', 'SM37']
};

function statusPoolFor(tcode = '', fieldName = '') {
  const t = String(tcode || '').toUpperCase();
  const f = String(fieldName || '').toLowerCase();
  if (t === 'SM59' || f.includes('teststatus')) return VALUE_POOLS.rfcStatuses;
  if (t === 'SU01' || f.includes('lockstatus')) return VALUE_POOLS.lockStatuses;
  if (t === 'SM37' || f.includes('jobstatus')) return ['FINISHED', 'FINISHED', 'RUNNING', 'SCHEDULED', 'CANCELLED'];
  if (t === 'SLG1' || f.includes('severity')) return ['SUCCESS', 'SUCCESS', 'WARNING', 'ERROR', 'SUCCESS'];
  if (t === 'SM12') return ['ACTIVE', 'ACTIVE', 'STALE_WARNING', 'BLOCKING'];
  if (t === 'SE38' || t === 'SE80' || t === 'SE11') return ['ACTIVE', 'ACTIVE', 'WARNING', 'ATC_FINDING', 'INACTIVE'];
  if (t === 'ST22' || f.includes('resolution')) return ['NEW', 'IN_ANALYSIS', 'RESOLVED', 'KNOWN_BUG'];
  return ['ACTIVE', 'APPROVED', 'IN_PROCESS', 'PENDING_REVIEW', 'DRAFT'];
}

function resolveDomainFieldValue(field, rowIndex, tcode = '', parentKeyValue = null) {
  const name = field.name || 'Field';
  const lower = name.toLowerCase();
  const labelLower = String(field.label || '').toLowerCase();
  const t = String(field.type || '').toLowerCase();
  const role = String(field.semanticRole || '').toUpperCase();
  const maxLen = Number(field.length) || 0;
  const i = rowIndex; // 0-based

  // 1. Keys & Parent Foreign Keys
  if (role === 'PARENT_KEY' && parentKeyValue) return parentKeyValue;
  if (t === 'sysuuid_x16' || field.abapType === 'UUID') {
    return deterministicUuid(`${tcode}:${name}`, i + 1);
  }

  // 2. Strict ABAP Date / Time / Timestamp / Boolean
  if (t === 'abap.boolean' || field.abapType === 'BOOLEAN') {
    return i % 3 !== 2;
  }
  if (t === 'abap.dats' || field.abapType === 'DATS' || lower.endsWith('date') || lower === 'validfrom' || lower === 'validto') {
    const dayOffset = lower === 'validto' ? -(30 + i * 15) : i;
    const dt = new Date(Date.UTC(2026, 11, 4 - dayOffset));
    return dt.toISOString().split('T')[0];
  }
  if (t === 'abap.tims' || field.abapType === 'TIMS' || lower.endsWith('time')) {
    const hh = String((8 + i) % 24).padStart(2, '0');
    const mm = String((i * 11 + 5) % 60).padStart(2, '0');
    const ss = String((i * 17) % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  if (t === 'abap.utclong' || field.abapType === 'TIMESTAMPL' || lower.endsWith('at')) {
    const dt = new Date(Date.UTC(2026, 11, 4, 10, (i * 7) % 60, 0) - i * 3600000);
    return dt.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  // 3. Domain-Specific Matches
  if (lower.includes('rfcdest')) return VALUE_POOLS.rfcDestinations[i % VALUE_POOLS.rfcDestinations.length];
  if (lower === 'connectiontype') return VALUE_POOLS.rfcTypes[i % VALUE_POOLS.rfcTypes.length];
  if (lower.includes('targethost') || lower.includes('terminal')) return VALUE_POOLS.rfcHosts[i % VALUE_POOLS.rfcHosts.length];
  if (lower.includes('systemnumber')) return String(i % 5).padStart(2, '0');
  if (lower.includes('optioncategory')) return VALUE_POOLS.rfcOptionCats[i % VALUE_POOLS.rfcOptionCats.length];
  if (lower.includes('optionkey')) return VALUE_POOLS.rfcOptionKeys[i % VALUE_POOLS.rfcOptionKeys.length];
  if (lower.includes('optionvalue')) return VALUE_POOLS.rfcOptionVals[i % VALUE_POOLS.rfcOptionVals.length];

  if (lower.includes('client') || role === 'CLIENT') return VALUE_POOLS.clients[i % VALUE_POOLS.clients.length];
  if (lower.includes('username') || lower === 'rfcuser' || lower === 'owneruser' || lower === 'author' || lower === 'lockowner' || lower === 'changedby' || lower === 'createdby') {
    return VALUE_POOLS.userIds[i % VALUE_POOLS.userIds.length];
  }
  if (lower === 'fullname' || lower.includes('employeename') || lower.includes('requester')) {
    return VALUE_POOLS.fullNames[i % VALUE_POOLS.fullNames.length];
  }
  if (lower === 'usertype') return VALUE_POOLS.userTypes[i % VALUE_POOLS.userTypes.length];
  if (lower === 'usergroup') return VALUE_POOLS.userGroups[i % VALUE_POOLS.userGroups.length];
  if (lower === 'emailaddress' || lower.includes('email')) {
    return `${VALUE_POOLS.userIds[i % VALUE_POOLS.userIds.length].toLowerCase()}@fiorify.corp`;
  }

  if (lower.includes('rolename')) return VALUE_POOLS.roleNames[i % VALUE_POOLS.roleNames.length];
  if (lower.includes('roletype')) return VALUE_POOLS.roleTypes[i % VALUE_POOLS.roleTypes.length];
  if (lower.includes('roledescription')) return `Authorization role for ${VALUE_POOLS.roleNames[i % VALUE_POOLS.roleNames.length]}`;
  if (lower.includes('authobject')) return VALUE_POOLS.authObjects[i % VALUE_POOLS.authObjects.length];

  if (lower.includes('tablename') || lower === 'objectname') return VALUE_POOLS.tableNames[i % VALUE_POOLS.tableNames.length];
  if (lower.includes('programname') || lower.includes('repid')) return VALUE_POOLS.programNames[i % VALUE_POOLS.programNames.length];
  if (lower.includes('includename')) return VALUE_POOLS.includeNames[i % VALUE_POOLS.includeNames.length];
  if (lower.includes('packagename')) return VALUE_POOLS.packages[i % VALUE_POOLS.packages.length];
  if (lower.includes('jobname')) return VALUE_POOLS.jobNames[i % VALUE_POOLS.jobNames.length];
  if (lower.includes('transactioncode')) return VALUE_POOLS.tcodeList[i % VALUE_POOLS.tcodeList.length];
  if (lower.includes('servername')) return `s21app0${(i % 3) + 1}_S21_00`;
  if (lower.includes('runtimeerror') || lower.includes('errorcode')) return VALUE_POOLS.runtimeErrors[i % VALUE_POOLS.runtimeErrors.length];
  if (lower.includes('exceptionclass')) return VALUE_POOLS.exceptionClasses[i % VALUE_POOLS.exceptionClasses.length];
  if (lower.includes('deliveryclass')) return ['C', 'G', 'A', 'E'][i % 4];
  if (lower.includes('lockmode')) return ['E', 'S', 'X'][i % 3];
  if (lower.includes('messagetype')) return ['E', 'W', 'I', 'S'][i % 4];

  if (role === 'STATUS' || lower.includes('status') || lower.includes('severity')) {
    const pool = statusPoolFor(tcode, name);
    return pool[i % pool.length];
  }

  if (lower.includes('airline') || lower.includes('carrid') || labelLower.includes('airline')) {
    return ['LH', 'AI', 'BA', 'SQ', 'EK'][i % 5];
  }
  if (lower.includes('flightno') || lower.includes('flightnum') || lower.includes('connid') || labelLower.includes('flight number')) {
    return String(400 + i * 17).padStart(4, '0');
  }
  if (lower.includes('booking') && (lower.includes('id') || lower.includes('no') || lower.includes('num') || field.isKey)) {
    return String(100001 + i);
  }
  if (lower.includes('passenger') || labelLower.includes('passenger') || labelLower.includes('customer') || (labelLower.includes('name') && !lower.includes('table') && !lower.includes('program') && !lower.includes('role') && !lower.includes('package') && !lower.includes('server') && !lower.includes('include'))) {
    return VALUE_POOLS.fullNames[i % VALUE_POOLS.fullNames.length];
  }
  if (lower.includes('suppliername') || lower.includes('vendorname')) return VALUE_POOLS.suppliers[i % VALUE_POOLS.suppliers.length];
  if (lower.includes('returntovendor') || lower === 'returnvendor') return ['No', 'No', 'Yes', 'No', 'No'][i % 5];
  if (lower.includes('vendorrating')) return ['None', 'None', 'Minor (-2)', 'None', 'None'][i % 5];
  if (lower.includes('vendorvalue')) return Number((0.02 + (i % 5) * 0.008).toFixed(3));
  if (lower.includes('labvalue')) return Number((0.022 + (i % 5) * 0.009).toFixed(3));
  if (lower.includes('lowerlimit') || lower.includes('minlimit')) return Number((0.015).toFixed(3));
  if (lower.includes('upperlimit') || lower.includes('maxlimit')) return Number((0.045).toFixed(3));
  if ((lower.includes('supplier') || lower.includes('vendor') || lower.includes('lifnr')) && !lower.includes('tc')) return String(100001 + i);
  if (lower.includes('customername')) return VALUE_POOLS.customers[i % VALUE_POOLS.customers.length];
  if (lower.includes('customer') || lower.includes('kunnr')) return String(10001 + i).padStart(10, '0');
  if (lower.includes('company') || lower.includes('bukrs')) return VALUE_POOLS.companies[i % VALUE_POOLS.companies.length];
  if (lower.includes('plant') || lower.includes('werks')) return VALUE_POOLS.plants[i % VALUE_POOLS.plants.length];
  if (t === 'abap.cuky' || lower.includes('currency') || lower.includes('waers')) return VALUE_POOLS.currencies[i % VALUE_POOLS.currencies.length];
  if (t === 'abap.unit' || lower === 'uom' || lower.includes('unit') || lower.includes('meins')) {
    return String(tcode).toUpperCase().includes('MTC') ? ['%', '%', 'MPa', '%', 'HB'][i % 5] : 'EA';
  }

  // 4. Numeric Types
  if (t === 'abap.int4' || t === 'abap.int8' || field.abapType === 'INT4') {
    if (lower.includes('maxcap') || lower.includes('capacity')) return [180, 220, 260, 300, 150][i % 5];
    if (lower.includes('occupied')) return [120, 165, 210, 240, 95][i % 5];
    if (lower.includes('free')) return [60, 55, 50, 60, 55][i % 5];
    if (lower.includes('step') || lower.includes('item') || lower.includes('level') || lower.includes('mode')) return (i % 5) + 1;
    return (i + 1) * 15;
  }
  if (t === 'abap.dec' || t === 'abap.curr' || t === 'abap.quan') {
    if (lower.includes('gross')) return [39860, 40120, 21640, 31050, 28400][i % 5];
    if (lower.includes('tare')) return [15480, 15300, 9410, 12100, 11200][i % 5];
    if (lower.includes('net')) return [24380, 24820, 12230, 18950, 17200][i % 5];
    if (lower.includes('airfare') || lower.includes('fare') || lower.includes('price')) return Number((250 + (i % 6) * 85.5).toFixed(2));
    return Number(((i + 1) * 1250.75).toFixed(2));
  }

  // 4b. Realistic domain strings (avoid generic "Label 01" placeholders)
  if (lower.includes('diff') || lower.includes('percent') || lower.includes('pct') || lower.includes('tolerance') || lower.includes('variance')) {
    return ['-0.49', '+0.16', '+1.31', '-0.12', '+0.35'][i % 5];
  }
  if (lower.includes('vehicle') || lower.includes('truck')) {
    return ['MH12 AB 4521', 'MH14 GT 7812', 'MH12 KX 2210', 'MH14 BQ 9006', 'MH12 PL 0081'][i % 5];
  }
  if (lower.includes('driver')) {
    return ['Suresh Pawar', 'Ramesh Gaikwad', 'Vikas Patil', 'Anil Deshmukh', 'Mahesh Shinde'][i % 5];
  }
  if (lower.includes('purchase') || lower.includes('ebeln') || lower === 'po' || lower.startsWith('po_') || lower.includes('ponum') || lower.includes('poitem')) {
    const val = `4500018${290 + i}/10`;
    return maxLen > 0 ? val.slice(0, maxLen) : val;
  }
  if (lower.includes('matdoc') || lower.includes('materialdoc') || lower.includes('mblnr') || lower.includes('grdoc') || lower.includes('grno')) {
    const val = `5000012${401 + i}`;
    return maxLen > 0 ? val.slice(0, maxLen) : val;
  }
  if (lower.includes('certificatetype') || lower.includes('certtype')) {
    const val = ['EN 10204 3.1', 'EN 10204 3.2', 'EN 10204 2.2', 'EN 10204 3.1', 'EN 10204 3.2'][i % 5];
    return maxLen > 0 ? val.slice(0, maxLen) : val;
  }
  if (lower.includes('characteristic') || lower.includes('charname') || lower.includes('testparam')) {
    return ['Carbon (C)', 'Manganese (Mn)', 'Sulphur (S)', 'Phosphorus (P)', 'Elongation (%)', 'Tensile Strength', 'Yield Strength', 'Hardness (HB)'][i % 8];
  }
  if (lower.includes('material') || lower === 'matnr') {
    return ['RM-STL-COIL', 'PMP-HYD-220', 'MTR-ELC-110', 'FG-BRK-DISC', 'TOOL-KIT-05'][i % 5];
  }
  if (lower.includes('reason') || lower.includes('remark') || lower.includes('purpose')) {
    return ['Standard plant operation', 'Indicator offline manual entry', 'Partial return recorded', 'Supervisor tolerance check', 'Scheduled maintenance dispatch'][i % 5];
  }
  if (lower.includes('inspectionlot') || lower === 'prueflos') {
    const val = `0400001${201 + i}`;
    return maxLen > 0 ? val.slice(0, maxLen) : val;
  }
  if (lower.includes('batch') || lower.includes('lot') || lower.includes('heat')) {
    return `HT-${String(2401 + i)}`;
  }
  if (lower.includes('grade') || lower.includes('spec')) {
    return ['IS-2062-E250', 'AISI-304', 'EN-10025', 'ASTM-A36', 'SAE-1018'][i % 5];
  }
  if (lower.includes('result') || lower.includes('decision') || lower.includes('verdict')) {
    return ['OK', 'OK', 'NOK', 'OK', 'PENDING'][i % 5];
  }
  if (lower.includes('limit') || lower.includes('min') || lower.includes('max') || lower.includes('measured') || lower.includes('actual') || lower.includes('value')) {
    return Number((10.5 + i * 2.25).toFixed(2));
  }
  if (lower.includes('location') || lower.includes('stor') || lower.includes('lgort')) {
    return ['0001', '0002', 'RM01', 'FG01', 'QA01'][i % 5];
  }
  if (lower.includes('type') || lower.includes('category') || lower.includes('mode')) {
    return ['STANDARD', 'PRIORITY', 'RETURNABLE', 'INSPECTION', 'INTERNAL'][i % 5];
  }
  if (lower.endsWith('no') || lower.endsWith('num') || lower.includes('number') || lower.includes('doc')) {
    const cleanTcode = String(tcode || '').replace(/^Z/i, '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const pfx = cleanTcode.includes('MTC') ? 'MTC' : (cleanTcode.slice(0, 3) || 'DOC');
    const val = `${pfx}-${String(1001 + i).padStart(4, '0')}`;
    return maxLen > 0 ? val.slice(0, maxLen) : val;
  }

  // 5. Descriptions & Text
  if (lower.includes('description') || lower.includes('shorttext') || lower.includes('title')) {
    if (String(tcode).toUpperCase() === 'SM59') return VALUE_POOLS.rfcDescriptions[i % VALUE_POOLS.rfcDescriptions.length];
    return `${tcode || 'SAP'} operational record ${String(i + 1).padStart(2, '0')} (${VALUE_POOLS.packages[i % VALUE_POOLS.packages.length]})`;
  }

  // 6. Business Keys / Codes
  if (role === 'BUSINESS_KEY' || field.isKey) {
    const prefix = String(tcode || 'DOC').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6);
    const val = `${prefix}-${String(1001 + i)}`;
    return maxLen > 0 ? val.slice(0, maxLen) : val;
  }

  const fallback = `${field.label || name} ${String(i + 1).padStart(2, '0')}`;
  return maxLen > 0 ? fallback.slice(0, maxLen) : fallback;
}

function applyCalculationRulesToRow(row, calcRules = []) {
  for (const r of calcRules) {
    if (!r?.targetField || !r?.leftField || !r?.rightField) continue;
    const lv = Number(row[r.leftField]);
    const rv = Number(row[r.rightField]);
    if (Number.isNaN(lv) || Number.isNaN(rv)) continue;
    if (r.formula === 'SUBTRACT') row[r.targetField] = Number((lv - rv).toFixed(2));
    else if (r.formula === 'ADD') row[r.targetField] = Number((lv + rv).toFixed(2));
    else if (r.formula === 'MULTIPLY') row[r.targetField] = Number((lv * rv).toFixed(2));
    else if (r.formula === 'DIVIDE' && rv !== 0) row[r.targetField] = Number((lv / rv).toFixed(2));
    else if (r.formula === 'PERCENT_RATIO' && rv !== 0) row[r.targetField] = Number(((lv / rv) * 100).toFixed(2));
    else if (r.formula === 'PERCENT_DIFF' && rv > 0) row[r.targetField] = Number((((lv - rv) / rv) * 100).toFixed(2));
  }
}

/**
 * Generates correlated root + child mockdata tables for an entire project's dataModelSpec.
 * Returns a map keyed by entity.name -> Array<row>.
 */
export function buildProjectMockDataMap(project, rootCount = 15, childrenPerRoot = 4) {
  const entities = project?.dataModelSpec?.entities || [];
  const relationships = project?.dataModelSpec?.relationships || [];
  const tcode = project?.sourceTcode || project?.tcode || 'CUSTOM';
  const result = {};

  if (entities.length === 0) return result;

  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  const rootKeys = (rootEntity.fields || []).filter((f) => f.isKey);
  const rootUuidField = (rootEntity.fields || []).find((f) => f.type === 'sysuuid_x16' || /uuid$/i.test(f.name || '')) || rootKeys[0] || rootEntity.fields?.[0];
  const rootKeyField = rootKeys[0] || rootEntity.fields?.[0];
  const resolvedSpec = project?.requirementsSpec?.items?.length ? resolveProjectRuleSpecs(project) : { rules: [] };
  const calcRules = (resolvedSpec?.rules || []).filter((r) => r.ruleType === 'CALCULATION');

  // Generate Root Rows
  const rootRows = [];
  const baseTs = new Date('2026-12-01T09:00:00Z').getTime();
  for (let i = 0; i < rootCount; i++) {
    const row = {};
    for (const f of rootEntity.fields || []) {
      row[f.name] = resolveDomainFieldValue(f, i, tcode, null);
    }
    applyCalculationRulesToRow(row, calcRules);
    const tsIso = new Date(baseTs + i * 3600000).toISOString();
    row.CreatedBy = row.CreatedBy || VALUE_POOLS.userIds[i % VALUE_POOLS.userIds.length];
    row.CreatedAt = row.CreatedAt || tsIso;
    row.LastChangedBy = row.LastChangedBy || row.CreatedBy;
    row.LastChangedAt = row.LastChangedAt || tsIso;
    rootRows.push(row);
  }
  result[rootEntity.name] = rootRows;

  // Generate Correlated Child Rows
  for (const ent of entities) {
    if (ent.entityId === rootEntity.entityId && ent.name === rootEntity.name) continue;
    const rel = relationships.find((r) => r.targetEntityId === ent.entityId || r.targetEntity === ent.name);
    const parentKeyTarget = rel?.mapping?.[0]?.targetField
      || (ent.fields || []).find((f) => String(f.semanticRole).toUpperCase() === 'PARENT_KEY')?.name
      || rootKeyField?.name;
    const parentKeySource = rel?.mapping?.[0]?.sourceField || rootKeyField?.name;
    const rootKeyNames = new Set(rootKeys.map((k) => k.name));

    const childRows = [];
    let globalChildIdx = 0;
    for (let pIdx = 0; pIdx < rootRows.length; pIdx++) {
      const parentRow = rootRows[pIdx];
      const parentVal = parentKeySource ? parentRow[parentKeySource] : null;
      const parentUuidVal = rootUuidField ? parentRow[rootUuidField.name] : parentVal;
      for (let c = 0; c < childrenPerRoot; c++) {
        const cRow = {};
        for (const f of ent.fields || []) {
          if (/^parent_?uuid$/i.test(f.name) || String(f.semanticRole || '').toUpperCase() === 'PARENT_KEY') {
            cRow[f.name] = parentUuidVal ?? parentVal;
          } else if (f.name === parentKeyTarget && parentVal !== undefined && parentVal !== null) {
            cRow[f.name] = parentVal;
          } else if (rootKeyNames.has(f.name) && parentRow[f.name] !== undefined) {
            cRow[f.name] = parentRow[f.name];
          } else {
            cRow[f.name] = resolveDomainFieldValue(f, globalChildIdx, tcode, parentVal);
          }
        }
        if (parentUuidVal !== undefined && parentUuidVal !== null && cRow.ParentUUID === undefined) {
          cRow.ParentUUID = parentUuidVal;
        }
        // Also propagate association mapping keys even if not explicitly in ent.fields
        for (const m of rel?.mapping || []) {
          if (m.sourceField && m.targetField && parentRow[m.sourceField] !== undefined) {
            cRow[m.targetField] = parentRow[m.sourceField];
          }
        }
        childRows.push(cRow);
        globalChildIdx++;
      }
    }
    result[ent.name] = childRows;
  }

  return result;
}
