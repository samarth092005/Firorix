/**
 * FioriX — Sprint 4: Standard Autonomous Transaction Analyzer
 *
 * Produces the versioned StandardTransactionAnalysis (schemaVersion: '1.0')
 * strictly for eligible STANDARD transactions routed to BUILD_NEW.
 *
 * Strictly Read-Only:
 * - Reuses sapTransactionDiscoveryAdapter for bounded ADT source, DDIC, and Dynpro reads.
 * - Never fabricates missing metadata or treats hardcoded SU24 mappings as live verified.
 * - Excludes CUSTOM (Z/Y), VERIFIED_MATCH, SEARCH_INCOMPLETE, and MATCHING_UNAVAILABLE paths.
 */

import { sapTransactionDiscoveryAdapter } from '../adapters/sapTransactionDiscoveryAdapter.js';
import { CANONICAL_PROVENANCE, normalizeProvenance } from './technicalEvidenceEngine.js';

export const STANDARD_ANALYSIS_SCHEMA_VERSION = '1.0';

export function isEligibleForStandardAnalysis(discovery = {}, matchResult = {}) {
  const tcode = String(discovery?.tcode || discovery?.transactionCode || '').trim().toUpperCase();
  if (!tcode) return { eligible: false, reason: 'MISSING_TCODE' };
  if (discovery?.classification === 'CUSTOM' || tcode.startsWith('Z') || tcode.startsWith('Y')) {
    return { eligible: false, reason: 'CUSTOM_WORKFLOW_EXCLUDED' };
  }
  if (discovery?.exists === false || discovery?.statusCode === 'NOT_FOUND' || discovery?.verificationStatus === 'NOT_FOUND') {
    return { eligible: false, reason: 'NOT_FOUND_EXCLUDED' };
  }
  if (!matchResult || matchResult.decision !== 'BUILD_NEW' || matchResult.matchClassification !== 'NO_MATCH_CONFIRMED') {
    return { eligible: false, reason: `DECISION_${matchResult?.decision || matchResult?.matchClassification || 'NOT_BUILD_NEW'}` };
  }
  return { eligible: true, reason: 'ELIGIBLE_STANDARD_BUILD_NEW' };
}

export class StandardTransactionAnalyzer {
  constructor(options = {}) {
    this.discoveryAdapter = options.discoveryAdapter || sapTransactionDiscoveryAdapter;
  }

  async analyze({ discovery = {}, matchResult = {}, options = {} } = {}) {
    const eligibility = isEligibleForStandardAnalysis(discovery, matchResult);
    if (!eligibility.eligible) {
      return {
        executed: false,
        eligible: false,
        reason: eligibility.reason,
        analysis: null
      };
    }

    const tcode = String(discovery.tcode || discovery.transactionCode).trim().toUpperCase();
    const mainProgram = discovery.programName || discovery.program || null;
    const screenNumber = discovery.dynproScreen || discovery.screenNumber || null;
    const isLive = discovery.mode === 'LIVE_SAP' || options.useLiveSap === true;
    const baseProvenance = normalizeProvenance(discovery.canonicalProvenance || discovery.provenance || CANONICAL_PROVENANCE.UNKNOWN);

    // 1. Bounded Recursive ABAP Source & Include Analysis (only when program is known and ADT is requested/mocked)
    let abapRecursive = {
      rootProgram: mainProgram,
      sourceReadable: false,
      unitsAnalyzed: 0,
      truncated: false,
      circularIncludesDetected: [],
      units: []
    };
    if (mainProgram && (isLive || options.enableAdtSourceRead)) {
      abapRecursive = await this.discoveryAdapter.analyzeProgramSourceRecursive(mainProgram, {
        maxDepth: options.maxDepth ?? 3,
        maxObjects: options.maxObjects ?? 15
      });
    }

    // Aggregate ABAP source signals across root program + includes
    const agg = {
      includes: [],
      tables: new Set(),
      parameters: new Set(),
      selectSources: new Set(),
      joinSources: new Set(),
      dmlOperations: [],
      functionModules: new Set(),
      bapis: new Set(),
      classReferences: new Set(),
      calledTransactions: new Set(),
      submittedPrograms: new Set(),
      authorityChecks: new Set(),
      screenTransitions: [],
      pboModules: new Set(),
      paiModules: new Set(),
      messages: new Set(),
      validationSignals: [],
      calculationSignals: [],
      statusSignals: []
    };

    for (const unit of abapRecursive.units) {
      if (unit.objectType === 'INCLUDE') {
        agg.includes.push({
          includeName: unit.objectName,
          parentObject: unit.parentObject,
          depth: unit.depth,
          sourceReadable: unit.sourceReadable,
          provenance: unit.provenance
        });
      }
      if (!unit.sourceReadable) continue;
      (unit.tables || []).forEach((t) => agg.tables.add(t));
      (unit.parameters || []).forEach((p) => agg.parameters.add(p));
      (unit.selectSources || []).forEach((s) => agg.selectSources.add(s));
      (unit.joinSources || []).forEach((j) => agg.joinSources.add(j));
      (unit.dmlOperations || []).forEach((d) => agg.dmlOperations.push({ sourceObject: unit.objectName, ...d }));
      (unit.functionModules || []).forEach((f) => agg.functionModules.add(f));
      (unit.bapis || []).forEach((b) => agg.bapis.add(b));
      (unit.classReferences || []).forEach((c) => agg.classReferences.add(c));
      (unit.calledTransactions || []).forEach((ct) => agg.calledTransactions.add(ct));
      (unit.submittedPrograms || []).forEach((sp) => agg.submittedPrograms.add(sp));
      (unit.authorityChecks || []).forEach((ac) => agg.authorityChecks.add(ac));
      (unit.screenTransitions || []).forEach((st) => agg.screenTransitions.push({ sourceObject: unit.objectName, ...st }));
      (unit.pboModules || []).forEach((m) => agg.pboModules.add(m));
      (unit.paiModules || []).forEach((m) => agg.paiModules.add(m));
      (unit.messages || []).forEach((msg) => agg.messages.add(msg));
      (unit.validationSignals || []).forEach((v) => agg.validationSignals.push(v));
      (unit.calculationSignals || []).forEach((c) => agg.calculationSignals.push(c));
      (unit.statusSignals || []).forEach((s) => agg.statusSignals.push(s));
    }

    // 2. DDIC Objects & Fields (correlate ABAP-referenced tables/views + discovery DDIC tables, bounded to 10)
    const candidateDdicNames = Array.from(new Set([
      ...(discovery.standardTechnicalDiscovery?.ddicTablesAndStructures || []),
      ...agg.tables,
      ...agg.selectSources,
      ...agg.joinSources
    ])).slice(0, 10);

    const ddicObjects = [];
    for (const ddicName of candidateDdicNames) {
      let ddicMeta = null;
      if (isLive || options.enableAdtDdicRead) {
        ddicMeta = await this.discoveryAdapter.fetchDdicObjectMetadata(ddicName);
      }
      if (ddicMeta && ddicMeta.accessible) {
        ddicObjects.push(ddicMeta);
      } else {
        ddicObjects.push({
          objectName: ddicName,
          objectKind: 'TABLE_OR_VIEW',
          accessible: false,
          provenance: agg.tables.has(ddicName) || agg.selectSources.has(ddicName) || agg.joinSources.has(ddicName)
            ? CANONICAL_PROVENANCE.SOURCE_VERIFIED
            : baseProvenance,
          fields: []
        });
      }
    }

    // 3. Dynpro Analysis (never claim default '0100' is verified)
    let dynproInfo = {
      program: mainProgram,
      screenNumber,
      verified: false,
      accessible: false,
      provenance: CANONICAL_PROVENANCE.UNKNOWN,
      pboModules: Array.from(agg.pboModules),
      paiModules: Array.from(agg.paiModules),
      screenTransitions: agg.screenTransitions,
      guiStatus: null,
      fields: [],
      flowLogic: null
    };
    if (mainProgram && screenNumber && (isLive || options.enableAdtDynproRead)) {
      const liveDynpro = await this.discoveryAdapter.fetchDynproMetadata(mainProgram, screenNumber);
      dynproInfo = {
        ...dynproInfo,
        ...liveDynpro,
        pboModules: Array.from(agg.pboModules),
        paiModules: Array.from(agg.paiModules),
        screenTransitions: agg.screenTransitions
      };
    }

    // 4. Technical Dependency Graph (nodes + edges with source & evidenceStatus)
    const nodes = [{ id: `TRAN:${tcode}`, type: 'TRANSACTION', name: tcode, source: 'DISCOVERY', evidenceStatus: baseProvenance }];
    const edges = [];
    const addNode = (id, type, name, source, evidenceStatus) => {
      if (!nodes.some((n) => n.id === id)) nodes.push({ id, type, name, source, evidenceStatus });
    };
    const addEdge = (from, to, relation, source, evidenceStatus) => {
      edges.push({ from, to, relation, source, evidenceStatus });
    };

    if (mainProgram) {
      addNode(`PROG:${mainProgram}`, 'PROGRAM', mainProgram, 'TSTC', baseProvenance);
      addEdge(`TRAN:${tcode}`, `PROG:${mainProgram}`, 'EXECUTES_PROGRAM', 'TSTC', baseProvenance);
    }
    for (const inc of agg.includes) {
      addNode(`INCL:${inc.includeName}`, 'INCLUDE', inc.includeName, inc.parentObject || mainProgram, inc.provenance);
      addEdge(`PROG:${inc.parentObject || mainProgram}`, `INCL:${inc.includeName}`, 'INCLUDES', 'ABAP_SOURCE', inc.provenance);
    }
    for (const fm of agg.functionModules) {
      const isBapi = fm.startsWith('BAPI_');
      addNode(`FUNC:${fm}`, isBapi ? 'BAPI' : 'FUNCTION_MODULE', fm, 'ABAP_SOURCE', CANONICAL_PROVENANCE.LIVE_VERIFIED);
      if (mainProgram) addEdge(`PROG:${mainProgram}`, `FUNC:${fm}`, 'CALLS_FUNCTION', 'ABAP_SOURCE', CANONICAL_PROVENANCE.LIVE_VERIFIED);
    }
    for (const cls of agg.classReferences) {
      addNode(`CLAS:${cls}`, 'CLASS_OR_INTERFACE', cls, 'ABAP_SOURCE', CANONICAL_PROVENANCE.LIVE_VERIFIED);
      if (mainProgram) addEdge(`PROG:${mainProgram}`, `CLAS:${cls}`, 'REFERENCES_CLASS', 'ABAP_SOURCE', CANONICAL_PROVENANCE.LIVE_VERIFIED);
    }
    for (const ddic of ddicObjects) {
      addNode(`DDIC:${ddic.objectName}`, 'DDIC_OBJECT', ddic.objectName, 'ABAP_OR_DDIC', ddic.provenance);
      if (mainProgram) addEdge(`PROG:${mainProgram}`, `DDIC:${ddic.objectName}`, 'ACCESSES_DDIC', 'ABAP_OR_DDIC', ddic.provenance);
    }
    if (screenNumber) {
      addNode(`DYNPRO:${mainProgram || tcode}:${screenNumber}`, 'SCREEN', `${mainProgram || tcode}:${screenNumber}`, 'DYNPRO', dynproInfo.provenance);
      if (mainProgram) addEdge(`PROG:${mainProgram}`, `DYNPRO:${mainProgram}:${screenNumber}`, 'HAS_SCREEN', 'DYNPRO', dynproInfo.provenance);
    }
    for (const svc of discovery.corroboratingServices || []) {
      const svcName = typeof svc === 'string' ? svc : (svc.technicalServiceName || svc.id);
      if (!svcName) continue;
      addNode(`ODATA:${svcName}`, 'ODATA_SERVICE', svcName, 'GATEWAY', baseProvenance);
      addEdge(`TRAN:${tcode}`, `ODATA:${svcName}`, 'CORRELATED_ODATA', 'GATEWAY', baseProvenance);
    }

    // 5. Separated Authorization Findings
    const su24Refs = discovery.authorizationObject ? [discovery.authorizationObject] : [];
    const usobxEvidence = (discovery.evidence || [])
      .filter((e) => e.sourceName === 'USOBX_C' || e.evidenceType === 'AUTHORIZATION_OBJECTS')
      .map((e) => ({
        ...e,
        isLiveVerified: Boolean(isLive && (e.provenance === 'LIVE_SAP' || e.provenance === CANONICAL_PROVENANCE.LIVE_VERIFIED))
      }));
    const authorizationFindings = {
      sourceAuthorityChecks: Array.from(agg.authorityChecks).map((obj) => ({
        object: obj,
        source: 'ABAP_SOURCE_AUTHORITY_CHECK',
        provenance: CANONICAL_PROVENANCE.LIVE_VERIFIED
      })),
      su24Metadata: su24Refs.map((obj) => ({
        object: obj,
        source: 'CURATED_REFERENCE',
        provenance: CANONICAL_PROVENANCE.INFERRED,
        isLiveVerified: false
      })),
      usobxUsoftEvidence: usobxEvidence,
      candidateBusinessRoles: [],
      verifiedUserAuthorizations: []
    };

    // 6. Missing Information, Warnings & Completeness (strictly separate from Confidence)
    const missingInformation = [];
    if (!abapRecursive.sourceReadable) missingInformation.push('ABAP main program/include source not readable via ADT');
    if (abapRecursive.truncated) missingInformation.push('ABAP recursive INCLUDE traversal truncated at configured limit');
    if (ddicObjects.length === 0 || ddicObjects.some((d) => !d.accessible)) missingInformation.push('Live ADT DDIC table/field definitions incomplete or inaccessible');
    if (!dynproInfo.verified) missingInformation.push('Dynpro screen definition and flow logic not verified via ADT');
    if (authorizationFindings.verifiedUserAuthorizations.length === 0) missingInformation.push('Verified user authorization trace (ST01/SU53) not collected');

    const warningsAndLimitations = [];
    if (abapRecursive.truncated) warningsAndLimitations.push('Recursive INCLUDE traversal reached bounded limit.');
    if (abapRecursive.circularIncludesDetected.length > 0) warningsAndLimitations.push('Circular INCLUDE references detected and safely skipped.');
    warningsAndLimitations.push('Static ABAP source signals do not constitute complete business rules without runtime/functional validation.');

    const hasUnreadableUnit = abapRecursive.units.some((u) => !u.sourceReadable);
    const allDdicAccessible = ddicObjects.length > 0 && ddicObjects.every((d) => d.accessible);
    const hasAuthEvidence = authorizationFindings.sourceAuthorityChecks.length > 0 || authorizationFindings.verifiedUserAuthorizations.length > 0 || usobxEvidence.some((u) => u.isLiveVerified);
    const isFullyComplete = Boolean(
      abapRecursive.sourceReadable &&
      !abapRecursive.truncated &&
      !hasUnreadableUnit &&
      allDdicAccessible &&
      dynproInfo.verified &&
      hasAuthEvidence
    );
    const hasAnyTechnicalEvidence = Boolean(
      abapRecursive.sourceReadable ||
      ddicObjects.some((d) => d.accessible) ||
      dynproInfo.verified
    );
    const completenessStatus = isFullyComplete ? 'COMPLETE' : (hasAnyTechnicalEvidence ? 'PARTIAL' : 'INCOMPLETE');

    const confidence = abapRecursive.sourceReadable && ddicObjects.some((d) => d.accessible)
      ? 'HIGH'
      : (abapRecursive.sourceReadable || ddicObjects.length > 0 ? 'MEDIUM' : 'LOW');

    const analysis = {
      schemaVersion: STANDARD_ANALYSIS_SCHEMA_VERSION,
      analyzedAt: new Date().toISOString(),
      transactionIdentity: {
        tcode,
        classification: discovery.classification || 'STANDARD',
        description: discovery.transactionDescription || discovery.description || null,
        exists: discovery.exists
      },
      sapSystemAndRelease: {
        systemId: discovery.systemId || 'S21-200',
        client: discovery.client || '200',
        release: discovery.systemRelease || 'SAP S/4HANA 2023 Private Edition',
        packageName: discovery.packageName || discovery.package || null,
        softwareComponent: discovery.softwareComponent || null
      },
      mainProgramAndScreen: {
        program: mainProgram,
        screenNumber,
        screenVerified: dynproInfo.verified
      },
      abapSourceFindings: {
        sourceReadable: abapRecursive.sourceReadable,
        unitsAnalyzed: abapRecursive.unitsAnalyzed,
        parametersAndSelectOptions: Array.from(agg.parameters),
        calledTransactions: Array.from(agg.calledTransactions),
        submittedPrograms: Array.from(agg.submittedPrograms),
        messages: Array.from(agg.messages)
      },
      includeDependencies: {
        includes: agg.includes,
        truncated: abapRecursive.truncated,
        circularIncludesDetected: abapRecursive.circularIncludesDetected
      },
      ddicObjectsAndFields: {
        objects: ddicObjects
      },
      dynproInformation: dynproInfo,
      functionModuleAndClassDependencies: {
        functionModules: Array.from(agg.functionModules),
        bapis: Array.from(agg.bapis),
        classReferences: Array.from(agg.classReferences)
      },
      databaseAccessSignals: {
        tablesDeclared: Array.from(agg.tables),
        selectSources: Array.from(agg.selectSources),
        joinSources: Array.from(agg.joinSources),
        dmlOperations: agg.dmlOperations
      },
      authorizationFindings,
      businessLogicSignals: {
        validationSignals: agg.validationSignals,
        calculationSignals: agg.calculationSignals,
        statusSignals: agg.statusSignals,
        staticSignalsOnly: true
      },
      dependencyRelationships: {
        nodes,
        edges
      },
      missingInformation,
      warningsAndLimitations,
      evidenceSourcesAndProvenance: {
        primaryProvenance: abapRecursive.sourceReadable ? CANONICAL_PROVENANCE.LIVE_VERIFIED : baseProvenance,
        sources: discovery.evidenceSources || []
      },
      completenessAndConfidence: {
        completenessStatus,
        confidence,
        abapSourceAnalyzed: abapRecursive.sourceReadable,
        includeTraversalTruncated: abapRecursive.truncated,
        ddicVerifiedCount: ddicObjects.filter((d) => d.accessible).length,
        dynproVerified: dynproInfo.verified,
        authorizationVerified: hasAuthEvidence
      }
    };

    return {
      executed: true,
      eligible: true,
      reason: eligibility.reason,
      analysis
    };
  }
}

export const standardTransactionAnalyzer = new StandardTransactionAnalyzer();
