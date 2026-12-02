/**
 * Sprint 13 (Gate 13) — testing the GENERATED application itself.
 *
 * A. The 18-step ZFI_VENDINV business scenario, performed through the actual
 *    generated SAPUI5 frontend running in the FioriX preview (CAP backend,
 *    SQLite persistence, mocked users), in headless Chrome, with screenshots.
 *    Plus loading/error/empty states and a phone-size layout.
 * B. The generated project's own test suites (backend + browser UI test),
 *    run inside the preview workspace.
 * C. The FioriX review workflow in the real FioriX frontend: findings review,
 *    specification approval by a second user on behalf of the customer,
 *    design generation, application build and preview panel.
 *
 * Lane: generated-app.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.FIORIX_RUNTIME_CACHE_DIR = process.env.FIORIX_RUNTIME_CACHE_DIR || path.join(os.tmpdir(), 'fiorix-runtime-cache');

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { ANALYST, buildApprovedVendorInvoiceSpec, buildVendorInvoiceApplication, createScenarioServices } = await import('./helpers/vendorInvoiceScenario.js');
const { findChrome, launchBrowser, screenshotDir, startFiorix, ui, watchPage } = await import('./helpers/generatedAppHarness.js');
const { runProjectTests } = await import('../src/generation/cap/capProcessRunner.js');

const skip = findChrome() ? false : 'Chrome/Chromium not found (set CHROME_PATH)';
const SLUG = 'zfi-vendinv';
const SERVICE = '/odata/v4/vendor-invoice';
const basic = (u) => `Basic ${Buffer.from(`${u}:${u}`).toString('base64')}`;

describe('Sprint 13 — generated application end to end (ZFI_VENDINV)', { skip }, () => {
  let svc;
  let fx;
  let browser;
  let projectId;
  let shots;
  let page;
  let context;
  let invoiceId;
  let problems;
  const steps = [];
  const content = (p) => `/api/v1/generation/projects/${projectId}/application-runtime/content${p}`;
  const cookieHeader = () => `${fx.cookie.name}=${fx.cookie.value}`;
  const api = async (p, user = 'apclerk', init = {}) => {
    const r = await fetch(`${fx.baseUrl}${content(`${SERVICE}${p}`)}`, { ...init, headers: { cookie: cookieHeader(), authorization: basic(user), 'content-type': 'application/json', ...(init.headers || {}) } });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: r.status, body };
  };
  const shot = async (name, p = page) => { await p.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const record = (n, title, detail) => { steps.push({ n, title, detail }); };
  const fill = async (id, v, p = page) => { const el = p.locator(`[id$="--${id}-inner"]`); await el.fill(v); await el.press('Tab'); };
  const select = async (id, text, p = page) => { await p.click(ui(id)); await p.locator(`.sapMSelectList li:has-text("${text}")`).first().click(); };
  const persona = async (user, p = page) => {
    await p.click(ui('personaSelect'));
    await p.locator(`.sapMSelectList li:has-text("${user} —")`).first().click();
    await p.waitForFunction((u) => (document.querySelector('[id$="--personaSelect"]')?.innerText || '').includes(u), user);
    await p.waitForTimeout(800);
  };
  const messageBox = async (p = page) => {
    await p.waitForSelector('.sapMMessageBox', { timeout: 15000 });
    const t = (await p.locator('.sapMMessageBox').innerText()).replace(/\s+/g, ' ');
    return t;
  };
  const closeMessageBox = async (p = page) => { await p.locator('.sapMMessageBox button').first().click(); await p.waitForTimeout(300); };
  const listRows = (p = page) => p.locator(`${ui('table-listUl')} tbody tr.sapMLIB`);

  before(async () => {
    svc = createScenarioServices();
    ({ projectId } = await buildVendorInvoiceApplication(svc));
    fx = await startFiorix(svc);
    const r = await fx.json(`/api/v1/generation/projects/${projectId}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ mode: 'mock', wait: true }) });
    assert.equal(r.body.runtime.status, 'RUNNING', JSON.stringify(r.body.runtime.error));
    browser = await launchBrowser();
    shots = screenshotDir('gate13');
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([fx.cookie]);
    await context.addInitScript(() => { if (!localStorage.getItem('fiorix.zfivendinv.persona')) localStorage.setItem('fiorix.zfivendinv.persona', 'apclerk'); });
    page = await context.newPage();
    problems = watchPage(page);
  });

  after(async () => {
    if (process.env.FIORIX_SCREENSHOT_DIR) fs.writeFileSync(path.join(shots, 'steps.json'), JSON.stringify(steps, null, 2));
    if (browser) await browser.close();
    if (fx) await fx.close();
    if (svc) fs.rmSync(svc.rootDir, { recursive: true, force: true });
  });

  it('1–2. launches the generated Fiori application and shows the five seeded invoices', async () => {
    await page.goto(`${fx.baseUrl}${content(`/app/${SLUG}/index.html`)}`);
    await page.waitForFunction(() => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length === 5, null, { timeout: 60000 });
    await page.waitForFunction(() => /\(5\)/.test(document.querySelector('[id$="--tableTitle"]')?.innerText || ''));
    const numbers = await listRows().locator('td:nth-child(2)').allInnerTexts();
    assert.deepEqual(numbers.map((n) => n.trim()), ['INV-2026-0001', 'INV-2026-0002', 'INV-2026-0003', 'INV-2026-0004', 'INV-2026-0005']);
    await shot('01-list-report-seeded');
    record(1, 'Launch the generated Fiori application', 'SAPUI5 1.136 app served by its CAP server through the FioriX preview proxy');
    record(2, 'Display the five seeded invoices', numbers.join(', '));
  });

  it('3. opens an invoice detail page with its line items', async () => {
    await listRows().nth(1).click();
    await page.waitForSelector(ui('objectTitle'));
    await page.waitForFunction(() => document.querySelector('[id$="--objectTitle"]')?.innerText === 'INV-2026-0002');
    await page.waitForFunction(() => document.querySelectorAll('[id$="--invoiceItemsTable-listUl"] tbody tr.sapMLIB').length >= 1);
    assert.match(await page.locator(ui('headerStatus')).innerText(), /Submitted/);
    await shot('03-object-page');
    record(3, 'Open an invoice detail page', 'INV-2026-0002 object page: header, status, general section, items table');
    await page.click(ui('breadcrumbList'));
    await listRows().first().waitFor();
  });

  it('4–6. creates a new invoice with multiple line items and saves it', async () => {
    await page.click(ui('createButton'));
    await page.waitForSelector(`${ui('saveButton')}:visible`);
    await fill('fieldInvoiceNumber', 'INV-E2E-0001');
    await fill('fieldVendorId', 'V4711');
    await fill('fieldVendorName', 'Alpine Logistics AG');
    await fill('fieldInvoiceDate', 'Nov 20, 2026');
    await fill('fieldAmount', '1450.75');
    await select('fieldCurrency', 'CHF');
    record(4, 'Create a new invoice', 'Create → object page in create mode; header fields entered');
    for (let i = 0; i < 2; i += 1) await page.click(ui('addInvoiceItemButton'));
    const rows = page.locator(`${ui('invoiceItemsTable-listUl')} tbody tr.sapMLIB`);
    await page.waitForFunction(() => document.querySelectorAll('[id$="--invoiceItemsTable-listUl"] tbody tr.sapMLIB').length === 2);
    for (const [i, [desc, qty, price]] of [['Customs clearance', '1', '950.75'], ['Storage fee', '2', '250']].entries()) {
      const inputs = rows.nth(i).locator('input:visible');
      await inputs.nth(1).fill(desc); await inputs.nth(2).fill(qty); await inputs.nth(3).fill(price);
      await inputs.nth(3).press('Tab');
    }
    assert.deepEqual(await rows.locator('input:visible').evaluateAll((els) => els.filter((_, i) => i % 5 === 0).map((e) => e.value)), ['10', '20'], 'item numbers proposed by the UI');
    await shot('04-create-with-items');
    record(5, 'Add multiple line items', '2 items via “Add Invoice Item”: item numbers 10/20 proposed');
    await page.click(ui('saveButton'));
    await page.waitForFunction(() => document.querySelector('[id$="--objectTitle"]')?.innerText === 'INV-E2E-0001' && !document.querySelector('[id$="--saveButton"]')?.offsetParent, null, { timeout: 30000 });
    invoiceId = decodeURIComponent(page.url().match(/VendorInvoice\(([^)]+)\)/)[1]);
    await shot('06-saved');
    record(6, 'Save the invoice', `deep create in one request; navigated to VendorInvoice(${invoiceId})`);
  });

  it('7. reads the saved invoice back from CAP', async () => {
    const r = await api(`/VendorInvoice(${invoiceId})?$expand=invoiceItems($orderby=ItemNo)`);
    assert.equal(r.status, 200);
    assert.equal(r.body.InvoiceNumber, 'INV-E2E-0001');
    assert.equal(r.body.Currency, 'CHF');
    assert.equal(r.body.Amount, 1450.75);
    assert.equal(r.body.Status, 'DRAFT');
    assert.deepEqual(r.body.invoiceItems.map((i) => [i.ItemNo, i.Description, i.Quantity, i.UnitPrice]), [[10, 'Customs clearance', 1, 950.75], [20, 'Storage fee', 2, 250]]);
    record(7, 'Read the saved invoice back from CAP', `GET VendorInvoice(${invoiceId})?$expand=invoiceItems → DRAFT, 2 items`);
  });

  it('8. edits supported fields and items', async () => {
    await page.click(ui('editButton'));
    await page.waitForSelector(`${ui('saveButton')}:visible`);
    await fill('fieldVendorName', 'Alpine Logistics AG (Zurich)');
    await fill('fieldCostCenter', 'CC4100');
    await page.click(ui('addInvoiceItemButton'));
    const rows = page.locator(`${ui('invoiceItemsTable-listUl')} tbody tr.sapMLIB`);
    await page.waitForFunction(() => document.querySelectorAll('[id$="--invoiceItemsTable-listUl"] tbody tr.sapMLIB').length === 3);
    const inputs = rows.nth(2).locator('input:visible');
    await inputs.nth(1).fill('Handling surcharge'); await inputs.nth(2).fill('1'); await inputs.nth(3).fill('35');
    await inputs.nth(3).press('Tab');
    await shot('08-edit');
    await page.click(ui('saveButton'));
    await page.waitForFunction(() => !document.querySelector('[id$="--saveButton"]')?.offsetParent, null, { timeout: 30000 });
    const r = await api(`/VendorInvoice(${invoiceId})?$expand=invoiceItems`);
    assert.equal(r.body.VendorName, 'Alpine Logistics AG (Zurich)');
    assert.equal(r.body.CostCenter, 'CC4100');
    assert.equal(r.body.invoiceItems.length, 3);
    // cancel discards
    await page.click(ui('editButton'));
    await fill('fieldVendorName', 'SHOULD NOT BE SAVED');
    await page.click(ui('cancelButton'));
    assert.equal((await api(`/VendorInvoice(${invoiceId})`)).body.VendorName, 'Alpine Logistics AG (Zurich)');
    assert.match(await page.locator(ui('fieldVendorNameDisplay')).innerText(), /Alpine Logistics AG \(Zurich\)/);
    record(8, 'Edit supported fields', 'vendor name + cost center changed, 3rd item added, saved in one batch; Cancel discards');
  });

  it('9. filters and searches the invoice list', async () => {
    await page.click(ui('breadcrumbList'));
    await listRows().first().waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length === 6);
    await page.locator('[id$="--searchField-I"]').fill('Zurich');
    await page.locator('[id$="--searchField-I"]').press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length === 1);
    await shot('09a-search');
    await page.click(ui('clearButton'));
    await page.click(ui('filterStatus-arrow'));
    await page.locator('.sapMPopover li:has-text("Submitted")').first().click();
    await page.keyboard.press('Escape');
    await page.click(ui('goButton'));
    await page.waitForFunction(() => /\(2\)/.test(document.querySelector('[id$="--tableTitle"]')?.innerText || ''));
    const statuses = await listRows().locator('td:nth-child(5)').allInnerTexts();
    assert.ok(statuses.every((s) => /Submitted/.test(s)), statuses.join());
    await shot('09b-status-filter');
    // empty state
    await page.locator('[id$="--searchField-I"]').fill('NO-SUCH-INVOICE');
    await page.locator('[id$="--searchField-I"]').press('Enter');
    await page.waitForFunction(() => /No vendor invoices found/.test(document.querySelector('[id$="--table"]')?.innerText || ''));
    await shot('09c-empty-state');
    await page.click(ui('clearButton'));
    await page.waitForFunction(() => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length === 6);
    // sorting
    await page.click(ui('sortButton'));
    await page.locator('.sapMDialog li:has-text("Amount")').first().click();
    await page.locator('.sapMDialog li:has-text("Descending")').first().click();
    await page.locator('.sapMDialog button:has-text("OK")').click();
    await page.waitForTimeout(1200);
    const amounts = (await listRows().locator('td:nth-child(4)').allInnerTexts()).map((a) => Number(a.replace(/,/g, '')));
    assert.deepEqual(amounts, [...amounts].sort((a, b) => b - a));
    record(9, 'Filter and search the invoice list', 'search “Zurich” → 1; status filter Submitted → 2; empty state; sort by amount descending');
  });

  it('10. submits the invoice', async () => {
    await page.goto(`${fx.baseUrl}${content(`/app/${SLUG}/index.html#/VendorInvoice(${invoiceId})`)}`);
    await page.waitForSelector(`${ui('actionSubmit')}:visible`, { timeout: 30000 });
    assert.equal(await page.locator(`${ui('actionApprove')}:visible`).count(), 0, 'clerk does not see Approve');
    await page.click(ui('actionSubmit'));
    await page.locator('.sapMDialog button:has-text("OK")').click();
    await page.waitForFunction(() => /Submitted/.test(document.querySelector('[id$="--headerStatus"]')?.innerText || ''), null, { timeout: 15000 });
    assert.equal((await api(`/VendorInvoice(${invoiceId})`)).body.Status, 'SUBMITTED');
    await shot('10-submitted');
    record(10, 'Submit an invoice', 'clerk: Submit (confirmation) → SUBMITTED');
  });

  it('11. rejects the invoice with a mandatory reason', async () => {
    await persona('apapprover');
    await page.waitForSelector(`${ui('actionReject')}:visible`);
    assert.equal(await page.locator(`${ui('editButton')}:visible`).count(), 0, 'approver has no UPDATE grant');
    await page.click(ui('actionReject'));
    await page.click('[id$="--dialogConfirm_reject"]');
    await page.waitForFunction(() => document.querySelector('textarea[id$="--param_reject_reason-inner"]')?.getAttribute('aria-invalid') === 'true');
    await shot('11a-reject-reason-required');
    assert.equal((await api(`/VendorInvoice(${invoiceId})`)).body.Status, 'SUBMITTED', 'nothing sent without a reason');
    await fill('param_reject_reason', 'PO reference missing on the invoice');
    await page.click('[id$="--dialogConfirm_reject"]');
    await page.waitForFunction(() => /Rejected/.test(document.querySelector('[id$="--headerStatus"]')?.innerText || ''), null, { timeout: 15000 });
    const r = await api(`/VendorInvoice(${invoiceId})`, 'apapprover');
    assert.equal(r.body.Status, 'REJECTED');
    assert.equal(r.body.ApprovalNote, 'PO reference missing on the invoice');
    await shot('11b-rejected');
    record(11, 'Reject an invoice with a mandatory reason', 'empty reason refused in the dialog; with reason → REJECTED, note stored');
  });

  it('12. resubmits the invoice', async () => {
    await persona('apclerk');
    await page.waitForSelector(`${ui('actionSubmit')}:visible`);
    await page.click(ui('actionSubmit'));
    await page.locator('.sapMDialog button:has-text("OK")').click();
    await page.waitForFunction(() => /Submitted/.test(document.querySelector('[id$="--headerStatus"]')?.innerText || ''), null, { timeout: 15000 });
    assert.equal((await api(`/VendorInvoice(${invoiceId})`)).body.Status, 'SUBMITTED');
    record(12, 'Resubmit the invoice', 'clerk: REJECTED → SUBMITTED');
  });

  let staleContext;
  let stalePage;
  it('13. approves it with an authorised approver', async () => {
    await persona('apapprover');
    staleContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await staleContext.addCookies([fx.cookie]);
    await staleContext.addInitScript(() => localStorage.setItem('fiorix.zfivendinv.persona', 'apapprover'));
    stalePage = await staleContext.newPage();
    await stalePage.goto(page.url());
    await stalePage.waitForSelector(`${ui('actionApprove')}:visible`, { timeout: 30000 });
    await page.click(ui('actionApprove'));
    await fill('param_approve_note', 'Released for payment');
    await page.click('[id$="--dialogConfirm_approve"]');
    await page.waitForFunction(() => /Approved/.test(document.querySelector('[id$="--headerStatus"]')?.innerText || ''), null, { timeout: 15000 });
    const r = await api(`/VendorInvoice(${invoiceId})`, 'apapprover');
    assert.equal(r.body.Status, 'APPROVED');
    assert.equal(r.body.ApprovalNote, 'Released for payment');
    assert.equal(await page.locator(`${ui('actionApprove')}:visible`).count(), 0, 'Approve no longer offered');
    await shot('13-approved');
    record(13, 'Approve with an authorised approver', 'approver: Approve with note → APPROVED; action no longer offered');
  });

  it('14. refuses a repeated approval', async () => {
    await stalePage.click(ui('actionApprove'));
    await stalePage.click('[id$="--dialogConfirm_approve"]');
    const msg = await messageBox(stalePage);
    assert.match(msg, /Approve is not allowed in status APPROVED/);
    await shot('14-approve-twice-refused', stalePage);
    await staleContext.close();
    const again = await api(`/VendorInvoice(${invoiceId})/VendorInvoiceService.approve`, 'apapprover', { method: 'POST', body: '{}' });
    assert.equal(again.status, 409);
    record(14, 'Verify that repeated approval is refused', 'stale second tab → backend 409 shown in the UI; direct call → 409');
  });

  it('15. returns 403 for unauthorised role actions', async () => {
    // From inside the running app, with the UI's own OData model credentials:
    const asApprover = await page.evaluate(async (svcPath) => {
      const model = window.sap.ui.core.Element.getElementById(document.querySelector('[id$="--objectPage"]').id).getModel();
      const headers = model.getHttpHeaders();
      const base = model.getServiceUrl();
      const r = await fetch(`${base}VendorInvoice`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ InvoiceNumber: 'X', VendorId: 'V', InvoiceDate: '2026-11-01', Amount: 1, Currency: 'EUR' }) });
      return { status: r.status, svc: svcPath };
    }, SERVICE);
    assert.equal(asApprover.status, 403, 'approver may not create');
    await page.goto(`${fx.baseUrl}${content(`/app/${SLUG}/index.html`)}`);
    await listRows().first().waitFor();
    assert.equal(await page.locator(`${ui('createButton')}:visible`).count(), 0, 'approver sees no Create button');
    await persona('apclerk');
    assert.equal(await page.locator(`${ui('createButton')}:visible`).count(), 1);
    const clerkApproves = await api('/VendorInvoice?$filter=Status eq \'SUBMITTED\'&$top=1');
    const target = clerkApproves.body.value[0].ID;
    const r = await api(`/VendorInvoice(${target})/VendorInvoiceService.approve`, 'apclerk', { method: 'POST', body: '{}' });
    assert.equal(r.status, 403);
    assert.match(r.body.error.message, /requires role APApprover|Forbidden/);
    await persona('viewer');
    assert.equal(await page.locator(`${ui('createButton')}:visible`).count(), 0);
    await shot('15-viewer-read-only');
    await persona('apclerk');
    record(15, 'Verify unauthorised role actions return 403', 'approver create → 403 (from the app); clerk approve → 403; controls hidden per role');
  });

  it('16. shows business validation failures from the backend', async () => {
    await page.click(ui('createButton'));
    await page.waitForSelector(`${ui('saveButton')}:visible`);
    await page.click(ui('saveButton'));
    assert.match(await messageBox(), /Fill in the required fields: Invoice Number, Vendor, Invoice Date, Amount, Currency/);
    await closeMessageBox();
    await fill('fieldInvoiceNumber', 'INV-BAD-1'); await fill('fieldVendorId', 'V1'); await fill('fieldInvoiceDate', 'Nov 1, 2026'); await fill('fieldAmount', '0');
    await select('fieldCurrency', 'EUR');
    await page.click(ui('saveButton'));
    assert.match(await messageBox(), /Amount must be greater than 0/);
    await shot('16a-validation-amount');
    await closeMessageBox();
    assert.match(await page.locator(ui('fieldAmount')).getAttribute('class'), /sapMInputBaseState/);
    await fill('fieldAmount', '25000');
    await page.click(ui('saveButton'));
    assert.match(await messageBox(), /Cost center is required for invoices above 10,000/);
    await closeMessageBox();
    const future = new Date(Date.now() + 40 * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    await fill('fieldAmount', '100'); await fill('fieldInvoiceDate', future);
    await page.click(ui('saveButton'));
    assert.match(await messageBox(), /Invoice date must not be in the future/);
    await shot('16b-validation-future-date');
    await closeMessageBox();
    await page.click(ui('cancelButton'));
    const bad = await api("/VendorInvoice?$filter=InvoiceNumber eq 'INV-BAD-1'");
    assert.equal(bad.body.value.length, 0, 'nothing invalid was stored');
    record(16, 'Verify business validation failures', 'required fields (client), amount > 0, cost center above 10,000, invoice date not in future (backend messages); nothing stored');
  });

  it('17–18. restarts the backend; records and status changes persist', async () => {
    const before = await api('/VendorInvoice?$count=true&$top=0');
    const r = await fx.json(`/api/v1/generation/projects/${projectId}/application-runtime/restart`, { method: 'POST' });
    assert.equal(r.body.runtime.status, 'RUNNING');
    assert.equal(r.body.runtime.runningStatus.database.seededOnThisStart, false);
    record(17, 'Restart the backend', `CAP process restarted (restarts=${r.body.runtime.restarts}); database kept`);
    await page.goto(`${fx.baseUrl}${content(`/app/${SLUG}/index.html#/VendorInvoice(${invoiceId})`)}`);
    await page.waitForFunction(() => document.querySelector('[id$="--objectTitle"]')?.innerText === 'INV-E2E-0001', null, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelectorAll('[id$="--invoiceItemsTable-listUl"] tbody tr.sapMLIB').length === 3);
    assert.match(await page.locator(ui('headerStatus')).innerText(), /Approved/);
    const after = await api(`/VendorInvoice(${invoiceId})?$expand=invoiceItems`);
    assert.equal(after.body.Status, 'APPROVED');
    assert.equal(after.body.ApprovalNote, 'Released for payment');
    assert.equal(after.body.invoiceItems.length, 3);
    assert.equal((await api('/VendorInvoice?$count=true&$top=0')).body['@odata.count'], before.body['@odata.count']);
    await shot('18-after-restart');
    record(18, 'Confirm persisted records and status changes', `after restart: INV-E2E-0001 APPROVED with note and 3 items; ${before.body['@odata.count']} invoices`);
  });

  it('shows loading-error and retry states when the backend request fails', async () => {
    await page.goto(`${fx.baseUrl}${content(`/app/${SLUG}/index.html`)}`);
    await listRows().first().waitFor();
    await page.route('**/odata/v4/vendor-invoice/$batch', (route) => route.fulfill({ status: 503, contentType: 'text/plain', body: 'unavailable' }));
    await page.locator('[id$="--searchField-I"]').fill('INV'); // a changed query always issues a new request
    await page.locator('[id$="--searchField-I"]').press('Enter');
    await page.waitForFunction(() => /could not be loaded/.test(document.querySelector('[id$="--loadError"]')?.innerText || ''), null, { timeout: 15000 });
    assert.match(await page.locator(ui('loadError')).innerText(), /could not be loaded/);
    await shot('state-load-error');
    await page.unroute('**/odata/v4/vendor-invoice/$batch');
    await page.locator(`${ui('loadError')} a`).click();
    await page.waitForSelector(`${ui('loadError')}`, { state: 'hidden', timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length >= 6, null, { timeout: 15000 });
  });

  it('adapts the layout to a phone-size screen', async () => {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.addCookies([fx.cookie]);
    const p = await phone.newPage();
    await p.goto(`${fx.baseUrl}${content(`/app/${SLUG}/index.html`)}`);
    await p.waitForSelector(`${ui('table-listUl')} tbody tr.sapMLIB`, { timeout: 60000 });
    await p.waitForFunction(() => document.querySelectorAll('.sapMListTblSubRow').length > 0, null, { timeout: 15000 }).catch(() => {});
    const popin = await p.locator('.sapMListTblSubRow').count();
    assert.ok(popin > 0, 'columns beyond the first two move into pop-in rows on small screens');
    await p.screenshot({ path: path.join(shots, 'state-phone-list.png') });
    await phone.close();
  });

  it('produced no uncaught browser errors during the scenario', () => {
    // UI5 logs every failed request (expected 400s from validation, the injected 503) to the console;
    // what must never happen is an uncaught exception or an unexpected server error.
    const unexpected = problems.filter((x) => x.startsWith('pageerror:') || (x.startsWith('HTTP 5') && !/\$batch/.test(x)));
    assert.deepEqual(unexpected, []);
  });
});

describe('Sprint 13 — the generated project’s own test suites', { skip }, () => {
  let svc;
  let fx;
  let dir;

  before(async () => {
    svc = createScenarioServices();
    const { projectId } = await buildVendorInvoiceApplication(svc);
    fx = await startFiorix(svc);
    const r = await fx.json(`/api/v1/generation/projects/${projectId}/application-runtime/start`, { method: 'POST', body: JSON.stringify({ wait: true }) });
    assert.equal(r.body.runtime.status, 'RUNNING');
    const rec = [...fx.runtimes.runtimes.values()][0];
    dir = rec.dir;
    await fx.runtimes.stop(projectId, ANALYST);
  });

  after(async () => {
    if (fx) await fx.close();
    if (svc) fs.rmSync(svc.rootDir, { recursive: true, force: true });
  });

  it('backend suite (npm test) passes in the preview workspace', () => {
    const t = runProjectTests(dir);
    assert.equal(t.fail, 0, t.output.slice(-3000));
    assert.ok(t.pass >= 20, `${t.pass} passed`);
  });

  it('browser UI suite (npm run test:ui) passes against the built app', () => {
    const env = { ...process.env, CHROME_PATH: findChrome() };
    delete env.NODE_TEST_CONTEXT;
    delete env.CDS_ENV;
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', `app/${SLUG}/test/ui.test.mjs`], { cwd: dir, env, encoding: 'utf8', timeout: 300000 });
    const count = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] || 0);
    assert.equal(count('fail'), 0, r.stdout.slice(-3000) + r.stderr.slice(-1500));
    assert.equal(count('skipped'), 0, 'UI tests must not skip when Chrome and the build are present');
    assert.ok(count('pass') >= 2);
  });
});

describe('Sprint 13 — FioriX review workflow in the real FioriX frontend', { skip }, () => {
  let svc;
  let fx;
  let browser;
  let shots;
  let projectId;
  let page;

  before(async () => {
    if (!fs.existsSync(path.join(REPO, 'frontend/dist/index.html'))) {
      const b = spawnSync('npm', ['--prefix', path.join(REPO, 'frontend'), 'run', 'build'], { encoding: 'utf8', timeout: 300000 });
      assert.equal(b.status, 0, b.stdout + b.stderr);
    }
    svc = createScenarioServices();
    ({ projectId } = await buildApprovedVendorInvoiceSpec(svc, { approve: false }));
    await svc.applicationSpecService.submitForReview(projectId, ANALYST);
    fx = await startFiorix(svc);
    const login = await fetch(`${fx.baseUrl}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin', password: process.env.FIORIFY_DEV_ADMIN_PASSWORD || 'fiorify-dev-admin-fixture' }) });
    const session = await login.json();
    assert.equal(login.status, 200, JSON.stringify(session));
    browser = await launchBrowser();
    shots = screenshotDir('gate13-fiorix');
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript((s) => {
      localStorage.setItem('fiorify_auth_token', s.token);
      localStorage.setItem('fiorify_auth_session', JSON.stringify({ ...s.user, token: s.token }));
      localStorage.setItem('fiorify_studio_onboarding_seen', '1');
    }, session);
    page = await context.newPage();
  });

  after(async () => {
    if (browser) await browser.close();
    if (fx) await fx.close();
    if (svc) fs.rmSync(svc.rootDir, { recursive: true, force: true });
  });

  const open = (view) => page.goto(`${fx.baseUrl}/generation-studio?projectId=${encodeURIComponent(projectId)}&view=${view}`);

  it('reviews evidence findings with persisted decisions', async () => {
    await open('requirements');
    const panel = page.getByTestId('findings-review-panel');
    await panel.waitFor({ timeout: 60000 });
    await page.getByTestId('findings-awaiting').waitFor();
    await panel.locator('select[aria-label="Filter by review status"]').selectOption('ACCEPTED');
    await panel.locator('tbody tr').first().waitFor();
    const accepted = await panel.locator('tbody tr').count();
    assert.ok(accepted > 10, `${accepted} accepted findings listed`);
    const first = panel.locator('tbody tr').first();
    const findingRowId = await first.getAttribute('data-testid');
    await first.locator('button:has-text("Undo")').click();
    await panel.locator('select[aria-label="Filter by review status"]').selectOption('PROPOSED');
    await panel.locator(`[data-testid="${findingRowId}"] button:has-text("Accept")`).click();
    await panel.locator('select[aria-label="Filter by review status"]').selectOption('ACCEPTED');
    await panel.locator(`[data-testid="${findingRowId}"]`).waitFor();
    await panel.screenshot({ path: path.join(shots, 'fiorix-01-findings-review.png') });
    const intel = await fx.json(`/api/v1/generation/projects/${projectId}/evidence-intelligence`);
    assert.equal(intel.body.findings.find((f) => `finding-${f.findingId}` === findingRowId).reviewStatus, 'ACCEPTED');
  });

  it('approves the specification as a second user on behalf of the customer', async () => {
    await open('application-spec');
    const panel = page.getByTestId('spec-review-panel');
    await panel.waitFor({ timeout: 60000 });
    await page.getByTestId('spec-status').filter({ hasText: 'IN_REVIEW' }).waitFor();
    await panel.screenshot({ path: path.join(shots, 'fiorix-02-spec-in-review.png') });
    await panel.locator('input[aria-label="Approved on behalf of (customer)"]').fill('Demo Customer AG — AP process owner');
    await panel.locator('button:has-text("Approve")').click();
    await page.getByTestId('spec-approved-version').filter({ hasText: 'Approved v1' }).waitFor({ timeout: 30000 });
    const spec = await fx.json(`/api/v1/generation/projects/${projectId}/application-spec`);
    assert.equal(spec.body.latestApprovedVersion, 1);
    assert.equal(spec.body.history.at(-1).action, 'APPROVED');
  });

  it('generates and reviews the application design', async () => {
    const panel = page.getByTestId('design-review-panel');
    await panel.locator('button:has-text("Generate design from approved specification")').click();
    await page.getByTestId('design-version').filter({ hasText: 'Design v1' }).waitFor({ timeout: 60000 });
    assert.match(await panel.innerText(), /VendorInvoiceObjectPage/);
    assert.match(await panel.innerText(), /UI-TECHNOLOGY|Freestyle SAPUI5/);
    await panel.screenshot({ path: path.join(shots, 'fiorix-03-design-review.png') });
  });

  it('generates the application and runs it inside the FioriX preview panel', async () => {
    await open('ui-generator');
    const build = page.getByTestId('application-build-panel');
    await build.waitFor({ timeout: 60000 });
    await page.getByTestId('build-application').click();
    await page.getByTestId('build-steps').waitFor({ timeout: 300000 });
    assert.match(await page.getByTestId('build-steps').innerText(), /SAPUI5_APPLICATION: DONE/);
    await build.screenshot({ path: path.join(shots, 'fiorix-04-application-build.png') });
    await open('preview-validation');
    await page.getByTestId('runtime-start').click();
    await page.getByTestId('runtime-frame').waitFor({ timeout: 600000 });
    assert.match(await page.getByTestId('runtime-parity').innerText(), /VERIFIED/);
    assert.match(await page.getByTestId('runtime-mode').innerText(), /MOCK/);
    const frame = page.frameLocator('[data-testid="runtime-frame"]');
    await frame.locator('[id$="--table-listUl"] tbody tr.sapMLIB').nth(4).waitFor({ timeout: 60000 });
    assert.equal(await frame.locator('[id$="--table-listUl"] tbody tr.sapMLIB').count(), 5);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(shots, 'fiorix-05-preview-panel.png'), fullPage: true });
  });
});
