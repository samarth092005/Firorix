/**
 * FioriX — Custom Evidence & Requirements Workspace endpoints (Sprint 5)
 *
 *   POST  /api/v1/generation/projects/:projectId/evidence
 *         Raw file body (no multipart). Headers:
 *           X-Evidence-Filename   original file name (URI-encoded allowed)
 *           X-Evidence-Category   optional EVIDENCE_CATEGORIES value
 *           X-Evidence-Description optional, URI-encoded
 *   GET   /api/v1/generation/projects/:projectId/evidence
 *   GET   /api/v1/generation/projects/:projectId/evidence/:evidenceId
 *   GET   /api/v1/generation/projects/:projectId/evidence/:evidenceId/content
 *   PATCH /api/v1/generation/projects/:projectId/evidence/:evidenceId
 *         JSON { category?, description?, reviewStatus?, reason? }
 *   GET   /api/v1/generation/projects/:projectId/workspace/coverage
 *
 * Evidence intelligence (Sprint 6)
 *   GET   …/evidence-intelligence                 findings, conflicts, screen map, correlations
 *   GET   …/evidence/consent                      external-processing consent record
 *   POST  …/evidence/consent                      { decision: GRANT|REVOKE, providers, scopes, statement, grantedOnBehalfOf }
 *   POST  …/evidence/process-all                  process every active evidence item
 *   POST  …/evidence/:evidenceId/process          process one item
 *   PATCH …/evidence/:evidenceId/findings/:fid    { decision: ACCEPT|REJECT|CORRECT|RESET, correctedValue?, reason? }
 *   POST  …/evidence/:evidenceId/findings/:fid/promote   create a DRAFT requirement from a finding
 */

import { PERMISSIONS } from '../../services/authService.js';
import { readJsonBody } from '../../api/index.js';
import { defaultEvidenceService } from '../evidence/evidenceService.js';
import { EvidenceIntelligenceService } from '../evidence/evidenceIntelligenceService.js';
import { defaultRequirementsService } from '../requirements/requirementsService.js';

const STATUS_BY_CODE = Object.freeze({
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  TenantAccessDenied: 403,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  DUPLICATE_EVIDENCE: 409,
  EVIDENCE_LIMIT_REACHED: 409,
  INVALID_STATE_TRANSITION: 409,
  EVIDENCE_WITHDRAWN: 409,
  PROJECT_ARCHIVED: 409,
  EVIDENCE_INTEGRITY_ERROR: 500,
  EVIDENCE_CONTENT_MISSING: 500,
  PROVIDER_FAILED: 502
});

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data, null, 2));
}

function sendError(res, err) {
  const status = STATUS_BY_CODE[err.code] || (err.code ? 400 : 500);
  sendJson(res, status, {
    success: false,
    statusCode: err.code || 'INTERNAL_ERROR',
    errorMessage: status === 500 && !err.code ? 'Unexpected error while processing evidence.' : err.message,
    details: err.details || undefined
  });
}

function decodeHeader(value) {
  if (value === undefined || value === null) return undefined;
  const raw = Array.isArray(value) ? value[0] : String(value);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Reads a raw request body up to maxBytes. Oversized bodies are rejected
 * without buffering them (the remaining stream is drained and discarded).
 */
export function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      const err = new Error(`The file is ${declared} bytes; the maximum per evidence file is ${maxBytes} bytes.`);
      err.code = 'PAYLOAD_TOO_LARGE';
      reject(err);
      return;
    }
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        const err = new Error(`The file exceeds the maximum of ${maxBytes} bytes per evidence file.`);
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

export async function handleEvidenceRoutes(req, res, url, context = {}) {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/v1/generation/projects/')) return false;

  const evidenceService = context.evidenceService || defaultEvidenceService;
  const currentUser = context.currentUser || null;
  const requirePermission = context.requirePermission || (() => true);

  const P = '^\\/api\\/v1\\/generation\\/projects\\/([^/]+)';
  const intelMatch = pathname.match(new RegExp(`${P}\\/evidence-intelligence$`));
  const consentMatch = pathname.match(new RegExp(`${P}\\/evidence\\/consent$`));
  const processAllMatch = pathname.match(new RegExp(`${P}\\/evidence\\/process-all$`));
  const processMatch = pathname.match(new RegExp(`${P}\\/evidence\\/([^/]+)\\/process$`));
  const findingMatch = pathname.match(new RegExp(`${P}\\/evidence\\/([^/]+)\\/findings\\/([^/]+)$`));
  const promoteMatch = pathname.match(new RegExp(`${P}\\/evidence\\/([^/]+)\\/findings\\/([^/]+)\\/promote$`));
  const intelligenceRoute = intelMatch || consentMatch || processAllMatch || processMatch || findingMatch || promoteMatch;

  const listMatch = pathname.match(/^\/api\/v1\/generation\/projects\/([^/]+)\/evidence$/);
  const itemMatch = pathname.match(/^\/api\/v1\/generation\/projects\/([^/]+)\/evidence\/([^/]+)$/);
  const contentMatch = pathname.match(/^\/api\/v1\/generation\/projects\/([^/]+)\/evidence\/([^/]+)\/content$/);
  const coverageMatch = pathname.match(/^\/api\/v1\/generation\/projects\/([^/]+)\/workspace\/coverage$/);

  if (!intelligenceRoute && !listMatch && !itemMatch && !contentMatch && !coverageMatch) return false;
  if (!requirePermission(PERMISSIONS.GENERATION_MANAGE)) return true;

  try {
    if (intelligenceRoute) {
      const intelligence = context.evidenceIntelligenceService || new EvidenceIntelligenceService({ evidenceService });
      const requirementsService = context.requirementsService || defaultRequirementsService;
      const pid = decodeURIComponent(intelligenceRoute[1]);
      if (intelMatch && req.method === 'GET') {
        sendJson(res, 200, await intelligence.getIntelligence(pid, currentUser));
        return true;
      }
      if (consentMatch && req.method === 'GET') {
        sendJson(res, 200, { success: true, consent: await intelligence.getConsent(pid, currentUser), providers: intelligence.providerStatus() });
        return true;
      }
      if (consentMatch && req.method === 'POST') {
        const body = await readJsonBody(req);
        sendJson(res, 200, { success: true, consent: await intelligence.setConsent(pid, body, currentUser) });
        return true;
      }
      if (consentMatch && req.method === 'DELETE') {
        sendJson(res, 200, { success: true, consent: await intelligence.setConsent(pid, { decision: 'REVOKE' }, currentUser) });
        return true;
      }
      if (processAllMatch && req.method === 'POST') {
        sendJson(res, 200, await intelligence.processAll(pid, currentUser));
        return true;
      }
      if (processMatch && req.method === 'POST') {
        const evidence = await intelligence.processEvidence(pid, decodeURIComponent(processMatch[2]), currentUser);
        sendJson(res, 200, { success: true, evidence });
        return true;
      }
      if (promoteMatch && req.method === 'POST') {
        const body = await readJsonBody(req);
        const requirement = await intelligence.promoteFindingToRequirement(
          pid, decodeURIComponent(promoteMatch[2]), decodeURIComponent(promoteMatch[3]), requirementsService, currentUser, { ...(body || {}), requireAccepted: true }
        );
        sendJson(res, requirement?.alreadyPromoted ? 200 : 201, { success: true, requirement, alreadyPromoted: Boolean(requirement?.alreadyPromoted) });
        return true;
      }
      if (findingMatch && req.method === 'PATCH') {
        const body = await readJsonBody(req);
        const finding = await intelligence.reviewFinding(pid, decodeURIComponent(findingMatch[2]), decodeURIComponent(findingMatch[3]), body, currentUser);
        sendJson(res, 200, { success: true, finding });
        return true;
      }
      sendJson(res, 405, { success: false, statusCode: 'METHOD_NOT_ALLOWED', errorMessage: `${req.method} is not supported on ${pathname}.` });
      return true;
    }

    if (listMatch && req.method === 'POST') {
      const projectId = decodeURIComponent(listMatch[1]);
      const buffer = await readRawBody(req, evidenceService.limits.maxFileBytes);
      const item = await evidenceService.uploadEvidence(projectId, {
        buffer,
        filename: decodeHeader(req.headers['x-evidence-filename']),
        category: decodeHeader(req.headers['x-evidence-category']),
        description: decodeHeader(req.headers['x-evidence-description'])
      }, currentUser);
      sendJson(res, 201, { success: true, evidence: item });
      return true;
    }
    if (listMatch && req.method === 'GET') {
      sendJson(res, 200, await evidenceService.listEvidence(decodeURIComponent(listMatch[1]), currentUser));
      return true;
    }
    if (contentMatch && req.method === 'GET') {
      const { buffer, item } = await evidenceService.readEvidenceContent(
        decodeURIComponent(contentMatch[1]),
        decodeURIComponent(contentMatch[2]),
        currentUser
      );
      const asciiName = item.originalFilename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
      res.writeHead(200, {
        'Content-Type': item.mimeType,
        'Content-Length': buffer.length,
        'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(item.originalFilename)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, no-store',
        'X-Evidence-Sha256': item.sha256
      });
      res.end(buffer);
      return true;
    }
    if (itemMatch && req.method === 'GET') {
      const evidence = await evidenceService.getEvidence(decodeURIComponent(itemMatch[1]), decodeURIComponent(itemMatch[2]), currentUser);
      sendJson(res, 200, { success: true, evidence });
      return true;
    }
    if (itemMatch && req.method === 'PATCH') {
      const patch = await readJsonBody(req);
      const evidence = await evidenceService.updateEvidence(decodeURIComponent(itemMatch[1]), decodeURIComponent(itemMatch[2]), patch, currentUser);
      sendJson(res, 200, { success: true, evidence });
      return true;
    }
    if (coverageMatch && req.method === 'GET') {
      sendJson(res, 200, await evidenceService.getWorkspaceCoverage(decodeURIComponent(coverageMatch[1]), currentUser));
      return true;
    }
    sendJson(res, 405, { success: false, statusCode: 'METHOD_NOT_ALLOWED', errorMessage: `${req.method} is not supported on ${pathname}.` });
    return true;
  } catch (err) {
    sendError(res, err);
    return true;
  }
}
