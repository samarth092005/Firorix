/**
 * FioriX — Transaction Intelligence Engine (Sprint 1)
 *
 * Implements 4-case transaction verification & intelligence:
 *   1. STANDARD_WITH_APP
 *   2. STANDARD_NO_APP
 *   3. NOT_FOUND
 *   4. CUSTOM_INTAKE
 *
 * Strictly separates verified SAP metadata, customer-provided intake,
 * inferred classifications, and unknowns/clarification questions.
 * Never treats `exists: null` as verified existence.
 */

import { STANDARD_TRANSACTION_CATALOG } from './standardTransactionKnowledge.js';

export const FOUR_CASE_CLASSIFICATIONS = Object.freeze({
  STANDARD_WITH_APP: 'STANDARD_WITH_APP',
  STANDARD_NO_APP: 'STANDARD_NO_APP',
  NOT_FOUND: 'NOT_FOUND',
  CUSTOM_INTAKE: 'CUSTOM_INTAKE'
});

export const EXISTENCE_STATES = Object.freeze({
  VERIFIED: 'VERIFIED',
  UNVERIFIED: 'UNVERIFIED',
  NOT_FOUND: 'NOT_FOUND',
  CUSTOM_INTAKE: 'CUSTOM_INTAKE',
  NEEDS_CLARIFICATION: 'NEEDS_CLARIFICATION'
});

/**
 * Exact capability profiles for known Basis / System Administration transactions.
 * Prevents generic SM* / ST* prefix collisions (e.g. SM13, SM21, SM50 -> ST22).
 */
const BASIS_CAPABILITY_PROFILES = Object.freeze({
  ST22: {
    businessDomain: 'Basis & System Diagnostics (BC-ABA)',
    capabilities: ['RUNTIME_DUMP_ANALYSIS', 'CALL_STACK_INSPECTION', 'EXCEPTION_DIAGNOSTICS', 'READ_ONLY_MONITORING']
  },
  SM13: {
    businessDomain: 'Basis & Update Management (BC-CST-UP)',
    capabilities: ['UPDATE_QUEUE_MONITORING', 'FAILED_UPDATE_INSPECTION', 'V1_V2_UPDATE_DIAGNOSTICS', 'READ_ONLY_MONITORING']
  },
  SM21: {
    businessDomain: 'Basis & System Logging (BC-CCM-MON)',
    capabilities: ['SYSTEM_LOG_ANALYSIS', 'INSTANCE_LOG_FILTERING', 'SEVERITY_DIAGNOSTICS', 'READ_ONLY_MONITORING']
  },
  SM50: {
    businessDomain: 'Basis & Work Process Administration (BC-ABA)',
    capabilities: ['WORK_PROCESS_MONITORING', 'DIA_BTC_UPD_STATUS', 'PROCESS_RUNTIME_INSPECTION', 'READ_ONLY_MONITORING']
  },
  SM66: {
    businessDomain: 'Basis & Work Process Administration (BC-ABA)',
    capabilities: ['GLOBAL_WORK_PROCESS_MONITORING', 'SERVER_WIDE_PROCESS_OVERVIEW', 'READ_ONLY_MONITORING']
  },
  SM12: {
    businessDomain: 'Basis & Lock Administration (BC-CST-EQ)',
    capabilities: ['ENQUEUE_LOCK_MONITORING', 'LOCK_ENTRY_INSPECTION']
  },
  SLG1: {
    businessDomain: 'Basis & Application Logging (BC-SRV-BAL)',
    capabilities: ['APPLICATION_LOG_ANALYSIS', 'OBJECT_SUBOBJECT_FILTERING', 'READ_ONLY_MONITORING']
  },
  SU53: {
    businessDomain: 'Security & Authorizations (BC-SEC-AUT)',
    capabilities: ['AUTHORIZATION_CHECK_EVALUATION', 'MISSING_AUTH_DIAGNOSTICS', 'READ_ONLY_MONITORING']
  },
  SM59: {
    businessDomain: 'Basis & RFC Connectivity (BC-MID-RFC)',
    capabilities: ['RFC_DESTINATION_MANAGEMENT', 'CONNECTION_TESTING', 'SSL_TLS_CONFIGURATION', 'DOCUMENT_UPDATE']
  },
  SU01: {
    businessDomain: 'Identity & User Administration (BC-SEC-USR)',
    capabilities: ['USER_MASTER_MAINTENANCE', 'ROLE_ASSIGNMENT', 'LOCK_UNLOCK_USER', 'DOCUMENT_UPDATE']
  },
  PFCG: {
    businessDomain: 'Security & Role Maintenance (BC-SEC-AUT)',
    capabilities: ['ROLE_DEFINITION_MAINTENANCE', 'AUTHORIZATION_PROFILE_GENERATION', 'DOCUMENT_UPDATE']
  },
  SM30: {
    businessDomain: 'Customizing & Table Maintenance (BC-CUS-TOL-TME)',
    capabilities: ['TABLE_VIEW_MAINTENANCE', 'TRANSPORT_RECORDING', 'DOCUMENT_UPDATE']
  },
  SE38: {
    businessDomain: 'ABAP Workbench & Program Editor (BC-DWB-TOO-ABA)',
    capabilities: ['ABAP_SOURCE_INSPECTION', 'SYNTAX_AND_ATC_CHECK', 'READ_AND_LIST']
  },
  SE80: {
    businessDomain: 'ABAP Repository & Object Navigator (BC-DWB-TOO)',
    capabilities: ['REPOSITORY_OBJECT_NAVIGATION', 'PACKAGE_STRUCTURE_INSPECTION', 'READ_AND_LIST']
  },
  SE11: {
    businessDomain: 'ABAP Dictionary (BC-DWB-DIC)',
    capabilities: ['DDIC_OBJECT_MAINTENANCE', 'TABLE_STRUCTURE_INSPECTION', 'DOCUMENT_UPDATE']
  },
  SM37: {
    businessDomain: 'Basis & Background Processing (BC-CCM-BTC)',
    capabilities: ['BACKGROUND_JOB_MONITORING', 'JOB_STEP_INSPECTION', 'READ_ONLY_MONITORING']
  },
  SM04: {
    businessDomain: 'Basis & Session Administration (BC-ABA)',
    capabilities: ['USER_SESSION_MONITORING', 'MEMORY_INSPECTION', 'READ_ONLY_MONITORING']
  },
  AL08: {
    businessDomain: 'Basis & Global Session Administration (BC-ABA)',
    capabilities: ['GLOBAL_USER_SESSION_MONITORING', 'READ_ONLY_MONITORING']
  },
  ST03N: {
    businessDomain: 'Basis & Workload Performance (BC-CCM-MON)',
    capabilities: ['WORKLOAD_STATISTICS_ANALYSIS', 'RESPONSE_TIME_MONITORING', 'READ_ONLY_MONITORING']
  },
  ST05: {
    businessDomain: 'Basis & SQL Performance Trace (BC-ABA)',
    capabilities: ['SQL_TRACE_ANALYSIS', 'DATABASE_BOTTLENECK_DIAGNOSTICS', 'READ_ONLY_MONITORING']
  }
});

/**
 * Parses pasted/uploaded ABAP source code into grounded technical facts.
 * Never invents tables, function modules, or authorizations not present in source.
 */
export function analyzeCustomAbapSource(abapSource = '') {
  const rawSource = typeof abapSource === 'string' ? abapSource : '';
  if (!rawSource.trim()) {
    return {
      provided: false,
      tables: [],
      functionModules: [],
      authObjects: [],
      selectionFields: [],
      screenReferences: [],
      lineCount: 0
    };
  }

  // Strip ABAP * full-line comments and inline " comments outside single-quoted literals
  const source = rawSource
    .split(/\r?\n/)
    .map((line) => {
      if (line.trim().startsWith('*')) return '';
      let inQuote = false;
      let out = '';
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === "'") inQuote = !inQuote;
        else if (ch === '"' && !inQuote) break;
        out += ch;
      }
      return out;
    })
    .join('\n');

  const tables = new Set();
  const functionModules = new Set();
  const authObjects = new Set();
  const selectionFields = new Set();
  const screenReferences = new Set();

  // TABLES: ekko, ekpo.
  for (const m of source.matchAll(/\bTABLES\s*:\s*([^.]+)\./gi)) {
    for (const tok of m[1].split(',')) {
      const clean = tok.trim().split(/\s+/)[0]?.replace(/[^A-Za-z0-9_/]/g, '').toUpperCase();
      if (clean && clean.length >= 2) tables.add(clean);
    }
  }

  // SELECT ... FROM <table_name>
  for (const m of source.matchAll(/\bFROM\s+([A-Za-z0-9_/]{2,30})\b/gi)) {
    const tbl = m[1].toUpperCase();
    if (!['TABLE', 'SCREEN', 'MEMORY', 'DATABASE', 'SHARED'].includes(tbl)) {
      tables.add(tbl);
    }
  }

  // CALL FUNCTION '<FM>'
  for (const m of source.matchAll(/\bCALL\s+FUNCTION\s+'([^']+)'/gi)) {
    functionModules.add(m[1].trim().toUpperCase());
  }

  // AUTHORITY-CHECK OBJECT '<AUTH_OBJ>'
  for (const m of source.matchAll(/\bAUTHORITY-CHECK\s+OBJECT\s+'([^']+)'/gi)) {
    authObjects.add(m[1].trim().toUpperCase());
  }

  // PARAMETERS / SELECT-OPTIONS
  for (const m of source.matchAll(/\b(?:PARAMETERS|SELECT-OPTIONS)\s*:\s*([A-Za-z0-9_]+)/gi)) {
    selectionFields.add(m[1].trim().toUpperCase());
  }

  // CALL SCREEN <nnnn>
  for (const m of source.matchAll(/\bCALL\s+SCREEN\s+['"]?(\d{4})['"]?/gi)) {
    screenReferences.add(m[1]);
  }

  return {
    provided: true,
    tables: Array.from(tables),
    functionModules: Array.from(functionModules),
    authObjects: Array.from(authObjects),
    selectionFields: Array.from(selectionFields),
    screenReferences: Array.from(screenReferences),
    lineCount: source.split(/\r?\n/).length
  };
}

/**
 * Classifies business domain and capabilities separately from T-code identity.
 * Distinguishes verified catalog/metadata classification from inferred classification.
 */
export function classifyDomainAndCapabilities(tcode = '', metadata = {}) {
  const clean = String(tcode || '').trim().toUpperCase();
  const catalogEntry = STANDARD_TRANSACTION_CATALOG[clean] || null;
  const desc = String(metadata.description || catalogEntry?.description || '').toLowerCase();
  const area = String(metadata.functionalArea || metadata.applicationArea || catalogEntry?.functionalArea || '').toLowerCase();
  const pkg = String(metadata.packageName || catalogEntry?.packageName || '').toUpperCase();

  // 1. Exact Basis/System Administration profile (never collapse SM13/SM21/SM50 into ST22)
  if (BASIS_CAPABILITY_PROFILES[clean]) {
    const profile = BASIS_CAPABILITY_PROFILES[clean];
    return {
      businessDomain: profile.businessDomain,
      capabilities: [...profile.capabilities],
      classificationSource: catalogEntry || metadata.exists === true ? 'VERIFIED_CATALOG' : 'EXACT_TRANSACTION_PROFILE'
    };
  }

  // 2. Verified catalog entry domain + capability derivation
  if (catalogEntry) {
    const lob = catalogEntry.lineOfBusiness || catalogEntry.functionalArea || 'SAP Core Operations';
    const capabilities = [];
    if (/create|post|enter/i.test(desc)) capabilities.push('DOCUMENT_CREATE');
    if (/change|edit|maintain|update/i.test(desc)) capabilities.push('DOCUMENT_UPDATE');
    if (/display|view|list|overview|analysis|report|monitor/i.test(desc)) capabilities.push('READ_AND_LIST');
    if (/approve|release/i.test(desc)) capabilities.push('WORKFLOW_APPROVAL');
    if (capabilities.length === 0) capabilities.push('BUSINESS_TRANSACTION_PROCESSING');

    return {
      businessDomain: lob,
      capabilities,
      classificationSource: 'VERIFIED_CATALOG'
    };
  }

  // 3. Evidence-based inference from verified description, package, or customer context
  const combined = `${desc} ${area}`;
  if (/sales|order|billing|delivery|customer|distribution channel|sales org|shipping point|division/i.test(combined) || /^(VA|VF|VL|VK|OV)/.test(clean) || pkg === 'VS0C') {
    const isCustomizing = /^(OV)/.test(clean) || pkg === 'VS0C' || /distribution channel|sales org|shipping point|division/i.test(combined);
    return {
      businessDomain: 'Sales & Distribution (SD)',
      capabilities: isCustomizing
        ? ['ORGANIZATIONAL_CUSTOMIZING', 'SALES_PROCESSING']
        : (/create/i.test(combined) ? ['DOCUMENT_CREATE', 'SALES_PROCESSING'] : ['READ_AND_LIST', 'SALES_PROCESSING']),
      classificationSource: metadata.description ? 'METADATA_INFERRED' : 'PREFIX_INFERRED'
    };
  }
  if (
    /employee|personnel|payroll|timesheet|attendance|\bleave\b|qualification|designation|\bhcm\b|\bhr\b/i.test(combined) ||
    /^(Z?EMP|Z?HR|Z?HCM|PA[0-9]|PB[0-9]|PT[0-9]|PU[0-9]|CAT)/.test(clean)
  ) {
    return {
      businessDomain: 'Human Capital Management (HCM)',
      capabilities: /create|maint/i.test(combined) ? ['EMPLOYEE_MANAGEMENT', 'MASTER_DATA_PROCESSING'] : ['EMPLOYEE_MANAGEMENT'],
      classificationSource: metadata.description ? 'METADATA_INFERRED' : 'PREFIX_INFERRED'
    };
  }
  if (/purchas|procurement|vendor|supplier|invoice|\bpo\b/i.test(combined) || /^(ME|MIRO|MR)/.test(clean)) {
    return {
      businessDomain: 'Procurement & Sourcing (MM-PUR)',
      capabilities: /create/i.test(combined) ? ['DOCUMENT_CREATE', 'PROCUREMENT_PROCESSING'] : ['READ_AND_LIST', 'PROCUREMENT_PROCESSING'],
      classificationSource: metadata.description ? 'METADATA_INFERRED' : 'PREFIX_INFERRED'
    };
  }
  if (pkg === 'LVS' || pkg.startsWith('/SCWM') || /^(LI|LT|LS|\/SCWM)/.test(clean) || /warehouse/i.test(combined)) {
    return {
      businessDomain: 'Warehouse Management (WM)',
      capabilities: ['WAREHOUSE_AND_INVENTORY_OPERATIONS'],
      classificationSource: pkg === 'LVS' || metadata.description ? 'METADATA_INFERRED' : 'PREFIX_INFERRED'
    };
  }
  if (/material|inventory|stock|goods|storage location|\bplant\b/i.test(combined) || /^(MM|MB|MIGO|OX09|OX10)/.test(clean)) {
    const isCustomizing = /^(OX)/.test(clean) || /storage location|\bplant\b/i.test(combined);
    return {
      businessDomain: 'Materials & Inventory Management (MM)',
      capabilities: isCustomizing ? ['ORGANIZATIONAL_CUSTOMIZING', 'INVENTORY_OR_MASTER_DATA'] : ['INVENTORY_OR_MASTER_DATA'],
      classificationSource: metadata.description ? 'METADATA_INFERRED' : 'PREFIX_INFERRED'
    };
  }
  if (/financ|ledger|accounting|payment|\bgl\b|\bap\b|\bar\b|asset/i.test(combined) || /^(FB|F-|FS|OB|AS)/.test(clean) || pkg === 'FBAS') {
    return {
      businessDomain: 'Financial Accounting (FI)',
      capabilities: ['FINANCIAL_POSTING_OR_REPORTING'],
      classificationSource: metadata.description ? 'METADATA_INFERRED' : 'PREFIX_INFERRED'
    };
  }
  if (/maintenance|equipment|work order|plant/i.test(combined) || /^(IW|IE|IP)/.test(clean)) {
    return {
      businessDomain: 'Plant Maintenance (PM)',
      capabilities: ['MAINTENANCE_MANAGEMENT'],
      classificationSource: metadata.description ? 'METADATA_INFERRED' : 'PREFIX_INFERRED'
    };
  }

  return {
    businessDomain: /^[ZY]/i.test(clean) ? 'Custom Enterprise Application' : 'Unclassified',
    capabilities: [],
    classificationSource: 'UNCLASSIFIED'
  };
}

export class TransactionIntelligenceEngine {
  /**
   * Builds the canonical Sprint 1 Transaction Intelligence Specification.
   *
   * @param {Object} params
   * @param {string} params.tcode
   * @param {Object|null} params.discoveryResult
   * @param {Array} [params.candidates]
   * @param {Object|null} [params.customIntake] - { description, ddicTables, abapSource, hasScreenshot }
   */
  buildIntelligenceSpec({ tcode = '', discoveryResult = null, candidates = [], customIntake = null } = {}) {
    const cleanTcode = String(tcode || discoveryResult?.tcode || '').trim().toUpperCase();
    const isCustomNamespace = /^[ZY]/i.test(cleanTcode) || cleanTcode.startsWith('/');
    const catalogEntry = STANDARD_TRANSACTION_CATALOG[cleanTcode] || null;
    const candidateList = Array.isArray(candidates) ? candidates : [];

    const verifiedFacts = [];
    const inferredFacts = [];
    const unknowns = [];
    const evidenceRefs = [];
    const clarificationQuestions = [];

    const rawExists = discoveryResult?.exists; // may be true, false, or null
    const verStatus = discoveryResult?.verificationStatus || '';
    const statusCode = discoveryResult?.statusCode || '';
    const isAuthBlocked = statusCode === 'AUTHORIZATION_BLOCKED' || Boolean(discoveryResult?.basisAuthorizationRequirements);
    const isExplicitNotFound =
      rawExists === false ||
      statusCode === 'NOT_FOUND' ||
      verStatus === 'NOT_FOUND';

    const hasVerifiedProgram = Boolean(
      discoveryResult?.programName &&
      discoveryResult.programName !== 'PENDING_VERIFICATION' &&
      discoveryResult.programName !== 'Pending DDIC Read'
    );
    const hasVerifiedPackage = Boolean(
      discoveryResult?.packageName &&
      discoveryResult.packageName !== 'PENDING_VERIFICATION' &&
      discoveryResult.packageName !== 'Pending DDIC Read'
    );
    const hasCorroboratedServices = Array.isArray(discoveryResult?.corroboratingServices) && discoveryResult.corroboratingServices.length > 0;

    // A transaction is ONLY SAP-verified if exists === true AND it wasn't just a null/pending fallback
    const hasVerifiedSapExistence =
      (rawExists === true && verStatus !== 'PENDING_VERIFICATION') ||
      Boolean(catalogEntry) ||
      hasVerifiedProgram ||
      hasCorroboratedServices;

    // Parse optional customer-provided ABAP source
    const parsedAbap = analyzeCustomAbapSource(customIntake?.abapSource || '');
    const ddicTables = Array.isArray(customIntake?.ddicTables)
      ? customIntake.ddicTables.map((t) => String(t).trim().toUpperCase()).filter(Boolean)
      : [];
    const customerDescription = String(customIntake?.description || '').trim();
    const hasCustomerIntake = Boolean(
      customerDescription ||
      ddicTables.length > 0 ||
      parsedAbap.provided ||
      customIntake?.hasScreenshot
    );

    // Collect verified SAP facts
    if (catalogEntry) {
      verifiedFacts.push({
        fact: `Standard SAP transaction "${cleanTcode}" (${catalogEntry.description}) verified in authoritative catalog.`,
        source: 'STANDARD_TRANSACTION_CATALOG',
        evidenceType: 'VERIFIED_SAP'
      });
      evidenceRefs.push({
        type: 'SAP_CATALOG',
        reference: `${cleanTcode} (${catalogEntry.program} / ${catalogEntry.packageName})`,
        provenance: 'VERIFIED_SAP'
      });
    }
    if (hasVerifiedProgram) {
      verifiedFacts.push({
        fact: `ABAP Program "${discoveryResult.programName}" resolved.`,
        source: 'SAP_DDIC_TSTC',
        evidenceType: 'VERIFIED_SAP'
      });
      evidenceRefs.push({
        type: 'ABAP_PROGRAM',
        reference: discoveryResult.programName,
        provenance: 'VERIFIED_SAP'
      });
    }
    if (hasVerifiedPackage) {
      verifiedFacts.push({
        fact: `SAP Package "${discoveryResult.packageName}" resolved.`,
        source: 'SAP_DDIC_TADIR',
        evidenceType: 'VERIFIED_SAP'
      });
    }
    if (hasCorroboratedServices) {
      verifiedFacts.push({
        fact: `${discoveryResult.corroboratingServices.length} SAP Gateway OData service(s) correlated.`,
        source: 'SAP_GATEWAY_CATALOG',
        evidenceType: 'VERIFIED_SAP'
      });
    }

    // Collect customer-provided intake facts (strictly marked CUSTOMER_PROVIDED, never VERIFIED_SAP)
    if (customerDescription) {
      inferredFacts.push({
        fact: `Customer description: "${customerDescription}"`,
        basis: 'CUSTOMER_PROVIDED',
        confidence: 'CUSTOMER_DECLARED'
      });
      evidenceRefs.push({
        type: 'CUSTOMER_DESCRIPTION',
        reference: customerDescription.slice(0, 120),
        provenance: 'CUSTOMER_PROVIDED'
      });
    }
    if (ddicTables.length > 0) {
      inferredFacts.push({
        fact: `Customer-declared DDIC tables/structures: ${ddicTables.join(', ')}`,
        basis: 'CUSTOMER_PROVIDED',
        confidence: 'CUSTOMER_DECLARED'
      });
      evidenceRefs.push({
        type: 'CUSTOMER_DDIC',
        reference: ddicTables.join(', '),
        provenance: 'CUSTOMER_PROVIDED'
      });
    }
    if (parsedAbap.provided) {
      inferredFacts.push({
        fact: `Customer ABAP source (${parsedAbap.lineCount} lines): tables=[${parsedAbap.tables.join(', ') || 'none'}], FMs=[${parsedAbap.functionModules.join(', ') || 'none'}], auth=[${parsedAbap.authObjects.join(', ') || 'none'}].`,
        basis: 'CUSTOMER_ABAP_SOURCE',
        confidence: 'STATIC_PARSE'
      });
      evidenceRefs.push({
        type: 'CUSTOMER_ABAP_SOURCE',
        reference: `${parsedAbap.lineCount} lines parsed`,
        provenance: 'CUSTOMER_PROVIDED'
      });
    }
    if (customIntake?.hasScreenshot) {
      evidenceRefs.push({
        type: 'CUSTOMER_SCREENSHOT',
        reference: 'SAP GUI screenshot supplied',
        provenance: 'CUSTOMER_PROVIDED'
      });
    }

    // Determine 4-Case Classification & Existence State
    let classification;
    let existenceState;

    if (isExplicitNotFound || (!isCustomNamespace && !hasVerifiedSapExistence)) {
      // Standard/non-Z/Y T-code that is neither in standard catalog nor verified in S21
      classification = FOUR_CASE_CLASSIFICATIONS.NOT_FOUND;
      existenceState = EXISTENCE_STATES.NOT_FOUND;
      unknowns.push(`Transaction "${cleanTcode}" has no verified record in SAP TSTC/ADT or the authoritative SAP standard catalog.`);
      clarificationQuestions.push(`Verify the spelling of "${cleanTcode}" or confirm whether it is a custom Z*/Y* transaction.`);
    } else if (isCustomNamespace) {
      classification = FOUR_CASE_CLASSIFICATIONS.CUSTOM_INTAKE;
      if (hasVerifiedSapExistence && rawExists === true && verStatus !== 'PENDING_VERIFICATION') {
        existenceState = EXISTENCE_STATES.VERIFIED;
      } else if (hasCustomerIntake) {
        existenceState = EXISTENCE_STATES.CUSTOM_INTAKE;
      } else {
        existenceState = EXISTENCE_STATES.NEEDS_CLARIFICATION;
      }
      if (!hasVerifiedProgram) {
        unknowns.push(`Live SAP S21 DDIC metadata (program/tables/screen) is unavailable for custom transaction "${cleanTcode}".`);
      }
      if (!hasCustomerIntake && !hasVerifiedProgram) {
        clarificationQuestions.push(
          `Provide a functional description, DDIC tables/structures, ABAP source code, or an SAP GUI screenshot for "${cleanTcode}" before generating requirements.`
        );
      }
    } else {
      // Verified standard SAP transaction
      classification = candidateList.length > 0
        ? FOUR_CASE_CLASSIFICATIONS.STANDARD_WITH_APP
        : FOUR_CASE_CLASSIFICATIONS.STANDARD_NO_APP;
      existenceState = isAuthBlocked && !catalogEntry && !hasVerifiedProgram
        ? EXISTENCE_STATES.UNVERIFIED
        : EXISTENCE_STATES.VERIFIED;
      const hasVerifiedPackageOrComponent = Boolean(discoveryResult?.packageName || discoveryResult?.softwareComponent);
      if (isAuthBlocked || (!hasVerifiedProgram && !hasVerifiedPackageOrComponent && !catalogEntry)) {
        unknowns.push(`Direct ABAP program metadata for "${cleanTcode}" is pending S21 DDIC authorization.`);
      }
    }

    const domainInfo = classifyDomainAndCapabilities(cleanTcode, {
      description: customerDescription || discoveryResult?.description || catalogEntry?.description,
      functionalArea: discoveryResult?.applicationArea || catalogEntry?.functionalArea,
      packageName: discoveryResult?.packageName || catalogEntry?.packageName,
      exists: rawExists
    });

    if (domainInfo.classificationSource !== 'VERIFIED_CATALOG' && domainInfo.classificationSource !== 'EXACT_TRANSACTION_PROFILE' && classification !== FOUR_CASE_CLASSIFICATIONS.NOT_FOUND) {
      inferredFacts.push({
        fact: `Business domain "${domainInfo.businessDomain}" inferred via ${domainInfo.classificationSource}.`,
        basis: domainInfo.classificationSource,
        confidence: 'INFERRED'
      });
    }

    return {
      tcode: cleanTcode,
      classification,
      existenceState,
      isVerifiedSource: existenceState === EXISTENCE_STATES.VERIFIED,
      canProceedToBuild:
        classification === FOUR_CASE_CLASSIFICATIONS.STANDARD_NO_APP ||
        classification === FOUR_CASE_CLASSIFICATIONS.STANDARD_WITH_APP ||
        (classification === FOUR_CASE_CLASSIFICATIONS.CUSTOM_INTAKE && (existenceState === EXISTENCE_STATES.VERIFIED || existenceState === EXISTENCE_STATES.CUSTOM_INTAKE || hasCustomerIntake)),
      businessDomain: domainInfo.businessDomain,
      capabilities: domainInfo.capabilities,
      classificationSource: domainInfo.classificationSource,
      verifiedFacts,
      inferredFacts,
      unknowns,
      evidenceRefs,
      clarificationQuestions,
      customIntake: isCustomNamespace
        ? {
            provided: hasCustomerIntake,
            description: customerDescription || null,
            ddicTables,
            parsedAbap: parsedAbap.provided ? parsedAbap : null,
            hasScreenshot: Boolean(customIntake?.hasScreenshot)
          }
        : null
    };
  }
}

export const defaultTransactionIntelligenceEngine = new TransactionIntelligenceEngine();
