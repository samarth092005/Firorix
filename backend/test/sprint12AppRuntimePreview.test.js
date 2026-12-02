/**
 * Sprint 12 (Gate 12) — the FioriX preview runs the ACTUAL generated
 * application: generation release → workspace → npm ci (generated lockfile)
 * → UI5 build → CAP server process → authenticated same-origin proxy →
 * real browser. Covers parity, persistence across restart, project and
 * tenant isolation, failure handling, lifecycle and SAP connection states.
 *
 * Lane: generated-app (needs Chrome and npm registry access on first run).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.FIORIX_RUNTIME_CACHE_DIR = process.env.FIORIX_RUNTIME_CACHE_DIR || path.join(os.tmpdir(), 'fiorix-runtime-cache');

const { ANALYST, buildVendorInvoiceApplication, createScenarioServices } = await import('./helpers/vendorInvoiceScenario.js');
const { findChrome, launchBrowser, screenshotDir, startFiorix, ui, watchPage } = await import('./helpers/generatedAppHarness.js');
const { ArtifactRegistry } = await import('../src/generation/artifacts/artifactRegistry.js');
const { SpecDrivenCapGenerator } = await import('../src/generation/cap/specDrivenCapGenerator.js');
const { writeProject, startProject } = await import('../src/generation/cap/capProcessRunner.js');

const skip = findChrome() ? false : 'Chrome/Chromium not found (set CHROME_PATH)';
const SLUG = 'zfi-vendinv';
const SERVICE = '/odata/v4/vendor-invoice';
const basic = (u) => `Basic ${Buffer.from(`${u}:${u}`).toString('base64')}`;

describe('Sprint 12 — generated application runtime and preview', { skip }, () => {
  let svc;
  let fx;
  let browser;
  let projectA;
  let projectB;
  let shots;
  const content = (pid, p) => `/api/v1/generation/projects/${pid}/application-runtime/content${p}`;

  before(async () => {
    svc = createScenarioServices();
    ({ projectId: projectA } = await buildVendorInvoiceApplication(svc));
    ({ projectId: projectB } = await buildVendorInvoiceApplication(svc));
    fx = await startFiorix(svc, { runtimeOptions: { maxRuntimes: 3 } });
    browser = await launchBrowser();
    shots = screenshotDir('gate12');
  });

  after(async () => {
    if (browser) await browser.close();
    if (fx) await fx.close();
    if (svc) fs.rmSync(svc.rootDir, { recursive: true, force: true });
  });

  it('starts the actual generated application from the current generation release', async () => {
    const r = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ mode: 'mock', wait: true }) });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const rt = r.body.runtime;
    assert.equal(rt.status, 'RUNNING', JSON.stringify(rt.error) + rt.logTail.join('\n'));
    const project = await svc.projectStore.getProject(projectA);
    const release = project.applicationReleases.releases.at(-1);
    assert.equal(rt.generationId, release.generationId);
    assert.equal(rt.sourceFingerprint, release.sourceFingerprint);
    assert.equal(rt.parity.status, 'VERIFIED', 'running server recomputed the same source fingerprint');
    assert.equal(rt.parity.runningFingerprint, release.sourceFingerprint);
    assert.equal(rt.mode, 'mock');
    assert.equal(rt.runningStatus.mode, 'mock');
    assert.equal(rt.runningStatus.database.kind, 'sqlite');
    assert.equal(rt.runningStatus.database.seededOnThisStart, true);
    assert.equal(rt.runningStatus.connection.state, 'NOT_CONFIGURED', 'no SAP services in this application; reported, not faked');
    assert.equal(rt.appPath, `/app/${SLUG}/index.html`);
    assert.equal(rt.dir, undefined, 'server paths are not exposed');
    const again = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ mode: 'mock' }) });
    assert.equal(again.body.reused, true);
    assert.equal(again.body.runtime.runtimeId, rt.runtimeId);
  });

  it('serves the generated app and its OData service only through the authenticated proxy', async () => {
    const noAuth = await fetch(`${fx.baseUrl}${content(projectA, `/app/${SLUG}/index.html`)}`);
    assert.equal(noAuth.status, 401, 'no FioriX session → no preview');
    const cookie = `${fx.cookie.name}=${fx.cookie.value}`;
    const page = await fetch(`${fx.baseUrl}${content(projectA, `/app/${SLUG}/index.html`)}`, { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(page.headers.get('x-fiorix-generation'), /^GEN-001-/);
    const html = await page.text();
    assert.match(html, /id="sap-ui-bootstrap"/);
    assert.match(html, /sap-ui-custom\.js|sap-ui-core\.js/);
    const unauth = await fetch(`${fx.baseUrl}${content(projectA, `${SERVICE}/VendorInvoice`)}`, { headers: { cookie } });
    assert.equal(unauth.status, 401, 'CAP authentication still applies behind the proxy');
    assert.equal(unauth.headers.get('www-authenticate'), null, 'no native browser login dialog inside FioriX');
    const list = await fetch(`${fx.baseUrl}${content(projectA, `${SERVICE}/VendorInvoice?$count=true`)}`, { headers: { cookie, authorization: basic('apclerk') } });
    assert.equal(list.status, 200);
    assert.equal((await list.json())['@odata.count'], 5);
    const bearer = await fetch(`${fx.baseUrl}${content(projectA, `${SERVICE}/VendorInvoice`)}`, { headers: { cookie, authorization: 'Bearer some-fiorix-token' } });
    assert.equal(bearer.status, 401, 'FioriX bearer tokens are stripped, never forwarded to the generated app');
  });

  it('renders the generated SAPUI5 application in a real browser through FioriX', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([fx.cookie]);
    const page = await context.newPage();
    const problems = watchPage(page);
    await page.goto(`${fx.baseUrl}${content(projectA, `/app/${SLUG}/index.html`)}`);
    await page.waitForSelector(`${ui('table-listUl')} tbody tr.sapMLIB`, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length === 5);
    await page.waitForFunction(() => /\(5\)/.test(document.querySelector('[id$="--tableTitle"]')?.innerText || ''));
    assert.match(await page.locator(ui('tableTitle')).innerText(), /Vendor Invoices \(5\)/);
    assert.match(await page.locator(ui('modeBadge')).innerText(), /MOCK \/ DEMO DATA/);
    assert.match(await page.locator(ui('connectionState')).innerText(), /NOT_CONFIGURED/);
    assert.match(await page.locator(ui('personaSelect')).innerText(), /apclerk — AP Clerk/);
    await page.screenshot({ path: path.join(shots, '01-preview-list-report.png') });
    // the generated controls are real UI5 controls
    const controls = await page.evaluate(() => {
      const el = document.querySelector('[id$="--table"]');
      const ctrl = window.sap.ui.core.Element.getElementById(el.id);
      return { table: ctrl.getMetadata().getName(), binding: ctrl.getBinding('items').getPath(), ui5: window.sap.ui.version };
    });
    assert.deepEqual([controls.table, controls.binding], ['sap.m.Table', '/VendorInvoice']);
    assert.match(controls.ui5, /^1\.136\./);
    await page.locator(`${ui('table-listUl')} tbody tr.sapMLIB`).first().click();
    await page.waitForSelector(ui('objectTitle'));
    await page.waitForFunction(() => document.querySelectorAll('[id$="--invoiceItemsTable-listUl"] tbody tr.sapMLIB').length >= 1);
    await page.screenshot({ path: path.join(shots, '02-preview-object-page.png') });
    assert.deepEqual(problems, []);
    await context.close();
  });

  it('keeps data across a backend restart (same generation, same database)', async () => {
    const cookie = `${fx.cookie.name}=${fx.cookie.value}`;
    const created = await fetch(`${fx.baseUrl}${content(projectA, `${SERVICE}/VendorInvoice`)}`, {
      method: 'POST',
      headers: { cookie, authorization: basic('apclerk'), 'content-type': 'application/json' },
      body: JSON.stringify({ InvoiceNumber: 'INV-RESTART-1', VendorId: 'V7', InvoiceDate: '2026-11-02', Amount: 42, Currency: 'EUR' })
    });
    assert.equal(created.status, 201);
    const r = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/restart`, { method: 'POST' });
    assert.equal(r.body.runtime.status, 'RUNNING', JSON.stringify(r.body.runtime.error) + r.body.runtime.logTail.slice(-15).join('\n'));
    assert.equal(r.body.runtime.restarts, 1);
    assert.equal(r.body.runtime.runningStatus.database.seededOnThisStart, false);
    const after = await (await fetch(`${fx.baseUrl}${content(projectA, `${SERVICE}/VendorInvoice?$filter=InvoiceNumber eq 'INV-RESTART-1'`)}`, { headers: { cookie, authorization: basic('apclerk') } })).json();
    assert.equal(after.value.length, 1);
  });

  it('isolates projects: separate runtime, workspace and database', async () => {
    const b = await fx.json(`/api/v1/generation/projects/${projectB}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    assert.equal(b.body.runtime.status, 'RUNNING');
    const a = (await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime`)).body.runtime;
    assert.notEqual(b.body.runtime.runtimeId, a.runtimeId);
    const cookie = `${fx.cookie.name}=${fx.cookie.value}`;
    const inB = await (await fetch(`${fx.baseUrl}${content(projectB, `${SERVICE}/VendorInvoice?$count=true`)}`, { headers: { cookie, authorization: basic('apclerk') } })).json();
    assert.equal(inB['@odata.count'], 5, 'project B sees only its own seeded data');
    assert.ok(!inB.value.some((v) => v.InvoiceNumber === 'INV-RESTART-1'));
    const aDir = path.join(svc.rootDir, 'app-runtimes', 'DEFAULT-TENANT-S21', projectA);
    const bDir = path.join(svc.rootDir, 'app-runtimes', 'DEFAULT-TENANT-S21', projectB);
    assert.ok(fs.existsSync(aDir) && fs.existsSync(bDir));
    const dbOf = (d) => fs.readdirSync(d).map((g) => path.join(d, g, 'db', 'fiorix-demo.sqlite')).find((f) => fs.existsSync(f));
    assert.notEqual(dbOf(aDir), dbOf(bDir));
  });

  it('isolates tenants: another tenant cannot see, start or reach the runtime', async () => {
    const status = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime`, { tenant: 'OTHER-TENANT' });
    assert.equal(status.status, 404);
    const start = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/start`, { method: 'POST', body: '{}', tenant: 'OTHER-TENANT' });
    assert.equal(start.status, 404);
    const proxied = await fetch(`${fx.baseUrl}${content(projectA, `${SERVICE}/VendorInvoice`)}`, { headers: { 'x-fiorify-admin-secret': fx.cookie.value, 'x-tenant-id': 'OTHER-TENANT', authorization: basic('apclerk') } });
    assert.equal(proxied.status, 404);
    assert.doesNotMatch(await proxied.text(), /INV-2026/);
  });

  it('does not let browser-supplied paths escape the generated application', async () => {
    const cookie = `${fx.cookie.name}=${fx.cookie.value}`;
    const raw = (p) => new Promise((resolve) => {
      const u = new URL(fx.baseUrl);
      const req = http.request({ host: u.hostname, port: u.port, path: p, headers: { cookie } }, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.end();
    });
    for (const p of [
      content(projectA, `/app/${SLUG}/..%2f..%2fpackage.json`),
      content(projectA, '/../../../package.json'),
      content(projectA, '/package.json'),
      content(projectA, '/db/fiorix-demo.sqlite'),
      content(projectA, '/srv/lib/rules.json')
    ]) {
      const r = await raw(p);
      assert.notEqual(r.status, 200, `${p} → ${r.status}`);
      assert.doesNotMatch(r.body, /fiorix-zfi-vendinv-backend|SQLite format|"validations"/);
    }
  });

  it('reports startup failures with phase, code and log instead of loading forever', async () => {
    const { projectId: broken } = await buildVendorInvoiceApplication(svc);
    let project = await svc.projectStore.getProject(broken);
    const server = Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === 'server.js');
    ArtifactRegistry.applyManualEdit(project, server.artifactId, "console.error('boom: database misconfigured'); process.exit(3);\n", 'Test');
    await svc.projectStore.updateProject(broken, { artifactRegistry: project.artifactRegistry, isEngineOperation: true }, ANALYST);
    const r = await fx.json(`/api/v1/generation/projects/${broken}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    const rt = r.body.runtime;
    assert.equal(rt.status, 'FAILED');
    assert.equal(rt.error.code, 'START_FAILED');
    assert.equal(rt.error.phase, 'STARTING');
    assert.match(rt.error.details.log, /boom: database misconfigured/);
    const proxied = await fetch(`${fx.baseUrl}${content(broken, '/app/zfi-vendinv/index.html')}`, { headers: { cookie: `${fx.cookie.name}=${fx.cookie.value}` } });
    assert.equal(proxied.status, 503);
    assert.match(await proxied.text(), /Application runtime unavailable/);

    project = await svc.projectStore.getProject(broken);
    ArtifactRegistry.applyManualEdit(project, server.artifactId, 'setInterval(() => {}, 1000); // never listens\n', 'Test');
    await svc.projectStore.updateProject(broken, { artifactRegistry: project.artifactRegistry, isEngineOperation: true }, ANALYST);
    fx.runtimes.startTimeoutMs = 3000;
    try {
      const t = await fx.json(`/api/v1/generation/projects/${broken}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
      assert.equal(t.body.runtime.status, 'FAILED');
      assert.equal(t.body.runtime.error.code, 'START_TIMEOUT');
    } finally {
      fx.runtimes.startTimeoutMs = 90000;
    }
  });

  it('detects a crashed process and stops runtimes without leaking processes', async () => {
    const a = (await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime`)).body.runtime;
    const key = [...fx.runtimes.runtimes.keys()].find((k) => k.endsWith(projectA));
    const rec = fx.runtimes.runtimes.get(key);
    const port = rec.port;
    rec.child.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 500));
    const crashed = (await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime`)).body.runtime;
    assert.equal(crashed.status, 'CRASHED');
    assert.equal(crashed.error.code, 'RUNTIME_CRASHED');
    const restarted = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/restart`, { method: 'POST' });
    assert.equal(restarted.body.runtime.status, 'RUNNING');
    assert.equal(restarted.body.runtime.runtimeId, a.runtimeId);
    const stopped = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/stop`, { method: 'POST' });
    assert.equal(stopped.body.runtime.status, 'STOPPED');
    const portFree = await new Promise((resolve) => {
      const s = net.connect(rec.port || port, '127.0.0.1');
      s.on('connect', () => { s.destroy(); resolve(false); });
      s.on('error', () => resolve(true));
    });
    assert.equal(portFree, true, 'process terminated and port released');
    assert.equal(rec.child, null);
  });

  it('enforces the concurrent runtime limit (least recently used is stopped)', async () => {
    // B is running, A stopped, broken failed; start A and a third project → capacity 3 holds.
    await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    const { projectId: c } = await buildVendorInvoiceApplication(svc);
    const { projectId: d } = await buildVendorInvoiceApplication(svc);
    await fx.json(`/api/v1/generation/projects/${c}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    await fx.json(`/api/v1/generation/projects/${d}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    const active = [...fx.runtimes.runtimes.values()].filter((r) => r.status === 'RUNNING');
    assert.equal(active.length, 3);
    const bRt = (await fx.json(`/api/v1/generation/projects/${projectB}/application-runtime`)).body.runtime;
    assert.equal(bRt.status, 'STOPPED', 'least recently used runtime (B) was stopped');
    assert.ok(bRt.logTail.some((l) => /capacity limit/.test(l)));
  });

  it('never serves the old synthetic HTML preview for a generated application', async () => {
    const r = await fx.json(`/api/v1/generation/projects/${projectA}/preview/start`, { method: 'POST', body: '{}' });
    assert.equal(r.status, 409);
    assert.equal(r.body.statusCode, 'USE_APPLICATION_RUNTIME');
  });

  it('runs in connected mode and reports the SAP connection state honestly', async () => {
    const r = await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ mode: 'connected', wait: true }) });
    assert.equal(r.body.runtime.mode, 'connected');
    assert.equal(r.body.runtime.status, 'RUNNING');
    assert.equal(r.body.runtime.runningStatus.mode, 'connected');
    assert.equal(r.body.runtime.runningStatus.connection.state, 'NOT_CONFIGURED');
    await fx.json(`/api/v1/generation/projects/${projectA}/application-runtime/stop`, { method: 'POST' });
  });
});

describe('Sprint 12 — SAP connection states of a generated application (SAP integration mocks)', { skip }, () => {
  let svc;
  let projectId;
  let fake;
  let fakePort;
  let artifacts;
  let schema;
  let mode = 'ok';

  before(async () => {
    svc = createScenarioServices();
    ({ projectId } = await buildVendorInvoiceApplication(svc));
    const project = await svc.projectStore.getProject(projectId);
    const model = JSON.parse(JSON.stringify(project.domainModelSpec));
    model.applicationSemantics.externalServices = [
      { name: 'API_BUSINESS_PARTNER', kind: 'ODATA_V4', destination: 'S21_FIORI', servicePath: '/sap/opu/odata4/bp' },
      { name: 'API_COST_CENTER', kind: 'ODATA_V4', destination: 'S21_FIORI', servicePath: '/sap/opu/odata4/cc' }
    ];
    artifacts = new SpecDrivenCapGenerator().generate({ project, domainModelSpec: model, upstreamHashes: {} }).artifacts;
    schema = Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === 'db/schema.cds');
    // Fake SAP OData V4 endpoints (no real SAP system; read-only GETs only)
    fake = http.createServer((req, res) => {
      const svcMode = req.url.startsWith('/cc') ? (mode === 'partial' ? 'down' : mode) : mode;
      if (svcMode === 'down') { req.socket.destroy(); return; }
      if (svcMode === 'auth' && !req.url.includes('$metadata')) { res.writeHead(403, { 'content-type': 'application/json' }); res.end('{"error":{"code":"403","message":"Forbidden"}}'); return; }
      if (req.url.includes('$metadata')) { res.writeHead(200, { 'content-type': 'application/xml' }); res.end('<?xml version="1.0"?><edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx"><edmx:DataServices/></edmx:Edmx>'); return; }
      if (/\/(bp|cc)\/?(\?|$)/.test(req.url)) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"value":[{"name":"A_Entity","kind":"EntitySet","url":"A_Entity"}]}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"value":[]}');
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    fakePort = fake.address().port;
  });

  after(async () => {
    if (fake) await new Promise((r) => fake.close(r));
    fs.rmSync(svc.rootDir, { recursive: true, force: true });
  });

  const run = async (m, servicesUrls) => {
    mode = m;
    const dir = writeProject([schema, ...artifacts]);
    const cdsConfig = { requires: {} };
    for (const [name, url] of Object.entries(servicesUrls)) cdsConfig.requires[name] = { kind: 'odata', credentials: { url, destination: null } };
    const app = await startProject(dir, { env: { FIORIX_APP_MODE: 'connected', CDS_CONFIG: JSON.stringify(cdsConfig), FIORIX_PROBE_TIMEOUT_MS: '2000' } });
    try {
      return await (await fetch(`${app.baseUrl}/fiorix/status`)).json();
    } finally {
      await app.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const urls = () => ({ API_BUSINESS_PARTNER: `http://127.0.0.1:${fakePort}/bp`, API_COST_CENTER: `http://127.0.0.1:${fakePort}/cc` });

  it('VERIFIED when metadata and a data read succeed for every service', async () => {
    const s = await run('ok', urls());
    assert.equal(s.connection.state, 'VERIFIED', JSON.stringify(s.connection));
  });

  it('AUTHORIZATION_BLOCKED when data reads are forbidden', async () => {
    const s = await run('auth', urls());
    assert.equal(s.connection.state, 'AUTHORIZATION_BLOCKED', JSON.stringify(s.connection));
  });

  it('PARTIALLY_AVAILABLE when one of two services is unreachable', async () => {
    const s = await run('partial', urls());
    assert.equal(s.connection.state, 'PARTIALLY_AVAILABLE', JSON.stringify(s.connection));
    assert.deepEqual(s.connection.services.map((x) => x.state).sort(), ['CONNECTION_FAILED', 'VERIFIED']);
  });

  it('CONNECTION_FAILED when nothing answers, and mock data is never substituted', async () => {
    const s = await run('down', urls());
    assert.equal(s.connection.state, 'CONNECTION_FAILED', JSON.stringify(s.connection));
    assert.equal(s.mode, 'connected');
  });
});
