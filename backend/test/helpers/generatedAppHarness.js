/**
 * Harness for the generated-app lane (Sprints 12–14): a real FioriX HTTP
 * server over a scenario project store, an AppRuntimeManager with its own
 * workspace, and headless Chrome via playwright-core.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../../src/server.js';
import { AssessmentStore } from '../../src/services/assessmentStore.js';
import { AppRuntimeManager } from '../../src/generation/runtime/appRuntimeManager.js';
import { SESSION_COOKIE_NAME } from '../../src/infrastructure/security/sessionCookie.js';

export const ADMIN_SECRET = 'fiorix-generated-app-lane-secret';
export const TENANT = 'DEFAULT-TENANT-S21';

export function findChrome() {
  return process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p)) || null;
}

/** Directory for visual evidence; FIORIX_SCREENSHOT_DIR keeps them (e.g. for reports). */
export function screenshotDir(name) {
  const dir = process.env.FIORIX_SCREENSHOT_DIR ? path.join(process.env.FIORIX_SCREENSHOT_DIR, name) : fs.mkdtempSync(path.join(os.tmpdir(), `fiorix-shots-${name}-`));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function startFiorix(svc, { enforceAuth = true, runtimeOptions = {} } = {}) {
  process.env.Fiorify_ADMIN_SECRET = ADMIN_SECRET;
  process.env.FIORIFY_ADMIN_SECRET = ADMIN_SECRET;
  const appRuntimeManager = new AppRuntimeManager({ projectStore: svc.projectStore, workRoot: path.join(svc.rootDir, 'app-runtimes'), ...runtimeOptions });
  const server = createServer({
    assessmentStore: new AssessmentStore({ storagePath: path.join(svc.rootDir, 'assessments-http.json') }),
    generationProjectStore: svc.projectStore,
    generationProjectService: svc.projectService,
    requirementsService: svc.requirementsService,
    evidenceService: svc.evidenceService,
    appRuntimeManager,
    enforceAuth
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const api = (p, { tenant = TENANT, headers = {}, ...opts } = {}) =>
    fetch(`${baseUrl}${p}`, { ...opts, headers: { 'x-fiorify-admin-secret': ADMIN_SECRET, 'x-tenant-id': tenant, ...headers } });
  const json = async (p, opts = {}) => {
    const r = await api(p, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  return {
    server,
    baseUrl,
    api,
    json,
    runtimes: appRuntimeManager,
    /** Browser cookie that authenticates same-origin preview requests (admin secret as session token, non-production only). */
    cookie: { name: SESSION_COOKIE_NAME, value: ADMIN_SECRET, url: baseUrl },
    async close() {
      await appRuntimeManager.shutdownAll();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

export async function launchBrowser() {
  const { chromium } = await import('playwright-core');
  return chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
}

/** Collects console errors, page errors and failed requests (minus known benign noise). */
export function watchPage(page) {
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/unload is not allowed|Failed to load resource/.test(t)) return;
    problems.push(`console: ${t.slice(0, 300)}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.url()}`);
  });
  return problems;
}

/** UI5 control selector by local id (ids are prefixed with component/view ids). */
export const ui = (id) => `[id$="--${id}"]`;
