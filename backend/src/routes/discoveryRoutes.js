import { mockSapAdapter } from '../adapters/mockSapAdapter.js';
import { sanitizeErrorMessage } from '../adapters/btpDestinationAdapter.js';
import { defaultTransactionDiscoveryService } from '../services/transactionDiscoveryService.js';
import { STANDARD_TRANSACTION_CATALOG, synthesizeTransactionTitle, normalizeCustomTransactionNaming } from '../services/standardTransactionKnowledge.js';
import { defaultUsagePrioritizationEngine } from '../engine/usagePrioritizationEngine.js';
import { defaultPfcgRoleMappingEngine } from '../engine/pfcgRoleMappingEngine.js';
import { readJsonBody } from '../api/index.js';
import { defaultGenerationProjectStore } from '../generation/projects/generationProjectStore.js';
import { defaultTransactionIntelligenceEngine, FOUR_CASE_CLASSIFICATIONS } from '../services/transactionIntelligenceEngine.js';
import { standardTransactionAnalyzer } from '../engine/standardTransactionAnalyzer.js';

async function findExistingGeneratedApps(projectStore, tcode, userContext) {
  if (!projectStore || typeof projectStore.listProjects !== 'function' || !tcode) return [];
  try {
    const cleanTcode = String(tcode).trim().toUpperCase();
    const res = await projectStore.listProjects({}, userContext);
    const items = Array.isArray(res) ? res : (res?.items || res?.projects || []);
    return items
      .filter((p) => String(p.sourceTransactionCode || '').trim().toUpperCase() === cleanTcode)
      .map((p) => {
        const artifacts = Object.values(p.artifactRegistry?.artifacts || {});
        const rootEnt = p.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || p.dataModelSpec?.entities?.[0];
        const prefix = (rootEnt?.name || cleanTcode || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '').toUpperCase();
        const hasFiori = artifacts.some((a) => String(a.filePath || '').startsWith('webapp/'));
        const hasAbap = artifacts.some((a) => String(a.filePath || '').endsWith('.abap') || String(a.filePath || '').endsWith('.cds') || String(a.filePath || '').endsWith('.bdef'));
        const resolvedStatus = p.lifecycleStatus || p.status || 'DRAFT';
        const resolvedPhase = p.lifecyclePhase || (resolvedStatus === 'EXPORTED' ? 'EXPORTED (8/8)' : resolvedStatus);
        return {
          projectId: p.projectId,
          projectName: p.projectName,
          sourceTransactionCode: p.sourceTransactionCode,
          status: resolvedStatus,
          lifecyclePhase: resolvedPhase,
          odataService: `ZUI_${prefix}`,
          artifactCount: artifacts.length,
          hasFiori,
          hasAbap,
          updatedAt: p.updatedAt || p.createdAt
        };
      });
  } catch {
    return [];
  }
}

/**
 * SAP Transaction Discovery, T-Code Search & Fiori Matching Routes
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} url
 * @param {object} context
 * @returns {Promise<boolean>} True if handled, false otherwise
 */
export async function handleDiscoveryRoutes(req, res, url, context = {}) {
  const {
    checkAdminAuth,
    transactionAdapter,
    discoveryEngine,
    discoveryService = defaultTransactionDiscoveryService,
    matchingEngineInstance,
    catalogueAdapter: officialCatalogueAdapter,
    mcpDiscoveryOrchestrator,
    generationProjectStore = defaultGenerationProjectStore,
    defaultTenantId = 'DEFAULT-TENANT-S21'
  } = context;

  let requestCounter = context.requestCounter || 1;

  // S4 Discovery Engine Executions & Technical Objects API

  // A. Trigger Discovery Execution (POST /api/v1/discovery/executions)
  if (req.method === 'POST' && url.pathname === '/api/v1/discovery/executions') {
    let payload = {};
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      const status = err.statusCode || (err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: err.code || 'BAD_REQUEST', errorMessage: err.message }));
      return true;
    }

    try {
      const tenantId = req.headers['x-tenant-id'] || req.user?.tenantId || defaultTenantId;
      const result = await discoveryService.executeDiscovery({
        tenantId,
        systemProfileId: payload.systemProfileId || 'S21-DEFAULT',
        executionScope: payload.executionScope || 'ALL',
        targetPackages: payload.targetPackages || [],
        targetTcodes: payload.targetTcodes || [],
        currentUser: req.user || { id: 'USR-DISC-01', name: 'Discovery Engineer' }
      });

      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Discovery execution failed');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'INTERNAL_ERROR', errorMessage: sanitized }, null, 2));
    }
    return true;
  }

  // B. List Discovery Executions (GET /api/v1/discovery/executions)
  if (req.method === 'GET' && url.pathname === '/api/v1/discovery/executions') {
    const tenantId = req.headers['x-tenant-id'] || req.user?.tenantId || defaultTenantId;
    const systemProfileId = url.searchParams.get('systemProfileId') || null;
    const limit = url.searchParams.get('limit') || 20;
    const offset = url.searchParams.get('offset') || 0;

    try {
      const executions = await discoveryService.listExecutions({
        tenantId,
        systemProfileId,
        limit,
        offset
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, executions }, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Failed to list discovery executions');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'INTERNAL_ERROR', errorMessage: sanitized }, null, 2));
    }
    return true;
  }

  // C. Compare Executions (GET /api/v1/discovery/compare)
  if (req.method === 'GET' && url.pathname === '/api/v1/discovery/compare') {
    const tenantId = req.headers['x-tenant-id'] || req.user?.tenantId || defaultTenantId;
    const execution1 = url.searchParams.get('execution1');
    const execution2 = url.searchParams.get('execution2');

    if (!execution1 || !execution2) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'BAD_REQUEST', errorMessage: 'execution1 and execution2 query parameters are required.' }));
      return true;
    }

    try {
      const comparison = await discoveryService.compareExecutions(execution1, execution2, tenantId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, comparison }, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Execution comparison failed');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'INTERNAL_ERROR', errorMessage: sanitized }, null, 2));
    }
    return true;
  }

  // D. Get Discovery Execution Details (GET /api/v1/discovery/executions/:id)
  if (req.method === 'GET' && url.pathname.startsWith('/api/v1/discovery/executions/')) {
    const id = url.pathname.slice('/api/v1/discovery/executions/'.length);
    const tenantId = req.headers['x-tenant-id'] || req.user?.tenantId || defaultTenantId;

    try {
      const execution = await discoveryService.getExecutionById(id, tenantId);
      if (!execution) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, statusCode: 'NOT_FOUND', errorMessage: `Execution ${id} not found.` }, null, 2));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, execution }, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Failed to retrieve execution');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'INTERNAL_ERROR', errorMessage: sanitized }, null, 2));
    }
    return true;
  }

  // E. List Discovered Transactions (GET /api/v1/discovery/transactions)
  if (req.method === 'GET' && url.pathname === '/api/v1/discovery/transactions') {
    const tenantId = req.headers['x-tenant-id'] || req.user?.tenantId || defaultTenantId;
    const systemProfileId = url.searchParams.get('systemProfileId') || null;
    const tcode = url.searchParams.get('tcode') || '';
    const classification = url.searchParams.get('classification') || '';
    const packageName = url.searchParams.get('packageName') || '';
    const search = url.searchParams.get('search') || '';
    const page = url.searchParams.get('page') || 1;
    const pageSize = url.searchParams.get('pageSize') || url.searchParams.get('limit') || 20;

    try {
      const result = await discoveryService.getDiscoveredTransactions({
        tenantId,
        systemProfileId,
        tcode,
        classification,
        packageName,
        search,
        page,
        pageSize
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...result }, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Failed to list transactions');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'INTERNAL_ERROR', errorMessage: sanitized }, null, 2));
    }
    return true;
  }

  // F. Get Discovered Transaction Details (GET /api/v1/discovery/transactions/:tcode)
  if (req.method === 'GET' && url.pathname.startsWith('/api/v1/discovery/transactions/')) {
    const tcode = decodeURIComponent(url.pathname.slice('/api/v1/discovery/transactions/'.length));
    const tenantId = req.headers['x-tenant-id'] || req.user?.tenantId || defaultTenantId;
    const systemProfileId = url.searchParams.get('systemProfileId') || null;

    try {
      const tx = await discoveryService.getTransactionDetails(tcode, tenantId, systemProfileId);
      if (!tx) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, statusCode: 'NOT_FOUND', errorMessage: `Transaction ${tcode} not found.` }, null, 2));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, transaction: tx }, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Failed to retrieve transaction');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'INTERNAL_ERROR', errorMessage: sanitized }, null, 2));
    }
    return true;
  }

  // 1. Live SAP Transaction Discovery (GET /api/v1/transaction-discovery/:tcode)
  if (req.method === 'GET' && url.pathname.startsWith('/api/v1/transaction-discovery/')) {
    if (!checkAdminAuth()) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          statusCode: 'UNAUTHORIZED',
          errorMessage: 'Access denied: Valid administrative secret required.'
        }, null, 2)
      );
      return true;
    }

    const tcode = decodeURIComponent(url.pathname.slice('/api/v1/transaction-discovery/'.length));
    try {
      const result = await transactionAdapter.discoverTransaction(tcode);
      res.writeHead(result.httpStatus || (result.success ? 200 : 404), { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Failed to discover transaction');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'INTERNAL_ERROR', errorMessage: sanitized }, null, 2));
    }
    return true;
  }

  // 2. Evidence-based T-Code Search & Discovery (POST /api/v1/tcode-search)
  if (req.method === 'POST' && url.pathname === '/api/v1/tcode-search') {
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      const status = err.statusCode || (err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: status === 413 ? 'Payload Too Large' : 'Bad Request', message: err.message }));
      return true;
    }

    try {
      const rawTcode = typeof payload.tcode === 'string'
        ? payload.tcode
        : (typeof payload.transactionCode === 'string' ? payload.transactionCode : '');
      const systemId = typeof payload.systemId === 'string' ? payload.systemId.trim() : 'S21-200';
      const client = typeof payload.client === 'string'
        ? payload.client
        : (typeof payload.sapClient === 'string' ? payload.sapClient : (systemId === 'S21-200' ? '200' : '---'));
      const targetRelease = payload.targetRelease || payload.systemRelease || 'SAP S/4HANA 2023 Private Edition';

      if (systemId.length > 50) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Bad Request', message: 'System ID exceeds 50 characters.' }));
        return true;
      }

      if (!rawTcode || !rawTcode.trim()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Bad Request', message: 'Transaction code (tcode) is required as a non-empty string.' }));
        return true;
      }

      const targetSystem = mockSapAdapter.getSystemById(systemId);
      const isLiveMode = payload.useLiveSap === true || (targetSystem?.mode === 'LIVE_SAP' && payload.useLiveSap !== false && payload.mode !== 'MOCK');

      const correlationId = req.headers['x-correlation-id'] || `corr-${Date.now()}-${requestCounter++}`;
      res.setHeader('X-Correlation-ID', correlationId);
      const reqNum = String(requestCounter++).padStart(6, '0');
      const requestId = `SRV-${reqNum}`;
      const timestamp = new Date().toISOString();

      // Delegate directly to canonical transaction discovery engine
      const discoveryResult = await discoveryEngine.discover({
        tcode: rawTcode,
        systemId,
        client,
        useLiveSap: isLiveMode,
        targetSystem
      });

      if (!discoveryResult.success && discoveryResult.statusCode === 'INVALID_TCODE_FORMAT') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'Bad Request',
          statusCode: 'INVALID_TCODE_FORMAT',
          message: discoveryResult.errorMessage || 'Invalid transaction code format.',
          validationErrors: discoveryResult.validationErrors
        }));
        return true;
      }

      let effectiveDiscovery = discoveryResult;
      if (!discoveryResult.success && (discoveryResult.statusCode === 'CONNECTION_ERROR' || discoveryResult.statusCode === 'GATEWAY_ERROR' || discoveryResult.statusCode === 'DESTINATION_NOT_CONFIGURED' || discoveryResult.verificationStatus === 'VERIFICATION_UNAVAILABLE')) {
        // When live SAP S21 is offline or unreachable from local environment,
        // fallback to authoritative S21 DDIC repository snapshot ONLY if the T-Code is verified in snapshot.
        // Never classify an inaccessible transaction as nonexistent or fabricate CUSTOM.
        const fallbackResult = await discoveryEngine.discover({
          tcode: rawTcode,
          systemId: 'S21-200-DEMO',
          client,
          useLiveSap: false
        });
        if (fallbackResult.success && fallbackResult.exists === true) {
          effectiveDiscovery = {
            ...fallbackResult,
            systemId,
            mode: 'OFFLINE_SNAPSHOT',
            liveConnectionState: 'OFFLINE_FALLBACK',
            warnings: [
              ...(fallbackResult.warnings || []),
              `Live SAP host unreachable (${discoveryResult.errorMessage || 'Connection failed'}). Evaluated using offline repository snapshot.`
            ]
          };
        } else {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            error: 'Service Unavailable',
            statusCode: 'VERIFICATION_UNAVAILABLE',
            overallStatus: 'VERIFICATION_UNAVAILABLE',
            tcode: discoveryResult.tcode,
            routing: { workflow: 'SAP_UNAVAILABLE', requiresScreenshot: false, requiresCustomerRequirements: false },
            message: discoveryResult.errorMessage || 'SAP system unavailable; transaction verification could not be completed.'
          }));
          return true;
        }
      }

      if (!effectiveDiscovery.success && (effectiveDiscovery.statusCode === 'NOT_FOUND' || effectiveDiscovery.verificationStatus === 'NOT_FOUND')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: false,
          statusCode: 'NOT_FOUND',
          overallStatus: 'NOT_FOUND',
          requestId,
          tcode: effectiveDiscovery.tcode,
          mode: isLiveMode ? 'LIVE_SAP' : 'MOCK',
          timestamp,
          system: {
            systemId,
            client,
            release: targetRelease,
            mode: isLiveMode ? 'LIVE_SAP' : 'MOCK'
          },
          transaction: {
            tcode: effectiveDiscovery.tcode,
            exists: false,
            classification: 'NOT_FOUND',
            description: `Transaction "${effectiveDiscovery.tcode}" does not exist in target SAP system.`
          },
          discovery: effectiveDiscovery,
          matching: {
            status: 'NOT_FOUND',
            matchClassification: 'NO_MATCH',
            candidates: [],
            totalCandidatesEvaluated: 0,
            bestCandidate: null
          },
          candidates: [],
          bestMatch: null,
          errorMessage: `Transaction code "${effectiveDiscovery.tcode}" does not exist in SAP system ${systemId}.`
        }));
        return true;
      }

      // Canonical catalogue search
      const localSearchResult = await officialCatalogueAdapter.searchApps({
        tcode: effectiveDiscovery.tcode,
        query: effectiveDiscovery.transactionDescription || effectiveDiscovery.description || '',
        limit: 50
      });
      const candidatePool = localSearchResult?.candidates || [];

      // Canonical matching evaluation
      const matchResult = await matchingEngineInstance.match({
        transaction: effectiveDiscovery,
        technicalEvidence: effectiveDiscovery.evidence || [],
        liveGatewayServices: effectiveDiscovery.corroboratingServices || [],
        userRequirement: payload.userRequirement || payload.requirement || null,
        targetRelease,
        candidatePool
      });

      const candidates = matchResult.rankedCandidates || [];
      const rawClassification = matchResult.matchClassification || matchResult.statusCode;
      const status = (rawClassification === 'STRONG_CANDIDATE' || rawClassification === 'VERIFIED_MATCH' || rawClassification === 'MATCH_FOUND' || rawClassification === 'VERIFIED_SUCCESSOR')
        ? 'MATCH_FOUND'
        : (candidates.length === 0 ? 'NO_STANDARD_APP_EXISTS' : (rawClassification || 'NO_VERIFIED_MATCH'));
      const overallStatus = status;

      const isCustomNamespace = /^[ZY]/i.test(String(effectiveDiscovery.tcode || ''));
      const customNaming = isCustomNamespace
        ? normalizeCustomTransactionNaming({
            tcode: effectiveDiscovery.tcode,
            sapDescription: (effectiveDiscovery.description && effectiveDiscovery.description !== 'SAP Transaction' && !effectiveDiscovery.description.startsWith('Assessment for '))
              ? effectiveDiscovery.description
              : '',
            programName: effectiveDiscovery.program || effectiveDiscovery.programName || '',
            packageName: effectiveDiscovery.package || effectiveDiscovery.packageName || ''
          })
        : null;

      const legacyTx = {
        tcode: effectiveDiscovery.tcode,
        exists: effectiveDiscovery.exists !== undefined
          ? effectiveDiscovery.exists
          : (effectiveDiscovery.transactionIdentity?.sapExistenceVerification?.status !== 'NOT_FOUND' &&
             effectiveDiscovery.transactionIdentity?.sapExistenceVerification?.status !== 'UNINDEXED'),
        classification: effectiveDiscovery.classification || 'STANDARD',
        description: customNaming
          ? customNaming.businessDisplayTitle
          : ((effectiveDiscovery.description && effectiveDiscovery.description !== 'SAP Transaction' && !effectiveDiscovery.description.startsWith('Assessment for '))
              ? effectiveDiscovery.description
              : (STANDARD_TRANSACTION_CATALOG[effectiveDiscovery.tcode]?.description || synthesizeTransactionTitle(effectiveDiscovery.tcode))),
        ...(customNaming ? { namingMetadata: customNaming } : {}),
        program: (effectiveDiscovery.program && effectiveDiscovery.program !== 'PENDING_VERIFICATION') ? effectiveDiscovery.program : ((effectiveDiscovery.programName && effectiveDiscovery.programName !== 'PENDING_VERIFICATION') ? effectiveDiscovery.programName : (STANDARD_TRANSACTION_CATALOG[effectiveDiscovery.tcode]?.program || null)),
        screenNumber: effectiveDiscovery.screenNumber || '0100',
        packageName: (effectiveDiscovery.package && effectiveDiscovery.package !== 'PENDING_VERIFICATION') ? effectiveDiscovery.package : ((effectiveDiscovery.packageName && effectiveDiscovery.packageName !== 'PENDING_VERIFICATION') ? effectiveDiscovery.packageName : (STANDARD_TRANSACTION_CATALOG[effectiveDiscovery.tcode]?.packageName || null)),
        originalSystem: effectiveDiscovery.classification === 'CUSTOM' ? (systemId.split('-')[0] || 'S21') : 'SAP',
        softwareComponent: effectiveDiscovery.softwareComponent || null,
        metadataStatus: effectiveDiscovery.exists === false ? 'NOT_AVAILABLE' : (effectiveDiscovery.missingEvidence?.length > 0 ? 'INCOMPLETE' : 'COMPLETE'),
        evidence: effectiveDiscovery.evidence ? effectiveDiscovery.evidence.map(e => typeof e === 'string' ? e : `[${e.sourceName || e.evidenceType}] ${e.sourceRecordId || ''}: ${e.confidence || ''}`) : [],
        classificationDetails: effectiveDiscovery.classificationDetails
      };

      const legacyMatching = {
        status,
        candidates: candidates.map(c => ({
          appId: c.appId,
          appName: c.appName || c.appTitle,
          appType: c.appType || 'Transactional',
          uiTechnology: c.uiTechnology || 'SAP Fiori elements',
          productVersion: c.targetRelease || targetRelease,
          matchType: c.relationshipType || 'DIRECT_SUCCESSOR',
          matchStatus: c.matchStatus || 'CANDIDATE',
          confidence: c.confidence || 'HIGH',
          verifiedODataServices: c.verifiedODataServices || c.primaryODataServices || [],
          documentationUrl: c.documentationUrl || `https://fioriappslibrary.hana.ondemand.com/sap/fix/externalViewer/#/detail/Apps('${c.appId}')`,
          matchEvidence: c.rationale || [],
          catalogueStatus: 'OFFICIAL_CATALOGUE_VERIFIED',
          releaseCompatibility: c.releaseCompatibility?.isCompatible ? 'COMPATIBLE' : 'PENDING_EVALUATION',
          rationale: Array.isArray(c.rationale) ? c.rationale.join('; ') : c.rationale,
          fitScore: c.overallScore || c.fitScore
        }))
      };

      const legacySystem = {
        systemId,
        systemName: targetSystem?.systemName || (systemId === 'S21-200' ? 'S21 SAP S/4HANA 2023 Private Edition' : 'SAP Landscape'),
        client,
        release: targetSystem?.release || targetRelease,
        mode: isLiveMode ? 'LIVE_SAP' : 'MOCK',
        softwareComponents: targetSystem?.softwareComponents || ['S4CORE 108']
      };

      const legacyDiagnostics = {
        provenance: discoveryResult.provenance ? [discoveryResult.provenance] : [isLiveMode ? `Live SAP Gateway (system ${systemId})` : 'Mock DDIC repository fixtures'],
        classificationEvidence: legacyTx.evidence,
        matchingRuleApplied: `Canonical fioriMatchingEngine v2 rule: ${status}`,
        warnings: discoveryResult.warnings || [],
        releaseCompatibilityEvaluated: {
          systemRelease: legacySystem.release,
          evaluatedCandidates: candidates.length,
          compatibleCount: candidates.length,
          incompatibleCount: 0
        },
        excludedCandidates: [],
        decisionExplanation: matchResult.readinessReason || `Evaluated ${candidates.length} standard Fiori candidates for ${discoveryResult.tcode}.`
      };

      const existingGeneratedApps = await findExistingGeneratedApps(generationProjectStore, discoveryResult.tcode, req.user);

      const response = {
        success: true,
        requestId,
        correlationId,
        mode: isLiveMode ? 'LIVE_SAP' : 'MOCK',
        timestamp,
        system: legacySystem,
        transaction: legacyTx,
        matching: legacyMatching,
        overallStatus,
        diagnostics: legacyDiagnostics,
        discovery: discoveryResult,
        candidates,
        bestMatch: matchResult.bestCandidate,
        candidateComparison: matchResult.candidateComparison,
        assessmentHandoff: matchResult.assessmentHandoff,
        recommendationReadiness: matchResult.recommendationReadiness,
        existingGeneratedApps
      };

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(response, null, 2));
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Internal Server Error');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal Server Error', message: sanitized }));
    }
    return true;
  }

  // 3. POST /api/v1/discovery/transaction
  if (req.method === 'POST' && url.pathname === '/api/v1/discovery/transaction') {
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      const status = err.statusCode || (err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          statusCode: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
          errorMessage: status === 413 ? 'Payload exceeds maximum limit of 100KB' : 'Request body must be valid JSON'
        })
      );
      return true;
    }

    const tcode = payload.tcode || payload.transactionCode;
    if (!tcode || typeof tcode !== 'string' || !tcode.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          statusCode: 'INVALID_INPUT',
          errorMessage: 'Transaction code (tcode) is required as a non-empty string'
        })
      );
      return true;
    }

    const requestId = `req-${Date.now()}-${requestCounter++}`;

    try {
      const discoveryResult = await discoveryEngine.discover({
        tcode,
        systemId: payload.systemId,
        client: payload.client || payload.sapClient,
        useLiveSap: Boolean(payload.useLiveSap),
        targetSystem: payload.targetSystem,
        sapClient: payload.sapClient || payload.client
      });

      const httpStatus = discoveryResult.success ? 200 : (discoveryResult.statusCode === 'INVALID_TCODE_FORMAT' ? 400 : 200);

      res.writeHead(httpStatus, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          {
            success: discoveryResult.success,
            requestId,
            discovery: discoveryResult,
            ...discoveryResult
          },
          null,
          2
        )
      );
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Discovery processing error');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          requestId,
          statusCode: 'INTERNAL_ERROR',
          errorMessage: sanitized
        })
      );
    }
    return true;
  }

  // 4. POST /api/v1/matching/fiori-apps
  if (req.method === 'POST' && url.pathname === '/api/v1/matching/fiori-apps') {
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      const status = err.statusCode || (err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          statusCode: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
          errorMessage: status === 413 ? 'Payload exceeds maximum limit of 100KB' : 'Request body must be valid JSON'
        })
      );
      return true;
    }

    const txObj = payload.transaction || payload.discovery || (payload.tcode ? { transactionCode: payload.tcode } : null);
    if (!txObj || (!txObj.transactionCode && !txObj.tcode)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          statusCode: 'INVALID_INPUT',
          errorMessage: 'Transaction information (transaction, discovery, or tcode) is required for matching'
        })
      );
      return true;
    }

    const requestId = `req-${Date.now()}-${requestCounter++}`;

    try {
      const matchResult = await matchingEngineInstance.match({
        transaction: txObj,
        technicalEvidence: payload.technicalEvidence || payload.evidence || (payload.discovery?.evidence || []),
        liveGatewayServices: payload.liveGatewayServices || payload.liveServices || (payload.discovery?.corroboratingServices || []),
        userRequirement: payload.userRequirement || payload.requirement || null,
        targetRelease: payload.targetRelease || payload.systemRelease || 'SAP S/4HANA 2023 Private Edition'
      });

      const httpStatus = matchResult.success !== false ? 200 : 400;

      res.writeHead(httpStatus, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          {
            success: matchResult.success !== false,
            requestId,
            matching: matchResult,
            ...matchResult
          },
          null,
          2
        )
      );
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Matching processing error');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          requestId,
          statusCode: 'INTERNAL_ERROR',
          errorMessage: sanitized
        })
      );
    }
    return true;
  }

  // 5. POST /api/v1/discovery/match & /api/v1/discovery/mcp-assisted
  if (req.method === 'POST' && (url.pathname === '/api/v1/discovery/match' || url.pathname === '/api/v1/discovery/mcp-assisted')) {
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      const status = err.statusCode || (err.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          statusCode: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
          errorMessage: status === 413 ? 'Payload exceeds maximum limit of 100KB' : 'Request body must be valid JSON'
        })
      );
      return true;
    }

    const tcode = payload.tcode || payload.transactionCode;
    if (!tcode || typeof tcode !== 'string' || !tcode.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          statusCode: 'INVALID_INPUT',
          errorMessage: 'Transaction code (tcode) is required as a non-empty string'
        })
      );
      return true;
    }

    const requestId = `req-${Date.now()}-${requestCounter++}`;
    const isDedicatedMcpRoute = url.pathname === '/api/v1/discovery/mcp-assisted';
    const mcpEnabledByRequest = isDedicatedMcpRoute
      ? (payload.mcpOptions?.enabled !== false)
      : (payload.mcpOptions?.enabled === true || payload.useMcp === true);

    try {
      const discoveryResult = await discoveryEngine.discover({
        tcode,
        systemId: payload.systemId,
        client: payload.client || payload.sapClient,
        useLiveSap: Boolean(payload.useLiveSap),
        targetSystem: payload.targetSystem,
        sapClient: payload.sapClient || payload.client
      });

      if (!discoveryResult.success && discoveryResult.statusCode === 'INVALID_TCODE_FORMAT') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            requestId,
            statusCode: discoveryResult.statusCode,
            errorMessage: discoveryResult.errorMessage,
            validationErrors: discoveryResult.validationErrors
          })
        );
        return true;
      }

      if (!discoveryResult.success && (discoveryResult.statusCode === 'CONNECTION_ERROR' || discoveryResult.statusCode === 'GATEWAY_ERROR' || discoveryResult.statusCode === 'DESTINATION_NOT_CONFIGURED' || discoveryResult.verificationStatus === 'VERIFICATION_UNAVAILABLE')) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify(
            {
              success: false,
              requestId,
              statusCode: 'VERIFICATION_UNAVAILABLE',
              tcode: discoveryResult.tcode || tcode,
              discovery: discoveryResult,
              routing: {
                workflow: 'SAP_UNAVAILABLE',
                requiresScreenshot: false,
                requiresCustomerRequirements: false
              },
              matching: {
                success: false,
                statusCode: 'MATCHING_UNAVAILABLE',
                matchClassification: 'MATCHING_UNAVAILABLE',
                recommendationReadiness: 'INSUFFICIENT_EVIDENCE',
                totalCandidatesEvaluated: 0,
                bestCandidate: null,
                rankedCandidates: [],
                candidateComparison: []
              },
              recommendationReadiness: 'INSUFFICIENT_EVIDENCE',
              readinessReason: `SAP system unavailable; cannot verify "${discoveryResult.tcode || tcode}".`,
              candidates: [],
              bestMatch: null,
              errorMessage: discoveryResult.errorMessage || 'SAP connection unavailable. Never classifying inaccessible transaction as nonexistent.'
            },
            null,
            2
          )
        );
        return true;
      }

      if (!discoveryResult.success && (discoveryResult.statusCode === 'NOT_FOUND' || discoveryResult.verificationStatus === 'NOT_FOUND')) {
        const intelligence = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
          tcode: discoveryResult.tcode || tcode,
          discoveryResult: { ...discoveryResult, exists: false, verificationStatus: 'NOT_FOUND' },
          candidates: [],
          customIntake: payload.customIntake || null
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify(
            {
              success: false,
              requestId,
              statusCode: 'NOT_FOUND',
              tcode: discoveryResult.tcode || tcode,
              discovery: discoveryResult,
              intelligence,
              matching: {
                success: true,
                statusCode: 'NOT_FOUND',
                matchClassification: 'NO_MATCH',
                recommendationReadiness: 'NO_SUITABLE_STANDARD_CANDIDATE',
                totalCandidatesEvaluated: 0,
                bestCandidate: null,
                rankedCandidates: [],
                candidateComparison: []
              },
              recommendationReadiness: 'NO_SUITABLE_STANDARD_CANDIDATE',
              readinessReason: `Transaction "${discoveryResult.tcode || tcode}" does not exist in target SAP system.`,
              candidates: [],
              bestMatch: null,
              errorMessage: `Transaction code "${discoveryResult.tcode || tcode}" does not exist in SAP system.`
            },
            null,
            2
          )
        );
        return true;
      }

      // Local Canonical Catalogue Search for Base Candidates
      const localSearchResult = await officialCatalogueAdapter.searchApps({
        tcode: discoveryResult.tcode,
        query: discoveryResult.transactionDescription || discoveryResult.description || '',
        limit: 50
      });
      let candidatePool = localSearchResult?.candidates || [];
      let mcpDiscoveryEnvelope = null;

      // Optional MCP Discovery Orchestration
      if (mcpEnabledByRequest && mcpDiscoveryOrchestrator) {
        try {
          const mcpOrch = await mcpDiscoveryOrchestrator.executeAssistedDiscovery(
            {
              tcode: discoveryResult.tcode,
              transactionDescription: discoveryResult.description,
              userRequirement: payload.userRequirement || payload.requirement || null,
              systemId: payload.systemId,
              client: payload.client || payload.sapClient,
              mode: payload.useLiveSap ? 'LIVE' : 'MOCK',
              targetRelease: payload.targetRelease || payload.systemRelease,
              existingTechnicalEvidence: discoveryResult.evidence || [],
              mcpOptions: payload.mcpOptions || { enabled: true }
            },
            candidatePool
          );

          candidatePool = mcpOrch.mergedCandidates;
          mcpDiscoveryEnvelope = mcpOrch.discoveryResult;

          if (Array.isArray(mcpOrch.mcpEvidence) && mcpOrch.mcpEvidence.length > 0) {
            discoveryResult.evidence = [...(discoveryResult.evidence || []), ...mcpOrch.mcpEvidence];
            discoveryResult.technicalEvidence = discoveryResult.evidence;
          }
        } catch (orchErr) {
          console.warn(`[Fiorify Discovery] Non-blocking MCP orchestration error: ${orchErr.message}`);
        }
      }

      // Fiori Application Matching & Ranking
      const matchResult = await matchingEngineInstance.match({
        transaction: discoveryResult,
        technicalEvidence: discoveryResult.evidence || [],
        liveGatewayServices: discoveryResult.corroboratingServices || [],
        userRequirement: payload.userRequirement || payload.requirement || null,
        targetRelease: payload.targetRelease || payload.systemRelease || discoveryResult.targetSystem?.release || 'SAP S/4HANA 2023 Private Edition',
        candidatePool,
        catalogueUnavailable: localSearchResult?.availabilityState === 'SOURCE_UNAVAILABLE',
        catalogueCompleteness: localSearchResult?.catalogueCompleteness || localSearchResult?.completeness || undefined
      });

      const existingGeneratedApps = await findExistingGeneratedApps(generationProjectStore, discoveryResult.tcode, req.user);

      const intelligence = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
        tcode: discoveryResult.tcode,
        discoveryResult,
        candidates: matchResult.rankedCandidates,
        customIntake: payload.customIntake || null
      });

      let standardTransactionAnalysis = null;
      let standardTransactionAnalysisError = null;
      if (matchResult.decision === 'BUILD_NEW' && matchResult.matchClassification === 'NO_MATCH_CONFIRMED' && !intelligence.isCustomNamespace) {
        try {
          const analysisOutcome = await standardTransactionAnalyzer.analyze({
            discovery: discoveryResult,
            matchResult,
            options: { useLiveSap: Boolean(payload.useLiveSap) }
          });
          if (analysisOutcome.executed) {
            standardTransactionAnalysis = analysisOutcome.analysis;
            if (matchResult.autonomousModernizationPrep) {
              matchResult.autonomousModernizationPrep.standardTransactionAnalysis = standardTransactionAnalysis;
            }
          }
        } catch (analysisErr) {
          standardTransactionAnalysisError = analysisErr?.message || 'Standard transaction analysis failed';
        }
      }

      if (intelligence.classification === FOUR_CASE_CLASSIFICATIONS.NOT_FOUND) {
        const notFoundDiscovery = {
          ...discoveryResult,
          exists: false,
          statusCode: 'NOT_FOUND',
          verificationStatus: 'NOT_FOUND'
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify(
            {
              success: false,
              requestId,
              statusCode: 'NOT_FOUND',
              tcode: discoveryResult.tcode,
              discovery: notFoundDiscovery,
              intelligence,
              matching: {
                success: true,
                statusCode: 'NOT_FOUND',
                matchClassification: 'NO_MATCH',
                recommendationReadiness: 'NO_SUITABLE_STANDARD_CANDIDATE',
                totalCandidatesEvaluated: 0,
                bestCandidate: null,
                rankedCandidates: [],
                candidateComparison: []
              },
              recommendationReadiness: 'NO_SUITABLE_STANDARD_CANDIDATE',
              readinessReason: `Transaction "${discoveryResult.tcode}" has no verified record in SAP TSTC or the standard SAP catalog.`,
              candidates: [],
              bestMatch: null,
              existingGeneratedApps,
              errorMessage: `Transaction code "${discoveryResult.tcode}" does not exist in SAP system.`
            },
            null,
            2
          )
        );
        return true;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          {
            success: true,
            requestId,
            tcode: discoveryResult.tcode,
            routing: discoveryResult.routing || null,
            discovery: discoveryResult,
            intelligence,
            matching: matchResult,
            mcpAssisted: Boolean(mcpDiscoveryEnvelope),
            mcpDiscovery: mcpDiscoveryEnvelope,
            recommendationReadiness: matchResult.recommendationReadiness,
            readinessReason: matchResult.readinessReason,
            assessmentHandoff: matchResult.assessmentHandoff,
            autonomousModernizationPrep: matchResult.autonomousModernizationPrep || null,
            standardTransactionAnalysis,
            ...(standardTransactionAnalysisError ? { standardTransactionAnalysisError } : {}),
            candidateComparison: matchResult.candidateComparison,
            candidates: matchResult.rankedCandidates,
            bestMatch: matchResult.bestCandidate,
            existingGeneratedApps
          },
          null,
          2
        )
      );
    } catch (err) {
      const sanitized = sanitizeErrorMessage(err.message || 'Unified discovery-matching pipeline error');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: false,
          requestId,
          statusCode: 'INTERNAL_ERROR',
          errorMessage: sanitized
        })
      );
    }
    return true;
  }

  // POST /api/v1/discovery/usage-priority (ST03N / STAD workload prioritization)
  if (req.method === 'POST' && url.pathname === '/api/v1/discovery/usage-priority') {
    try {
      const bodyChunks = [];
      let totalSize = 0;
      for await (const chunk of req) {
        totalSize += chunk.length;
        if (totalSize > MAX_BODY_SIZE) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, statusCode: 'PAYLOAD_TOO_LARGE', errorMessage: 'Payload exceeds 100KB limit' }));
          return true;
        }
        bodyChunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(bodyChunks).toString('utf8') || '{}');
      const result = defaultUsagePrioritizationEngine.prioritize(payload.transactions || []);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...result }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'BAD_REQUEST', errorMessage: sanitizeErrorMessage(err.message) }));
    }
    return true;
  }

  // POST /api/v1/matching/pfcg-map (PFCG Role -> Fiori Space/Page/Catalog mapping)
  if (req.method === 'POST' && url.pathname === '/api/v1/matching/pfcg-map') {
    try {
      const bodyChunks = [];
      let totalSize = 0;
      for await (const chunk of req) {
        totalSize += chunk.length;
        if (totalSize > MAX_BODY_SIZE) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, statusCode: 'PAYLOAD_TOO_LARGE', errorMessage: 'Payload exceeds 100KB limit' }));
          return true;
        }
        bodyChunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(bodyChunks).toString('utf8') || '{}');
      const result = await defaultPfcgRoleMappingEngine.mapRoles(payload.roles || [], officialCatalogueAdapter);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...result }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'BAD_REQUEST', errorMessage: sanitizeErrorMessage(err.message) }));
    }
    return true;
  }

  return false;
}
