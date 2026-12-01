import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  REQUIREMENT_STATUSES,
  EVIDENCE_CLASSIFICATIONS,
  CONFIDENCE_LEVELS
} from '../src/generation/requirements/requirementsContract.js';
import { defaultRequirementsIntelligenceEngine } from '../src/generation/requirements/requirementsIntelligenceEngine.js';
import { RequirementsService } from '../src/generation/requirements/requirementsService.js';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { defaultGenerationReadinessEngine } from '../src/generation/projects/generationReadinessEngine.js';
import { AbapGeneratorEngine } from '../src/generation/abap/abapGeneratorEngine.js';
import { defaultTransactionIntelligenceEngine } from '../src/services/transactionIntelligenceEngine.js';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s2-'));
  return { dir, store: new GenerationProjectStore(dir) };
}

test('Sprint 2 — Requirements Intelligence & Lifecycle Governance', async (t) => {
  const { dir, store } = createTempStore();
  const reqService = new RequirementsService({ projectStore: store });
  const abapEngine = new AbapGeneratorEngine(store);

  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await t.test('1. Standard transaction with adequate evidence (FB50) produces VERIFIED requirements & business process', () => {
    const txIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'FB50',
      discoveryResult: {
        tcode: 'FB50',
        exists: true,
        verificationStatus: 'VERIFIED',
        programName: 'SAPMF05A',
        packageName: 'FBAS',
        description: 'Enter G/L Account Document'
      },
      candidates: [{ appId: 'F0705' }]
    });

    const bundle = defaultRequirementsIntelligenceEngine.generate({
      projectId: 'GEN-FB50-TEST',
      sourceIntelligence: txIntel,
      customerContext: { tcode: 'FB50' }
    });

    assert.match(bundle.businessProcessUnderstanding.businessDomain, /Financ/i);
    assert.ok(bundle.requirements.length >= 4);
    assert.ok(bundle.requirements.some((r) => r.evidenceClassification === EVIDENCE_CLASSIFICATIONS.VERIFIED));
    assert.ok(bundle.dataRequirements.candidateEntities.length >= 1);
  });

  await t.test('2. Standard transaction with incomplete evidence emits clarification questions & non-VERIFIED provenance', () => {
    const txIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ME2N',
      discoveryResult: {
        tcode: 'ME2N',
        exists: null,
        statusCode: 'AUTHORIZATION_BLOCKED',
        verificationStatus: 'PENDING_VERIFICATION',
        basisAuthorizationRequirements: { requiredObjects: ['S_ADT_RES'] },
        corroboratingServices: ['MM_PUR_PO_MAINT_SRV'],
        description: 'Purchase Orders by PO Number'
      }
    });

    const bundle = defaultRequirementsIntelligenceEngine.generate({
      projectId: 'GEN-ME2N-TEST',
      sourceIntelligence: txIntel,
      customerContext: { tcode: 'ME2N' }
    });

    assert.equal(txIntel.existenceState, 'UNVERIFIED');
    assert.ok(bundle.clarificationQuestions.length >= 1);
    assert.ok(bundle.requirements.every((r) => r.evidenceClassification !== EVIDENCE_CLASSIFICATIONS.VERIFIED));
  });

  await t.test('3. Custom Z* transaction with customer documentation extracts CUSTOMER_PROVIDED reqs & data entities', () => {
    const abapSource = `
      REPORT ZGATE_PASS.
      TABLES: ZGATE_HDR, ZGATE_ITM.
      AUTHORITY-CHECK OBJECT 'Z_GATE_AUTH' ID 'ACTVT' FIELD '03'.
      PARAMETERS: p_plant TYPE werks_d.
    `;
    const txIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ZGATE_PASS',
      discoveryResult: { tcode: 'ZGATE_PASS', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      customIntake: {
        description: 'Create and approve vehicle gate passes',
        ddicTables: ['ZGATE_HDR', 'ZGATE_ITM'],
        abapSource
      }
    });

    const bundle = defaultRequirementsIntelligenceEngine.generate({
      projectId: 'GEN-ZGATE-TEST',
      sourceIntelligence: txIntel,
      customerContext: { tcode: 'ZGATE_PASS', description: 'Create and approve vehicle gate passes' }
    });

    assert.ok(bundle.requirements.some((r) => r.evidenceClassification === EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED));
    assert.ok(bundle.dataRequirements.candidateEntities.some((e) => e.name === 'ZGATE_HDR' && e.provenance === EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED));
    assert.ok(bundle.dataRequirements.candidateAttributes.some((a) => a.name === 'P_PLANT'));
  });

  await t.test('4. Custom Y* transaction with insufficient info emits NEEDS_CLARIFICATION and does NOT invent requirements', () => {
    const txIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'Y_MYSTERY_TX',
      discoveryResult: { tcode: 'Y_MYSTERY_TX', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      customIntake: null
    });

    const bundle = defaultRequirementsIntelligenceEngine.generate({
      projectId: 'GEN-Y-TEST',
      sourceIntelligence: txIntel
    });

    assert.equal(bundle.requirements.length, 1);
    assert.equal(bundle.requirements[0].status, REQUIREMENT_STATUSES.NEEDS_CLARIFICATION);
    assert.equal(bundle.requirements[0].evidenceClassification, EVIDENCE_CLASSIFICATIONS.UNKNOWN);
    assert.equal(bundle.requirements[0].confidence, CONFIDENCE_LEVELS.NONE);
    assert.ok(bundle.clarificationQuestions.length >= 1);
  });

  await t.test('5. Conflicting evidence (read-only source + DATA_CREATE, or conflicting thresholds) blocks GATE_03', async () => {
    const txIntel = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ST22',
      discoveryResult: { tcode: 'ST22', exists: true, verificationStatus: 'VERIFIED', programName: 'SAPMS380', packageName: 'SABP' }
    });

    await store.createProject({
      projectId: 'GEN-CONFLICT-01',
      projectName: 'Conflict Test',
      sourceTransactionCode: 'ST22',
      assessmentContext: { sourceIntelligence: txIntel }
    });

    // Confirmation goes through the governed confirm action, not create.
    const conflictReq = await reqService.createRequirement('GEN-CONFLICT-01', {
      title: 'Create New Runtime Dump Record',
      description: 'Allow users to insert new ABAP dumps manually.',
      category: 'DATA_CREATE',
      priority: 'MUST_HAVE',
      acceptanceCriteria: ['User can insert dump records.']
    });
    await reqService.confirmRequirement('GEN-CONFLICT-01', conflictReq.requirementId, 'CONFIRM', 'Confirmed for conflict test');

    const listed = await reqService.listRequirements('GEN-CONFLICT-01');
    assert.ok(listed.conflicts.some((c) => c.type === 'SOURCE_CAPABILITY_CONTRADICTION' && c.severity === 'CRITICAL'));

    const project = await store.getProject('GEN-CONFLICT-01');
    const readiness = defaultGenerationReadinessEngine.evaluateReadiness(project);
    const gate3 = readiness.checks.find((c) => c.id === 'GATE_03_REQUIREMENTS_DEFINED');
    assert.equal(gate3.passed, false);

    await assert.rejects(() => reqService.approveRequirementsSpec('GEN-CONFLICT-01'), /Cannot approve Requirements Specification/);
    await assert.rejects(() => abapEngine.generateAbapArtifacts('GEN-CONFLICT-01'), /contradiction/i);
  });

  await t.test('6. Human-edited, confirmed & approved reqs survive AI regeneration; unedited drafts marked isSuperseded', async () => {
    await store.createProject({
      projectId: 'GEN-REGEN-01',
      projectName: 'Regen Preservation Test',
      sourceTransactionCode: 'ZPAY_CUSTOM'
    });

    const r1 = await reqService.createRequirement('GEN-REGEN-01', {
      requirementId: 'REQ-AI-DRAFT-1',
      title: 'AI Draft Requirement',
      description: 'Initial unedited AI draft requirement.',
      category: 'FUNCTIONAL',
      priority: 'SHOULD_HAVE',
      status: 'DRAFT',
      humanEdited: false,
      sourceType: 'AI_ARCHITECT',
      acceptanceCriteria: ['Works as draft.']
    });
    assert.equal(r1.status, 'DRAFT');

    const r2 = await reqService.createRequirement('GEN-REGEN-01', {
      requirementId: 'REQ-MANUAL-1',
      title: 'Customer Payment Limit',
      description: 'Original customer requirement description.',
      category: 'VALIDATION',
      priority: 'MUST_HAVE',
      status: 'DRAFT',
      acceptanceCriteria: ['Amount <= 50000']
    });
    const edited = await reqService.updateRequirement('GEN-REGEN-01', r2.requirementId, {
      description: 'Updated by human architect: Amount <= 25000.'
    });
    assert.equal(edited.status, REQUIREMENT_STATUSES.HUMAN_EDITED);
    assert.equal(edited.humanEdited, true);
    assert.equal(edited.version, 2);
    assert.equal(edited.versionHistory.length, 1);

    await reqService.generateFromIntelligence('GEN-REGEN-01', {
      customIntake: { description: 'Custom payment processing' }
    });

    const after = await reqService.listRequirements('GEN-REGEN-01');
    const preservedManual = after.requirements.find((r) => r.requirementId === 'REQ-MANUAL-1');
    assert.ok(preservedManual);
    assert.equal(preservedManual.description, 'Updated by human architect: Amount <= 25000.');
    assert.equal(preservedManual.isSuperseded, false);

    const supersededDraft = after.requirements.find((r) => r.requirementId === 'REQ-AI-DRAFT-1');
    assert.ok(supersededDraft);
    assert.equal(supersededDraft.isSuperseded, true);
  });

  await t.test('7, 8 & 9. Full lifecycle (HUMAN_EDITED -> IN_REVIEW -> CONFIRMED -> APPROVED, REJECT), persistence, and versioning', async () => {
    await store.createProject({
      projectId: 'GEN-LIFE-01',
      projectName: 'Lifecycle Persistence Test',
      sourceTransactionCode: 'FB50'
    });

    const created = await reqService.createRequirement('GEN-LIFE-01', {
      requirementId: 'REQ-L1',
      title: 'G/L Balance Validation',
      description: 'Debits must equal credits before posting G/L document.',
      category: 'VALIDATION',
      priority: 'MUST_HAVE',
      status: 'DRAFT',
      acceptanceCriteria: ['Posting fails when balance != 0.']
    });

    // Reject requires reason
    await assert.rejects(() => reqService.confirmRequirement('GEN-LIFE-01', 'REQ-L1', 'REJECT', ''), /reason is mandatory/);

    // Submit for review -> Confirm -> Approve Spec
    const inRev = await reqService.confirmRequirement('GEN-LIFE-01', 'REQ-L1', 'SUBMIT_FOR_REVIEW');
    assert.equal(inRev.requirement.status, REQUIREMENT_STATUSES.IN_REVIEW);

    // Server-side generation must block before confirmation
    await assert.rejects(() => abapEngine.generateAbapArtifacts('GEN-LIFE-01'), /at least one requirement must be CONFIRMED or APPROVED/);

    const confirmed = await reqService.confirmRequirement('GEN-LIFE-01', 'REQ-L1', 'CONFIRM');
    assert.equal(confirmed.requirement.status, REQUIREMENT_STATUSES.CONFIRMED);
    assert.notEqual(confirmed.requirement.status, REQUIREMENT_STATUSES.APPROVED);

    const approved = await reqService.approveRequirementsSpec('GEN-LIFE-01');
    assert.equal(approved.approval.approved, true);
    assert.equal(approved.requirementsSpec.status, 'APPROVED');

    // Reload from disk via fresh store instance to verify persistence
    const freshStore = new GenerationProjectStore(dir);
    const reloaded = await freshStore.getProject('GEN-LIFE-01');
    assert.equal(reloaded.requirementsSpec.approval.approved, true);
    assert.equal(reloaded.requirementsSpec.items[0].status, REQUIREMENT_STATUSES.APPROVED);
    assert.ok(reloaded.requirementsSpec.specVersion >= 4);
  });

  await t.test('10. GATE_03 blocks 0 confirmed reqs and unconfirmed MUST_HAVE, but allows optional SHOULD_HAVE NEEDS_CLARIFICATION', () => {
    const rDraftOnly = defaultGenerationReadinessEngine.evaluateReadiness({
      projectId: 'P1',
      origin: 'STANDALONE',
      requirementsSpec: {
        items: [{ requirementId: 'R1', priority: 'MUST_HAVE', status: 'DRAFT', acceptanceCriteria: ['A'] }]
      },
      dataModelSpec: { entities: [{ entityId: 'E1', isRoot: true }] },
      architectureSpec: { selectedProfile: 'MANAGED_RAP_DRAFT' }
    });
    assert.equal(rDraftOnly.checks.find((c) => c.id === 'GATE_03_REQUIREMENTS_DEFINED').passed, false);

    const rOptionalUnknown = defaultGenerationReadinessEngine.evaluateReadiness({
      projectId: 'P2',
      origin: 'STANDALONE',
      requirementsSpec: {
        items: [
          { requirementId: 'R1', priority: 'MUST_HAVE', status: 'CONFIRMED', acceptanceCriteria: ['A'] },
          { requirementId: 'R2', priority: 'SHOULD_HAVE', status: 'NEEDS_CLARIFICATION', acceptanceCriteria: ['B'] }
        ]
      },
      dataModelSpec: { entities: [{ entityId: 'E1', isRoot: true }] },
      architectureSpec: { selectedProfile: 'MANAGED_RAP_DRAFT' }
    });
    assert.equal(rOptionalUnknown.checks.find((c) => c.id === 'GATE_03_REQUIREMENTS_DEFINED').passed, true);
  });
});
