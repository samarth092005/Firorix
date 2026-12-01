/**
 * FioriX — Sprint 7: Requirements Intelligence & Canonical Application Specification
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from '../src/server.js';
import { validateApplicationSpec, specContent, stableHash } from '../src/generation/specification/applicationSpecContract.js';
import { mapAbapType } from '../src/generation/specification/applicationSpecService.js';
import { ANALYST, APPROVER, buildApprovedVendorInvoiceSpec, createScenarioServices } from './helpers/vendorInvoiceScenario.js';

const topLevelKeys = (spec) => Object.keys(specContent(spec)).filter((k) => !['validation', 'approvalReadiness'].includes(k)).sort();

describe('Sprint 7 — canonical application specification', () => {
  let svc;
  let projectId;

  before(async () => {
    svc = createScenarioServices();
    ({ projectId } = await buildApprovedVendorInvoiceSpec(svc));
  });
  after(() => fs.rmSync(svc.rootDir, { recursive: true, force: true }));

  it('builds the custom-path specification only from confirmed requirements and reviewed evidence', async () => {
    const spec = await svc.applicationSpecService.getApprovedSpec(projectId, ANALYST);
    assert.equal(spec.identity.transactionPath, 'CUSTOM');
    assert.equal(spec.identity.transactionCode, 'ZFI_VENDINV');
    const invoice = spec.entities.find((e) => e.name === 'VendorInvoice');
    const amount = invoice.fields.find((f) => f.name === 'Amount');
    assert.deepEqual({ type: amount.type, precision: amount.precision, scale: amount.scale, mandatory: amount.mandatory }, { type: 'Decimal', precision: 13, scale: 2, mandatory: true });
    assert.equal(amount.provenance, 'EVIDENCE_ACCEPTED');
    assert.equal(amount.sourceRefs[0].kind, 'FINDING');
    assert.ok(amount.sourceRefs[0].location.sheet === 'Fields');
    const id = invoice.fields.find((f) => f.name === 'ID');
    assert.equal(id.provenance, 'DESIGN_DEFAULT');
    const status = invoice.fields.find((f) => f.name === 'Status');
    assert.equal(status.readOnly, true, 'status changes only through actions');
    assert.equal(spec.entities.find((e) => e.name === 'InvoiceItem').parent.entity, 'VendorInvoice');

    const gt = spec.validations.find((v) => v.field === 'Amount' && v.operator === 'GT');
    assert.equal(gt.threshold, 0);
    assert.equal(gt.provenance, 'CUSTOMER_CONFIRMED');
    assert.deepEqual(spec.validations.find((v) => v.operator === 'REQUIRED_IF').condition, { field: 'Amount', operator: 'GT', value: 10000 });
    assert.deepEqual(spec.actions.map((a) => `${a.name}:${a.fromStatuses.join('|')}>${a.toStatus}`), ['submit:DRAFT|REJECTED>SUBMITTED', 'approve:SUBMITTED>APPROVED', 'reject:SUBMITTED>REJECTED']);
    assert.deepEqual(spec.roles.map((r) => r.roleId), ['APClerk', 'APApprover']);
    assert.equal(spec.roles[0].provenance, 'EVIDENCE_ACCEPTED');
    assert.equal(spec.sampleData[0].entity, 'VendorInvoice');
    assert.equal(spec.statusModels[0].initial, 'DRAFT');
    assert.equal(spec.completeness.score, 1);
    assert.ok(!spec.missingInformation.some((m) => m.severity === 'BLOCKING'));
  });

  it('records approval with separation of duties and keeps approved versions immutable', async () => {
    const state = await svc.applicationSpecService.getSpecification(projectId, ANALYST);
    assert.equal(state.latestApprovedVersion, 1);
    const v1 = await svc.applicationSpecService.getVersion(projectId, 1, ANALYST);
    assert.equal(v1.approval.approvedBy, APPROVER.id);
    assert.match(v1.approval.approvedOnBehalfOf, /Demo Customer AG/);
    assert.equal(stableHash(specContent(v1.spec)), v1.contentHash);
    assert.deepEqual(state.history.map((h) => h.action), ['DRAFT_GENERATED', 'SUBMITTED_FOR_REVIEW', 'APPROVED']);
  });

  it('refuses approval by the generator, approval of drafts and approval with blocking issues', async () => {
    const s2 = createScenarioServices();
    try {
      const { projectId: p2 } = await buildApprovedVendorInvoiceSpec(s2, { approve: false });
      await assert.rejects(() => s2.applicationSpecService.approve(p2, { approvedOnBehalfOf: 'X Corp' }, APPROVER), { code: 'INVALID_STATE_TRANSITION' });
      await s2.applicationSpecService.submitForReview(p2, ANALYST);
      await assert.rejects(() => s2.applicationSpecService.approve(p2, { approvedOnBehalfOf: 'X Corp' }, ANALYST), { code: 'SEPARATION_OF_DUTIES_VIOLATION' });
      await assert.rejects(() => s2.applicationSpecService.approve(p2, {}, APPROVER), /on whose behalf/);
      await s2.applicationSpecService.reject(p2, { reason: 'Need the item rules first' }, APPROVER);

      // A confirmed action without a defined outcome is blocking — nothing is invented.
      const r = await s2.requirementsService.createRequirement(p2, { title: 'Park invoice', description: 'Clerk can park an invoice.', category: 'ACTION', priority: 'MUST_HAVE', acceptanceCriteria: ['Invoice is parked'] }, ANALYST);
      await s2.requirementsService.confirmRequirement(p2, r.requirementId, 'CONFIRM', 'ok', ANALYST);
      await s2.requirementsService.approveRequirementsSpec(p2, ANALYST);
      const draft = await s2.applicationSpecService.generateDraft(p2, ANALYST);
      assert.equal(draft.approvalReadiness.canApprove, false);
      assert.ok(draft.missingInformation.some((m) => m.severity === 'BLOCKING' && /Park invoice/.test(m.message) && /no defined outcome/.test(m.message)));
      await assert.rejects(() => s2.applicationSpecService.submitForReview(p2, ANALYST), { code: 'SPEC_NOT_READY' });
      await assert.rejects(() => s2.applicationSpecService.getApprovedSpec(p2, ANALYST), { code: 'SPEC_NOT_APPROVED' });
    } finally {
      fs.rmSync(s2.rootDir, { recursive: true, force: true });
    }
  });

  it('creates a new version for changes after approval and can compare versions', async () => {
    const r = await svc.requirementsService.createRequirement(projectId, {
      title: 'Price not negative', description: 'Unit price must not be negative.', category: 'VALIDATION', priority: 'MUST_HAVE', acceptanceCriteria: ['Negative prices are refused'],
      ruleSpec: { ruleType: 'FIELD_VALIDATION', targetField: 'InvoiceItem.UnitPrice', operator: 'GE', threshold: 0, message: 'Unit price must not be negative.' }
    }, ANALYST);
    await svc.requirementsService.confirmRequirement(projectId, r.requirementId, 'CONFIRM', 'ok', ANALYST);
    const outdated = await svc.applicationSpecService.getSpecification(projectId, ANALYST);
    assert.ok(outdated.approvedSpecOutdated, 'approved spec reported as outdated after requirement changes');
    await svc.requirementsService.approveRequirementsSpec(projectId, ANALYST);
    const v2 = await svc.applicationSpecService.generateDraft(projectId, ANALYST);
    assert.equal(v2.version, 2);
    await svc.applicationSpecService.submitForReview(projectId, ANALYST);
    await svc.applicationSpecService.approve(projectId, { approvedOnBehalfOf: 'Demo Customer AG' }, APPROVER);
    const state = await svc.applicationSpecService.getSpecification(projectId, ANALYST);
    assert.deepEqual(state.versions.map((v) => `${v.version}:${v.status}`), ['1:SUPERSEDED', '2:APPROVED']);
    const diff = await svc.applicationSpecService.compareVersions(projectId, 1, 2, ANALYST);
    assert.deepEqual(diff.diff.validations.added, ['InvoiceItem.UnitPrice:GE:0']);
    assert.deepEqual(diff.diff.validations.removed, []);
    const v1 = await svc.applicationSpecService.getApprovedSpec(projectId, ANALYST, 1);
    assert.ok(!v1.validations.some((v) => v.field === 'UnitPrice' && v.operator === 'GE'), 'v1 content unchanged');
  });

  it('produces the same contract shape for a standard transaction from DDIC analysis', async () => {
    const s3 = createScenarioServices();
    try {
      const created = await s3.projectService.createProject({ projectName: 'Standard display', sourceTransactionCode: 'SM50' }, ANALYST);
      const pid = (created.project || created).projectId;
      await s3.projectStore.updateProject(pid, {
        assessmentContext: {
          standardTransactionAnalysis: {
            schemaVersion: '1.0',
            transactionCode: 'SM50',
            completeness: 'PARTIAL',
            ddicObjectsAndFields: {
              objects: [
                { objectName: 'ZWP_PROCESS', accessible: true, provenance: 'MOCK_VERIFIED', status: 'ACCESSIBLE', fields: [
                  { name: 'MANDT', isKey: true, dataType: 'CLNT', length: 3 },
                  { name: 'WP_NO', isKey: true, dataType: 'NUMC', length: 4, label: 'Work process' },
                  { name: 'WP_TYPE', dataType: 'CHAR', length: 3, label: 'Type', checkTable: 'ZWP_TYPES' },
                  { name: 'CPU_TIME', dataType: 'DEC', length: 15, label: 'CPU time' },
                  { name: 'STARTED_ON', dataType: 'DATS', label: 'Started on' }
                ] },
                { objectName: 'ZWP_LOCKED', accessible: false, provenance: 'UNKNOWN', status: 'AUTHORIZATION_BLOCKED', fields: [] }
              ]
            }
          }
        }
      }, ANALYST);
      const draft = await s3.applicationSpecService.generateDraft(pid, ANALYST);
      assert.equal(draft.identity.transactionPath, 'STANDARD');
      const ent = draft.entities[0];
      assert.deepEqual(ent.keys, ['WP_NO']);
      assert.ok(!ent.fields.some((f) => f.name === 'MANDT'));
      assert.equal(ent.fields.find((f) => f.name === 'WP_TYPE').valueList.checkTable, 'ZWP_TYPES');
      assert.equal(ent.fields.find((f) => f.name === 'STARTED_ON').type, 'Date');
      assert.ok(draft.missingInformation.some((m) => /CPU_TIME: Decimal places not provided/.test(m.message)));
      assert.ok(draft.missingInformation.some((m) => /ZWP_LOCKED is not accessible \(AUTHORIZATION_BLOCKED\)/.test(m.message)));
      assert.ok(draft.missingInformation.some((m) => /Actions of a standard transaction cannot be derived/.test(m.message)));
      assert.equal(draft.validation.valid, true);

      const customSpec = await svc.applicationSpecService.getApprovedSpec(projectId, ANALYST);
      assert.deepEqual(topLevelKeys(draft).filter((k) => !['status', 'version', 'contentHash', 'approval'].includes(k)),
        topLevelKeys(customSpec).filter((k) => !['status', 'version', 'contentHash', 'approval'].includes(k)));
    } finally {
      fs.rmSync(s3.rootDir, { recursive: true, force: true });
    }
  });

  it('rejects structurally invalid specifications', () => {
    const bad = validateApplicationSpec({
      contractVersion: '1.0', identity: { projectId: 'P', transactionPath: 'CUSTOM' },
      entities: [{ name: 'A', kind: 'TRANSACTIONAL', keys: ['ID'], fields: [{ name: 'ID', type: 'UUID' }, { name: 'Amt', type: 'Decimal' }], parent: { entity: 'B', cardinality: 'ONE_TO_MANY' } }],
      validations: [{ entity: 'A', field: 'Nope', operator: 'GT', threshold: 1 }],
      statusModels: [],
      actions: [{ name: 'go', entity: 'A', toStatus: 'X', roles: ['Ghost'] }],
      roles: []
    });
    assert.equal(bad.valid, false);
    const messages = bad.errors.map((x) => x.message).join(' | ');
    for (const expected of ['needs precision > scale', 'Parent "B"', 'unknown field "A.Nope"', 'has no status model', 'unknown role "Ghost"']) {
      assert.ok(messages.includes(expected), `missing error: ${expected}`);
    }
  });

  it('maps ABAP DDIC types without guessing decimals', () => {
    assert.deepEqual(mapAbapType({ dataType: 'CHAR', length: 10 }), { type: 'String', length: 10 });
    assert.equal(mapAbapType({ dataType: 'CURR', length: 13, decimals: 2 }).scale, 2);
    assert.ok(mapAbapType({ dataType: 'CURR', length: 13 }).uncertain);
  });

  it('exposes the specification lifecycle over HTTP', async () => {
    process.env.Fiorify_ADMIN_SECRET = 'S7_SECRET';
    const server = createServer({ generationProjectStore: svc.projectStore, evidenceService: svc.evidenceService, requirementsService: svc.requirementsService, applicationSpecService: svc.applicationSpecService, enforceAuth: false });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}/api/v1/generation/projects/${projectId}`;
    const h = { 'x-Fiorify-admin-secret': 'S7_SECRET', 'Content-Type': 'application/json' };
    try {
      const get = await (await fetch(`${base}/application-spec`, { headers: h })).json();
      assert.equal(get.latestApprovedVersion, 2);
      const cmp = await fetch(`${base}/application-spec/compare?from=1&to=2`, { headers: h });
      assert.equal(cmp.status, 200);
      const v9 = await fetch(`${base}/application-spec/versions/9`, { headers: h });
      assert.equal(v9.status, 404);
      const badApprove = await fetch(`${base}/application-spec/approve`, { method: 'POST', headers: h, body: '{}' });
      assert.equal(badApprove.status, 409);
      const forged = await fetch(`${base}`, { method: 'PATCH', headers: h, body: JSON.stringify({ applicationSpec: { versions: [] } }) });
      assert.equal(forged.status, 400);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
