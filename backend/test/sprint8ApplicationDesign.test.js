/**
 * FioriX — Sprint 8: Application Design Workspace & Semantic Data Model
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from '../src/server.js';
import { createApplicationDesignService, validateSemanticModel } from '../src/generation/design/applicationDesignService.js';
import { ANALYST, APPROVER, buildApprovedVendorInvoiceSpec, createScenarioServices } from './helpers/vendorInvoiceScenario.js';

describe('Sprint 8 — application design and semantic model', () => {
  let svc;
  let projectId;
  let designService;
  let result;

  before(async () => {
    svc = createScenarioServices();
    ({ projectId } = await buildApprovedVendorInvoiceSpec(svc));
    designService = createApplicationDesignService(svc);
    result = await designService.generate(projectId, ANALYST);
  });
  after(() => fs.rmSync(svc.rootDir, { recursive: true, force: true }));

  it('derives architecture and floorplans from the approved specification with rationale', () => {
    const { design } = result;
    assert.equal(design.sourceSpec.version, 1);
    assert.equal(design.architecture.services[0].name, 'VendorInvoiceService');
    assert.deepEqual(design.architecture.services[0].actions, ['VendorInvoice.submit', 'VendorInvoice.approve', 'VendorInvoice.reject']);
    assert.deepEqual(design.floorplans.map((f) => [f.entity, f.floorplan]), [['VendorInvoice', 'LIST_REPORT_OBJECT_PAGE']]);
    assert.ok(design.floorplans[0].rationale.some((r) => /InvoiceItem/.test(r)));
    const list = design.pages.find((p) => p.type === 'LIST_REPORT');
    assert.deepEqual(list.columns, ['InvoiceNumber', 'VendorId', 'Amount', 'Status'], 'columns from the reviewed overview screen');
    const op = design.pages.find((p) => p.pageId === 'VendorInvoiceObjectPage');
    assert.equal(op.sections[1].table.entity, 'InvoiceItem');
    assert.deepEqual(op.actions.find((a) => a.name === 'approve').enabledInStatuses, ['SUBMITTED']);
    assert.ok(design.routes.some((r) => r.pattern === 'VendorInvoice({key})/invoiceItems({key2})'));
  });

  it('maps every specification screen and action to a design element or an explicit deferral', () => {
    const { traceability, deferred } = result.design;
    for (const s of traceability.screens) assert.ok(s.pageId || deferred.some((d) => d.item === `Screen ${s.screen}`));
    for (const a of traceability.actions) assert.ok(a.pageId || deferred.some((d) => d.item === `Action ${a.action}`));
    assert.equal(traceability.actions.length, 3);
    const nav = result.design.navigation.find((n) => n.trigger === 'Display');
    assert.equal(nav.realisedBy, 'ROUTE');
    assert.equal(nav.status, 'CONFIRMED');
  });

  it('produces a valid semantic model with keys, associations, cardinality, types and constraints', () => {
    const m = result.semanticModel;
    assert.deepEqual(validateSemanticModel(m), []);
    assert.deepEqual(m.relationships, [{ from: 'VendorInvoice', to: 'InvoiceItem', name: 'invoiceItems', cardinality: '0..*', type: 'COMPOSITION', provenance: 'CUSTOMER_CONFIRMED' }]);
    const inv = m.entities.find((e) => e.name === 'VendorInvoice');
    const status = inv.attributes.find((a) => a.name === 'Status');
    assert.deepEqual({ enumValues: status.enumValues, defaultValue: status.defaultValue, readOnly: status.readOnly, mandatory: status.mandatory }, { enumValues: ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'], defaultValue: 'DRAFT', readOnly: true, mandatory: false });
    assert.equal(inv.attributes.find((a) => a.name === 'ID').isKey, true);
    assert.equal(m.sourceApplicationSpec.version, 1);
    assert.equal(m.applicationSemantics.validations.length, 14);
    assert.equal(m.applicationSemantics.actions.length, 3);
  });

  it('records the requirements version it was derived from (CAP staleness checks rely on it)', async () => {
    const project = await svc.projectStore.getProject(projectId);
    assert.equal(result.semanticModel.sourceRequirementsSpecVersion, project.requirementsSpec.specVersion);
  });

  it('defines controls, value helps and role visibility (UI hints, backend enforces)', () => {
    const { fieldControls, valueHelps, roleVisibility, decisions } = result.design;
    assert.equal(fieldControls.find((c) => c.field === 'InvoiceDate').control, 'DatePicker');
    assert.equal(fieldControls.find((c) => c.field === 'Status').control, 'ObjectStatus');
    assert.equal(fieldControls.find((c) => c.entity === 'VendorInvoice' && c.field === 'ID').hidden, true);
    assert.equal(valueHelps.find((v) => v.field === 'Status').kind, 'FIXED_VALUES');
    assert.deepEqual(roleVisibility.find((r) => r.role === 'APApprover').actions, ['VendorInvoice.approve', 'VendorInvoice.reject']);
    assert.deepEqual(roleVisibility.find((r) => r.role === 'APClerk').writableEntities, ['VendorInvoice', 'InvoiceItem']);
    assert.ok(decisions.some((d) => d.id === 'UI-SECURITY'));
  });

  it('is deterministic for the same approved specification', async () => {
    const again = await designService.generate(projectId, ANALYST);
    assert.equal(again.unchanged, true);
    assert.equal(again.contentHash, result.contentHash);
  });

  it('flags the design as stale when a newer specification is approved, and versions the redesign', async () => {
    const r = await svc.requirementsService.createRequirement(projectId, {
      title: 'Price not negative', description: 'Unit price must not be negative.', category: 'VALIDATION', priority: 'MUST_HAVE', acceptanceCriteria: ['Refused'],
      ruleSpec: { ruleType: 'FIELD_VALIDATION', targetField: 'InvoiceItem.UnitPrice', operator: 'GE', threshold: 0 }
    }, ANALYST);
    await svc.requirementsService.confirmRequirement(projectId, r.requirementId, 'CONFIRM', 'ok', ANALYST);
    await svc.requirementsService.approveRequirementsSpec(projectId, ANALYST);
    await svc.applicationSpecService.generateDraft(projectId, ANALYST);
    await svc.applicationSpecService.submitForReview(projectId, ANALYST);
    await svc.applicationSpecService.approve(projectId, { approvedOnBehalfOf: 'Demo Customer AG' }, APPROVER);
    const stale = await designService.getDesign(projectId, ANALYST);
    assert.match(stale.staleAgainstSpec, /spec v1; latest approved is v2/);
    const v2 = await designService.generate(projectId, ANALYST);
    assert.equal(v2.version, 2);
    assert.equal(v2.semanticModel.sourceApplicationSpec.version, 2);
    const fresh = await designService.getDesign(projectId, ANALYST);
    assert.equal(fresh.staleAgainstSpec, null);
    assert.equal(fresh.versions.length, 2);
  });

  it('refuses to design without an approved specification', async () => {
    const s2 = createScenarioServices();
    try {
      const { projectId: p2 } = await buildApprovedVendorInvoiceSpec(s2, { approve: false });
      await assert.rejects(() => createApplicationDesignService(s2).generate(p2, ANALYST), { code: 'SPEC_NOT_APPROVED' });
    } finally {
      fs.rmSync(s2.rootDir, { recursive: true, force: true });
    }
  });

  it('defers value helps it cannot realise instead of inventing them', () => {
    const spec = {
      specId: 'S', version: 1, contentHash: 'h', identity: { title: 'Std', transactionCode: 'SM50' },
      sources: { requirementsSpecVersion: 1 },
      entities: [{ name: 'ZWP', label: 'WP', kind: 'TRANSACTIONAL', keys: ['WP_NO'], parent: null, provenance: 'SAP_DDIC', sourceRefs: [], fields: [
        { name: 'WP_NO', type: 'String', length: 4, isKey: true, provenance: 'SAP_DDIC', sourceRefs: [] },
        { name: 'WP_TYPE', type: 'String', length: 3, valueList: { checkTable: 'ZWP_TYPES', provenance: 'SAP_DDIC' }, provenance: 'SAP_DDIC', sourceRefs: [] }
      ] }],
      roles: [], statusModels: [], actions: [], authorizations: [], validations: [], screens: [], navigation: [], externalServices: [], sampleData: [], errorScenarios: []
    };
    const { design } = designService.derive(spec, {});
    assert.equal(design.valueHelps[0].status, 'DEFERRED');
    assert.ok(design.deferred.some((d) => /Check table ZWP_TYPES/.test(d.reason)));
  });

  it('exposes design generation over HTTP', async () => {
    process.env.Fiorify_ADMIN_SECRET = 'S8_SECRET';
    const server = createServer({ generationProjectStore: svc.projectStore, evidenceService: svc.evidenceService, requirementsService: svc.requirementsService, applicationSpecService: svc.applicationSpecService, enforceAuth: false });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}/api/v1/generation/projects/${projectId}`;
    const h = { 'x-Fiorify-admin-secret': 'S8_SECRET', 'Content-Type': 'application/json' };
    try {
      const gen = await fetch(`${base}/application-design/generate`, { method: 'POST', headers: h });
      assert.equal(gen.status, 201);
      assert.equal((await gen.json()).unchanged, true);
      const get = await (await fetch(`${base}/application-design`, { headers: h })).json();
      assert.equal(get.current.version, 2);
      assert.equal(get.semanticModel.entities.length, 2);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
