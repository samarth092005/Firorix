/**
 * Sprint 11 (Gate 11) — SAPUI5 application generated from the approved
 * specification and application design, for the custom transaction
 * ZFI_VENDINV. Static and contract checks; the real UI5 build, browser
 * rendering and runtime behaviour are covered by the generated-app lane
 * (sprint12/13/14 tests).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.FIORIX_RUNTIME_CACHE_DIR = process.env.FIORIX_RUNTIME_CACHE_DIR || path.join(os.tmpdir(), 'fiorix-runtime-cache');

const { ANALYST, APPROVER, buildApprovedVendorInvoiceSpec, buildVendorInvoiceApplication, createScenarioServices } = await import('./helpers/vendorInvoiceScenario.js');
const { FioriGeneratorEngine } = await import('../src/generation/fiori/fioriGeneratorEngine.js');
const { createApplicationDesignService } = await import('../src/generation/design/applicationDesignService.js');
const { ArtifactRegistry } = await import('../src/generation/artifacts/artifactRegistry.js');
const { defaultCapFioriContractExtractor } = await import('../src/generation/fiori/capFioriContractExtractor.js');
const { generateDesignDrivenUi5App, OPENUI5_VERSION } = await import('../src/generation/fiori/designDrivenUi5Generator.js');
const { validateDesignDrivenUi5, checkXmlWellFormed } = await import('../src/generation/fiori/designDrivenUi5Validator.js');
const { ApplicationReleaseService, fingerprintOf } = await import('../src/generation/runtime/applicationReleaseService.js');

const SLUG = 'zfi-vendinv';
const W = `app/${SLUG}/webapp`;

describe('Sprint 11 — genuine SAPUI5 application generation (ZFI_VENDINV)', () => {
  let svc;
  let projectId;
  let ui;
  let files;

  before(async () => {
    svc = createScenarioServices();
    ({ projectId, ui } = await buildVendorInvoiceApplication(svc));
    const project = await svc.projectStore.getProject(projectId);
    files = new Map(Object.values(project.artifactRegistry.artifacts).filter((a) => a.status !== 'RETIRED').map((a) => [a.filePath, a.content]));
  });

  after(() => fs.rmSync(svc.rootDir, { recursive: true, force: true }));

  it('generates a real SAPUI5 project structure from the approved spec and design', () => {
    assert.equal(ui.validation.status, 'VALID', JSON.stringify(ui.validation.findings, null, 1));
    assert.equal(ui.contract.technology, 'SAPUI5_FREESTYLE');
    assert.deepEqual(ui.contract.floorplans, [{ entity: 'VendorInvoice', floorplan: 'LIST_REPORT_OBJECT_PAGE' }]);
    for (const f of [
      `app/${SLUG}/package.json`, `app/${SLUG}/ui5.yaml`, `app/${SLUG}/README.md`, `app/${SLUG}/test/ui.test.mjs`,
      `${W}/index.html`, `${W}/manifest.json`, `${W}/Component.js`, `${W}/i18n/i18n.properties`, `${W}/css/style.css`,
      `${W}/model/appConfig.js`, `${W}/model/formatter.js`,
      `${W}/controller/BaseController.js`, `${W}/controller/App.controller.js`, `${W}/view/App.view.xml`,
      `${W}/view/VendorInvoiceList.view.xml`, `${W}/controller/VendorInvoiceList.controller.js`,
      `${W}/view/VendorInvoiceObjectPage.view.xml`, `${W}/controller/VendorInvoiceObjectPage.controller.js`,
      `${W}/view/InvoiceItemObjectPage.view.xml`, `${W}/controller/InvoiceItemObjectPage.controller.js`,
      `${W}/view/NotFound.view.xml`, 'package-lock.json'
    ]) assert.ok(files.has(f), `missing ${f}`);
    const ui5 = files.get(`app/${SLUG}/ui5.yaml`);
    assert.match(ui5, /name: OpenUI5/);
    assert.match(ui5, new RegExp(`version: "${OPENUI5_VERSION.replace(/\./g, '\\.')}"`));
    assert.match(files.get(`${W}/index.html`), /src="resources\/sap-ui-core\.js"/, 'bootstrap from the local UI5 build, not a CDN');
  });

  it('wires the manifest to the actual CAP OData V4 service with routing for every designed page', () => {
    const manifest = JSON.parse(files.get(`${W}/manifest.json`));
    assert.equal(manifest['sap.app'].id, 'fiorix.zfivendinv');
    assert.deepEqual(manifest['sap.app'].dataSources.mainService, { uri: '../../odata/v4/vendor-invoice/', type: 'OData', settings: { odataVersion: '4.0' } });
    const capPkg = JSON.parse(files.get('package.json'));
    assert.equal(capPkg.fiorix.servicePath, '/odata/v4/vendor-invoice');
    assert.deepEqual(capPkg.workspaces, ['app/*']);
    const routes = Object.fromEntries(manifest['sap.ui5'].routing.routes.map((r) => [r.name, r.pattern]));
    assert.deepEqual(routes, {
      VendorInvoiceList: ':?query:',
      VendorInvoiceCreate: 'VendorInvoice/new',
      VendorInvoiceObjectPage: 'VendorInvoice({key})',
      InvoiceItemObjectPage: 'VendorInvoice({key})/invoiceItems({key2})'
    });
    for (const r of manifest['sap.ui5'].routing.routes) assert.ok(manifest['sap.ui5'].routing.targets[r.target], r.target);
    assert.equal(manifest['sap.ui5'].models[''].settings.autoExpandSelect, true);
  });

  it('generates only the controls the specification supports', () => {
    const list = files.get(`${W}/view/VendorInvoiceList.view.xml`);
    const obj = files.get(`${W}/view/VendorInvoiceObjectPage.view.xml`);
    const objCtl = files.get(`${W}/controller/VendorInvoiceObjectPage.controller.js`);
    // list report: design columns, filters (incl. status), search, sort, paging, create
    for (const c of ['InvoiceNumber', 'VendorId', 'Amount', 'Status']) assert.match(list, new RegExp(`id="col${c}"`));
    for (const f of ['InvoiceNumber', 'VendorId', 'VendorName', 'InvoiceDate', 'Status']) assert.match(list, new RegExp(`id="filter${f}"`));
    assert.match(list, /<SearchField id="searchField"/);
    assert.match(list, /growing="true" growingThreshold="20"/);
    assert.match(list, /id="createButton".*visible="\{ui>\/can\/VendorInvoice\/CREATE\}"/);
    // object page: lifecycle actions limited to roles and source statuses
    assert.match(obj, /id="actionSubmit"[\s\S]*?\['DRAFT','REJECTED'\]\.indexOf\(%\{Status\}\)/);
    assert.match(obj, /id="actionApprove"[\s\S]*?ui>\/can\/action\/approve[\s\S]*?\['SUBMITTED'\]/);
    assert.match(obj, /id="actionReject"/);
    assert.doesNotMatch(obj, /id="deleteButton"/, 'no role has DELETE on VendorInvoice → no delete button');
    assert.match(obj, /mode="\{= \$\{ui>\/editMode\} &amp;&amp; \$\{ui>\/can\/InvoiceItem\/DELETE\}/, 'item rows deletable only with the DELETE grant');
    assert.match(obj, /id="addInvoiceItemButton"/);
    assert.match(objCtl, /"name":"reject","label":"Reject","parameters":\[\{"name":"reason","label":"Reason","mandatory":true/);
    assert.match(objCtl, /"name":"approve","label":"Approve","parameters":\[\{"name":"note","label":"Note","mandatory":false/);
    // value list for Currency comes from the approved IN validation, status from the status model
    assert.match(obj, /<Select visible="\{ui>\/editMode\}" id="fieldCurrency"[^>]*>.*key="EUR".*key="USD".*key="CHF"/);
    assert.match(files.get(`${W}/model/formatter.js`), /"APPROVED":"Success"/);
    // read-only fields have no edit control
    assert.doesNotMatch(obj, /id="fieldApprovalNote"[^D]/);
    assert.doesNotMatch(obj, /id="fieldStatus"[^DL]/);
  });

  it('derives UI visibility from the approved authorizations (backend still enforces)', async () => {
    const cfgSrc = files.get(`${W}/model/appConfig.js`);
    const cfg = JSON.parse(cfgSrc.slice(cfgSrc.indexOf('Object.freeze(') + 14, cfgSrc.lastIndexOf(');\n});')));
    assert.deepEqual(cfg.grants.VendorInvoice, { APClerk: ['READ', 'CREATE', 'UPDATE'], APApprover: ['READ'] });
    assert.deepEqual(cfg.grants.InvoiceItem, { APClerk: ['READ', 'CREATE', 'UPDATE', 'DELETE'], APApprover: ['READ'] });
    assert.deepEqual(cfg.actions.map((a) => [a.name, a.roles]), [['submit', ['APClerk']], ['approve', ['APApprover']], ['reject', ['APApprover']]]);
    assert.equal(cfg.roleNames.APClerk, 'AP Clerk');
    assert.equal(cfg.specification.version, 1);
  });

  it('resolves one npm lockfile for backend and frontend workspaces', () => {
    assert.equal(ui.runRecord.lockfile.status, 'RESOLVED');
    const lock = JSON.parse(files.get('package-lock.json'));
    assert.ok(lock.packages['node_modules/@sap/cds'], '@sap/cds locked');
    assert.ok(lock.packages['node_modules/@ui5/cli'], '@ui5/cli locked');
    assert.ok(lock.packages[`app/${SLUG}`], 'UI workspace in the lockfile');
  });

  it('records a generation release with inventory and fingerprint', async () => {
    const project = await svc.projectStore.getProject(projectId);
    const rel = project.applicationReleases.releases;
    assert.equal(rel.length, 1);
    const r = rel[0];
    assert.equal(r.generationId, ui.release.generationId);
    assert.equal(r.specification.version, 1);
    assert.equal(r.ui.appSlug, SLUG);
    assert.equal(r.fingerprintAlgorithm, undefined);
    assert.equal(r.sourceFingerprint, fingerprintOf(r.inventory));
    assert.ok(r.inventory.some((f) => f.path === 'srv/service.cds') && r.inventory.some((f) => f.path === `${W}/manifest.json`));
    assert.ok(!r.inventory.some((f) => /node_modules|\.sqlite|\/dist\//.test(f.path)));
    assert.equal(r.changes.added.length, r.fileCount);
  });

  it('regenerates idempotently: unchanged source produces no new release', async () => {
    const again = await new FioriGeneratorEngine(svc.projectStore).generateCapFioriApplication(projectId, {}, ANALYST);
    assert.equal(again.release.generationId, ui.release.generationId);
    assert.ok(again.runRecord.fileChanges.every((c) => c.change === 'UNCHANGED'), JSON.stringify(again.runRecord.fileChanges.filter((c) => c.change !== 'UNCHANGED')));
  });

  it('preserves customer edits on regeneration and reports them in the next release', async () => {
    let project = await svc.projectStore.getProject(projectId);
    const i18n = Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === `${W}/i18n/i18n.properties`);
    ArtifactRegistry.applyManualEdit(project, i18n.artifactId, i18n.content.replace('appTitle=Vendor Invoice Approval', 'appTitle=AP Invoice Desk'), 'Customer developer');
    await svc.projectStore.updateProject(projectId, { artifactRegistry: project.artifactRegistry, isEngineOperation: true }, ANALYST);
    const regen = await new FioriGeneratorEngine(svc.projectStore).generateCapFioriApplication(projectId, {}, ANALYST);
    const change = regen.runRecord.fileChanges.find((c) => c.filePath === `${W}/i18n/i18n.properties`);
    assert.equal(change.change, 'PRESERVED_MANUAL_EDIT');
    project = await svc.projectStore.getProject(projectId);
    assert.match(Object.values(project.artifactRegistry.artifacts).find((a) => a.filePath === `${W}/i18n/i18n.properties`).content, /appTitle=AP Invoice Desk/);
    const latest = project.applicationReleases.releases.at(-1);
    assert.notEqual(latest.generationId, ui.release.generationId);
    assert.deepEqual(latest.changes.modified, [`${W}/i18n/i18n.properties`]);
    assert.deepEqual(latest.customerModifiedFiles, [`${W}/i18n/i18n.properties`]);
    const cmp = new ApplicationReleaseService({ projectStore: svc.projectStore }).compare(project, ui.release.generationId, latest.generationId);
    assert.deepEqual(cmp.modified, [`${W}/i18n/i18n.properties`]);
  });

  it('is deterministic: the same contract yields byte-identical source', async () => {
    const project = await svc.projectStore.getProject(projectId);
    const contract = defaultCapFioriContractExtractor.extractFromDesign(project);
    const a = generateDesignDrivenUi5App(contract).files.map(([p, c]) => `${p}\n${c}`).join('\n');
    const b = generateDesignDrivenUi5App(contract).files.map(([p, c]) => `${p}\n${c}`).join('\n');
    assert.equal(a, b);
  });

  it('refuses stale inputs: newer approved spec without redesign, or CAP backend from an older spec', async () => {
    const r = await svc.requirementsService.createRequirement(projectId, {
      title: 'Unit price not negative', description: 'Unit price must not be negative.', category: 'VALIDATION', priority: 'MUST_HAVE', acceptanceCriteria: ['Refused'],
      ruleSpec: { ruleType: 'FIELD_VALIDATION', targetField: 'InvoiceItem.UnitPrice', operator: 'GE', threshold: 0, message: 'Unit price must not be negative.' }
    }, ANALYST);
    await svc.requirementsService.confirmRequirement(projectId, r.requirementId, 'CONFIRM', 'ok', ANALYST);
    await svc.requirementsService.approveRequirementsSpec(projectId, ANALYST);
    await svc.applicationSpecService.generateDraft(projectId, ANALYST);
    await svc.applicationSpecService.submitForReview(projectId, ANALYST);
    await svc.applicationSpecService.approve(projectId, { approvedOnBehalfOf: 'Demo Customer AG' }, APPROVER);
    const engine = new FioriGeneratorEngine(svc.projectStore);
    await assert.rejects(() => engine.generateCapFioriApplication(projectId, {}, ANALYST), { code: 'STALE_DESIGN' });
    await createApplicationDesignService(svc).generate(projectId, ANALYST);
    await assert.rejects(() => engine.generateCapFioriApplication(projectId, {}, ANALYST), { code: 'STALE_CAP_BACKEND' });
  });

  it('refuses to generate a UI without an approved specification', async () => {
    const s2 = createScenarioServices();
    try {
      const { projectId: p2 } = await buildApprovedVendorInvoiceSpec(s2, { approve: false });
      const project = await s2.projectStore.getProject(p2);
      assert.throws(() => defaultCapFioriContractExtractor.extractFromDesign({ ...project, domainModelSpec: { applicationSemantics: {} } }), { code: 'SPEC_NOT_APPROVED' });
    } finally {
      fs.rmSync(s2.rootDir, { recursive: true, force: true });
    }
  });

  it('static validation catches broken views, unknown entity sets, missing handlers and i18n keys', () => {
    assert.equal(checkXmlWellFormed('<a><b x="1"/></a>').ok, true);
    assert.equal(checkXmlWellFormed('<a><b></a>').ok, false);
    assert.equal(checkXmlWellFormed('<a x=1/>').ok, false);
    const contract = {
      appSlug: SLUG, appId: 'fiorix.zfivendinv', serviceName: 'VendorInvoiceService', servicePath: '/odata/v4/vendor-invoice',
      entitySets: [{ entityName: 'VendorInvoice', keys: ['ID'], properties: [{ name: 'ID' }], navigations: [], actions: [] }]
    };
    const bad = [
      [`${W}/manifest.json`, JSON.stringify({ 'sap.app': { id: 'fiorix.zfivendinv', dataSources: { mainService: { uri: '../../odata/v4/vendor-invoice/', settings: { odataVersion: '4.0' } } } }, 'sap.ui5': { rootView: { viewName: 'fiorix.zfivendinv.view.App' }, routing: { routes: [{ name: 'x', target: 'Missing' }], targets: {} } } })],
      [`${W}/view/App.view.xml`, '<mvc:View controllerName="fiorix.zfivendinv.controller.App"><Button press=".onGhost" text="{i18n>nope}"/><Table items="{path: \'/Nope\'}"/></mvc:View>'],
      [`${W}/controller/App.controller.js`, 'sap.ui.define([], function () { return {}; });'],
      [`${W}/i18n/i18n.properties`, 'appTitle=x\n'],
      [`${W}/view/Broken.view.xml`, '<mvc:View><Page></mvc:View>']
    ];
    const v = validateDesignDrivenUi5({ files: bad, contract, report: { actions: [{ entity: 'VendorInvoice', name: 'ghost' }], pages: [] } });
    const codes = new Set(v.findings.map((f) => f.code));
    for (const c of ['ROUTE_TARGET_MISSING', 'HANDLER_MISSING', 'I18N_KEY_MISSING', 'UNKNOWN_ENTITY_SET', 'INVALID_XML', 'UNKNOWN_ACTION']) assert.ok(codes.has(c), `expected ${c} in ${[...codes]}`);
    assert.equal(v.isValid, false);
  });

});
