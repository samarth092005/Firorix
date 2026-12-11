/**
 * Fiorify — Authoritative Standard SAP Transaction & Modern Fiori Successor Knowledge Base
 *
 * Loads curated datasets from backend/src/services/knowledge/*.json and provides
 * deterministic title synthesis, S/4HANA Simplification lookup, and WebGUI/Custom synthesis.
 */

import fs from 'node:fs';

function loadKnowledgeJson(fileName) {
  const fileUrl = new URL(`./knowledge/${fileName}`, import.meta.url);
  return JSON.parse(fs.readFileSync(fileUrl, 'utf8'));
}

export const S4HANA_SIMPLIFICATION_LIST = Object.freeze(loadKnowledgeJson('simplificationList.json'));
export const STANDARD_TRANSACTION_CATALOG = loadKnowledgeJson('standardTransactions.json');
export const STANDARD_FIORI_APPLICATIONS = loadKnowledgeJson('standardFioriApps.json');

export function getSimplificationItem(tcode) {
  if (!tcode) return null;
  const key = String(tcode).trim().toUpperCase();
  return S4HANA_SIMPLIFICATION_LIST[key] || null;
}

export const SAP_TECHNICAL_REGISTRY = Object.freeze({
  ME51N: { tables: ['EBAN', 'EBKN'], authObjects: ['M_BANF_BSA', 'M_BANF_EKG', 'M_BANF_WRK'], bapi: 'BAPI_PR_CREATE', c1Api: 'I_PurchaseRequisitionTP', simplificationNote: null },
  ME21N: { tables: ['EKKO', 'EKPO', 'EKET'], authObjects: ['M_BEST_BSA', 'M_BEST_EKO', 'M_BEST_WRK'], bapi: 'BAPI_PO_CREATE1', c1Api: 'I_PurchaseOrderTP', simplificationNote: null },
  MIRO: { tables: ['RBKP', 'RSEG', 'BKPF'], authObjects: ['M_RECH_WRK', 'M_RECH_BUK'], bapi: 'BAPI_INCOMINGINVOICE_CREATE', c1Api: 'API_SUPPLIERINVOICE_PROCESS_SRV', simplificationNote: null },
  VL01N: { tables: ['LIKP', 'LIPS'], authObjects: ['V_LIKP_VST'], bapi: 'BAPI_OUTB_DELIVERY_CREATE_SLS', c1Api: 'API_OUTBOUND_DELIVERY_SRV', simplificationNote: null },
  LT01: { tables: ['LTAK', 'LTAP', 'LAGP'], authObjects: ['L_LGNUM_LGT'], bapi: 'L_TO_CREATE_SINGLE', c1Api: 'API_WAREHOUSE_ORDER_TASK_2 (EWM)', simplificationNote: 'SAP Note 2269324: LE-WM compatibility scope usage rights ended 2025 (final transition 31 May 2026). Plan migration to SAP EWM or Stock Room Management.' },
  LI04: { tables: ['LINK', 'LINP', 'LINV'], authObjects: ['L_LGNUM_LGT'], bapi: 'L_INV_COUNT_EXT', c1Api: 'API_PHYSICAL_INVENTORY_DOC_SRV (EWM)', simplificationNote: 'SAP Note 2269324: LE-WM compatibility scope ended 2025 (final transition 31 May 2026). Plan migration to SAP EWM or Stock Room Management.' },
  VA01: { tables: ['VBAK', 'VBAP', 'VBEP'], authObjects: ['V_VBAK_AAT', 'V_VBAK_VKO'], bapi: 'BAPI_SALESORDER_CREATEFROMDAT2', c1Api: 'I_SalesOrderTP', simplificationNote: null },
  MIGO: { tables: ['MATDOC', 'MKPF', 'MSEG'], authObjects: ['M_MSEG_WWA', 'M_MSEG_BWA'], bapi: 'BAPI_GOODSMVT_CREATE', c1Api: 'I_MaterialDocumentTP', simplificationNote: null },
  MB1A: { tables: ['MATDOC'], authObjects: ['M_MSEG_WWA'], bapi: 'BAPI_GOODSMVT_CREATE', c1Api: 'I_MaterialDocumentTP', simplificationNote: 'SAP Note 2210569: MB* inventory transactions are obsolete in S/4HANA; replaced by MIGO / Fiori Material Document apps.' },
  XK01: { tables: ['BUT000', 'LFA1', 'LFB1'], authObjects: ['B_BUPA_RLT', 'F_LFA1_BUK'], bapi: 'CL_MD_BP_MAINTAIN', c1Api: 'API_BUSINESS_PARTNER', simplificationNote: 'SAP Note 2265093: Classic vendor/customer transactions (XK01/XD01/MK01) are replaced by Business Partner (BP).' },
  FB50: { tables: ['ACDOCA', 'BKPF', 'BSEG'], authObjects: ['F_BKPF_BUK', 'F_BKPF_KOA'], bapi: 'BAPI_ACC_DOCUMENT_POST', c1Api: 'I_JournalEntryTP', simplificationNote: null },
  'F-53': { tables: ['ACDOCA', 'BKPF', 'BSEG'], authObjects: ['F_BKPF_BUK', 'F_BKPF_BLA'], bapi: 'BAPI_ACC_DOCUMENT_POST', c1Api: 'I_JournalEntryTP', simplificationNote: null },
  CO01: { tables: ['AUFK', 'AFKO', 'AFPO'], authObjects: ['C_AFKO_AWK', 'C_AFKO_ATY'], bapi: 'BAPI_PRODORD_CREATE', c1Api: 'API_PRODUCTION_ORDER_2_SRV', simplificationNote: null },
  IW31: { tables: ['AUFK', 'AFIH', 'AFVC'], authObjects: ['I_SWERK', 'I_AUART'], bapi: 'BAPI_ALM_ORDER_MAINTAIN', c1Api: 'API_MAINTENANCEORDER', simplificationNote: null }
});

export function getSapTechnicalMetadata(tcode) {
  if (!tcode) return null;
  const key = String(tcode).trim().toUpperCase();
  if (SAP_TECHNICAL_REGISTRY[key]) return SAP_TECHNICAL_REGISTRY[key];

  // Smart SAP module/prefix inference for any random standard T-code
  if (/^VF\d/.test(key)) return { tables: ['VBRK', 'VBRP'], authObjects: ['V_VBRK_VKO', 'V_VBRK_FKA'], bapi: 'BAPI_BILLINGDOC_CREATEMULTIPLE', c1Api: 'I_BillingDocumentTP', simplificationNote: null };
  if (/^VK\d/.test(key)) return { tables: ['KONH', 'KONP', 'A004'], authObjects: ['V_KONH_VKS'], bapi: 'BAPI_PRICES_CONDITIONS', c1Api: 'I_SlsPrcgCndnRecordTP', simplificationNote: null };
  if (/^CS\d/.test(key)) return { tables: ['MAST', 'STKO', 'STPO'], authObjects: ['C_STUE_BER', 'C_STUE_WRK'], bapi: 'CSAP_MAT_BOM_MAINTAIN', c1Api: 'API_BILL_OF_MATERIAL_SRV', simplificationNote: null };
  if (/^QM\d|^QA\d|^QE\d/.test(key)) return { tables: ['QALS', 'QMEL', 'QAVE'], authObjects: ['Q_INSPLOT', 'Q_QMEL'], bapi: 'BAPI_QUALNOT_CREATE', c1Api: 'API_INSPECTIONLOT_SRV', simplificationNote: null };
  if (/^(F110|FBL|FD|FK|FB|F-)/.test(key)) return { tables: ['ACDOCA', 'BKPF', 'BSEG', 'KNA1', 'LFA1'], authObjects: ['F_BKPF_BUK', 'F_KNA1_BUK', 'F_LFA1_BUK'], bapi: 'BAPI_ACC_DOCUMENT_POST', c1Api: 'I_JournalEntryTP', simplificationNote: null };
  if (/^IW2/.test(key)) return { tables: ['QMEL', 'QMFE', 'QMIH'], authObjects: ['I_TCODE', 'I_SWERK'], bapi: 'BAPI_ALM_NOTIF_CREATE', c1Api: 'API_MAINTNOTIFICATION', simplificationNote: null };
  if (/^IW3/.test(key)) return { tables: ['AUFK', 'AFIH', 'AFVC'], authObjects: ['I_SWERK', 'I_AUART'], bapi: 'BAPI_ALM_ORDER_MAINTAIN', c1Api: 'API_MAINTENANCEORDER', simplificationNote: null };
  if (/^ME5/.test(key)) return { tables: ['EBAN', 'EBKN'], authObjects: ['M_BANF_BSA', 'M_BANF_WRK'], bapi: 'BAPI_PR_CREATE', c1Api: 'I_PurchaseRequisitionTP', simplificationNote: null };
  if (/^ME/.test(key)) return { tables: ['EKKO', 'EKPO', 'EKET'], authObjects: ['M_BEST_EKO', 'M_BEST_WRK'], bapi: 'BAPI_PO_CREATE1', c1Api: 'I_PurchaseOrderTP', simplificationNote: null };
  if (/^VA/.test(key)) return { tables: ['VBAK', 'VBAP', 'VBEP'], authObjects: ['V_VBAK_VKO', 'V_VBAK_AAT'], bapi: 'BAPI_SALESORDER_CREATEFROMDAT2', c1Api: 'I_SalesOrderTP', simplificationNote: null };
  if (/^VL/.test(key)) return { tables: ['LIKP', 'LIPS'], authObjects: ['V_LIKP_VST'], bapi: 'BAPI_OUTB_DELIVERY_CREATE_SLS', c1Api: 'API_OUTBOUND_DELIVERY_SRV', simplificationNote: null };
  if (/^L[TI]\d/.test(key)) return { tables: ['LTAK', 'LTAP', 'LAGP'], authObjects: ['L_LGNUM_LGT'], bapi: 'L_TO_CREATE_SINGLE', c1Api: 'API_WAREHOUSE_ORDER_TASK_2 (EWM)', simplificationNote: 'SAP Note 2269324: LE-WM compatibility scope usage rights ended 2025 (final transition 31 May 2026).' };
  if (/^K[OSB]/.test(key)) return { tables: ['CSKS', 'COEP', 'AUFK'], authObjects: ['K_CCA', 'K_ORDER'], bapi: 'BAPI_COSTCENTER_CREATEMULTIPLE', c1Api: 'I_CostCenterTP', simplificationNote: null };
  if (/^VT0[123]/.test(key)) return { tables: ['VTTK', 'VTTP'], authObjects: ['V_VTTK_SHT'], bapi: 'BAPI_SHIPMENT_CREATE', c1Api: 'I_ShipmentTP', simplificationNote: 'Transportation Management / Freight Order recommended in S/4HANA; WebGUI tile or Unmanaged RAP on BAPI_SHIPMENT_CREATE.' };
  return null;
}

const SAP_LEXICON = Object.freeze({
  // Modules
  FI: { label: 'Finance', module: 'Finance' },
  CO: { label: 'Controlling', module: 'Controlling' },
  MM: { label: 'Materials Management', module: 'Supply Chain / Procurement' },
  SD: { label: 'Sales & Distribution', module: 'Sales and Distribution' },
  PP: { label: 'Production Planning', module: 'Manufacturing / PP' },
  PM: { label: 'Plant Maintenance', module: 'Asset Management' },
  QM: { label: 'Quality Management', module: 'Quality Management' },
  WM: { label: 'Warehouse Management', module: 'Supply Chain / Procurement' },
  EWM: { label: 'Extended Warehouse Management', module: 'Supply Chain / Procurement' },
  HR: { label: 'Human Resources', module: 'Human Capital Management' },
  HCM: { label: 'Human Capital', module: 'Human Capital Management' },
  PS: { label: 'Project System', module: 'Project Systems' },
  GL: { label: 'General Ledger', module: 'Finance' },
  AP: { label: 'Accounts Payable', module: 'Finance' },
  AR: { label: 'Accounts Receivable', module: 'Finance' },
  // Actions
  CREATE: { label: 'Create', isAction: true },
  CRE: { label: 'Create', isAction: true },
  NEW: { label: 'Create', isAction: true },
  CHANGE: { label: 'Change', isAction: true },
  CHG: { label: 'Change', isAction: true },
  EDIT: { label: 'Edit', isAction: true },
  UPD: { label: 'Update', isAction: true },
  DISPLAY: { label: 'Display', isAction: true },
  DISP: { label: 'Display', isAction: true },
  DSP: { label: 'Display', isAction: true },
  VIEW: { label: 'View', isAction: true },
  MAINT: { label: 'Maintenance', isAction: true },
  MANAGE: { label: 'Management', isAction: true },
  APPROVE: { label: 'Approval', isAction: true },
  APPROVAL: { label: 'Approval', isAction: true },
  APPR: { label: 'Approval', isAction: true },
  REL: { label: 'Release', isAction: true },
  RELEASE: { label: 'Release', isAction: true },
  POST: { label: 'Posting', isAction: true },
  CLR: { label: 'Clearing', isAction: true },
  CLEAR: { label: 'Clearing', isAction: true },
  CHECK: { label: 'Check', isAction: true },
  CHK: { label: 'Check', isAction: true },
  VAL: { label: 'Validation', isAction: true },
  PRINT: { label: 'Print', isAction: true },
  PRNT: { label: 'Print', isAction: true },
  EXPORT: { label: 'Export', isAction: true },
  EXP: { label: 'Export', isAction: true },
  IMPORT: { label: 'Import', isAction: true },
  IMP: { label: 'Import', isAction: true },
  UPLOAD: { label: 'Upload', isAction: true },
  UPLD: { label: 'Upload', isAction: true },
  DOWNLOAD: { label: 'Download', isAction: true },
  DNLD: { label: 'Download', isAction: true },
  // Business Objects & Concepts
  PO: { label: 'Purchase Order', module: 'Supply Chain / Procurement' },
  PR: { label: 'Purchase Requisition', module: 'Supply Chain / Procurement' },
  GR: { label: 'Goods Receipt', module: 'Supply Chain / Procurement' },
  GI: { label: 'Goods Issue', module: 'Supply Chain / Procurement' },
  SO: { label: 'Sales Order', module: 'Sales and Distribution' },
  WO: { label: 'Work Order', module: 'Asset Management' },
  PURCHASE: { label: 'Purchasing', module: 'Supply Chain / Procurement' },
  PURCH: { label: 'Purchasing', module: 'Supply Chain / Procurement' },
  MAT: { label: 'Material', module: 'Supply Chain / Procurement' },
  MATERIAL: { label: 'Material', module: 'Supply Chain / Procurement' },
  VEND: { label: 'Vendor', module: 'Supply Chain / Procurement' },
  VENDOR: { label: 'Vendor', module: 'Supply Chain / Procurement' },
  SUPP: { label: 'Supplier', module: 'Supply Chain / Procurement' },
  SUPPLIER: { label: 'Supplier', module: 'Supply Chain / Procurement' },
  CUST: { label: 'Customer', module: 'Sales and Distribution' },
  CUSTOMER: { label: 'Customer', module: 'Sales and Distribution' },
  ORD: { label: 'Order' },
  ORDER: { label: 'Order' },
  INV: { label: 'Invoice', module: 'Finance' },
  INVOICE: { label: 'Invoice', module: 'Finance' },
  BILL: { label: 'Billing', module: 'Finance' },
  BELD: { label: 'Billing Document', module: 'Finance' },
  DOC: { label: 'Document' },
  PAY: { label: 'Payment', module: 'Finance' },
  PAYMENT: { label: 'Payment', module: 'Finance' },
  TAX: { label: 'Tax', module: 'Finance' },
  DEFECT: { label: 'Defect', module: 'Quality Management' },
  INSPECT: { label: 'Inspection', module: 'Quality Management' },
  INSPECTION: { label: 'Inspection', module: 'Quality Management' },
  INSP: { label: 'Inspection', module: 'Quality Management' },
  FREIGHT: { label: 'Freight', module: 'Supply Chain / Procurement' },
  SHIP: { label: 'Shipment', module: 'Supply Chain / Procurement' },
  DELIV: { label: 'Delivery', module: 'Sales and Distribution' },
  DELIVERY: { label: 'Delivery', module: 'Sales and Distribution' },
  STOCK: { label: 'Stock', module: 'Supply Chain / Procurement' },
  PRICE: { label: 'Pricing', module: 'Sales and Distribution' },
  COST: { label: 'Cost', module: 'Controlling' },
  BUDGET: { label: 'Budget', module: 'Controlling' },
  EQUIP: { label: 'Equipment', module: 'Asset Management' },
  PLANT: { label: 'Plant', module: 'Supply Chain / Procurement' },
  EMP: { label: 'Employee', module: 'Human Capital Management' },
  LEAVE: { label: 'Leave', module: 'Human Capital Management' },
  TIME: { label: 'Time', module: 'Human Capital Management' },
  REQ: { label: 'Request' },
  REQUEST: { label: 'Request' },
  REPORT: { label: 'Report' },
  RPT: { label: 'Report' },
  REP: { label: 'Report' },
  COCKPIT: { label: 'Cockpit' },
  CKT: { label: 'Cockpit' },
  DASH: { label: 'Dashboard' },
  MON: { label: 'Monitor' },
  MONITOR: { label: 'Monitor' },
  WIZ: { label: 'Wizard' },
  WIZARD: { label: 'Wizard' },
  ONBOARD: { label: 'Onboarding' },
  BOM: { label: 'Bill of Materials', module: 'Manufacturing / PP' },
  MRP: { label: 'Material Requirements Planning', module: 'Manufacturing / PP' },
  RFQ: { label: 'Request for Quotation', module: 'Supply Chain / Procurement' },
  ASN: { label: 'Advance Shipping Notice', module: 'Supply Chain / Procurement' },
  KPI: { label: 'KPI' },
  CFG: { label: 'Configuration' },
  LOG: { label: 'Log' },
  AUDIT: { label: 'Audit' },
  AUD: { label: 'Audit' },
  STATUS: { label: 'Status' },
  STAT: { label: 'Status' },
  LIST: { label: 'List' },
  DATA: { label: 'Data' },
  INFO: { label: 'Information' },
  QUEUE: { label: 'Queue' },
  WORKLIST: { label: 'Worklist' }
});

const LEXICON_KEYS_BY_LEN = Object.keys(SAP_LEXICON).sort((a, b) => b.length - a.length);
const TECHNICAL_NOISE_RE = /\b(CUSTOM\s+APPLICATION|CUSTOM\s+APP|GW\s+SERVICE|DYNPRO|ABAP\s+PROGRAM|PROGRAM|SCREEN\s+\d+|APP)\b/gi;
const TECHNICAL_ONLY_DESC_RE = /^(PENDING|SAPL[A-Z0-9_\/]*|SAPM[A-Z0-9_\/]*|Z?[A-Z0-9_]+\s+PROGRAM|DYNPRO\s*\d*|MODULE\s+POOL|REPORT\s+[A-Z0-9_]+)$/i;

function segmentConcatenatedToken(token) {
  const clean = String(token || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return [];
  if (SAP_LEXICON[clean]) return [clean];

  // Dynamic greedy longest-match segmentation for concatenated custom T-Codes (e.g. ZMATCREATE, ZFIAPINV01)
  const result = [];
  let i = 0;
  let unknownBuf = '';
  while (i < clean.length) {
    let matched = null;
    for (const key of LEXICON_KEYS_BY_LEN) {
      if (key.length >= 2 && clean.startsWith(key, i)) {
        matched = key;
        break;
      }
    }
    if (matched) {
      if (unknownBuf) {
        result.push(unknownBuf);
        unknownBuf = '';
      }
      result.push(matched);
      i += matched.length;
    } else {
      unknownBuf += clean[i];
      i += 1;
    }
  }
  if (unknownBuf) result.push(unknownBuf);
  return result;
}

function cleanSapDescriptionText(rawDesc) {
  let txt = String(rawDesc || '').trim();
  if (!txt) return '';
  txt = txt.replace(TECHNICAL_NOISE_RE, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!txt) return '';
  // Normalize ALL CAPS SAP TSTCT descriptions into readable Title Case
  if (txt === txt.toUpperCase() && /[A-Z]{3,}/.test(txt)) {
    txt = txt
      .toLowerCase()
      .replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }
  return txt.slice(0, 90);
}

/**
 * Dynamic, evidence-based naming engine exclusively for customer Z* / Y* SAP transactions.
 * Separates Original T-Code, Business Display Title, Technical Classification, and Evidence Status.
 */
export function normalizeCustomTransactionNaming({
  tcode,
  sapDescription = '',
  businessMetadata = null,
  programName = '',
  packageName = '',
  transactionType = ''
} = {}) {
  const originalTcode = String(tcode || '').trim().toUpperCase();
  const techTypeSuffix = transactionType ? ` (${transactionType})` : '';
  const technicalClassification = `Custom SAP Transaction${techTypeSuffix}`;

  // 1. Priority 1: Verified SAP transaction description (TSTCT)
  const rawSapDesc = String(sapDescription || '').trim();
  const isMeaningfulSapDesc =
    rawSapDesc.length >= 3 &&
    rawSapDesc.toUpperCase() !== originalTcode &&
    !TECHNICAL_ONLY_DESC_RE.test(rawSapDesc) &&
    !/pending/i.test(rawSapDesc);

  if (isMeaningfulSapDesc) {
    const cleaned = cleanSapDescriptionText(rawSapDesc);
    if (cleaned) {
      return {
        originalTcode,
        businessDisplayTitle: cleaned,
        technicalClassification,
        namingEvidenceStatus: 'VERIFIED',
        businessPurposeStatus: 'Verified',
        inferredModule: inferLineOfBusiness(originalTcode, cleaned)
      };
    }
  }

  // 2. Priority 2: Verified business metadata
  const metaDesc = String(businessMetadata?.description || '').trim();
  if (metaDesc.length >= 3 && metaDesc.toUpperCase() !== originalTcode && !/pending/i.test(metaDesc)) {
    return {
      originalTcode,
      businessDisplayTitle: cleanSapDescriptionText(metaDesc),
      technicalClassification,
      namingEvidenceStatus: 'VERIFIED',
      businessPurposeStatus: 'Verified',
      inferredModule: businessMetadata?.module || inferLineOfBusiness(originalTcode, metaDesc)
    };
  }

  // 3. Priority 3 & 4: Intelligent interpretation of T-Code + optional repository/program tokens
  const stem = originalTcode.replace(/^[ZY]_?/, '');
  const rawParts = stem.split('_').filter(Boolean);
  const allSegments = rawParts.flatMap((p) => segmentConcatenatedToken(p));

  const recognizedLabels = [];
  const unknownParts = [];
  let detectedModule = null;

  for (const seg of allSegments) {
    const entry = SAP_LEXICON[seg];
    if (entry) {
      if (!recognizedLabels.includes(entry.label)) {
        recognizedLabels.push(entry.label);
      }
      if (entry.module && !detectedModule) {
        detectedModule = entry.module;
      }
    } else if (!/^\d+$/.test(seg) && seg.length > 1) {
      unknownParts.push(seg);
    }
  }

  // Also check programName/packageName for indirect business hints if T-Code alone had none
  if (recognizedLabels.length === 0 && (programName || packageName)) {
    const repoTokens = `${programName} ${packageName}`
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '_')
      .split('_')
      .filter((t) => t && !/^(Z|Y|SAPL|SAPM|PENDING|VERIFICATION)$/.test(t));
    for (const rt of repoTokens.flatMap((p) => segmentConcatenatedToken(p))) {
      const entry = SAP_LEXICON[rt];
      if (entry) {
        if (!recognizedLabels.includes(entry.label)) recognizedLabels.push(entry.label);
        if (entry.module && !detectedModule) detectedModule = entry.module;
      }
    }
  }

  if (recognizedLabels.length > 0) {
    const title = recognizedLabels.slice(0, 4).join(' ');
    return {
      originalTcode,
      businessDisplayTitle: title,
      technicalClassification,
      namingEvidenceStatus: 'INFERRED',
      businessPurposeStatus: 'Inferred',
      inferredModule: detectedModule || 'Provisional / Cross-Functional'
    };
  }

  // 5. Generic neutral fallback when business purpose cannot be established
  return {
    originalTcode,
    businessDisplayTitle: originalTcode ? `Custom Transaction ${originalTcode}` : 'Custom SAP Transaction',
    technicalClassification,
    namingEvidenceStatus: 'UNKNOWN',
    businessPurposeStatus: 'Unknown',
    inferredModule: 'Unverified / Pending Classification'
  };
}

export function synthesizeTransactionTitle(tcode, context = {}) {
  if (!tcode) return 'Custom Business Transaction';
  const clean = String(tcode).trim().toUpperCase();

  if (STANDARD_TRANSACTION_CATALOG[clean]?.description) {
    return STANDARD_TRANSACTION_CATALOG[clean].description;
  }

  if (clean.startsWith('Z') || clean.startsWith('Y')) {
    return normalizeCustomTransactionNaming({ tcode: clean, ...context }).businessDisplayTitle;
  }

  if (/^ME/i.test(clean)) return `Purchasing & Sourcing Processing (${clean})`;
  if (/^MM/i.test(clean)) return `Material Master Management (${clean})`;
  if (/^MC/i.test(clean)) return `Logistics Information System (LIS) Analysis (${clean})`;
  if (/^VA/i.test(clean)) return `Sales Order Processing (${clean})`;
  if (/^VF/i.test(clean)) return `Billing & Invoicing Processing (${clean})`;
  if (/^VL/i.test(clean)) return `Outbound Delivery Processing (${clean})`;
  if (/^VK/i.test(clean)) return `Sales Pricing & Condition Maintenance (${clean})`;
  if (/^(OV|OX)/i.test(clean)) return `Enterprise Structure Configuration (${clean})`;
  if (/^OB/i.test(clean)) return `Financial Accounting Customizing (${clean})`;
  if (/^(FB|F-|FS)/i.test(clean)) return `Financial Accounting & Posting (${clean})`;
  if (/^(IW|PM)/i.test(clean)) return `Plant Maintenance Work Order (${clean})`;
  if (/^(CO|MD|CR|CS)/i.test(clean)) return `Production Planning & Orders (${clean})`;
  if (/^(CJ|CN|PS)/i.test(clean)) return `Project Systems Processing (${clean})`;
  if (/^(KS|KP|KO)/i.test(clean)) return `Controlling & Cost Accounting (${clean})`;
  if (/^(PA|PB)/i.test(clean)) return `Human Capital Management (${clean})`;
  if (/^(QA|QE|QP)/i.test(clean)) return `Quality Management Processing (${clean})`;
  if (/^(LT|LX)/i.test(clean)) return `Warehouse Management Operations (${clean})`;
  if (/^(ST|SM|SE|SU|PF)/i.test(clean)) return `System Administration & Diagnostics (${clean})`;

  return `SAP Transaction ${clean}`;
}

export function inferLineOfBusiness(tcode, descriptionHint = '') {
  const tc = (tcode || '').toUpperCase();
  if (tc.startsWith('M') || tc.startsWith('MB') || tc.startsWith('ME')) return 'Supply Chain / Procurement';
  if (tc.startsWith('V') || tc.startsWith('SD')) return 'Sales and Distribution';
  if (tc.startsWith('F') || tc.startsWith('OB') || tc.startsWith('FS') || tc.startsWith('BP')) return 'Finance';
  if (tc.startsWith('K') || (tc.startsWith('CO') && !tc.startsWith('CO0'))) return 'Controlling';
  if (tc.startsWith('CO') || tc.startsWith('CS') || tc.startsWith('MD') || tc.startsWith('CR')) return 'Manufacturing / PP';
  if (tc.startsWith('I') || tc.startsWith('PM')) return 'Asset Management';
  if (tc.startsWith('Q')) return 'Quality Management';
  if (tc.startsWith('S') || tc.startsWith('SE') || tc.startsWith('SM') || tc.startsWith('SU') || tc.startsWith('PFCG')) return 'Technology / Basis';
  if (tc.startsWith('Z') || tc.startsWith('Y')) {
    const combinedTokens = `${tc.replace(/^[ZY]_?/, '')}_${String(descriptionHint || '').toUpperCase()}`
      .replace(/[^A-Z0-9_]/g, '_')
      .split('_')
      .filter(Boolean)
      .flatMap((t) => segmentConcatenatedToken(t));
    for (const seg of combinedTokens) {
      if (SAP_LEXICON[seg]?.module) {
        return SAP_LEXICON[seg].module;
      }
    }
    return 'Unverified / Pending Classification';
  }
  return 'Cross-Functional';
}

export function synthesizeWebGuiApp(rawTcode) {
  const clean = (rawTcode || '').trim().toUpperCase();
  const known = STANDARD_TRANSACTION_CATALOG[clean];
  const appName = known ? `${known.description} (SAP GUI)` : `${clean} (SAP GUI for HTML)`;
  const lineOfBusiness = known ? known.lineOfBusiness : inferLineOfBusiness(clean);

  return {
    appId: clean,
    appName,
    description: known
      ? `Classic SAP transaction ${clean} (${known.description}) hosted directly in SAP Fiori Launchpad via SAP GUI for HTML (WebGUI bridge).`
      : `Standard SAP GUI transaction ${clean} hosted in SAP Fiori Launchpad via WebGUI tile.`,
    appType: 'SAP GUI',
    uiTechnology: 'SAP GUI for HTML',
    businessProcess: lineOfBusiness,
    lineOfBusiness,
    productVersion: 'SAP S/4HANA 2023 Private Edition',
    softwareComponent: known?.softwareComponent || 'S4CORE 108',
    businessRole: 'SAP_BR_BUSINESS_PROCESS_SPECIALIST',
    businessCatalog: 'SAP_TC_CA_PR_BE_APPS',
    technicalCatalog: 'SAP_TC_FIN_FO_COMMON',
    odataServices: [],
    sapui5Component: undefined,
    leadingTransactionCodes: [clean],
    documentationUrl: `https://fioriappslibrary.hana.ondemand.com/sap/fix/externalViewer/#/detail/Apps('${clean}')/`,
    provenance: 'SYNTHESIZED_PLACEHOLDER',
    isSynthesizedWebGui: true
  };
}

export function synthesizeCustomApp(rawTcode) {
  const clean = (rawTcode || '').trim().toUpperCase();
  return {
    appId: clean,
    appName: `${clean} (Custom Transaction — Generation Studio Target)`,
    description: `Customer proprietary transaction ${clean}. Standard SAP Fiori catalog contains public standard applications only. Modernise this transaction using Fiorify Generation Studio with ABAP RAP and SAP Fiori Elements.`,
    appType: 'Custom Transaction',
    uiTechnology: 'SAP Fiori elements (Custom RAP)',
    businessProcess: 'Custom Modernization',
    lineOfBusiness: 'Custom Application',
    productVersion: 'SAP S/4HANA 2023 Private Edition',
    softwareComponent: 'LOCAL_CUSTOMER',
    businessRole: 'Z_BR_CUSTOM_USER',
    businessCatalog: 'Z_BC_CUSTOM',
    technicalCatalog: 'Z_TC_CUSTOM',
    odataServices: [],
    leadingTransactionCodes: [clean],
    documentationUrl: '/generation-studio',
    provenance: 'CUSTOM_WORKSPACE',
    isCustom: true
  };
}
