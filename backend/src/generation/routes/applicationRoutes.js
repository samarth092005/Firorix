/**
 * FioriX — Application specification & design endpoints (Sprints 7–8)
 *
 *   GET  …/application-spec                       current draft, version list, history
 *   POST …/application-spec/generate              build a new DRAFT from current sources
 *   POST …/application-spec/submit                DRAFT → IN_REVIEW (blocked by blocking issues)
 *   POST …/application-spec/approve               { approvedOnBehalfOf, comment }  (separation of duties)
 *   POST …/application-spec/reject                { reason }
 *   GET  …/application-spec/versions/:version
 *   GET  …/application-spec/compare?from=&to=
 *   GET  …/application-design                     design + semantic model state
 *   POST …/application-design/generate            derive design + semantic model from the approved spec
 */

import { PERMISSIONS } from '../../services/authService.js';
import { readJsonBody } from '../../api/index.js';
import { ApplicationSpecService } from '../specification/applicationSpecService.js';
import { defaultEvidenceService } from '../evidence/evidenceService.js';
import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';

const STATUS = Object.freeze({
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  TenantAccessDenied: 403,
  SEPARATION_OF_DUTIES_VIOLATION: 403,
  INVALID_STATE_TRANSITION: 409,
  SPEC_NOT_READY: 409,
  SPEC_NOT_APPROVED: 409,
  DESIGN_NOT_READY: 409,
  SPEC_INTEGRITY_ERROR: 500
});

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body, null, 2));
}

function fail(res, err) {
  const code = STATUS[err.code] || (err.code ? 400 : 500);
  send(res, code, { success: false, statusCode: err.code || 'INTERNAL_ERROR', errorMessage: code === 500 && !err.code ? 'Unexpected error.' : err.message, details: err.details || undefined });
}

export function resolveApplicationServices(context = {}) {
  const projectStore = context.generationProjectStore || defaultGenerationProjectStore;
  const evidenceService = context.evidenceService || defaultEvidenceService;
  const applicationSpecService = context.applicationSpecService || new ApplicationSpecService({ projectStore, evidenceService });
  return { projectStore, evidenceService, applicationSpecService };
}

export async function handleApplicationRoutes(req, res, url, context = {}) {
  const m = url.pathname.match(/^\/api\/v1\/generation\/projects\/([^/]+)\/(application-spec|application-design)(?:\/(.*))?$/);
  if (!m) return false;
  const requirePermission = context.requirePermission || (() => true);
  if (!requirePermission(PERMISSIONS.GENERATION_MANAGE)) return true;
  const projectId = decodeURIComponent(m[1]);
  const area = m[2];
  const sub = m[3] || '';
  const user = context.currentUser || null;
  const services = resolveApplicationServices(context);
  const specs = services.applicationSpecService;

  try {
    if (area === 'application-spec') {
      if (req.method === 'GET' && sub === '') return send(res, 200, await specs.getSpecification(projectId, user)), true;
      if (req.method === 'POST' && sub === 'generate') return send(res, 201, { success: true, specification: await specs.generateDraft(projectId, user) }), true;
      if (req.method === 'POST' && sub === 'submit') return send(res, 200, { success: true, specification: await specs.submitForReview(projectId, user) }), true;
      if (req.method === 'POST' && sub === 'approve') return send(res, 200, { success: true, specification: await specs.approve(projectId, await readJsonBody(req), user) }), true;
      if (req.method === 'POST' && sub === 'reject') return send(res, 200, { success: true, specification: await specs.reject(projectId, await readJsonBody(req), user) }), true;
      const ver = sub.match(/^versions\/(\d+)$/);
      if (req.method === 'GET' && ver) return send(res, 200, { success: true, version: await specs.getVersion(projectId, ver[1], user) }), true;
      if (req.method === 'GET' && sub === 'compare') {
        return send(res, 200, await specs.compareVersions(projectId, url.searchParams.get('from'), url.searchParams.get('to'), user)), true;
      }
    }
    if (area === 'application-design') {
      const designService = context.applicationDesignService || (await import('../design/applicationDesignService.js')).createApplicationDesignService(services);
      if (req.method === 'GET' && sub === '') return send(res, 200, await designService.getDesign(projectId, user)), true;
      if (req.method === 'POST' && sub === 'generate') return send(res, 201, await designService.generate(projectId, user)), true;
    }
    send(res, 405, { success: false, statusCode: 'METHOD_NOT_ALLOWED', errorMessage: `${req.method} is not supported on ${url.pathname}.` });
    return true;
  } catch (err) {
    fail(res, err);
    return true;
  }
}
