import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { RequirementsService } from '../src/generation/requirements/requirementsService.js';
import { DataModelService } from '../src/generation/datamodel/dataModelService.js';
import { defaultTransactionIntelligenceEngine } from '../src/services/transactionIntelligenceEngine.js';
import { EVIDENCE_CLASSIFICATIONS } from '../src/generation/requirements/requirementsContract.js';

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s3a-'));
  const store = new GenerationProjectStore(dir);
  const reqService = new RequirementsService({ projectStore: store });
  const dataModelService = new DataModelService({ projectStore: store });
  return { dir, store, reqService, dataModelService };
}

test('Sprint 3A — Domain Intelligence & Approval Gate', async (t) => {
  const { dir, store, reqService, dataModelService } = createTempEnv();

  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await t.test('1 & 2. Approved VA05 vs Approved Procurement requirements produce materially different, traceable domain models', async () => {
    // VA05 Sales
    const va05Intel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'VA05',
      discoveryResult: { tcode: 'VA05', exists: true, verificationStatus: 'VERIFIED', programName: 'SAPMV75A', packageName: 'VA', description: 'List of Sales Orders' },
      candidates: [{ appId: 'F1873' }]
    });
    await store.createProject({
      projectId: 'GEN-S3A-VA05',
      projectName: 'VA05 Sales',
      sourceTransactionCode: 'VA05',
      assessmentContext: { sourceIntelligence: va05Intel, businessDomain: 'Sales' }
    });
    await reqService.generateFromIntelligence('GEN-S3A-VA05', { sourceIntelligence: va05Intel });
    const va05List = await reqService.listRequirements('GEN-S3A-VA05');
    for (const r of va05List.requirements.filter((x) => !x.isSuperseded && x.priority === 'MUST_HAVE')) {
      await reqService.confirmRequirement('GEN-S3A-VA05', r.requirementId, 'CONFIRM');
    }
    await reqService.approveRequirementsSpec('GEN-S3A-VA05');

    const va05Domain = await dataModelService.deriveDomainModel('GEN-S3A-VA05');
    assert.equal(va05Domain.domainModel.targetArchitecture, 'SAP_CAP');
    assert.equal(va05Domain.domainModel.domain, 'Sales and Distribution');
    assert.ok(va05Domain.domainModel.entities.some((e) => e.name === 'SalesOrder'));
    assert.ok(va05Domain.domainModel.entities.some((e) => e.name === 'SalesOrderItem'));
    assert.ok(va05Domain.domainModel.entities.every((e) => e.sourceRequirementIds.length > 0));
    assert.ok(va05Domain.domainModel.entities.every((e) => e.provenance === EVIDENCE_CLASSIFICATIONS.VERIFIED));

    // ME23N Procurement
    const me23nIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ME23N',
      discoveryResult: { tcode: 'ME23N', exists: true, verificationStatus: 'VERIFIED', programName: 'SAPLMEGUI', packageName: 'ME', description: 'Display Purchase Order' },
      candidates: [{ appId: 'F0842A' }]
    });
    await store.createProject({
      projectId: 'GEN-S3A-ME23N',
      projectName: 'ME23N Procurement',
      sourceTransactionCode: 'ME23N',
      assessmentContext: { sourceIntelligence: me23nIntel, businessDomain: 'Procurement' }
    });
    await reqService.generateFromIntelligence('GEN-S3A-ME23N', { sourceIntelligence: me23nIntel });
    const meList = await reqService.listRequirements('GEN-S3A-ME23N');
    for (const r of meList.requirements.filter((x) => !x.isSuperseded && x.priority === 'MUST_HAVE')) {
      await reqService.confirmRequirement('GEN-S3A-ME23N', r.requirementId, 'CONFIRM');
    }
    await reqService.approveRequirementsSpec('GEN-S3A-ME23N');

    const meDomain = await dataModelService.deriveDomainModel('GEN-S3A-ME23N');
    assert.equal(meDomain.domainModel.domain, 'Materials Management / Procurement');
    assert.ok(meDomain.domainModel.entities.some((e) => e.name === 'PurchaseOrder'));
    assert.ok(meDomain.domainModel.entities.some((e) => e.name === 'Supplier'));
    assert.ok(!meDomain.domainModel.entities.some((e) => e.name === 'SalesOrder'));
  });

  await t.test('3. Unapproved Requirements Specification is rejected by both deriveDomainModel and suggestDataModel', async () => {
    await store.createProject({
      projectId: 'GEN-S3A-UNAPP',
      projectName: 'Unapproved Test',
      sourceTransactionCode: 'VA05'
    });
    await reqService.createRequirement('GEN-S3A-UNAPP', {
      title: 'Display Sales Orders',
      description: 'Read sales order header and item details.',
      category: 'DATA_READ',
      priority: 'MUST_HAVE',
      acceptanceCriteria: ['Displays SalesOrder.']
    });

    await assert.rejects(() => dataModelService.deriveDomainModel('GEN-S3A-UNAPP'), { code: 'APPROVAL_REQUIRED' });
    await assert.rejects(() => dataModelService.suggestDataModel('GEN-S3A-UNAPP'), { code: 'APPROVAL_REQUIRED' });
  });

  await t.test('4. Stale approval (specVersion changed after approval) is rejected with STALE_APPROVAL', async () => {
    await store.createProject({
      projectId: 'GEN-S3A-STALE',
      projectName: 'Stale Approval Test',
      sourceTransactionCode: 'VA05'
    });
    const r = await reqService.createRequirement('GEN-S3A-STALE', {
      title: 'Display Sales Orders',
      description: 'Read sales order header and item details.',
      category: 'DATA_READ',
      priority: 'MUST_HAVE',
      acceptanceCriteria: ['Displays SalesOrder.']
    });
    await reqService.confirmRequirement('GEN-S3A-STALE', r.requirementId, 'CONFIRM');
    await reqService.approveRequirementsSpec('GEN-S3A-STALE');

    // Edit requirement after approval -> bumps specVersion, making old approval stale/cleared
    // Also simulate a stale approval object with old specVersion directly to verify the version check
    const proj = await store.getProject('GEN-S3A-STALE');
    await store.updateProject('GEN-S3A-STALE', {
      requirementsSpec: {
        ...proj.requirementsSpec,
        specVersion: proj.requirementsSpec.specVersion + 1
      }
    });

    await assert.rejects(() => dataModelService.deriveDomainModel('GEN-S3A-STALE'), { code: 'STALE_APPROVAL' });
  });

  await t.test('5 & 8. Custom Z* with adequate evidence preserves CUSTOMER_PROVIDED provenance and persists', async () => {
    const zIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ZGATE_PASS',
      discoveryResult: { tcode: 'ZGATE_PASS', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      customIntake: {
        description: 'Gate Pass Management',
        ddicTables: ['ZGATE_HDR', 'ZGATE_ITM'],
        abapSource: 'TABLES: ZGATE_HDR.\nSELECT * FROM ZGATE_ITM.\nPARAMETERS: p_gate TYPE char10.'
      }
    });
    await store.createProject({
      projectId: 'GEN-S3A-ZOK',
      projectName: 'Z Gate Pass',
      sourceTransactionCode: 'ZGATE_PASS',
      assessmentContext: { sourceIntelligence: zIntel }
    });
    await reqService.generateFromIntelligence('GEN-S3A-ZOK', { sourceIntelligence: zIntel });
    const list = await reqService.listRequirements('GEN-S3A-ZOK');
    for (const r of list.requirements.filter((x) => !x.isSuperseded && x.priority === 'MUST_HAVE')) {
      await reqService.confirmRequirement('GEN-S3A-ZOK', r.requirementId, 'CONFIRM');
    }
    await reqService.approveRequirementsSpec('GEN-S3A-ZOK');

    const res = await dataModelService.deriveDomainModel('GEN-S3A-ZOK');
    assert.ok(res.domainModel.entities.some((e) => e.name === 'ZGATE_HDR' && e.provenance === EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED));
    assert.ok(res.domainModel.entities.some((e) => e.name === 'ZGATE_ITM' && e.provenance === EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED));

    // Verify persistence via fresh store
    const fresh = new GenerationProjectStore(dir);
    const reloaded = await fresh.getProject('GEN-S3A-ZOK');
    assert.equal(reloaded.domainModelSpec.entities.length, 2);
    assert.equal(reloaded.domainModelSpec.entities[0].provenance, EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED);
  });

  await t.test('6 & 7. Custom Z* with incomplete evidence stays NEEDS_CLARIFICATION and detects MODEL_GAP for missing ruleSpec fields', async () => {
    const zIncomplete = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'Z_INCOMPLETE',
      discoveryResult: { tcode: 'Z_INCOMPLETE', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      customIntake: null
    });
    await store.createProject({
      projectId: 'GEN-S3A-ZINC',
      projectName: 'Z Incomplete',
      sourceTransactionCode: 'Z_INCOMPLETE',
      assessmentContext: { sourceIntelligence: zIncomplete }
    });
    await reqService.generateFromIntelligence('GEN-S3A-ZINC', { sourceIntelligence: zIncomplete });
    const list = await reqService.listRequirements('GEN-S3A-ZINC');
    const clarifyReq = list.requirements[0];
    await reqService.confirmRequirement('GEN-S3A-ZINC', clarifyReq.requirementId, 'CONFIRM', 'Acknowledged missing metadata');
    await reqService.createRequirement('GEN-S3A-ZINC', {
      title: 'Validate NonExistentField',
      description: 'Ensure NonExistentField is mandatory on save.',
      category: 'VALIDATION',
      priority: 'MUST_HAVE',
      status: 'CONFIRMED',
      acceptanceCriteria: ['Blocks save when empty.'],
      ruleSpec: { ruleType: 'FIELD_VALIDATION', targetField: 'NonExistentField', operator: 'MANDATORY' }
    });
    await reqService.approveRequirementsSpec('GEN-S3A-ZINC');

    const res = await dataModelService.deriveDomainModel('GEN-S3A-ZINC');
    assert.equal(res.domainModel.status, 'NEEDS_CLARIFICATION');
    assert.ok(res.domainModel.openQuestions.length >= 1);
    assert.ok(res.domainModel.entities.every((e) => e.provenance !== EVIDENCE_CLASSIFICATIONS.VERIFIED));
    assert.ok(res.domainModel.findings.some((f) => f.code === 'MODEL_GAP' && f.message.includes('NonExistentField')));
  });
});
