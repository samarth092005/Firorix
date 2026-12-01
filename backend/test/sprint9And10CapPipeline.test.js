/**
 * FioriX — Sprint 9 (CDS & CAP generation) and Sprint 10 (business logic,
 * persistence, auth, modes) on the ZFI_VENDINV pipeline:
 * approved spec → design/semantic model → CDS (compiled) → CAP project →
 * separate Node.js process with its own SQLite database.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApplicationDesignService } from '../src/generation/design/applicationDesignService.js';
import { DataModelService } from '../src/generation/datamodel/dataModelService.js';
import { CapBackendOrchestrator } from '../src/generation/cap/capBackendOrchestrator.js';
import { SpecDrivenCapGenerator } from '../src/generation/cap/specDrivenCapGenerator.js';
import { writeProject, startProject, runProjectTests } from '../src/generation/cap/capProcessRunner.js';
import { ANALYST, buildApprovedVendorInvoiceSpec, createScenarioServices } from './helpers/vendorInvoiceScenario.js';

const TODAY = '2026-12-01';
const basic = (u, p = u) => ({ Authorization: `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`, 'Content-Type': 'application/json' });

describe('Sprints 9–10 — generated CAP backend', () => {
  let svc;
  let projectId;
  let result;
  let artifacts;
  let dir;
  let app;
  let api;

  before(async () => {
    svc = createScenarioServices();
    ({ projectId } = await buildApprovedVendorInvoiceSpec(svc));
    await createApplicationDesignService(svc).generate(projectId, ANALYST);
    await new DataModelService({ projectStore: svc.projectStore }).generateCapCds(projectId, {}, ANALYST);
    result = await new CapBackendOrchestrator({ projectStore: svc.projectStore }).generateCapBackend(projectId, { today: TODAY }, ANALYST);
    const project = await svc.projectStore.getProject(projectId);
    artifacts = Object.values(project.artifactRegistry.artifacts);
    dir = writeProject(artifacts);
    app = await startProject(dir);
    api = async (method, p, user, body) => {
      const res = await fetch(`${app.baseUrl}/odata/v4/vendor-invoice${p}`, { method, headers: user ? basic(user) : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      let parsed = null;
      try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
      return { status: res.status, body: parsed };
    };
  });

  after(async () => {
    if (app) await app.stop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(svc.rootDir, { recursive: true, force: true });
  });

  describe('Gate 9 — CDS and CAP project', () => {
    it('compiles CDS generated from the approved semantic model', async () => {
      const project = await svc.projectStore.getProject(projectId);
      assert.equal(project.cdsValidationReport.status, 'VALID');
      const schema = artifacts.find((a) => a.filePath === 'db/schema.cds').content;
      assert.match(schema, /invoiceItems : Composition of many InvoiceItem on invoiceItems\.parent = \$self;/);
      assert.match(schema, /Status : String\(10\) enum \{ DRAFT; SUBMITTED; APPROVED; REJECTED; \} default 'DRAFT';/);
      assert.match(schema, /Amount : Decimal\(13, 2\) not null;/);
    });

    it('generates a complete CAP project and verifies it starts as its own process', () => {
      assert.equal(result.validation.status, 'VALID');
      const rv = result.validation.runtimeVerification;
      assert.equal(rv.verified, true);
      assert.equal(rv.method, 'SEPARATE_NODE_PROCESS');
      assert.equal(rv.mode, 'mock');
      assert.equal(rv.metadataStatus, 200);
      assert.deepEqual(rv.seeded, { VendorInvoice: 5 });
      const files = artifacts.map((a) => a.filePath).sort();
      for (const f of ['package.json', 'server.js', 'srv/service.cds', 'srv/service.js', 'srv/lib/rules.json', 'srv/lib/businessRules.js', 'db/schema.cds', 'xs-security.json', '.env.example', 'README.md', 'test/service.test.js', 'test/fixtures.json']) {
        assert.ok(files.includes(f), `missing ${f}`);
      }
      assert.equal(result.runRecord.sourceSpec.version, 1);
    });

    it('declares the service with role restrictions and bound actions', () => {
      const cds = artifacts.find((a) => a.filePath === 'srv/service.cds').content;
      assert.match(cds, /@path: '\/odata\/v4\/vendor-invoice'/);
      assert.match(cds, /\{ grant: \['READ', 'CREATE', 'UPDATE', 'submit'\], to: 'APClerk' \}/);
      assert.match(cds, /@\(requires: \['APApprover'\]\) action reject\(reason : String\(255\)\) returns VendorInvoice;/);
      const rules = JSON.parse(artifacts.find((a) => a.filePath === 'srv/lib/rules.json').content);
      assert.equal(rules.sourceSpec.version, 1);
      assert.ok(rules.validations.every((v) => v.ruleId && Array.isArray(v.sourceRefs)));
      const xs = JSON.parse(artifacts.find((a) => a.filePath === 'xs-security.json').content);
      assert.deepEqual(xs['role-templates'].map((r) => r.name), ['APClerk', 'APApprover']);
      const pkg = JSON.parse(artifacts.find((a) => a.filePath === 'package.json').content);
      assert.equal(pkg.cds.requires.db['[development]'].credentials.url, 'db/fiorix-demo.sqlite');
      assert.equal(pkg.cds.requires.auth['[production]'].kind, 'xsuaa');
      assert.ok(!JSON.stringify(pkg).match(/secret|token/i));
    });

    it('generates identical sources for the same approved specification', async () => {
      const project = await svc.projectStore.getProject(projectId);
      const gen = new SpecDrivenCapGenerator();
      const a = gen.generate({ project, domainModelSpec: project.domainModelSpec, upstreamHashes: {}, today: TODAY }).artifacts;
      const b = gen.generate({ project, domainModelSpec: project.domainModelSpec, upstreamHashes: {}, today: TODAY }).artifacts;
      assert.deepEqual(a.map((x) => `${x.filePath}:${x.checksum}`), b.map((x) => `${x.filePath}:${x.checksum}`));
      const committed = new Map(artifacts.map((x) => [x.filePath, x.checksum]));
      for (const x of a) assert.equal(committed.get(x.filePath), x.checksum, `${x.filePath} differs from committed artifact`);
    });

    it('refuses to generate from a stale semantic model', async () => {
      const r = await svc.requirementsService.createRequirement(projectId, { title: 'Late change', description: 'Added after design.', category: 'OTHER', priority: 'NICE_TO_HAVE', acceptanceCriteria: ['n/a'] }, ANALYST);
      await svc.requirementsService.confirmRequirement(projectId, r.requirementId, 'CONFIRM', 'ok', ANALYST);
      await svc.requirementsService.approveRequirementsSpec(projectId, ANALYST);
      await assert.rejects(() => new DataModelService({ projectStore: svc.projectStore }).generateCapCds(projectId, {}, ANALYST), { code: 'STALE_DOMAIN_MODEL' });
      await assert.rejects(() => new CapBackendOrchestrator({ projectStore: svc.projectStore }).generateCapBackend(projectId, { today: TODAY }, ANALYST), (e) => ['STALE_DOMAIN_MODEL', 'STALE_CDS_ARTIFACT'].includes(e.code));
    });
  });

  describe('Gate 10 — business logic, persistence and security', () => {
    let draftId;

    it('identifies mock mode and its database', async () => {
      const status = await (await fetch(`${app.baseUrl}/fiorix/status`)).json();
      assert.equal(status.mode, 'mock');
      assert.match(status.modeLabel, /MOCK DATA/);
      assert.equal(status.database.kind, 'sqlite');
      assert.equal(status.specification.version, 1);
      assert.deepEqual(status.remoteServices, []);
    });

    it('enforces authentication and role grants', async () => {
      assert.equal((await api('GET', '/VendorInvoice', null)).status, 401);
      assert.equal((await api('GET', '/VendorInvoice', 'viewer')).status, 403);
      assert.equal((await api('GET', '/VendorInvoice', 'apapprover')).status, 200);
      assert.equal((await api('POST', '/VendorInvoice', 'apapprover', { InvoiceNumber: 'X', VendorId: 'V1', InvoiceDate: '2026-11-01', Amount: 5, Currency: 'EUR' })).status, 403);
    });

    it('serves seeded customer sample data with expanded demo items', async () => {
      const r = await api('GET', '/VendorInvoice?$expand=invoiceItems&$orderby=InvoiceNumber', 'apclerk');
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.value.map((v) => v.InvoiceNumber), ['INV-2026-0001', 'INV-2026-0002', 'INV-2026-0003', 'INV-2026-0004', 'INV-2026-0005']);
      assert.equal(r.body.value[1].VendorName, 'Alpine Logistics AG');
      assert.equal(r.body.value[1].invoiceItems.length, 1);
      const readme = fs.readFileSync(path.join(dir, 'db/data/README.md'), 'utf8');
      assert.match(readme, /VendorInvoice \| 5 \| Customer-provided sample data/);
      assert.match(readme, /InvoiceItem \| 5 \| Generated demo values/);
    });

    it('creates with deep insert, applies defaults and reads back from the database', async () => {
      const r = await api('POST', '/VendorInvoice', 'apclerk', {
        InvoiceNumber: 'INV-T-1001', VendorId: 'V2000', VendorName: 'Test Vendor', InvoiceDate: '2026-11-20', Amount: 4200, Currency: 'EUR',
        invoiceItems: [{ ItemNo: 10, Description: 'Consulting', Quantity: 2, UnitPrice: 2100 }]
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.Status, 'DRAFT');
      draftId = r.body.ID;
      const back = await api('GET', `/VendorInvoice(${draftId})?$expand=invoiceItems`, 'apclerk');
      assert.equal(back.body.invoiceItems[0].Description, 'Consulting');
    });

    it('enforces every approved validation', async () => {
      const base = { InvoiceNumber: 'INV-T-2', VendorId: 'V2', InvoiceDate: '2026-11-01', Amount: 100, Currency: 'EUR' };
      const cases = [
        [{ ...base, Amount: 0 }, /greater than 0/],
        [{ ...base, InvoiceDate: '2027-06-01' }, /future/],
        [{ ...base, Amount: 15000 }, /Cost center is required/],
        [{ ...base, Currency: 'JPY' }, /EUR, USD or CHF/],
        [{ ...base, VendorId: undefined }, /VendorId/],
        [{ ...base, invoiceItems: [{ ItemNo: 1, Description: 'x', Quantity: 0, UnitPrice: 1 }] }, /Quantity must be greater than 0/]
      ];
      for (const [payload, msg] of cases) {
        const r = await api('POST', '/VendorInvoice', 'apclerk', payload);
        assert.equal(r.status, 400, JSON.stringify(payload));
        assert.match(JSON.stringify(r.body), msg);
      }
      const ok = await api('POST', '/VendorInvoice', 'apclerk', { ...base, Amount: 15000, CostCenter: 'CC1' });
      assert.equal(ok.status, 201);
      const upd = await api('PATCH', `/VendorInvoice(${ok.body.ID})`, 'apclerk', { CostCenter: null });
      assert.equal(upd.status, 400, 'REQUIRED_IF re-checked on update using stored Amount');
    });

    it('runs lifecycle actions with role checks, transitions, parameters and assignments', async () => {
      const act = (name, user, body = {}) => api('POST', `/VendorInvoice(${draftId})/VendorInvoiceService.${name}`, user, body);
      assert.equal((await act('approve', 'apapprover')).status, 409, 'DRAFT cannot be approved');
      assert.equal((await act('submit', 'apapprover')).status, 403, 'approver may not submit');
      const submitted = await act('submit', 'apclerk');
      assert.equal(submitted.status, 200);
      assert.equal(submitted.body.Status, 'SUBMITTED');
      assert.equal((await act('approve', 'apclerk')).status, 403, 'clerk may not approve (enforced in handler)');
      assert.equal((await act('reject', 'apapprover', {})).status, 400, 'reason is mandatory');
      const rejected = await act('reject', 'apapprover', { reason: 'Missing purchase order reference' });
      assert.equal(rejected.body.Status, 'REJECTED');
      assert.equal(rejected.body.ApprovalNote, 'Missing purchase order reference');
      assert.equal((await act('submit', 'apclerk')).body.Status, 'SUBMITTED', 'rejected invoices can be resubmitted');
      const approved = await act('approve', 'apapprover', { note: 'OK to pay' });
      assert.equal(approved.body.Status, 'APPROVED');
      assert.equal(approved.body.ApprovalNote, 'OK to pay');
      assert.equal((await act('approve', 'apapprover')).status, 409);
      const missing = await api('POST', '/VendorInvoice(00000000-0000-4000-8000-000000000000)/VendorInvoiceService.submit', 'apclerk', {});
      assert.equal(missing.status, 404);
    });

    it('never changes status outside the lifecycle actions', async () => {
      await api('PATCH', `/VendorInvoice(${draftId})`, 'apclerk', { Status: 'DRAFT' });
      const r = await api('GET', `/VendorInvoice(${draftId})`, 'apclerk');
      assert.equal(r.body.Status, 'APPROVED');
    });

    it('persists all changes across a restart', async () => {
      await app.stop();
      app = await startProject(dir);
      const status = await (await fetch(`${app.baseUrl}/fiorix/status`)).json();
      assert.equal(status.database.seededOnThisStart, false);
      const r = await api('GET', `/VendorInvoice(${draftId})?$expand=invoiceItems`, 'apclerk');
      assert.equal(r.body.Status, 'APPROVED');
      assert.equal(r.body.invoiceItems.length, 1);
      const count = await api('GET', '/VendorInvoice?$count=true', 'apclerk');
      assert.equal(count.body['@odata.count'], 7);
    });

    it('passes the generated project’s own test suite', () => {
      const t = runProjectTests(dir);
      assert.equal(t.fail, 0, t.output.slice(-3000));
      assert.ok(t.pass >= 20, `only ${t.pass} generated tests passed:\n${t.output.slice(-2500)}`);
    });

    it('reports remote SAP services honestly in connected mode and never substitutes mock data', async () => {
      const project = await svc.projectStore.getProject(projectId);
      const model = JSON.parse(JSON.stringify(project.domainModelSpec));
      model.applicationSemantics.externalServices = [{ name: 'API_BUSINESS_PARTNER', kind: 'ODATA_V2', destination: 'S21_FIORI', servicePath: '/sap/opu/odata/sap/API_BUSINESS_PARTNER' }];
      const gen = new SpecDrivenCapGenerator().generate({ project, domainModelSpec: model, upstreamHashes: {}, today: TODAY });
      const pkg = JSON.parse(gen.artifacts.find((a) => a.filePath === 'package.json').content);
      assert.deepEqual(pkg.cds.requires.API_BUSINESS_PARTNER['[connected]'].credentials, { destination: 'S21_FIORI', path: '/sap/opu/odata/sap/API_BUSINESS_PARTNER' });
      const schema = artifacts.find((a) => a.filePath === 'db/schema.cds');
      const remoteDir = writeProject([schema, ...gen.artifacts]);
      let mock;
      let connected;
      try {
        mock = await startProject(remoteDir);
        const ms = await (await fetch(`${mock.baseUrl}/fiorix/status`)).json();
        assert.equal(ms.remoteServices[0].name, 'API_BUSINESS_PARTNER');
        assert.equal(ms.remoteServices[0].status, 'DISCONNECTED', 'mock mode never calls SAP');
        assert.equal(ms.connection.state, 'DISCONNECTED');
        await mock.stop();
        mock = null;
        connected = await startProject(remoteDir, { env: { FIORIX_APP_MODE: 'connected' } });
        const cs = await (await fetch(`${connected.baseUrl}/fiorix/status`)).json();
        assert.equal(cs.mode, 'connected');
        assert.equal(cs.remoteServices[0].status, 'CONNECTION_FAILED', 'no BTP destination service here — reported, not faked');
        assert.equal(cs.connection.state, 'CONNECTION_FAILED');
        assert.ok(cs.remoteServices[0].reason);
      } finally {
        if (mock) await mock.stop();
        if (connected) await connected.stop();
        fs.rmSync(remoteDir, { recursive: true, force: true });
      }
    });
  });
});
