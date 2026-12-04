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
 *
 * Sprints 11–14 (generated application)
 *   POST …/application-build                      design → CDS → CAP backend → SAPUI5 app (+ lockfile, release)
 *   GET  …/application-ui                         UI generation state, validation, file list
 *   POST …/application-ui/generate                SAPUI5 app only (CAP backend must be current)
 *   GET  …/application-releases                   generation releases (fingerprints, change sets)
 *   GET  …/application-releases/compare?from=&to= before/after comparison of two releases
 *   GET  …/application-runtime                    runtime status (phase, errors, parity, log tail)
 *   POST …/application-runtime/start              { mode: mock|connected }  run the generated app
 *   POST …/application-runtime/stop | restart | reset-data
 *   ANY  …/application-runtime/content/*          same-origin proxy to the running app (session cookie)
 */

import { PERMISSIONS } from '../../services/authService.js';
import http from 'node:http';
import { readJsonBody } from '../../api/index.js';
import { setSessionCookie } from '../../infrastructure/security/sessionCookie.js';
import {
  MAX_REQUEST_BODY_BYTES,
  createPreviewRateLimiter,
  sanitizeWebappPath,
  verifyPreviewCsrf
} from '../preview/previewSecurity.js';
import { getDefaultAppRuntimeManager } from '../runtime/appRuntimeManager.js';
import { ApplicationReleaseService } from '../runtime/applicationReleaseService.js';
import { ApplicationSpecService } from '../specification/applicationSpecService.js';
import { renderFunctionalSpecMarkdown } from '../export/functionalSpecGenerator.js';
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
  SPEC_INTEGRITY_ERROR: 500,
  STALE_DESIGN: 409,
  STALE_CAP_BACKEND: 409,
  INVALID_CAP_BACKEND: 409,
  MISSING_CAP_BACKEND: 409,
  MISSING_CDS_SCHEMA: 409,
  MISSING_DOMAIN_MODEL: 409,
  FIORI_VALIDATION_FAILED: 422,
  UNAUTHORIZED: 401,
  RUNTIME_NOT_SUPPORTED: 409,
  UI_NOT_GENERATED: 409,
  RUNTIME_NOT_STARTED: 409,
  RUNTIME_NOT_RUNNING: 503,
  NO_ARTIFACTS: 409,
  INCONSISTENT_GENERATION: 409
});

const FRAME_HEADERS = {
  'x-frame-options': 'SAMEORIGIN',
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'self'"
};

const checkPreviewRateLimit = createPreviewRateLimiter();

/** Same-origin proxy to the project's running generated application. */
async function proxyToRuntime(req, res, projectId, subPath, search, user, runtimes) {
  try {
    verifyPreviewCsrf(req);
    sanitizeWebappPath(decodeURIComponent(subPath || '/'));
  } catch (e) {
    res.writeHead(e.statusCode || 403, { 'Content-Type': 'application/json', ...FRAME_HEADERS, 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ success: false, statusCode: e.code || 'FORBIDDEN', errorMessage: e.message }));
    return;
  }

  const rate = checkPreviewRateLimit(`${user?.tenantId || 'DEFAULT'}::${projectId}::${user?.id || 'anon'}`);
  if (!rate.allowed) {
    res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': String(rate.retryAfterSeconds), ...FRAME_HEADERS });
    res.end(JSON.stringify({ success: false, statusCode: 'TOO_MANY_REQUESTS', errorMessage: 'Preview runtime rate limit exceeded.', retryAfterSeconds: rate.retryAfterSeconds }));
    return;
  }

  const declaredLen = Number(req.headers['content-length']);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_REQUEST_BODY_BYTES) {
    req.resume();
    res.writeHead(413, { 'Content-Type': 'application/json', ...FRAME_HEADERS, 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ success: false, statusCode: 'PAYLOAD_TOO_LARGE', errorMessage: `Preview request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes.` }));
    return;
  }

  let target;
  try {
    target = await runtimes.resolveForProxy(projectId, user);
  } catch (e) {
    res.writeHead(STATUS[e.code] || 503, { 'Content-Type': 'text/html; charset=utf-8', ...FRAME_HEADERS, 'Cache-Control': 'no-store' });
    const msg = String(e.message).replace(/[<>&]/g, '');
    res.end(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:2rem"><h3>Application runtime unavailable</h3><p>${msg}</p></body></html>`);
    return;
  }
  const headers = { ...req.headers, host: `127.0.0.1:${target.port}` };
  delete headers.cookie; // the FioriX session never reaches the generated application
  if (String(headers.authorization || '').startsWith('Bearer ')) delete headers.authorization; // only the app's own (mock) credentials pass
  delete headers['x-forwarded-host'];
  const proxyReq = http.request({ host: '127.0.0.1', port: target.port, method: req.method, path: `${subPath}${search || ''}`, headers }, (proxyRes) => {
    const out = { ...proxyRes.headers, ...FRAME_HEADERS, 'x-fiorix-runtime': target.runtimeId, 'x-fiorix-generation': target.generationId };
    delete out['www-authenticate']; // never trigger the browser's native login dialog inside FioriX
    res.writeHead(proxyRes.statusCode, out);
    proxyRes.pipe(res);
  });
  proxyReq.setTimeout(120000, () => proxyReq.destroy(new Error('runtime did not respond within 120 s')));
  proxyReq.on('error', (e) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', ...FRAME_HEADERS });
      res.end(`Application runtime communication error: ${e.message}`);
    } else res.destroy();
  });
  let streamedBytes = 0;
  req.on('data', (chunk) => {
    streamedBytes += chunk.length;
    if (streamedBytes > MAX_REQUEST_BODY_BYTES) {
      proxyReq.destroy(new Error('Preview request body exceeded size limit.'));
      if (!res.headersSent) {
        res.writeHead(413, { 'Content-Type': 'application/json', ...FRAME_HEADERS, 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ success: false, statusCode: 'PAYLOAD_TOO_LARGE', errorMessage: `Preview request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes.` }));
      }
      req.destroy();
    } else {
      proxyReq.write(chunk);
    }
  });
  req.on('end', () => {
    if (!proxyReq.destroyed) proxyReq.end();
  });
  req.on('error', () => proxyReq.destroy());
}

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
  const m = url.pathname.match(/^\/api\/v1\/generation\/projects\/([^/]+)\/(application-spec|application-design|application-build|application-ui|application-releases|application-runtime)(?:\/(.*))?$/);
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
      if (req.method === 'GET' && sub === 'functional-spec') {
        const project = await services.projectStore.getProjectById(projectId, user);
        if (!project) return send(res, 404, { success: false, errorMessage: 'Project not found.' }), true;
        const markdown = renderFunctionalSpecMarkdown(project);
        return send(res, 200, { success: true, filename: 'FUNCTIONAL_SPEC.md', markdown }), true;
      }
    }
    if (area === 'application-design') {
      const designService = context.applicationDesignService || (await import('../design/applicationDesignService.js')).createApplicationDesignService(services);
      if (req.method === 'GET' && sub === '') return send(res, 200, await designService.getDesign(projectId, user)), true;
      if (req.method === 'POST' && sub === 'generate') return send(res, 201, await designService.generate(projectId, user)), true;
    }
    if (area === 'application-build' && req.method === 'POST' && sub === '') {
      return send(res, 200, await buildApplication(projectId, user, services, context)), true;
    }
    if (area === 'application-ui') {
      const engine = context.fioriGeneratorEngine || new (await import('../fiori/fioriGeneratorEngine.js')).FioriGeneratorEngine(services.projectStore);
      if (req.method === 'POST' && sub === 'generate') return send(res, 201, await engine.generateCapFioriApplication(projectId, await readJsonBody(req).catch(() => ({})), user)), true;
      if (req.method === 'GET' && sub === '') return send(res, 200, await uiState(projectId, user, services)), true;
    }
    if (area === 'application-releases') {
      const project = await services.projectStore.getProject(projectId, user);
      if (!project) return send(res, 404, { success: false, statusCode: 'NOT_FOUND', errorMessage: `Project "${projectId}" was not found.` }), true;
      const releases = new ApplicationReleaseService({ projectStore: services.projectStore });
      if (req.method === 'GET' && sub === '') {
        const snap = releases.snapshot(project);
        const list = releases.listReleases(project);
        return send(res, 200, { success: true, projectId, currentFingerprint: snap.sourceFingerprint, latestReleaseMatchesSource: list.length > 0 && list[list.length - 1].sourceFingerprint === snap.sourceFingerprint, releases: list }), true;
      }
      if (req.method === 'GET' && sub === 'compare') return send(res, 200, { success: true, ...releases.compare(project, url.searchParams.get('from'), url.searchParams.get('to')) }), true;
    }
    if (area === 'application-runtime') {
      const runtimes = context.appRuntimeManager || getDefaultAppRuntimeManager(services.projectStore);
      const content = sub.match(/^content(\/.*)?$/);
      if (content) {
        if (!user || user.isUnauthenticated) {
          res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', ...FRAME_HEADERS });
          res.end('Authentication required to open the application preview.');
          return true;
        }
        await proxyToRuntime(req, res, projectId, content[1] || '/', url.search, user, runtimes);
        return true;
      }
      if (req.method === 'GET' && sub === '') return send(res, 200, await runtimes.status(projectId, user)), true;
      if (req.method === 'POST') verifyPreviewCsrf(req);
      if (req.method === 'POST' && sub === 'start') {
        const body = await readJsonBody(req).catch(() => ({}));
        const result = await runtimes.start(projectId, user, { mode: body.mode, wait: body.wait === true });
        if (req.headers.authorization?.startsWith('Bearer ')) setSessionCookie(req, res, req.headers.authorization.slice(7).trim());
        return send(res, 202, result), true;
      }
      if (req.method === 'POST' && sub === 'stop') return send(res, 200, await runtimes.stop(projectId, user)), true;
      if (req.method === 'POST' && sub === 'restart') return send(res, 200, await runtimes.restart(projectId, user)), true;
      if (req.method === 'POST' && sub === 'reset-data') return send(res, 200, await runtimes.resetData(projectId, user)), true;
    }
    send(res, 405, { success: false, statusCode: 'METHOD_NOT_ALLOWED', errorMessage: `${req.method} is not supported on ${url.pathname}.` });
    return true;
  } catch (err) {
    fail(res, err);
    return true;
  }
}

/** Runs the generation chain for a project with an approved specification. */
export async function buildApplication(projectId, user, services, context = {}) {
  const steps = [];
  const run = async (name, fn) => {
    const t0 = Date.now();
    try {
      const out = await fn();
      steps.push({ step: name, status: 'DONE', durationMs: Date.now() - t0 });
      return out;
    } catch (e) {
      steps.push({ step: name, status: 'FAILED', durationMs: Date.now() - t0, code: e.code || 'ERROR', message: e.message });
      e.details = { ...(e.details || {}), steps };
      throw e;
    }
  };
  const { createApplicationDesignService } = await import('../design/applicationDesignService.js');
  const { DataModelService } = await import('../datamodel/dataModelService.js');
  const { CapBackendOrchestrator } = await import('../cap/capBackendOrchestrator.js');
  const { FioriGeneratorEngine } = await import('../fiori/fioriGeneratorEngine.js');
  const design = await run('APPLICATION_DESIGN', () => createApplicationDesignService(services).generate(projectId, user));
  await run('CDS_MODEL', () => new DataModelService({ projectStore: services.projectStore }).generateCapCds(projectId, {}, user));
  const cap = await run('CAP_BACKEND', () => new CapBackendOrchestrator({ projectStore: services.projectStore }).generateCapBackend(projectId, {}, user));
  const ui = await run('SAPUI5_APPLICATION', () => (context.fioriGeneratorEngine || new FioriGeneratorEngine(services.projectStore)).generateCapFioriApplication(projectId, {}, user));
  return {
    success: true,
    projectId,
    steps,
    design: { version: design.version, unchanged: design.unchanged },
    cap: { validation: cap.validation?.status || null, files: (cap.artifacts || []).length },
    ui: { appSlug: ui.contract.appSlug, technology: ui.contract.technology, validation: ui.validation.status, files: ui.artifacts.length, lockfile: ui.runRecord.lockfile, warnings: ui.validation.findings.filter((f) => f.severity !== 'ERROR') },
    release: ui.release
  };
}

async function uiState(projectId, user, services) {
  const project = await services.projectStore.getProject(projectId, user);
  if (!project) throw Object.assign(new Error(`Project "${projectId}" was not found.`), { code: 'NOT_FOUND' });
  const slug = project.fioriConfig?.appSlug;
  const files = Object.values(project.artifactRegistry?.artifacts || {})
    .filter((a) => a.status !== 'RETIRED' && (slug ? String(a.filePath).startsWith(`app/${slug}/`) : false))
    .map((a) => ({ filePath: a.filePath, artifactType: a.artifactType, sizeBytes: Buffer.byteLength(a.content || ''), manualEditStatus: a.manualEditStatus, version: a.version }))
    .sort((a, b) => a.filePath.localeCompare(b.filePath));
  const releases = new ApplicationReleaseService({ projectStore: services.projectStore });
  const list = releases.listReleases(project);
  const snap = list.length ? releases.snapshot(project) : null;
  return {
    success: true,
    projectId,
    generated: Boolean(slug && files.length && project.fioriConfig?.technology === 'SAPUI5_FREESTYLE'),
    config: project.fioriConfig || null,
    validation: project.fioriValidationReport || null,
    files,
    latestRelease: list.length ? (({ inventory, ...rest }) => rest)(list[list.length - 1]) : null,
    sourceChangedSinceRelease: Boolean(snap && list.length && list[list.length - 1].sourceFingerprint !== snap.sourceFingerprint)
  };
}
