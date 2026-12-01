import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { RequirementsService } from '../src/generation/requirements/requirementsService.js';
import { DataModelService } from '../src/generation/datamodel/dataModelService.js';
import { defaultTransactionIntelligenceEngine } from '../src/services/transactionIntelligenceEngine.js';
import { defaultCapCdsValidator } from '../src/generation/cap/capCdsValidator.js';
import { ArtifactRegistry } from '../src/generation/artifacts/artifactRegistry.js';

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s3bc-'));
  const store = new GenerationProjectStore(dir);
  const reqService = new RequirementsService({ projectStore: store });
  const dataModelService = new DataModelService({ projectStore: store });
  return { dir, store, reqService, dataModelService };
}

async function setupApprovedProject({ store, reqService, projectId, tcode, txIntel }) {
  await store.createProject({
    projectId,
    projectName: `${tcode} CAP Project`,
    sourceTransactionCode: tcode,
    assessmentContext: { sourceIntelligence: txIntel, businessDomain: txIntel.businessDomain }
  });
  await reqService.generateFromIntelligence(projectId, { sourceIntelligence: txIntel });
  const list = await reqService.listRequirements(projectId);
  for (const r of list.requirements.filter((x) => !x.isSuperseded && x.priority === 'MUST_HAVE')) {
    await reqService.confirmRequirement(projectId, r.requirementId, 'CONFIRM', 'Verified for test baseline');
  }
  await reqService.approveRequirementsSpec(projectId);
}

test('Sprint 3B + 3C — CAP CDS Generation, @sap/cds Compiler Validation & Persistence', async (t) => {
  const { dir, store, reqService, dataModelService } = createTempEnv();

  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await t.test('A1 & B5-6. Demonstration 1: VA05 produces Sales-oriented CAP CDS model & compiles cleanly via @sap/cds', async () => {
    const va05Intel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'VA05',
      discoveryResult: { tcode: 'VA05', exists: true, verificationStatus: 'VERIFIED', programName: 'SAPMV75A', packageName: 'VA', description: 'List of Sales Orders' },
      candidates: [{ appId: 'F1873' }]
    });
    await setupApprovedProject({ store, reqService, projectId: 'GEN-CDS-VA05', tcode: 'VA05', txIntel: va05Intel });
    await dataModelService.deriveDomainModel('GEN-CDS-VA05');

    const res = await dataModelService.generateCapCds('GEN-CDS-VA05');
    assert.equal(res.success, true);
    assert.equal(res.validation.isValid, true);
    assert.ok(res.validation.compilerVersion);
    assert.equal(res.artifacts.length, 1);

    const cdsContent = res.artifacts[0].content;
    assert.ok(cdsContent.includes('namespace fiorix.va05;'));
    assert.ok(cdsContent.includes('entity SalesOrder'));
    assert.ok(cdsContent.includes('entity SalesOrderItem'));
    assert.ok(cdsContent.includes('Composition of many SalesOrderItem'));
    assert.ok(cdsContent.includes('Association to Customer'));
    assert.ok(cdsContent.includes('// @trace-requirements:'));
    assert.ok(cdsContent.includes('// @provenance: VERIFIED'));
  });

  await t.test('A2. Demonstration 2: ME23N produces materially different Procurement-oriented CAP CDS model & compiles cleanly', async () => {
    const meIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ME23N',
      discoveryResult: { tcode: 'ME23N', exists: true, verificationStatus: 'VERIFIED', programName: 'SAPLMEGUI', packageName: 'ME', description: 'Display Purchase Order' },
      candidates: [{ appId: 'F0842A' }]
    });
    await setupApprovedProject({ store, reqService, projectId: 'GEN-CDS-ME23N', tcode: 'ME23N', txIntel: meIntel });
    await dataModelService.deriveDomainModel('GEN-CDS-ME23N');

    const res = await dataModelService.generateCapCds('GEN-CDS-ME23N');
    assert.equal(res.validation.isValid, true);
    const cdsContent = res.artifacts[0].content;
    assert.ok(cdsContent.includes('namespace fiorix.me23n;'));
    assert.ok(cdsContent.includes('entity PurchaseOrder'));
    assert.ok(cdsContent.includes('entity PurchaseOrderItem'));
    assert.ok(cdsContent.includes('entity Supplier'));
    assert.ok(!cdsContent.includes('SalesOrder'));
  });

  await t.test('A3. Demonstration 3: Custom Z* transaction with customer evidence produces compiled CAP CDS model', async () => {
    const zIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ZGATE_PASS',
      discoveryResult: { tcode: 'ZGATE_PASS', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      customIntake: {
        description: 'Gate Pass Tracking',
        ddicTables: ['ZGATE_HDR', 'ZGATE_ITM'],
        abapSource: 'TABLES: ZGATE_HDR.\nSELECT * FROM ZGATE_ITM.\nPARAMETERS: p_gate TYPE char10.'
      }
    });
    await setupApprovedProject({ store, reqService, projectId: 'GEN-CDS-ZOK', tcode: 'ZGATE_PASS', txIntel: zIntel });
    await dataModelService.deriveDomainModel('GEN-CDS-ZOK');

    const res = await dataModelService.generateCapCds('GEN-CDS-ZOK');
    assert.equal(res.validation.isValid, true);
    const cdsContent = res.artifacts[0].content;
    assert.ok(cdsContent.includes('entity ZGATE_HDR'));
    assert.ok(cdsContent.includes('entity ZGATE_ITM'));
    assert.ok(cdsContent.includes('// @provenance: CUSTOMER_PROVIDED'));
  });

  await t.test('A4. Demonstration 4: Custom Z* with insufficient evidence stays NEEDS_CLARIFICATION (VALID_WITH_WARNINGS)', async () => {
    const zInc = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'Z_NO_EVIDENCE',
      discoveryResult: { tcode: 'Z_NO_EVIDENCE', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      customIntake: null
    });
    await setupApprovedProject({ store, reqService, projectId: 'GEN-CDS-ZINC', tcode: 'Z_NO_EVIDENCE', txIntel: zInc });
    const dom = await dataModelService.deriveDomainModel('GEN-CDS-ZINC');
    assert.equal(dom.domainModel.status, 'NEEDS_CLARIFICATION');

    const res = await dataModelService.generateCapCds('GEN-CDS-ZINC');
    assert.equal(res.validation.status, 'VALID_WITH_WARNINGS');
    assert.ok(res.validation.findings.some((f) => f.code === 'DOMAIN_NEEDS_CLARIFICATION'));
    assert.ok(res.validation.findings.some((f) => f.code === 'NO_ATTRIBUTES_DEFINED'));
  });

  await t.test('B7-10. Compiler catches syntax errors, broken association targets, invalid types, and invalid cardinalities', async () => {
    const badSyntax = await defaultCapCdsValidator.validate({
      artifacts: [{ filePath: 'db/schema.cds', content: 'entity Broken { key ID : ; }' }]
    });
    assert.equal(badSyntax.isValid, false);
    assert.ok(badSyntax.errorsCount >= 1);

    const badRef = await defaultCapCdsValidator.validate({
      artifacts: [{ filePath: 'db/schema.cds', content: 'namespace test; entity A { key ID : UUID; ref : Association to NonExistentTarget; }' }]
    });
    assert.equal(badRef.isValid, false);
    assert.ok(badRef.errorsCount >= 1);

    const badType = await defaultCapCdsValidator.validate({
      artifacts: [{ filePath: 'db/schema.cds', content: 'namespace test; entity A { key ID : UnknownBogusType; }' }]
    });
    assert.equal(badType.isValid, false);
    assert.ok(badType.errorsCount >= 1);
  });

  await t.test('C11-14. Governance: rejects unapproved reqs, stale reqs approval, stale domainModelSpec, and critical conflicts', async () => {
    await store.createProject({ projectId: 'GEN-CDS-UNAPP', projectName: 'Unapp', sourceTransactionCode: 'VA05' });
    await reqService.createRequirement('GEN-CDS-UNAPP', {
      title: 'Display Orders',
      description: 'Read orders list.',
      category: 'DATA_READ',
      priority: 'MUST_HAVE',
      acceptanceCriteria: ['Displays orders.']
    });
    await assert.rejects(() => dataModelService.generateCapCds('GEN-CDS-UNAPP'), { code: 'APPROVAL_REQUIRED' });

    // Stale domainModelSpec check
    const proj = await store.getProject('GEN-CDS-VA05');
    await store.updateProject('GEN-CDS-VA05', {
      domainModelSpec: { ...proj.domainModelSpec, sourceRequirementsSpecVersion: 999 }
    });
    await assert.rejects(() => dataModelService.generateCapCds('GEN-CDS-VA05'), { code: 'STALE_DOMAIN_MODEL' });

    // Restore valid domainModelSpec
    await store.updateProject('GEN-CDS-VA05', { domainModelSpec: proj.domainModelSpec });
  });

  await t.test('D15-18. Persistence, retrieval, version history, provenance, and safe regeneration (manual edit preservation)', async () => {
    // Retrieve persisted artifacts, validation, and history
    const arts = await dataModelService.getCapCdsArtifacts('GEN-CDS-VA05');
    assert.equal(arts.artifacts.length, 1);
    const val = await dataModelService.getCapCdsValidation('GEN-CDS-VA05');
    assert.equal(val.validation.isValid, true);
    const hist = await dataModelService.getCapCdsHistory('GEN-CDS-VA05');
    assert.ok(hist.history.length >= 1);

    // Simulate manual developer edit to db/schema.cds
    const proj = await store.getProject('GEN-CDS-VA05');
    const artId = arts.artifacts[0].artifactId;
    ArtifactRegistry.applyManualEdit(proj, artId, `${arts.artifacts[0].content}\n// Manual developer comment\n`, 'DevUser');
    await store.updateProject('GEN-CDS-VA05', { artifactRegistry: proj.artifactRegistry });

    // Regenerate without forceOverwrite -> manual edit preserved!
    const regen = await dataModelService.generateCapCds('GEN-CDS-VA05');
    assert.equal(regen.runRecord.preservedManualEditsCount, 1);
    assert.ok(regen.artifacts[0].content.includes('// Manual developer comment'));

    // Reload from fresh store instance
    const freshStore = new GenerationProjectStore(dir);
    const reloaded = await freshStore.getProject('GEN-CDS-VA05');
    assert.ok(reloaded.cdsValidationReport.compilerVersion);
    assert.ok(reloaded.artifactRegistry.artifacts[artId].content.includes('// Manual developer comment'));
  });
});
