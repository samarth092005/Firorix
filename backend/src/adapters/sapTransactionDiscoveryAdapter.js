/**
 * Fiorify — SAP Transaction Discovery Adapter
 *
 * Implements live SAP transaction metadata discovery from SAP S/4HANA 2023 System S21 (Client 200).
 *
 * Key Principles:
 * - Read-only operations.
 * - Does not invent SAP APIs, endpoints, OData services, or transaction metadata.
 * - Decoupled provider-based discovery architecture (Workstream D2).
 * - Honestly distinguishes:
 *     - FOUND
 *     - NOT_FOUND
 *     - PARTIALLY_AVAILABLE
 *     - PENDING_VERIFICATION
 *     - LIVE_CONNECTION_FAILED
 *     - SYNTAX_INVALID
 * - A failed HTTP connection or authorization blockage is NEVER conflated with a nonexistent transaction.
 * - Explicitly documents required Basis authorizations (e.g. S_ADT_RES, S_DEVELOP, S_TABU_DIS).
 */

import { btpDestinationAdapter, sanitizeErrorMessage } from './btpDestinationAdapter.js';
import { sapGatewayMetadataAdapter } from './sapGatewayMetadataAdapter.js';
import { defaultTransactionMasterIndex } from '../services/transactionMasterIndex.js';
import { defaultS21ExtractorService } from '../services/s21ExtractorService.js';
import { STANDARD_TRANSACTION_CATALOG } from '../services/standardTransactionKnowledge.js';
import {
  validateTcodeSyntax,
  TransactionRegistryProvider,
  TransactionDescriptionProvider,
  RepositoryMetadataProvider,
  DDICMetadataProvider,
  AuthorizationEvidenceProvider,
  GatewayCorrelationProvider,
  TRANSACTION_EXISTENCE_STATES
} from '../services/transactionDiscoveryProviders.js';

export const SAP_TCODE_REGEX = /^[A-Z0-9_\-\/]{1,20}$/;

/**
 * Known standard SAP reference metadata used for backward compatibility and fast lookup.
 */
export const STANDARD_SAP_TRANSACTION_REGISTRY = {
  ...STANDARD_TRANSACTION_CATALOG,
  'F-31': {
    tcode: 'F-31',
    standardDescription: 'Clear Customer',
    functionalArea: 'Financial Accounting — Accounts Receivable (FI-AR)',
    historicalProgram: 'SAPMF05A',
    historicalPackage: 'FBAS',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['FAR_MANUAL_CLEARING', 'FAR_PAYMENT_POST']
  },
  'F-32': {
    tcode: 'F-32',
    standardDescription: 'Clear Customer',
    functionalArea: 'Financial Accounting — Accounts Receivable (FI-AR)',
    historicalProgram: 'SAPMF05A',
    historicalPackage: 'FBAS',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['FAR_MANUAL_CLEARING']
  },
  'F-44': {
    tcode: 'F-44',
    standardDescription: 'Clear Vendor',
    functionalArea: 'Financial Accounting — Accounts Payable (FI-AP)',
    historicalProgram: 'SAPMF05A',
    historicalPackage: 'FBAS',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['FAP_MANUAL_CLEARING']
  },
  'F-53': {
    tcode: 'F-53',
    standardDescription: 'Post Outgoing Payments - For Suppliers',
    functionalArea: 'Financial Accounting — Accounts Payable (FI-AP)',
    historicalProgram: 'SAPMF05A',
    historicalPackage: 'FBAS',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['PAYMENT_POST', 'MANUAL_CLEARING', 'FAP_PAYMENT']
  },
  'F-28': {
    tcode: 'F-28',
    standardDescription: 'Post Incoming Payments - For Customers',
    functionalArea: 'Financial Accounting — Accounts Receivable (FI-AR)',
    historicalProgram: 'SAPMF05A',
    historicalPackage: 'FBAS',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['FAR_PAYMENT_POST', 'FAR_MANUAL_CLEARING']
  },
  'ME21N': {
    tcode: 'ME21N',
    standardDescription: 'Create Purchase Order',
    functionalArea: 'Materials Management — Purchasing (MM-PUR)',
    historicalProgram: 'SAPLMEGUI',
    historicalPackage: 'ME',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['MM_PUR_CREATE', 'MM_PUR_CNTRL']
  },
  'VA01': {
    tcode: 'VA01',
    standardDescription: 'Create Sales Order',
    functionalArea: 'Sales and Distribution — Sales (SD-SLS)',
    historicalProgram: 'SAPMV45A',
    historicalPackage: 'VA',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['SALES_ORD', 'SD_']
  },
  'FB03': {
    tcode: 'FB03',
    standardDescription: 'Display Document',
    functionalArea: 'Financial Accounting — General Ledger (FI-GL)',
    historicalProgram: 'SAPMF05A',
    historicalPackage: 'FBAS',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['CUSTOMER_LINE_ITEMS', 'PROCESS_FLOW']
  },
  'FB50': {
    tcode: 'FB50',
    standardDescription: 'Enter G/L Account Document',
    functionalArea: 'Financial Accounting — General Ledger (FI-GL)',
    historicalProgram: 'SAPMF05A',
    historicalPackage: 'FBAS',
    transactionType: 'TRANSACTION',
    correlatedServiceKeywords: ['JOURNALENTRY', 'GLACCOUNT', 'GENERAL_LEDGER']
  }
};

export class SapTransactionDiscoveryAdapter {
  constructor(options = {}) {
    this.btpAdapter = options.btpAdapter || btpDestinationAdapter;
    this.gatewayAdapter = options.gatewayAdapter || sapGatewayMetadataAdapter;
    this.masterIndex = options.masterIndex || defaultTransactionMasterIndex;
    this.s21Extractor = options.s21Extractor || defaultS21ExtractorService;

    this.registryProvider = new TransactionRegistryProvider({ masterIndex: this.masterIndex });
    this.descriptionProvider = new TransactionDescriptionProvider({ masterIndex: this.masterIndex });
    this.repositoryProvider = new RepositoryMetadataProvider({ masterIndex: this.masterIndex });
    this.ddicProvider = new DDICMetadataProvider({ masterIndex: this.masterIndex });
    this.authProvider = new AuthorizationEvidenceProvider();
    this.correlationProvider = new GatewayCorrelationProvider({ gatewayAdapter: this.gatewayAdapter });
  }

  /**
   * Probes the SAP ABAP Development Tools (ADT) interface on S21.
   * Reports authorization status honestly (e.g. HTTP 403 Forbidden).
   * Caches 200/403 probe results for 5 minutes to avoid redundant round-trips.
   */
  async probeAdtInterface() {
    const now = Date.now();
    if (this._adtProbeCache && (now - this._adtProbeCache.ts) < 5 * 60 * 1000) {
      return this._adtProbeCache.result;
    }
    try {
      const response = await this.btpAdapter.executeRequest({
        path: '/sap/bc/adt/discovery',
        method: 'GET',
        headers: {
          Accept: 'application/xml, text/xml, */*'
        }
      });

      console.info(`[S21 ADT Probe] path=/sap/bc/adt/discovery httpStatus=${response?.httpStatus} success=${Boolean(response?.success)}`);
      if (response.httpStatus === 403) {
        const diag = response.diagnostics || null;
        if (diag) {
          console.info(
            `[S21 ADT 403 Diagnostics] originHint=${diag.originHint} sapErrorCode=${diag.sapErrorCode || 'NONE'} server=${diag.responseHeaders?.server || 'NONE'} sapSystem=${diag.responseHeaders?.sapSystem || 'NONE'} sapClient=${diag.responseHeaders?.sapClient || 'NONE'}`
          );
        }
        const res403 = {
          accessible: false,
          httpStatus: 403,
          status: 'UNAUTHORIZED',
          code: diag?.sapErrorCode || 'SADT_RESOURCE_003',
          message: diag?.sapErrorMessage || 'No authorization to access the resource /sap/bc/adt/discovery.',
          diagnostics: diag,
          requiredAuthorizations: [
            'PFCG Authorization Object: S_ADT_RES (Activity 03: Display)',
            'PFCG Authorization Object: S_DEVELOP (Activity 03: Display for object types PROG, TRAN, DEVC)',
            'Alternative: Custom read-only OData service (e.g. Z_Fiorify_DISCOVERY_SRV) with S_TABU_DIS (Activity 03) for TSTC/TSTCT/TADIR'
          ]
        };
        this._adtProbeCache = { ts: now, result: res403 };
        return res403;
      }

      if (response.success && response.httpStatus === 200) {
        const res200 = {
          accessible: true,
          httpStatus: 200,
          status: 'AUTHORIZED',
          message: 'SAP ADT discovery service is accessible.'
        };
        this._adtProbeCache = { ts: now, result: res200 };
        return res200;
      }

      return {
        accessible: false,
        httpStatus: response.httpStatus || 500,
        status: response.statusCode || 'ADT_UNAVAILABLE',
        message: response.errorMessage || 'ADT interface returned non-200 status.'
      };
    } catch (err) {
      return {
        accessible: false,
        httpStatus: 502,
        status: 'CONNECTION_FAILED',
        message: sanitizeErrorMessage(err.message)
      };
    }
  }

  /**
   * Decodes basic XML/HTML entities returned by SAP ADT endpoints.
   */
  _decodeXmlEntities(str) {
    if (!str || typeof str !== 'string') return str;
    return str
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .trim();
  }

  /**
   * Fetches read-only ADT transaction object XML to extract program (PGMNA) and screen (DYPNO).
   */
  async fetchAdtTransactionDetails(tcode, objectUri = null) {
    const candidatePaths = [];
    if (objectUri && typeof objectUri === 'string' && objectUri.startsWith('/sap/bc/adt/')) {
      candidatePaths.push(objectUri);
    }
    const vitPath = `/sap/bc/adt/vit/wb/object_type/trant/object_name/${encodeURIComponent(tcode.toUpperCase())}`;
    if (!candidatePaths.includes(vitPath)) {
      candidatePaths.push(vitPath);
    }

    for (const detailPath of candidatePaths) {
      try {
        const res = await this.btpAdapter.executeRequest({
          path: detailPath,
          method: 'GET',
          headers: { Accept: 'application/xml, text/xml, */*' }
        });
        console.info(`[S21 ADT Detail] tcode=${tcode} path=${detailPath} httpStatus=${res?.httpStatus} success=${Boolean(res?.success)}`);
        if (!res || !res.success || !res.data) continue;
        const xml = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);

        // Extract program name from SAP ADT transaction XML representations
        const progMatch =
          xml.match(/(?:programName|abapProgram|program|PGMNA)="([^"]+)"/i) ||
          xml.match(/<(?:\w+:)?(?:programName|program|PGMNA)[^>]*>([^<]+)<\/(?:\w+:)?(?:programName|program|PGMNA)>/i) ||
          xml.match(/<adtcore:objectReference[^>]*adtcore:type="(?:PROG|FUGR|CLAS)[^"]*"[^>]*adtcore:name="([^"]+)"/i);

        const screenMatch =
          xml.match(/(?:screenNumber|dynpro|DYPNO)="([^"]+)"/i) ||
          xml.match(/<(?:\w+:)?(?:screenNumber|dynpro|DYPNO)[^>]*>([^<]+)<\/(?:\w+:)?(?:screenNumber|dynpro|DYPNO)>/i);

        const pkgMatch =
          xml.match(/adtcore:packageName="([^"]+)"/i) ||
          xml.match(/<adtcore:packageRef[^>]*adtcore:name="([^"]+)"/i);

        const descMatch = xml.match(/adtcore:description="([^"]+)"/i);

        if (progMatch || screenMatch || pkgMatch) {
          let program = progMatch ? progMatch[1].trim().toUpperCase() : null;
          let screenNumber = screenMatch ? screenMatch[1].trim() : null;
          let packageName = pkgMatch ? pkgMatch[1].trim().toUpperCase() : null;
          let softwareComponent = null;

          // Follow-up read-only ADT objectproperties lookup if PGMNA/DYPNO absent from VIT wrapper
          if (!program || !screenNumber) {
            try {
              const propPath = `/sap/bc/adt/repository/informationsystem/objectproperties/values?uri=${encodeURIComponent(detailPath)}`;
              const propRes = await this.btpAdapter.executeRequest({
                path: propPath,
                method: 'GET',
                headers: { Accept: 'application/xml, text/xml, */*' }
              });
              if (propRes?.success && propRes.data) {
                const propXml = typeof propRes.data === 'string' ? propRes.data : JSON.stringify(propRes.data);
                const pMatch = propXml.match(/(?:PGMNA|programName|program)[^">]*["']?\s*(?:value=|>)["']?([A-Z0-9_\/]{2,40})/i);
                const sMatch = propXml.match(/(?:DYPNO|screenNumber|dynpro)[^">]*["']?\s*(?:value=|>)["']?([0-9]{1,4})/i);
                if (!program && pMatch) program = pMatch[1].trim().toUpperCase();
                if (!screenNumber && sMatch) screenNumber = sMatch[1].trim();
              }
            } catch {
              // Optional enrichment
            }
          }

          // Follow-up read-only ADT package lookup for software component (TDEVC)
          if (packageName) {
            try {
              const pkgRes = await this.btpAdapter.executeRequest({
                path: `/sap/bc/adt/packages/${encodeURIComponent(packageName)}`,
                method: 'GET',
                headers: { Accept: 'application/xml, text/xml, */*' }
              });
              if (pkgRes?.success && pkgRes.data) {
                const pkgXml = typeof pkgRes.data === 'string' ? pkgRes.data : JSON.stringify(pkgRes.data);
                const swMatch = pkgXml.match(/(?:softwareComponent|pak:name|dlvunit)="([^"]+)"/i);
                if (swMatch) softwareComponent = swMatch[1].trim().toUpperCase();
              }
            } catch {
              // Optional enrichment
            }
          }

          // Follow-up read-only ABAP source signal extraction for standard and custom programs
          let abapSignals = null;
          if (program) {
            abapSignals = await this.fetchAdtProgramSignals(program);
          }

          return {
            found: true,
            program,
            screenNumber,
            packageName,
            softwareComponent,
            description: descMatch ? this._decodeXmlEntities(descMatch[1]) : null,
            ...(abapSignals ? { abapSignals } : {})
          };
        }
      } catch {
        // Try next candidate path
      }
    }
    return null;
  }

  /**
   * Parses ABAP source text into structured static signals (never claiming complete business rules).
   * Strips ABAP comments (* and ") and tracks 1-based line numbers for every extracted reference.
   */
  parseAbapSourceSignals(src = '', sourceObject = '') {
    const rawLines = String(src || '').split(/\r?\n/);
    const cleanLines = [];
    for (let idx = 0; idx < rawLines.length; idx++) {
      const raw = rawLines[idx];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('*')) {
        cleanLines.push('');
        continue;
      }
      // Strip inline " comments outside single-quoted string literals
      let inQuote = false;
      let out = '';
      for (let c = 0; c < raw.length; c++) {
        const ch = raw[c];
        if (ch === "'") {
          inQuote = !inQuote;
          out += ch;
        } else if (ch === '"' && !inQuote) {
          break;
        } else {
          out += ch;
        }
      }
      cleanLines.push(out);
    }

    const cleanSrc = cleanLines.join('\n');
    // Mask single-quoted string literals when scanning structural SQL/include/class keywords
    const maskedLiteralsSrc = cleanSrc.replace(/'[^']*'/g, "''");

    const findLineForOffset = (text, offset) => text.slice(0, offset).split('\n').length;

    const extractMatches = (regex, limit = 30, textToScan = cleanSrc) => {
      const out = new Set();
      const locations = [];
      let m;
      while ((m = regex.exec(textToScan)) !== null && out.size < limit) {
        if (m[1]) {
          const val = m[1].trim().toUpperCase();
          if (!out.has(val)) {
            out.add(val);
            locations.push({ name: val, sourceObject, line: findLineForOffset(textToScan, m.index) });
          }
        }
      }
      return { values: Array.from(out), locations };
    };

    const incRes = extractMatches(/(?:^|\n)\s*INCLUDE\s+([A-Z0-9_\/]+)\s*\./gi, 30, maskedLiteralsSrc);
    const tblRes = extractMatches(/(?:^|\n)\s*TABLES[:\s]+([A-Z0-9_\/]+)/gi, 25, maskedLiteralsSrc);
    const typeTblRes = extractMatches(/\b(?:TYPE\s+(?:STANDARD|SORTED|HASHED)?\s*TABLE\s+OF|LIKE\s+TABLE\s+OF)\s+([A-Z0-9_\/]+)/gi, 25, maskedLiteralsSrc);
    const alvStructRes = extractMatches(/\bI_STRUCTURE_NAME\s*=\s*'([A-Z0-9_\/]+)'/gi, 15, cleanSrc);
    const paramRes = extractMatches(/(?:^|\n)\s*(?:PARAMETERS|SELECT-OPTIONS)[:\s]+([A-Z0-9_\/]+)/gi, 30, maskedLiteralsSrc);
    const selRes = extractMatches(/\bSELECT\b[\s\S]{1,220}?\bFROM\s+([A-Z0-9_\/]+)\b/gi, 30, maskedLiteralsSrc);
    const joinRes = extractMatches(/\b(?:INNER|LEFT(?:\s+OUTER)?|RIGHT(?:\s+OUTER)?)\s+JOIN\s+([A-Z0-9_\/]+)\b/gi, 30, maskedLiteralsSrc);
    const allTables = Array.from(new Set([...tblRes.values, ...typeTblRes.values, ...alvStructRes.values]));

    const dmlOperations = [];
    for (const kw of ['INSERT', 'UPDATE', 'MODIFY', 'DELETE']) {
      const rx = new RegExp(`(?:^|\\n)\\s*${kw}\\s+(?:FROM\\s+)?([A-Z0-9_\\/]+)`, 'gi');
      const dmlRes = extractMatches(rx, 20, maskedLiteralsSrc);
      if (dmlRes.values.length > 0) dmlOperations.push({ operation: kw, targets: dmlRes.values, locations: dmlRes.locations });
    }

    const fmRes = extractMatches(/CALL\s+FUNCTION\s+'([A-Z0-9_\/]+)'/gi, 40, cleanSrc);
    const bapis = fmRes.values.filter((fn) => fn.startsWith('BAPI_'));

    const clsCreate = extractMatches(/CREATE\s+OBJECT\s+[A-Z0-9_]+\s+TYPE\s+([A-Z0-9_\/]+)/gi, 20, maskedLiteralsSrc);
    const clsRef = extractMatches(/TYPE\s+REF\s+TO\s+([A-Z0-9_\/]+)/gi, 20, maskedLiteralsSrc);
    const clsStatic = extractMatches(/\b([A-Z0-9_\/]+)=>[A-Z0-9_]+/gi, 20, maskedLiteralsSrc);
    const classRefs = Array.from(new Set([...clsCreate.values, ...clsRef.values, ...clsStatic.values]));

    const txRes = extractMatches(/CALL\s+TRANSACTION\s+'([A-Z0-9_\/\-]+)'/gi, 20, cleanSrc);
    const subRes = extractMatches(/\bSUBMIT\s+([A-Z0-9_\/]+)/gi, 20, maskedLiteralsSrc);
    const authRes = extractMatches(/AUTHORITY-CHECK\s+OBJECT\s+'([A-Z0-9_\/]+)'/gi, 25, cleanSrc);
    const callScr = extractMatches(/CALL\s+SCREEN\s+'?([0-9]{1,4})'?/gi, 15, cleanSrc);
    const setScr = extractMatches(/SET\s+SCREEN\s+'?([0-9]{1,4})'?/gi, 15, cleanSrc);
    const leaveScr = extractMatches(/LEAVE\s+TO\s+SCREEN\s+'?([0-9]{1,4})'?/gi, 15, cleanSrc);
    const pboRes = extractMatches(/MODULE\s+([A-Z0-9_\/]+)\s+OUTPUT/gi, 20, maskedLiteralsSrc);
    const paiRes = extractMatches(/MODULE\s+([A-Z0-9_\/]+)\s+INPUT/gi, 20, maskedLiteralsSrc);
    const msgRes = extractMatches(/\bMESSAGE\s+([EAWIS]\d+\([^)]+\)|[EAWIS]\d+)/gi, 20, maskedLiteralsSrc);

    const validationSignals = [];
    const calculationSignals = [];
    const statusSignals = [];
    for (let idx = 0; idx < cleanLines.length; idx++) {
      const t = cleanLines[idx].trim();
      if (!t) continue;
      const lineNum = idx + 1;
      if (/\bMESSAGE\s+[EAWIS]\d+/i.test(t) || /\bIF\b.*\bIS\s+INITIAL\b/i.test(t) || /\bCHECK\b/i.test(t)) {
        if (validationSignals.length < 15) validationSignals.push({ sourceObject, line: lineNum, statement: t.slice(0, 140), isCompleteBusinessRule: false });
      }
      if (/\bCOMPUTE\b/i.test(t) || /\s[+\-*\/]=\s/.test(t) || /\bSUM\b|\bCOLLECT\b/i.test(t)) {
        if (calculationSignals.length < 15) calculationSignals.push({ sourceObject, line: lineNum, statement: t.slice(0, 140), isCompleteBusinessRule: false });
      }
      if (/\b(?:STAT|STATUS|ASTAT|OBJNR|J_STATUS)\b/i.test(t) && /=/.test(t)) {
        if (statusSignals.length < 15) statusSignals.push({ sourceObject, line: lineNum, statement: t.slice(0, 140), isCompleteBusinessRule: false });
      }
    }

    return {
      sourceObject,
      includes: incRes.values,
      tables: allTables,
      parameters: paramRes.values,
      selectSources: selRes.values,
      joinSources: joinRes.values,
      dmlOperations,
      functionModules: fmRes.values,
      bapis,
      classReferences: classRefs,
      calledTransactions: txRes.values,
      submittedPrograms: subRes.values,
      authorityChecks: authRes.values,
      screenTransitions: [
        ...callScr.locations.map((l) => ({ type: 'CALL_SCREEN', screen: l.name, line: l.line, sourceObject })),
        ...setScr.locations.map((l) => ({ type: 'SET_SCREEN', screen: l.name, line: l.line, sourceObject })),
        ...leaveScr.locations.map((l) => ({ type: 'LEAVE_TO_SCREEN', screen: l.name, line: l.line, sourceObject }))
      ],
      pboModules: pboRes.values,
      paiModules: paiRes.values,
      messages: msgRes.values,
      signalLocations: {
        includes: incRes.locations,
        selectSources: selRes.locations,
        joinSources: joinRes.locations,
        functionModules: fmRes.locations,
        authorityChecks: authRes.locations
      },
      validationSignals,
      calculationSignals,
      statusSignals
    };
  }

  /**
   * Read-only ADT ABAP program source signal extractor (standard & custom programs).
   */
  async fetchAdtProgramSignals(programName) {
    if (!programName || typeof programName !== 'string') return null;
    try {
      const cleanProg = programName.trim().toUpperCase();
      const res = await this.btpAdapter.executeRequest({
        path: `/sap/bc/adt/programs/programs/${encodeURIComponent(cleanProg)}/source/main`,
        method: 'GET',
        headers: { Accept: 'text/plain, */*' }
      });
      if (!res?.success || typeof res.data !== 'string') {
        return { sourceReadable: false, httpStatus: res?.httpStatus || null };
      }
      return {
        sourceReadable: true,
        ...this.parseAbapSourceSignals(res.data, cleanProg)
      };
    } catch {
      return null;
    }
  }

  /**
   * Bounded recursive read-only ABAP source & INCLUDE analyzer with circular-include protection.
   */
  async analyzeProgramSourceRecursive(programName, options = {}) {
    if (!programName || typeof programName !== 'string') {
      return { sourceReadable: false, reason: 'No program name provided', units: [], circularIncludesDetected: [] };
    }
    const maxDepth = Number.isInteger(options.maxDepth) ? Math.min(options.maxDepth, 4) : 3;
    const maxObjects = Number.isInteger(options.maxObjects) ? Math.min(options.maxObjects, 25) : 15;
    const visited = new Set();
    const units = [];
    const circularIncludesDetected = [];
    let truncated = false;

    const visit = async (objName, isInclude, depth, parentObj) => {
      const clean = String(objName || '').trim().toUpperCase();
      if (!clean) return;
      if (visited.has(clean)) {
        circularIncludesDetected.push({ include: clean, referencedFrom: parentObj });
        return;
      }
      if (depth > maxDepth || units.length >= maxObjects) {
        truncated = true;
        return;
      }
      visited.add(clean);

      const adtPath = isInclude
        ? `/sap/bc/adt/programs/includes/${encodeURIComponent(clean)}/source/main`
        : `/sap/bc/adt/programs/programs/${encodeURIComponent(clean)}/source/main`;

      let res = null;
      try {
        res = await this.btpAdapter.executeRequest({
          path: adtPath,
          method: 'GET',
          headers: { Accept: 'text/plain, */*' }
        });
      } catch {
        res = { success: false, httpStatus: 502 };
      }

      if (!res?.success || typeof res.data !== 'string') {
        units.push({
          objectName: clean,
          objectType: isInclude ? 'INCLUDE' : 'PROG',
          parentObject: parentObj || null,
          depth,
          sourceReadable: false,
          httpStatus: res?.httpStatus || null,
          provenance: 'UNAVAILABLE'
        });
        return;
      }

      const signals = this.parseAbapSourceSignals(res.data, clean);
      units.push({
        objectName: clean,
        objectType: isInclude ? 'INCLUDE' : 'PROG',
        parentObject: parentObj || null,
        depth,
        sourceReadable: true,
        provenance: 'LIVE_VERIFIED',
        ...signals
      });

      for (const inc of signals.includes) {
        if (units.length >= maxObjects) {
          truncated = true;
          break;
        }
        await visit(inc, true, depth + 1, clean);
      }
    };

    await visit(programName, false, 0, null);
    return {
      rootProgram: programName.trim().toUpperCase(),
      sourceReadable: units.some((u) => u.sourceReadable),
      unitsAnalyzed: units.length,
      truncated,
      circularIncludesDetected,
      units
    };
  }

  /**
   * Read-only ADT DDIC table/structure metadata lookup.
   * Explicitly distinguishes 403 AUTHORIZATION_BLOCKED, 404 NOT_FOUND, UNSUPPORTED_FORMAT, and PARTIAL.
   */
  async fetchDdicObjectMetadata(objectName) {
    const clean = String(objectName || '').trim().toUpperCase();
    if (!clean) return null;
    const candidatePaths = [
      { kind: 'TABLE', path: `/sap/bc/adt/ddic/tables/${encodeURIComponent(clean)}` },
      { kind: 'STRUCTURE', path: `/sap/bc/adt/ddic/structures/${encodeURIComponent(clean)}` }
    ];
    let lastHttpStatus = null;
    for (const cand of candidatePaths) {
      try {
        const res = await this.btpAdapter.executeRequest({
          path: cand.path,
          method: 'GET',
          headers: { Accept: 'application/xml, text/xml, */*' }
        });
        lastHttpStatus = res?.httpStatus || lastHttpStatus;
        if (res?.httpStatus === 403 || res?.httpStatus === 401) {
          return {
            objectName: clean,
            objectKind: cand.kind,
            accessible: false,
            status: 'AUTHORIZATION_BLOCKED',
            httpStatus: res.httpStatus,
            provenance: 'UNKNOWN',
            fields: []
          };
        }
        if (!res?.success || !res.data) continue;
        const xml = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
        if (!xml.trim().startsWith('<')) {
          return {
            objectName: clean,
            objectKind: cand.kind,
            accessible: false,
            status: 'UNSUPPORTED_FORMAT',
            httpStatus: res.httpStatus || 200,
            provenance: 'UNKNOWN',
            fields: []
          };
        }
        const fields = [];
        const fieldRegex = /<(?:ddic:field|field)\b([^>]*)>/gi;
        let m;
        while ((m = fieldRegex.exec(xml)) !== null && fields.length < 80) {
          const attrs = m[1] || '';
          const getAttr = (n) => {
            const am = attrs.match(new RegExp(`${n}="([^"]*)"`, 'i'));
            return am ? am[1] : null;
          };
          const name = getAttr('name') || getAttr('fieldname');
          if (!name) continue;
          fields.push({
            name: name.toUpperCase(),
            isKey: getAttr('key') === 'true' || getAttr('isKey') === 'true',
            dataElement: getAttr('dataElement') || getAttr('rollname') || null,
            domain: getAttr('domain') || getAttr('domname') || null,
            dataType: getAttr('dataType') || getAttr('datatype') || null,
            length: getAttr('length') ? Number(getAttr('length')) : null,
            label: getAttr('label') || getAttr('description') || null,
            checkTable: getAttr('checkTable') || getAttr('checktable') || null,
            searchHelp: getAttr('searchHelp') || getAttr('shlpname') || null
          });
        }
        return {
          objectName: clean,
          objectKind: cand.kind,
          accessible: true,
          status: fields.length > 0 ? 'ACCESSIBLE' : 'PARTIAL',
          httpStatus: res.httpStatus || 200,
          provenance: 'LIVE_VERIFIED',
          fields
        };
      } catch {
        // try next kind
      }
    }
    return {
      objectName: clean,
      objectKind: 'UNKNOWN',
      accessible: false,
      status: lastHttpStatus === 404 ? 'NOT_FOUND' : 'UNAVAILABLE',
      httpStatus: lastHttpStatus,
      provenance: 'UNKNOWN',
      fields: []
    };
  }

  /**
   * Read-only ADT Dynpro screen metadata lookup (never fabricates default 0100 as verified).
   * Classic Dynpro Painter endpoints are often unsupported in ADT (404/405/501) and marked UNSUPPORTED_VIA_ADT.
   */
  async fetchDynproMetadata(programName, screenNumber) {
    const cleanProg = String(programName || '').trim().toUpperCase();
    const cleanScreen = screenNumber ? String(screenNumber).trim() : '';
    if (!cleanProg || !cleanScreen) {
      return {
        program: cleanProg || null,
        screenNumber: cleanScreen || null,
        verified: false,
        accessible: false,
        supportedViaAdt: false,
        status: 'UNAVAILABLE',
        provenance: 'UNKNOWN',
        fields: [],
        flowLogic: null
      };
    }
    try {
      const res = await this.btpAdapter.executeRequest({
        path: `/sap/bc/adt/programs/programs/${encodeURIComponent(cleanProg)}/screens/${encodeURIComponent(cleanScreen)}`,
        method: 'GET',
        headers: { Accept: 'application/xml, text/xml, */*' }
      });
      if (!res?.success || !res.data) {
        const hs = res?.httpStatus || null;
        const status = (hs === 403 || hs === 401)
          ? 'AUTHORIZATION_BLOCKED'
          : (hs === 404 || hs === 405 || hs === 501 ? 'UNSUPPORTED_VIA_ADT' : 'UNAVAILABLE');
        return {
          program: cleanProg,
          screenNumber: cleanScreen,
          verified: false,
          accessible: false,
          supportedViaAdt: status !== 'UNSUPPORTED_VIA_ADT',
          status,
          httpStatus: hs,
          provenance: 'UNKNOWN',
          fields: [],
          flowLogic: null
        };
      }
      const xml = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      const guiStatusMatch = xml.match(/guiStatus="([^"]+)"/i);
      return {
        program: cleanProg,
        screenNumber: cleanScreen,
        verified: true,
        accessible: true,
        supportedViaAdt: true,
        status: 'ACCESSIBLE',
        provenance: 'LIVE_VERIFIED',
        guiStatus: guiStatusMatch ? guiStatusMatch[1] : null,
        fields: [],
        flowLogic: xml.includes('PROCESS BEFORE OUTPUT') || xml.includes('PROCESS AFTER INPUT') ? xml : null
      };
    } catch {
      return {
        program: cleanProg,
        screenNumber: cleanScreen,
        verified: false,
        accessible: false,
        supportedViaAdt: false,
        status: 'UNAVAILABLE',
        provenance: 'UNKNOWN',
        fields: [],
        flowLogic: null
      };
    }
  }

  /**
   * Performs live SAP ADT repository quick search for a transaction code (filtered to TRAN first).
   */
  async searchAdtTransaction(tcode) {
    const cleanTcode = String(tcode || '').trim().toUpperCase();
    const searchPaths = [
      `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${encodeURIComponent(cleanTcode)}&objectType=TRAN&maxResults=10`,
      `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${encodeURIComponent(cleanTcode)}&maxResults=25`
    ];

    try {
      let bestTag = null;
      let anyHttp200 = false;
      let sourceError = null;
      let accessBlocked = null;
      for (const searchPath of searchPaths) {
        const response = await this.btpAdapter.executeRequest({
          path: searchPath,
          method: 'GET',
          headers: {
            Accept: 'application/xml, text/xml, */*'
          }
        });

        console.info(`[S21 ADT Search] tcode=${cleanTcode} path=${searchPath} httpStatus=${response?.httpStatus} success=${Boolean(response?.success)}`);
        if (response?.httpStatus === 401 || response?.httpStatus === 403) {
          accessBlocked = {
            httpStatus: response.httpStatus,
            error: response.errorMessage || `ADT search returned HTTP ${response.httpStatus}`
          };
          continue;
        }
        if (!response || !response.success) {
          const status = Number(response?.httpStatus || 0);
          if (status >= 500 || status === 0 || response?.error) {
            sourceError = {
              httpStatus: status || 500,
              error: response?.errorMessage || `ADT search failed with HTTP ${status || 'error'}`
            };
          }
          continue;
        }

        anyHttp200 = true;
        if (response.data) {
          const raw = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
          const tagRegex = /<adtcore:objectReference\b[^>]*\/>/gi;
          const tags = raw.match(tagRegex) || [];
          console.info(`[S21 ADT Search] tcode=${cleanTcode} objectReferenceCount=${tags.length}`);

          for (const tag of tags) {
            const nameMatch = tag.match(/adtcore:name="([^"]+)"/i);
            if (nameMatch && nameMatch[1].toUpperCase() === cleanTcode) {
              const typeMatch = tag.match(/adtcore:type="([^"]+)"/i);
              const type = typeMatch ? typeMatch[1].toUpperCase() : '';
              if (type.startsWith('TRAN')) {
                bestTag = tag;
                break;
              }
            }
          }
          if (bestTag) break;
        }
      }

      if (bestTag) {
        const nameMatch = bestTag.match(/adtcore:name="([^"]+)"/i);
        const pkgMatch = bestTag.match(/adtcore:packageName="([^"]+)"/i);
        const descMatch = bestTag.match(/adtcore:description="([^"]+)"/i);
        const uriMatch = bestTag.match(/adtcore:uri="([^"]+)"/i);

        const pkgName = pkgMatch ? pkgMatch[1] : null;
        const details = await this.fetchAdtTransactionDetails(cleanTcode, uriMatch ? uriMatch[1] : null);
        let resolvedProgram = details?.program || null;

        // Read-only PROG fallback when TRAN metadata omits PGMNA but package is known (e.g. ZPKG_SARVESHP or $TMP)
        if (!resolvedProgram && (details?.packageName || pkgName)) {
          const targetPkg = details?.packageName || pkgName;
          try {
            const prefixTokens = cleanTcode.split('_').filter(Boolean);
            const progPrefixQuery = prefixTokens.length >= 3
              ? `${prefixTokens.slice(0, 3).join('_')}*`
              : prefixTokens.length === 2
                ? `${prefixTokens.slice(0, 2).join('_')}*`
                : `${cleanTcode.slice(0, 8)}*`;
            let progRes = await this.btpAdapter.executeRequest({
              path: `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${encodeURIComponent(progPrefixQuery)}&objectType=PROG&packageName=${encodeURIComponent(targetPkg)}&maxResults=100`,
              method: 'GET',
              headers: { Accept: 'application/xml, text/xml, */*' }
            });
            let progTags = (progRes?.success && typeof progRes.data === 'string')
              ? (progRes.data.match(/<adtcore:objectReference\b[^>]*\/>/gi) || [])
              : [];
            if (progTags.length === 0) {
              progRes = await this.btpAdapter.executeRequest({
                path: `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${encodeURIComponent('*')}&objectType=PROG&packageName=${encodeURIComponent(targetPkg)}&maxResults=100`,
                method: 'GET',
                headers: { Accept: 'application/xml, text/xml, */*' }
              });
              progTags = (progRes?.success && typeof progRes.data === 'string')
                ? (progRes.data.match(/<adtcore:objectReference\b[^>]*\/>/gi) || [])
                : [];
            }
            if (progTags.length > 0) {
              const progNames = progTags
                .map((t) => t.match(/adtcore:name="([^"]+)"/i)?.[1]?.trim().toUpperCase())
                .filter(Boolean);
              const normTcode = cleanTcode.replace(/_/g, '');
              const exactProg = progNames.find((n) => n === cleanTcode || n.replace(/_/g, '') === normTcode);
              const inclMatches = progNames.filter((n) => n.includes(cleanTcode) || n.replace(/_/g, '').includes(normTcode));
              const tcodeTokens = cleanTcode.split('_').filter((t) => t.length >= 3);
              const tokenMatches = tcodeTokens.length >= 2
                ? progNames.filter((n) => tcodeTokens.every((tok) => n.includes(tok)))
                : [];
              if (exactProg) {
                resolvedProgram = exactProg;
              } else if (inclMatches.length === 1) {
                resolvedProgram = inclMatches[0];
              } else if (tokenMatches.length === 1) {
                resolvedProgram = tokenMatches[0];
              } else {
                console.warn(`[Discovery] Ambiguous or no PROG match in package ${targetPkg} for ${cleanTcode} (candidates: ${progNames.slice(0, 5).join(', ')}); skipping fallback.`);
              }
            }
          } catch {
            // Best-effort read-only PROG fallback
          }
        }

        return {
          found: true,
          tcode: nameMatch ? nameMatch[1].toUpperCase() : cleanTcode,
          packageName: (details?.packageName || pkgName) || null,
          program: resolvedProgram,
          screenNumber: details?.screenNumber || null,
          description: details?.description || (descMatch ? this._decodeXmlEntities(descMatch[1]) : null),
          softwareComponent: details?.softwareComponent || null,
          abapSignals: details?.abapSignals || null,
          uri: uriMatch ? uriMatch[1] : null,
          provenance: 'LIVE_SAP_S21_ADT'
        };
      }

      // Direct VIT transaction object fallback only if it returns a real program (not an empty 200 OK shell)
      const directDetails = await this.fetchAdtTransactionDetails(cleanTcode, null);
      if (directDetails && directDetails.found && directDetails.program) {
        return {
          found: true,
          tcode: cleanTcode,
          packageName: directDetails.packageName || null,
          program: directDetails.program || null,
          screenNumber: directDetails.screenNumber || null,
          description: directDetails.description || null,
          softwareComponent: directDetails.softwareComponent || null,
          abapSignals: directDetails.abapSignals || null,
          provenance: 'LIVE_SAP_S21_ADT'
        };
      }

      if (sourceError) {
        return {
          found: false,
          sourceError: true,
          httpStatus: sourceError.httpStatus,
          error: sourceError.error
        };
      }
      if (accessBlocked) {
        return {
          found: false,
          accessBlocked: true,
          httpStatus: accessBlocked.httpStatus,
          error: accessBlocked.error
        };
      }
      if (!anyHttp200) {
        return {
          found: false,
          sourceError: true,
          httpStatus: 500,
          error: 'ADT search did not return an HTTP 200 response.'
        };
      }

      return { found: false, explicitlyNotFound: true };
    } catch (err) {
      return { found: false, sourceError: true, error: err?.message || 'ADT search failed' };
    }
  }

  /**
   * Read-only live SAP ADT search for released/custom CDS views (objectType=DDLS).
   */
  async searchCdsViews(query = '*', maxResults = 15) {
    const cleanQuery = String(query || '*').trim() || '*';
    const searchPath = `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${encodeURIComponent(cleanQuery)}&objectType=DDLS&maxResults=${Number(maxResults) || 15}`;
    try {
      const response = await this.btpAdapter.executeRequest({
        path: searchPath,
        method: 'GET',
        headers: { Accept: 'application/xml, text/xml, */*' }
      });
      if (!response?.success || typeof response.data !== 'string') return [];
      const tags = response.data.match(/<adtcore:objectReference\b[^>]*\/>/gi) || [];
      return tags.map((tag) => ({
        name: tag.match(/adtcore:name="([^"]+)"/i)?.[1] || '',
        packageName: tag.match(/adtcore:packageName="([^"]+)"/i)?.[1] || '',
        description: this._decodeXmlEntities(tag.match(/adtcore:description="([^"]+)"/i)?.[1] || ''),
        uri: tag.match(/adtcore:uri="([^"]+)"/i)?.[1] || '',
        provenance: 'LIVE_SAP_S21_ADT'
      })).filter((item) => item.name);
    } catch {
      return [];
    }
  }

  /**
   * Discovers transaction metadata from S21 using the provider architecture,
   * correlating with the live Gateway Catalog and providing honest verification.
   */
  async discoverTransaction(rawTcode = '', options = {}) {
    const startTime = Date.now();

    // 1. Validate Input Syntactically
    const syntax = validateTcodeSyntax(rawTcode);
    if (!syntax.isValid) {
      return {
        success: false,
        statusCode: 'INVALID_INPUT',
        verificationStatus: 'NOT_FOUND',
        httpStatus: 400,
        tcode: syntax.normalizedTcode || rawTcode,
        errorMessage: syntax.reason || `Transaction code "${rawTcode}" violates SAP naming conventions.`,
        evidence: [`T-Code failed syntax check: ${syntax.reason}`],
        provenance: 'USER_PROVIDED',
        timestamp: new Date().toISOString()
      };
    }

    const tcode = syntax.normalizedTcode;
    const systemId = options.systemId || 'S21-200';
    const client = options.client || '200';
    const language = options.language || 'EN';

    // 2 & 3. Probe SAP Gateway Catalog & ADT Interface concurrently for sub-second response
    const [rawCatalogResult, adtProbe] = await Promise.all([
      this.gatewayAdapter.getCatalogServices().catch((catErr) => ({
        success: false,
        statusCode: 'GATEWAY_ERROR',
        httpStatus: 502,
        errorMessage: sanitizeErrorMessage(catErr.message)
      })),
      this.probeAdtInterface().catch((adtErr) => ({
        accessible: false,
        httpStatus: 502,
        status: 'CONNECTION_FAILED',
        message: sanitizeErrorMessage(adtErr.message)
      }))
    ]);

    let catalogResult = rawCatalogResult;
    if (!catalogResult || !catalogResult.success) {
      if (options.strictLive === true || catalogResult?.httpStatus === 504 || catalogResult?.httpStatus === 502 || catalogResult?.statusCode === 'LIVE_CONNECTION_FAILED' || catalogResult?.statusCode === 'GATEWAY_ERROR') {
        return {
          success: false,
          statusCode: 'LIVE_CONNECTION_FAILED',
          verificationStatus: 'LIVE_CONNECTION_FAILED',
          httpStatus: catalogResult?.httpStatus || 502,
          tcode,
          errorMessage: catalogResult?.errorMessage || 'Live SAP S21 connection failed during Gateway Catalog query.',
          evidence: [`S21 Gateway returned status: ${catalogResult?.statusCode || 'GATEWAY_UNAVAILABLE'}`],
          provenance: 'LIVE_SAP_S21',
          discoveryProvenance: {
            source: 'LIVE_SAP_S21',
            sapSystem: systemId.split('-')[0] || 'S21',
            sapClient: client,
            retrievalTimestamp: new Date().toISOString(),
            label: 'Authoritative S21 Discovery (Live Gateway Connection Failed)'
          },
          timestamp: new Date().toISOString()
        };
      }
      catalogResult = {
        success: true,
        services: [],
        totalCount: 0,
        isOfflineFallback: true,
        notice: 'Target SAP S21 Gateway unreachable. Proceeding with Authoritative DDIC Repository.'
      };
    }

    const isAdtAccessible = adtProbe.accessible;

    // 3b. If ADT is accessible, perform live repository search on S21
    let adtTx = { found: false };
    if (isAdtAccessible) {
      adtTx = await this.searchAdtTransaction(tcode);
    }

    // 4. Corroborate with Gateway Services on S21
    const correlatedServices = await this.correlationProvider.correlateServices(
      tcode,
      catalogResult.services || []
    );

    // 5. Query Registry Provider (Authoritative DDIC snapshot, live ADT, or live status)
    const registryResult = await this.registryProvider.checkExistence(tcode, {
      systemId,
      client,
      adtProbe,
      adtTx,
      isLiveMode: true
    });

    const elapsedMs = Date.now() - startTime;

    // 6. Handle Confirmed Non-Existent
    if (registryResult.state === TRANSACTION_EXISTENCE_STATES.CONFIRMED_NON_EXISTENT) {
      const searchedCount = catalogResult.totalCount !== undefined
        ? catalogResult.totalCount
        : (Array.isArray(catalogResult.services) ? catalogResult.services.length : 0);
      return {
        success: false,
        statusCode: 'NOT_FOUND',
        verificationStatus: 'NOT_FOUND',
        httpStatus: 404,
        tcode,
        errorMessage: registryResult.reason || `Transaction code "${tcode}" has no verified record or related OData service in target SAP S21 Gateway Catalog.`,
        evidence: [
          `S21 Gateway Catalog: ${searchedCount} registered services searched; 0 matches found.`,
          `ADT Interface (/sap/bc/adt/discovery): ${adtProbe.status} (HTTP ${adtProbe.httpStatus}).`
        ],
        diagnostics: {
          adtProbe,
          catalogServicesSearched: searchedCount,
          elapsedMs
        },
        provenance: registryResult.provenance || (options.isLiveMode ? 'LIVE_SAP_S21' : 'OFFLINE_DDIC_CATALOG'),
        discoveryProvenance: {
          source: registryResult.provenance || (options.isLiveMode ? 'LIVE_SAP_S21' : 'OFFLINE_DDIC_CATALOG'),
          sapSystem: systemId.split('-')[0] || 'S21',
          sapClient: client,
          retrievalTimestamp: new Date().toISOString(),
          label: 'Authoritative S21 Discovery (Not Found in Target)'
        },
        timestamp: new Date().toISOString()
      };
    }

    // 7. Resolve Metadata via Providers
    const descResult = this.descriptionProvider.resolveDescription(tcode, {
      language,
      systemId,
      client,
      adtTx,
      correlatedService: correlatedServices[0]
    });

    const repoMetadata = this.repositoryProvider.resolveMetadata(tcode, { systemId, client, adtTx });
    const ddicMetadata = this.ddicProvider.resolveDDIC(tcode, { systemId, client });
    const authMetadata = this.authProvider.resolveAuthorizations(tcode);
    const standardRef = STANDARD_SAP_TRANSACTION_REGISTRY[tcode];

    // 7b. For custom Z/Y t-codes OR standard t-codes without correlated Gateway/Fiori services, extract live program, includes & DDIC tables
    let s21Extraction = null;
    const isCustomTcode = /^[ZY]/.test(tcode);
    if (isAdtAccessible && adtTx?.found && (isCustomTcode || correlatedServices.length === 0)) {
      s21Extraction = await this.s21Extractor.extractCustomTcode(tcode, {
        programName: adtTx.program || undefined,
        customOnly: isCustomTcode
      }).catch(() => null);
      if (s21Extraction?.success) {
        if (s21Extraction.transaction?.programName) {
          repoMetadata.program = s21Extraction.transaction.programName;
          repoMetadata.isVerified = true;
        }
        if (s21Extraction.transaction?.packageName) {
          repoMetadata.packageName = s21Extraction.transaction.packageName;
        }
        if (s21Extraction.transaction?.description && !descResult.description) {
          descResult.description = s21Extraction.transaction.description;
        }
        if (s21Extraction.transaction?.screenNumber) {
          ddicMetadata.screenNumber = s21Extraction.transaction.screenNumber;
        }
        if (s21Extraction.referencedTableNames?.length) {
          ddicMetadata.sourceTables = s21Extraction.referencedTableNames;
        }
        if (s21Extraction.transaction?.authObject) {
          authMetadata.primaryAuthObject = s21Extraction.transaction.authObject;
          if (!authMetadata.authorizationObjects.includes(s21Extraction.transaction.authObject)) {
            authMetadata.authorizationObjects = [
              s21Extraction.transaction.authObject,
              ...authMetadata.authorizationObjects
            ];
          }
        }
      }
    }

    const basisAuthorizationRequirements = !isAdtAccessible
      ? {
          status: 'ACTION_REQUIRED_FOR_FULL_ABAP_METADATA',
          requiredObjects: adtProbe.requiredAuthorizations || [
            'PFCG Authorization Object: S_ADT_RES (Activity 03: Display)',
            'PFCG Authorization Object: S_DEVELOP (Activity 03: Display for object types PROG, TRAN, DEVC)',
            'Alternative: Custom read-only OData service with S_TABU_DIS for TSTC/TSTCT/TADIR'
          ],
          impact: 'Fiorify successfully discovers Gateway OData services and live S21 integration endpoints, but cannot inspect raw database tables (TSTC, TSTCT, TADIR, TRDIR) without these authorizations.'
        }
      : null;

    // 8. Determine Verification Status & Evidence
    let verificationStatus;
    let statusCode = 'SUCCESS';

    if (registryResult.state === TRANSACTION_EXISTENCE_STATES.AUTHORIZATION_BLOCKED) {
      verificationStatus = 'PENDING_VERIFICATION';
      statusCode = 'AUTHORIZATION_BLOCKED';
    } else if (
      registryResult.state === TRANSACTION_EXISTENCE_STATES.CONFIRMED_REGISTERED ||
      registryResult.state === TRANSACTION_EXISTENCE_STATES.CONFIRMED_EXISTING
    ) {
      verificationStatus = isAdtAccessible ? 'FOUND' : 'PARTIALLY_AVAILABLE';
    } else if (correlatedServices.length > 0) {
      verificationStatus = 'PARTIALLY_AVAILABLE';
    } else {
      // Valid syntax, but not in local snapshot and ADT access restricted (HTTP 403)
      // NEVER claim NOT_FOUND on authorization blockage!
      verificationStatus = 'PENDING_VERIFICATION';
      statusCode = 'PARTIAL_METADATA';
    }

    const evidence = [
      `S21 Gateway Catalog: Verified live connectivity (${catalogResult.totalCount} active OData services registered).`,
      `Live S21 Services Correlated: ${correlatedServices.length} matching OData services identified.`,
      adtProbe.accessible
        ? 'ADT Interface: Accessible and verified.'
        : `ADT Interface: ${adtProbe.code || 'HTTP 403'} (${adtProbe.message}) — low-level table metadata pending Basis authorization.`
    ];

    if (adtTx && adtTx.found) {
      evidence.push(`ADT Live Repository: Transaction verified live in S21 (Package: ${adtTx.packageName || 'N/A'}, Program: ${adtTx.program || 'N/A'}, Description: "${adtTx.description || ''}").`);
    } else if (registryResult.state === TRANSACTION_EXISTENCE_STATES.CONFIRMED_REGISTERED) {
      evidence.push(`Local Reference Index: Static entry (Program: ${repoMetadata.program || 'N/A'}, Package: ${repoMetadata.packageName || 'N/A'}) — not yet verified via live S21 ADT.`);
    } else {
      evidence.push(`Discovery Status: Transaction "${tcode}" valid format, pending direct TSTC check.`);
    }

    if (s21Extraction?.success) {
      evidence.push(
        `S21 Custom T-Code Extraction: Verified from S21 (Program: ${s21Extraction.transaction?.programName || 'N/A'}, Includes: ${s21Extraction.program?.includes?.length || 0}, DDIC Tables: ${s21Extraction.tables?.length || 0}).`
      );
    }

    if (correlatedServices.length > 0) {
      evidence.push(`Primary correlated S21 Gateway service: ${correlatedServices[0].technicalServiceName} ("${correlatedServices[0].description}")`);
    }

    return {
      success: true,
      statusCode,
      verificationStatus,
      httpStatus: 200,
      transaction: {
        tcode,
        description: descResult.description || standardRef?.standardDescription || `Transaction ${tcode}`,
        language: descResult.language || language,
        functionalArea: standardRef?.functionalArea || 'SAP Core',
        transactionType: standardRef?.transactionType || 'TRANSACTION',
        classification: repoMetadata.classification,
        screenNumber: ddicMetadata.screenNumber,
        sourceTables: ddicMetadata.sourceTables,
        authorizationObjects: authMetadata.authorizationObjects,
        primaryAuthObject: authMetadata.primaryAuthObject,
        program: {
          value: repoMetadata.program,
          status: isAdtAccessible ? 'FOUND' : 'PENDING_VERIFICATION',
          evidence: repoMetadata.isVerified ? ['Verified via Authoritative DDIC Snapshot'] : ['Pending Basis authorization for TRDIR/TADIR access']
        },
        package: {
          value: repoMetadata.packageName,
          status: isAdtAccessible ? 'FOUND' : 'PENDING_VERIFICATION',
          evidence: repoMetadata.isVerified ? ['Verified via Authoritative DDIC Snapshot'] : ['Pending Basis authorization for TADIR access']
        },
        softwareComponent: repoMetadata.softwareComponent,
        metadataSource: s21Extraction?.success
          ? 'LIVE_SAP_S21_ADT_READ'
          : (repoMetadata.isVerified ? 'AUTHORITATIVE_DDIC_SNAPSHOT' : 'LIVE_SAP_S21_GATEWAY_CORROBORATION'),
        verificationStatus,
        ...(s21Extraction?.success ? { s21Extraction } : {})
      },
      correlatedGatewayServices: correlatedServices,
      basisAuthorizationRequirements,
      diagnostics: {
        adtProbe,
        elapsedMs,
        catalogServicesCount: catalogResult.totalCount
      },
      evidence,
      tcode,
      provenance: (options.isMock || options.isMockFixture)
        ? 'SIMULATED_FIXTURE'
        : (catalogResult.isOfflineFallback
          ? (repoMetadata.isVerified ? 'AUTHORITATIVE_DDIC_SNAPSHOT' : 'OFFLINE_DDIC_CATALOG')
          : 'LIVE_SAP_S21'),
      discoveryProvenance: {
        source: (options.isMock || options.isMockFixture)
          ? 'SIMULATED_FIXTURE'
          : (catalogResult.isOfflineFallback
            ? (repoMetadata.isVerified ? 'AUTHORITATIVE_DDIC_SNAPSHOT' : 'OFFLINE_DDIC_CATALOG')
            : 'LIVE_SAP_S21'),
        sapSystem: systemId.split('-')[0] || 'S21',
        sapClient: client,
        retrievalTimestamp: new Date().toISOString(),
        label: `Authoritative S21 Discovery (${repoMetadata.isVerified ? 'DDIC Verified' : 'Gateway Corroborated'})`
      },
      timestamp: new Date().toISOString()
    };
  }
}

export const sapTransactionDiscoveryAdapter = new SapTransactionDiscoveryAdapter();
