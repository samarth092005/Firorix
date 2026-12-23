/**
 * Fiorify — S21 Custom T-Code Extractor Service (Phase 1 Option A)
 *
 * Strictly read-only (GET/HEAD via SapAdtReadAdapter -> BtpDestinationAdapter)
 * extractor that resolves a custom SAP transaction (Z* / Y*) from S21 via
 * standard ADT REST APIs:
 *   1. Transaction search & metadata (TSTC/package/program)
 *   2. Main ABAP program source + INCLUDE sources
 *   3. Referenced Z/Y DDIC table definitions (TABL)
 */

import { defaultSapAdtReadAdapter, extractReferencedTables } from '../adapters/sapAdtReadAdapter.js';
import { analyzeAbapSources, toRequirementItemsFromAbapAnalysis } from './abapCodeAnalyzer.js';
import {
  classifyTcodeType,
  buildDdicMetadataEnrichment,
  extractScreenAndGuiSummary
} from './tcodeAndDdicClassifier.js';

const TCODE_REGEX = /^[A-Z0-9_\/\-]{1,20}$/;

export class S21ExtractorService {
  constructor(adtAdapter = defaultSapAdtReadAdapter) {
    this.adtAdapter = adtAdapter;
  }

  /**
   * Extracts live metadata, ABAP source, includes, and DDIC Z-tables for a custom t-code.
   * Strictly read-only (uses only ADT GET requests).
   */
  async extractCustomTcode(tcode = '', options = {}) {
    const cleanTcode = String(tcode || '').trim().toUpperCase();
    if (!cleanTcode || !TCODE_REGEX.test(cleanTcode)) {
      return {
        success: false,
        tcode: cleanTcode,
        status: 'SYNTAX_INVALID',
        errorMessage: `Invalid SAP transaction code "${tcode}".`
      };
    }

    // Task 2.2: Collect standard tables too (customOnly default false) and raise include/table caps with explicit coverage
    const maxIncludes = Number.isInteger(options.maxIncludes) ? options.maxIncludes : 100;
    const maxTables = Number.isInteger(options.maxTables) ? options.maxTables : 50;
    const customOnly = typeof options.customOnly === 'boolean' ? options.customOnly : false;
    const warnings = [];

    // Step 1: Transaction metadata via ADT quickSearch + TRAN XML
    const txRes = await this.adtAdapter.fetchTransactionMetadata(cleanTcode);
    if (!txRes.success) {
      const isConnFailure = txRes.httpStatus === 502 || txRes.httpStatus === 503 || txRes.httpStatus === 504
        || /DESTINATION|CONNECTION|TIMEOUT|AUTH|401|403/i.test(String(txRes.statusCode || txRes.errorMessage || ''));
      return {
        success: false,
        tcode: cleanTcode,
        status: isConnFailure ? 'LIVE_CONNECTION_FAILED' : 'NOT_FOUND',
        statusCode: txRes.statusCode || 'TRAN_NOT_FOUND',
        httpStatus: txRes.httpStatus || (isConnFailure ? 502 : 404),
        errorMessage: txRes.errorMessage || `Transaction ${cleanTcode} not found in S21.`,
        provenance: 'LIVE_SAP_S21_ADT_READ'
      };
    }

    if (txRes.warning) {
      warnings.push(txRes.warning);
    }

    const transaction = {
      ...txRes.metadata,
      uri: txRes.uri || null
    };
    const programName = (options.programName || transaction.programName || '').trim().toUpperCase();

    // Step 2: Program source + includes
    let program = null;
    const tableCandidates = new Set();

    if (programName) {
      const progRes = await this.adtAdapter.fetchProgramSource(programName, { customOnly });
      if (!progRes.success) {
        warnings.push(`Program ${programName} source unavailable: ${progRes.errorMessage}`);
      } else {
        for (const tbl of progRes.referencedTables || []) {
          tableCandidates.add(tbl);
        }

        const includeNames = (progRes.includes || []).slice(0, maxIncludes);
        if ((progRes.includes || []).length > maxIncludes) {
          warnings.push(`Program ${programName} has ${progRes.includes.length} includes; capped at ${maxIncludes}.`);
        }

        const includes = [];
        for (const incName of includeNames) {
          const incRes = await this.adtAdapter.fetchIncludeSource(incName, { customOnly });
          if (!incRes.success) {
            warnings.push(`Include ${incName} unavailable: ${incRes.errorMessage}`);
            continue;
          }
          for (const tbl of incRes.referencedTables || extractReferencedTables(incRes.rawSource, { customOnly })) {
            tableCandidates.add(tbl);
          }
          includes.push({
            name: incRes.objectName,
            path: incRes.path,
            lineCount: incRes.lineCount,
            source: incRes.rawSource
          });
        }

        program = {
          name: progRes.objectName,
          path: progRes.path,
          lineCount: progRes.lineCount,
          source: progRes.rawSource,
          includes
        };
      }
    } else {
      warnings.push(`Transaction ${cleanTcode} metadata did not expose a program name via ADT TRAN XML.`);
    }

    // Step 3: Fetch DDIC table definitions for referenced Z/Y tables
    const tablesToFetch = [...tableCandidates].slice(0, maxTables);
    if (tableCandidates.size > maxTables) {
      warnings.push(`Found ${tableCandidates.size} referenced Z/Y tables; capped DDIC fetch at ${maxTables}.`);
    }

    const tables = [];
    for (const tblName of tablesToFetch) {
      const tblRes = await this.adtAdapter.fetchDdicTableSource(tblName);
      if (!tblRes.success) {
        warnings.push(`DDIC table ${tblName} unavailable: ${tblRes.errorMessage}`);
        continue;
      }
      tables.push({
        tableName: tblRes.objectName,
        path: tblRes.path,
        fields: tblRes.parsed?.fields || [],
        rawSource: tblRes.rawSource,
        provenance: tblRes.provenance
      });
    }

    const analysis = program
      ? analyzeAbapSources([
          { name: program.name, source: program.source },
          ...(program.includes || [])
        ])
      : null;
    const requirementCandidates = analysis ? toRequirementItemsFromAbapAnalysis(analysis) : [];

    // Wave 2 live wiring: T-code type (TSTCP), DDIC enrichment (DD04T/DD07/DD08), screen/GUI/T100 summary
    const tcodeClassification = classifyTcodeType({
      tcode: cleanTcode,
      program: transaction?.program || program?.name || '',
      packageName: transaction?.packageName || transaction?.devclass || '',
      startScreen: transaction?.startScreen || '',
      tstcpParams: transaction?.tstcpParams || options.tstcpParams || ''
    });
    const ddicEnrichment = buildDdicMetadataEnrichment({
      dd04tRows: options.dd04tRows || [],
      dd07Rows: options.dd07Rows || [],
      dd08Rows: options.dd08Rows || []
    });
    const screenSummary = extractScreenAndGuiSummary({
      dynproFields: options.dynproFields || [],
      guiButtons: options.guiButtons || [],
      textPool: options.textPool || [],
      t100Messages: options.t100Messages || []
    });

    const includesTotal = Array.isArray(program?.includeList) ? program.includeList.length : (program?.includes?.length || 0);
    const includesRead = program?.includes?.length || 0;
    const dynamicCalls = (analysis?.rules || []).filter((r) => /DYNAMIC/i.test(r.kind || r.description || '')).length;
    const screensRead = screenSummary.screenFields.length > 0 ? new Set(screenSummary.screenFields.map((f) => f.screen || '0100')).size : 0;
    const guiStatusRead = screenSummary.actions.length > 0 ? 1 : 0;
    const coverage = {
      includesRead,
      includesTotal,
      includesTruncated: includesRead < includesTotal,
      tablesRead: tables.length,
      tablesTotal: tableCandidates.size,
      tablesTruncated: tables.length < tableCandidates.size,
      screensRead,
      guiStatusRead,
      t100Read: Object.keys(screenSummary.messages).length,
      unresolvedDynamicCalls: dynamicCalls,
      summaryText: `read ${includesRead} of ${includesTotal} includes, ${tables.length} of ${tableCandidates.size} tables, ${screensRead} screens, ${guiStatusRead} GUI status, ${dynamicCalls} unresolved dynamic calls`
    };

    return {
      success: true,
      tcode: cleanTcode,
      status: 'FOUND',
      provenance: 'LIVE_SAP_S21_ADT_READ',
      transaction,
      tcodeClassification,
      program,
      referencedTableNames: [...tableCandidates],
      tables,
      ddicEnrichment,
      screenSummary,
      coverage,
      analysis,
      requirementCandidates,
      warnings
    };
  }
}

export const defaultS21ExtractorService = new S21ExtractorService();
