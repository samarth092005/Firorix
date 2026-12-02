/**
 * Sprint 14 (Gate 14) — controlled regeneration and independently runnable ZIP.
 *
 * A. Regeneration after a specification change: version and generation
 *    tracking, before/after comparison, customer modifications preserved and
 *    reported, preview follows the new generation, inconsistent generations
 *    refused, secrets block the export.
 * B. Clean-room acceptance (the mandatory 18-step check): generate → preview →
 *    record generation → export ZIP → extract into an empty folder outside the
 *    workspace → verify contents → npm ci → CDS/CAP build → UI5 build →
 *    generated tests (backend + browser) → seed database → start backend and
 *    frontend → real browser CRUD and business actions → persistence across
 *    restart → fingerprint and specification compared with the preview.
 *
 * Lane: generated-app (Chrome; npm registry access for npm ci / UI5 framework).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.FIORIX_RUNTIME_CACHE_DIR = process.env.FIORIX_RUNTIME_CACHE_DIR || path.join(os.tmpdir(), 'fiorix-runtime-cache');

const { ANALYST, APPROVER, buildVendorInvoiceApplication, createScenarioServices } = await import('./helpers/vendorInvoiceScenario.js');
const { findChrome, launchBrowser, screenshotDir, startFiorix, ui } = await import('./helpers/generatedAppHarness.js');
const { ArtifactRegistry } = await import('../src/generation/artifacts/artifactRegistry.js');
const { readZipArchive } = await import('../src/generation/export/zipArchiver.js');

const skip = findChrome() ? false : 'Chrome/Chromium not found (set CHROME_PATH)';
const SLUG = 'zfi-vendinv';
const W = `app/${SLUG}/webapp`;
const basic = (u) => `Basic ${Buffer.from(`${u}:${u}`).toString('base64')}`;
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

/** Environment for commands in the extracted project: nothing from FioriX leaks in. */
function cleanEnv(extra = {}) {
  const env = {};
  // Only OS and network plumbing of this machine (proxy, CA bundle) — no FioriX settings, no credentials.
  for (const k of ['PATH', 'HOME', 'LANG', 'TMPDIR', 'npm_config_cache', 'UI5_DATA_DIR', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy',
    'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NPM_CONFIG_USERCONFIG', 'npm_config_https_proxy', 'npm_config_noproxy', 'npm_config_fetch_retry_mintimeout', 'GLOBAL_AGENT_HTTPS_PROXY', 'GLOBAL_AGENT_NO_PROXY']) {
    if (process.env[k]) env[k] = process.env[k];
  }
  return { ...env, ...extra };
}

function sh(cmd, args, cwd, { timeout = 900000, env = cleanEnv() } = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, ms: Date.now() - t0 };
}

describe('Sprint 14 — controlled regeneration after a specification change', { skip }, () => {
  let svc;
  let fx;
  let projectId;
  let first;

  before(async () => {
    svc = createScenarioServices();
    ({ projectId } = await buildVendorInvoiceApplication(svc));
    fx = await startFiorix(svc);
    first = (await fx.json(`/api/v1/generation/projects/${projectId}/application-releases`)).body.releases.at(-1);
  });

  after(async () => {
    if (fx) await fx.close();
    if (svc) fs.rmSync(svc.rootDir, { recursive: true, force: true });
  });

  it('regenerates from a newer approved spec, preserves customer edits and reports the change set', async () => {
    // customer edit to a generated UI file
    let project = await svc.projectStore.getProject(projectId);
    const i18n = Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === `${W}/i18n/i18n.properties`);
    ArtifactRegistry.applyManualEdit(project, i18n.artifactId, i18n.content.replace('appTitle=Vendor Invoice Approval', 'appTitle=AP Invoice Desk'), 'Customer developer');
    await svc.projectStore.updateProject(projectId, { artifactRegistry: project.artifactRegistry, isEngineOperation: true }, ANALYST);
    // new approved requirement → spec v2
    const r = await svc.requirementsService.createRequirement(projectId, {
      title: 'Unit price not negative', description: 'Unit price must not be negative.', category: 'VALIDATION', priority: 'MUST_HAVE', acceptanceCriteria: ['Refused'],
      ruleSpec: { ruleType: 'FIELD_VALIDATION', targetField: 'InvoiceItem.UnitPrice', operator: 'GE', threshold: 0, message: 'Unit price must not be negative.' }
    }, ANALYST);
    await svc.requirementsService.confirmRequirement(projectId, r.requirementId, 'CONFIRM', 'ok', ANALYST);
    await svc.requirementsService.approveRequirementsSpec(projectId, ANALYST);
    await svc.applicationSpecService.generateDraft(projectId, ANALYST);
    await svc.applicationSpecService.submitForReview(projectId, ANALYST);
    await svc.applicationSpecService.approve(projectId, { approvedOnBehalfOf: 'Demo Customer AG' }, APPROVER);

    const build = await fx.json(`/api/v1/generation/projects/${projectId}/application-build`, { method: 'POST', body: '{}' });
    assert.equal(build.status, 200, JSON.stringify(build.body));
    assert.deepEqual(build.body.steps.map((s) => [s.step, s.status]), [['APPLICATION_DESIGN', 'DONE'], ['CDS_MODEL', 'DONE'], ['CAP_BACKEND', 'DONE'], ['SAPUI5_APPLICATION', 'DONE']]);
    const list = (await fx.json(`/api/v1/generation/projects/${projectId}/application-releases`)).body;
    const latest = list.releases.at(-1);
    assert.equal(latest.specification.version, 2);
    assert.notEqual(latest.generationId, first.generationId);
    assert.ok(latest.changes.modified.includes('srv/lib/rules.json'), latest.changes.modified.join());
    assert.ok(latest.customerModifiedFiles.includes(`${W}/i18n/i18n.properties`));
    project = await svc.projectStore.getProject(projectId);
    const kept = Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === `${W}/i18n/i18n.properties`);
    assert.match(kept.content, /appTitle=AP Invoice Desk/, 'customer edit preserved');
    assert.equal(kept.manualEditStatus, 'MODIFIED');
    const uiRun = project.artifactRegistry.generationRuns.filter((g) => g.phase === 'SPRINT_11_UI5').at(-1);
    assert.equal(uiRun.fileChanges.find((c) => c.filePath === `${W}/i18n/i18n.properties`).change, 'PRESERVED_MANUAL_EDIT');
    const rules = JSON.parse(Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === 'srv/lib/rules.json').content);
    assert.ok(rules.validations.some((v) => v.field === 'UnitPrice' && v.operator === 'GE'));
    const cmp = await fx.json(`/api/v1/generation/projects/${projectId}/application-releases/compare?from=${first.generationId}&to=${latest.generationId}`);
    assert.equal(cmp.status, 200);
    assert.ok(cmp.body.modified.includes('srv/lib/rules.json'));
    assert.equal(cmp.body.to.specification.version, 2);
  });

  it('runs the preview from the new generation', async () => {
    const r = await fx.json(`/api/v1/generation/projects/${projectId}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    assert.equal(r.body.runtime.status, 'RUNNING', JSON.stringify(r.body.runtime.error));
    assert.equal(r.body.runtime.specification.version, 2);
    const cookie = `${fx.cookie.name}=${fx.cookie.value}`;
    const inv = await (await fetch(`${fx.baseUrl}/api/v1/generation/projects/${projectId}/application-runtime/content/odata/v4/vendor-invoice/VendorInvoice?$top=1&$select=ID`, { headers: { cookie, authorization: basic('apclerk') } })).json();
    const neg = await fetch(`${fx.baseUrl}/api/v1/generation/projects/${projectId}/application-runtime/content/odata/v4/vendor-invoice/VendorInvoice(${inv.value[0].ID})/invoiceItems`, {
      method: 'POST', headers: { cookie, authorization: basic('apclerk'), 'content-type': 'application/json' },
      body: JSON.stringify({ ItemNo: 90, Description: 'Credit', Quantity: 1, UnitPrice: -5 })
    });
    assert.equal(neg.status, 400, 'the new v2 rule is enforced by the previewed backend');
    await fx.json(`/api/v1/generation/projects/${projectId}/application-runtime/stop`, { method: 'POST' });
  });

  it('refuses preview and export when backend and UI come from different specification versions', async () => {
    const project = await svc.projectStore.getProject(projectId);
    await svc.projectStore.updateProject(projectId, { fioriConfig: { ...project.fioriConfig, sourceSpec: { ...project.fioriConfig.sourceSpec, version: 1, contentHash: 'older' } }, isEngineOperation: true }, ANALYST);
    const start = await fx.json(`/api/v1/generation/projects/${projectId}/application-runtime/start`, { method: 'POST', body: '{}' });
    assert.equal(start.status, 409);
    assert.equal(start.body.statusCode, 'INCONSISTENT_GENERATION');
    const exp = await fx.json(`/api/v1/generation/projects/${projectId}/export`, { method: 'POST', body: '{}' });
    assert.equal(exp.status, 400);
    assert.match(exp.body.errorMessage, /Export Gate Blocked/);
    await svc.projectStore.updateProject(projectId, { fioriConfig: project.fioriConfig, isEngineOperation: true }, ANALYST);
  });

  it('blocks an export that would contain a secret', async () => {
    let project = await svc.projectStore.getProject(projectId);
    const readme = Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === 'README.md');
    const original = readme.content;
    ArtifactRegistry.applyManualEdit(project, readme.artifactId, `${original}\n-----BEGIN PRIVATE KEY-----\nMIIEv...\n-----END PRIVATE KEY-----\n`, 'Test');
    await svc.projectStore.updateProject(projectId, { artifactRegistry: project.artifactRegistry, isEngineOperation: true }, ANALYST);
    const exp = await fx.json(`/api/v1/generation/projects/${projectId}/export`, { method: 'POST', body: '{}' });
    assert.equal(exp.status, 400);
    assert.equal(exp.body.statusCode, 'SECRETS_DETECTED');
    project = await svc.projectStore.getProject(projectId);
    ArtifactRegistry.restoreToTemplate(project, readme.artifactId);
    await svc.projectStore.updateProject(projectId, { artifactRegistry: project.artifactRegistry, isEngineOperation: true }, ANALYST);
  });
});

describe('Sprint 14 — clean-room execution of the exported ZIP', { skip }, () => {
  let svc;
  let fx;
  let projectId;
  let preview;
  let exportResult;
  let zipPath;
  let workDir;
  let appDir;
  let server = null;
  let browser;
  let shots;
  const evidence = { steps: [] };
  const step = (n, title, detail) => evidence.steps.push({ n, title, detail });

  before(async () => {
    svc = createScenarioServices();
    ({ projectId } = await buildVendorInvoiceApplication(svc));
    fx = await startFiorix(svc);
    shots = screenshotDir('gate14');
    browser = await launchBrowser();
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-cleanroom-'));
  });

  after(async () => {
    if (server && server.exitCode === null) server.kill('SIGKILL');
    if (process.env.FIORIX_SCREENSHOT_DIR) fs.writeFileSync(path.join(shots, 'cleanroom.json'), JSON.stringify(evidence, null, 2));
    if (browser) await browser.close();
    if (fx) await fx.close();
    if (svc) fs.rmSync(svc.rootDir, { recursive: true, force: true });
    if (workDir && !process.env.FIORIX_KEEP_CLEANROOM) fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('1–3. generates the app, runs it in the FioriX preview and records its generation', async () => {
    const r = await fx.json(`/api/v1/generation/projects/${projectId}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    preview = r.body.runtime;
    assert.equal(preview.status, 'RUNNING', JSON.stringify(preview.error));
    assert.equal(preview.parity.status, 'VERIFIED');
    step(1, 'Generate a Fiori application', 'ZFI_VENDINV: spec → design → CDS → CAP → SAPUI5 (+ lockfile)');
    step(2, 'Run it in FioriX preview', `runtime ${preview.runtimeId} RUNNING`);
    step(3, 'Record generation and specification', `${preview.generationId}, spec v${preview.specification.version}, fingerprint ${preview.sourceFingerprint}`);
  });

  it('4. creates the ZIP through the export API (same release as the preview)', async () => {
    const r = await fx.json(`/api/v1/generation/projects/${projectId}/export`, { method: 'POST', body: '{}' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    exportResult = r.body;
    assert.equal(r.body.manifest.kind, 'FIORIX_GENERATED_APPLICATION');
    assert.equal(r.body.manifest.generationId, preview.generationId);
    assert.equal(r.body.manifest.sourceFingerprint, preview.sourceFingerprint);
    assert.equal(r.body.manifest.secretsScan.status, 'PASSED');
    const dl = await fx.api(r.body.downloadUrl);
    assert.equal(dl.status, 200);
    const buf = Buffer.from(await dl.arrayBuffer());
    zipPath = path.join(workDir, r.body.filename);
    fs.writeFileSync(zipPath, buf);
    assert.equal(require('node:crypto').createHash('sha256').update(buf).digest('hex'), r.body.zipSha256);
    step(4, 'Create the ZIP', `${r.body.filename} (${Math.round(buf.length / 1024)} KB, sha256 ${r.body.zipSha256.slice(0, 16)}…)`);
  });

  it('5–6. extracts into an empty folder and contains exactly the required files', () => {
    const target = path.join(workDir, 'extracted');
    fs.mkdirSync(target);
    const unzip = spawnSync('unzip', ['-q', zipPath, '-d', target], { encoding: 'utf8' });
    if (unzip.error) {
      for (const e of readZipArchive(fs.readFileSync(zipPath))) {
        const p = path.join(target, e.path);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, e.content);
      }
    } else assert.equal(unzip.status, 0, unzip.stderr);
    appDir = path.join(target, `fiorix-${SLUG}`);
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(path.relative(appDir, p).split(path.sep).join('/')); } };
    walk(appDir);
    const required = [
      'package.json', 'package-lock.json', 'README.md', '.env.example', '.gitignore', '.cdsrc.json', 'xs-security.json', 'server.js',
      'scripts/build-backend.js', 'db/schema.cds', 'db/data/fiorix.zfi_vendinv-VendorInvoice.csv', 'db/data/fiorix.zfi_vendinv-InvoiceItem.csv',
      'srv/service.cds', 'srv/service.js', 'srv/lib/rules.json', 'srv/lib/businessRules.js', 'test/service.test.js', 'test/fixtures.json',
      `app/${SLUG}/package.json`, `app/${SLUG}/ui5.yaml`, `app/${SLUG}/test/ui.test.mjs`,
      `${W}/index.html`, `${W}/manifest.json`, `${W}/Component.js`, `${W}/i18n/i18n.properties`,
      `${W}/view/VendorInvoiceList.view.xml`, `${W}/controller/VendorInvoiceObjectPage.controller.js`, `${W}/model/appConfig.js`,
      'fiorix-generation.json', 'fiorix-export-manifest.json', 'docs/DELIVERY.md', 'deploy/README.md', 'deploy/mta.yaml.template', 'deploy/destinations.example.json'
    ];
    for (const f of required) assert.ok(files.includes(f), `missing ${f}`);
    for (const f of files) assert.doesNotMatch(f, /node_modules|\.sqlite|(^|\/)dist\/|^gen\/|\.log$|(^|\/)\.env$/, `must not be exported: ${f}`);
    // no machine-specific paths or FioriX internals
    const forbidden = [os.homedir(), path.resolve(process.cwd()), svc.rootDir, process.env.FIORIX_RUNTIME_CACHE_DIR, workDir, 'firorix/backend', 'FIORIFY_DATA_DIR'].filter(Boolean);
    for (const f of files) {
      const text = fs.readFileSync(path.join(appDir, f), 'utf8');
      for (const needle of forbidden) assert.ok(!text.includes(needle), `machine path or FioriX internal "${needle}" in ${f}`);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(appDir, 'fiorix-export-manifest.json'), 'utf8'));
    for (const f of manifest.files) {
      const actual = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(target, f.path))).digest('hex');
      assert.equal(actual, f.sha256, `checksum of ${f.path}`);
    }
    step(5, 'Extract into a clean folder', `${files.length} files under fiorix-${SLUG}/ (outside the FioriX workspace)`);
    step(6, 'Verify required files', `${required.length} required files present; no node_modules, databases, build output, logs or .env; no machine paths; all checksums match the manifest`);
  });

  it('7. installs dependencies from the included lockfile', () => {
    const r = sh('npm', ['ci', '--no-audit', '--no-fund'], appDir);
    assert.equal(r.code, 0, r.out.slice(-3000));
    assert.ok(fs.existsSync(path.join(appDir, 'node_modules/@sap/cds/package.json')));
    assert.ok(fs.existsSync(path.join(appDir, 'node_modules/@ui5/cli/package.json')));
    assert.ok(!fs.lstatSync(path.join(appDir, 'node_modules')).isSymbolicLink(), 'real install, not a link into FioriX');
    step(7, 'Install dependencies', `npm ci (${Math.round(r.ms / 1000)} s)`);
  });

  it('8–10. runs the CDS / CAP build and the frontend build', () => {
    const b = sh('npm', ['run', 'build:backend'], appDir);
    assert.equal(b.code, 0, b.out.slice(-3000));
    assert.match(b.out, /backend build OK: 1 service\(s\) \(VendorInvoiceService\)/);
    assert.ok(fs.existsSync(path.join(appDir, 'gen/srv/csn.json')));
    const edmx = fs.readFileSync(path.join(appDir, 'gen/srv/VendorInvoiceService.edmx'), 'utf8');
    assert.match(edmx, /EntitySet Name="VendorInvoice"/);
    assert.match(edmx, /Action Name="approve" IsBound="true"/);
    step(8, 'Run the CDS build', 'CDS model compiled to gen/srv/csn.json');
    step(9, 'Run the CAP build', 'OData V4 EDMX generated for VendorInvoiceService; service handlers load');
    const u = sh('npm', ['run', 'build:ui'], appDir);
    assert.equal(u.code, 0, u.out.slice(-3000));
    assert.ok(fs.existsSync(path.join(appDir, `app/${SLUG}/dist/index.html`)));
    assert.ok(fs.existsSync(path.join(appDir, `app/${SLUG}/dist/resources/sap-ui-custom.js`)));
    step(10, 'Run the frontend build', `UI5 self-contained build (${Math.round(u.ms / 1000)} s)`);
  });

  it('11. runs the included application tests', () => {
    const t = sh('npm', ['test'], appDir);
    assert.equal(t.code, 0, t.out.slice(-3000));
    const pass = Number((t.out.match(/^# pass (\d+)/m) || t.out.match(/ℹ pass (\d+)/) || [])[1] || 0);
    const fail = Number((t.out.match(/^# fail (\d+)/m) || t.out.match(/ℹ fail (\d+)/) || [])[1] || 0);
    assert.equal(fail, 0);
    assert.ok(pass >= 20, t.out.slice(-1500));
    const ui5 = sh('npm', ['run', 'test:ui'], appDir, { env: cleanEnv({ CHROME_PATH: findChrome() }) });
    assert.equal(ui5.code, 0, ui5.out.slice(-3000));
    const uiPass = Number((ui5.out.match(/ℹ pass (\d+)/) || ui5.out.match(/^# pass (\d+)/m) || [])[1] || 0);
    const uiSkip = Number((ui5.out.match(/ℹ skipped (\d+)/) || ui5.out.match(/^# skipped (\d+)/m) || [])[1] || 0);
    assert.ok(uiPass >= 2 && uiSkip === 0, ui5.out.slice(-1500));
    step(11, 'Run the included tests', `backend ${pass} passed / 0 failed; browser UI ${uiPass} passed`);
  });

  let baseUrl;
  const startServer = async () => {
    const port = await freePort();
    server = spawn(process.execPath, ['server.js'], { cwd: appDir, env: cleanEnv({ PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    server.stdout.on('data', (d) => { log += d; });
    server.stderr.on('data', (d) => { log += d; });
    baseUrl = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 150; i += 1) {
      try { if ((await fetch(`${baseUrl}/health`)).ok) return log; } catch { /* starting */ }
      if (server.exitCode !== null) throw new Error(log);
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`server did not start: ${log}`);
  };
  const stopServer = () => new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGTERM'); });

  it('12–14. initialises and seeds the database, starts backend and frontend', async () => {
    assert.ok(!fs.existsSync(path.join(appDir, 'db/fiorix-demo.sqlite')));
    await startServer();
    const status = await (await fetch(`${baseUrl}/fiorix/status`)).json();
    assert.equal(status.mode, 'mock');
    assert.equal(status.database.seededOnThisStart, true);
    assert.ok(fs.existsSync(path.join(appDir, 'db/fiorix-demo.sqlite')));
    const count = await (await fetch(`${baseUrl}/odata/v4/vendor-invoice/VendorInvoice?$count=true&$top=0`, { headers: { authorization: basic('apclerk') } })).json();
    assert.equal(count['@odata.count'], 5);
    assert.deepEqual(status.ui, [{ name: SLUG, path: `/app/${SLUG}/`, built: true }]);
    const index = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(index.status, 302);
    assert.match(index.headers.get('location'), new RegExp(`app/${SLUG}/index.html`));
    evidence.status = status;
    step(12, 'Initialise and seed the database', 'db/fiorix-demo.sqlite created on first start; 5 invoices seeded from db/data');
    step(13, 'Start the backend', `npm start equivalent (node server.js) on ${baseUrl}`);
    step(14, 'Start the frontend', `built SAPUI5 app served at /app/${SLUG}/ (/ redirects)`);
  });

  let invoiceNumber;
  it('15–16. opens the application in a browser and performs CRUD and business actions', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => { if (!localStorage.getItem('fiorix.zfivendinv.persona')) localStorage.setItem('fiorix.zfivendinv.persona', 'apclerk'); });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${baseUrl}/`);
    await page.waitForFunction(() => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length === 5, null, { timeout: 60000 });
    await page.screenshot({ path: path.join(shots, '15-exported-app-list.png') });
    step(15, 'Open the application in a browser', 'list report with 5 seeded invoices');
    const fill = async (id, v) => { const el = page.locator(`[id$="--${id}-inner"]`); await el.fill(v); await el.press('Tab'); };
    invoiceNumber = 'INV-ZIP-0001';
    await page.click(ui('createButton'));
    await page.waitForSelector(`${ui('saveButton')}:visible`);
    await fill('fieldInvoiceNumber', invoiceNumber); await fill('fieldVendorId', 'V9001'); await fill('fieldVendorName', 'Clean Room Supplies Ltd');
    await fill('fieldInvoiceDate', 'Nov 15, 2026'); await fill('fieldAmount', '640');
    await page.click(ui('fieldCurrency')); await page.locator('.sapMSelectList li:has-text("USD")').first().click();
    await page.click(ui('addInvoiceItemButton'));
    const row = page.locator(`${ui('invoiceItemsTable-listUl')} tbody tr.sapMLIB`).first().locator('input:visible');
    await row.nth(1).fill('Lab consumables'); await row.nth(2).fill('4'); await row.nth(3).fill('160'); await row.nth(3).press('Tab');
    await page.click(ui('saveButton'));
    await page.waitForFunction((n) => document.querySelector('[id$="--objectTitle"]')?.innerText === n && !document.querySelector('[id$="--saveButton"]')?.offsetParent, invoiceNumber, { timeout: 30000 });
    // update
    await page.click(ui('editButton'));
    await fill('fieldVendorName', 'Clean Room Supplies Ltd (UK)');
    await page.click(ui('saveButton'));
    await page.waitForFunction(() => !document.querySelector('[id$="--saveButton"]')?.offsetParent, null, { timeout: 30000 });
    // submit as clerk, approve as approver
    await page.click(ui('actionSubmit'));
    await page.locator('.sapMDialog button:has-text("OK")').click();
    await page.waitForFunction(() => /Submitted/.test(document.querySelector('[id$="--headerStatus"]')?.innerText || ''), null, { timeout: 15000 });
    await page.click(ui('personaSelect'));
    await page.locator('.sapMSelectList li:has-text("apapprover —")').first().click();
    await page.waitForSelector(`${ui('actionApprove')}:visible`, { timeout: 15000 });
    await page.click(ui('actionApprove'));
    await page.locator('[id$="--param_approve_note-inner"]').fill('Approved from the exported build');
    await page.click('[id$="--dialogConfirm_approve"]');
    await page.waitForFunction(() => /Approved/.test(document.querySelector('[id$="--headerStatus"]')?.innerText || ''), null, { timeout: 15000 });
    await page.screenshot({ path: path.join(shots, '16-exported-app-approved.png') });
    assert.deepEqual(errors, []);
    await context.close();
    const r = await (await fetch(`${baseUrl}/odata/v4/vendor-invoice/VendorInvoice?$filter=InvoiceNumber eq '${invoiceNumber}'&$expand=invoiceItems`, { headers: { authorization: basic('apclerk') } })).json();
    assert.equal(r.value[0].Status, 'APPROVED');
    assert.equal(r.value[0].VendorName, 'Clean Room Supplies Ltd (UK)');
    assert.equal(r.value[0].invoiceItems.length, 1);
    step(16, 'Perform CRUD operations and business actions', `${invoiceNumber}: create with item, update, submit (clerk), approve (approver) → APPROVED`);
  });

  it('17. keeps mock data and changes in the database across a restart', async () => {
    await stopServer();
    await startServer();
    const status = await (await fetch(`${baseUrl}/fiorix/status`)).json();
    assert.equal(status.database.seededOnThisStart, false);
    const r = await (await fetch(`${baseUrl}/odata/v4/vendor-invoice/VendorInvoice?$count=true&$filter=InvoiceNumber eq '${invoiceNumber}'`, { headers: { authorization: basic('apclerk') } })).json();
    assert.equal(r['@odata.count'], 1);
    assert.equal(r.value[0].Status, 'APPROVED');
    step(17, 'Confirm mock data and persistence', 'after restart: seeded data kept, INV-ZIP-0001 still APPROVED, not re-seeded');
  });

  it('18. reports the same source fingerprint and specification as the preview', async () => {
    const status = await (await fetch(`${baseUrl}/fiorix/status`)).json();
    assert.equal(status.generation.status, 'MATCHES_GENERATION', JSON.stringify(status.generation));
    assert.equal(status.generation.generationId, preview.generationId);
    assert.equal(status.generation.sourceFingerprint, preview.sourceFingerprint);
    assert.equal(status.generation.recordedFingerprint, exportResult.manifest.sourceFingerprint);
    assert.equal(status.specification.contentHash, preview.specification.contentHash);
    assert.equal(status.specification.version, preview.specification.version);
    await stopServer();
    evidence.fingerprints = { preview: preview.sourceFingerprint, export: exportResult.manifest.sourceFingerprint, exportedAppRunning: status.generation.sourceFingerprint, generationId: preview.generationId, specification: status.specification };
    step(18, 'Compare fingerprint and specification', `preview = export = running exported app: ${preview.sourceFingerprint}; spec ${status.specification.specId} v${status.specification.version}`);
  });
});

// ESM-safe require for node:crypto in the tests above
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
