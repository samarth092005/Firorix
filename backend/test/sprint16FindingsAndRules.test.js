/**
 * FioriX — Sprint 16 Phases 3 & 4 (S16-03 & S16-04) Combined Test Suite
 *
 * Covers:
 *   - S16-03: Finding correction, accept/reject/undo, promotion gate, idempotency,
 *             draft requirement creation, screenshot traceability, cross-tenant rejection.
 *   - S16-04: Business rule contract, operator & type validation, AND/OR conditions,
 *             requirement reference validation, execution boundaries, ApplicationSpec integration.
 *   - Combined E2E: Screenshot -> Findings -> Correction/Accept -> Draft Requirement -> Business Rule -> ApplicationSpec.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createServer } from '../src/server.js';
import { AuthService, USER_ROLES } from '../src/services/authService.js';
import { AssessmentStore } from '../src/services/assessmentStore.js';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { GenerationProjectService } from '../src/generation/projects/generationProjectService.js';
import { EvidenceService } from '../src/generation/evidence/evidenceService.js';
import { EvidenceIntelligenceService } from '../src/generation/evidence/evidenceIntelligenceService.js';
import { RequirementsService } from '../src/generation/requirements/requirementsService.js';
import { validateBusinessRule } from '../src/generation/requirements/businessRuleValidator.js';
import { ApplicationSpecService } from '../src/generation/specification/applicationSpecService.js';
import { semanticArchetypeEngine } from '../src/generation/datamodel/semanticArchetypeEngine.js';

const SCREENSHOT_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d494844520000002000000020080600000073' +
  '7a7af4000000017352474200aece1ce900000006624b474400ff00ff00ff' +
  'a0bda793000000164944415448c763601805a360148c8251300a46c10000' +
  '00420001c7c4e7440000000049454e44ae426082',
  'hex'
);

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

describe('Sprint 16 (S16-03 & S16-04) — Findings Management, Rule Builder & Combined E2E', () => {
  let tmpDir;
  let fixtureDir;
  let store;
  let projectService;
  let evidenceService;
  let requirementsService;
  let specService;
  let server;
  let baseUrl;

  const authService = new AuthService();
  const userA = {
    id: 'USR-S16-34-A',
    email: 'lead.a@acme.test',
    name: 'Lead Architect A',
    role: USER_ROLES.LEAD_ARCHITECT,
    tenantId: 'TENANT-S16-34-A'
  };
  const userB = {
    id: 'USR-S16-34-B',
    email: 'lead.b@globex.test',
    name: 'Lead Architect B',
    role: USER_ROLES.LEAD_ARCHITECT,
    tenantId: 'TENANT-S16-34-B'
  };

  let tokenA;
  let tokenB;
  let projectId;
  let evidenceId;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s16-34-'));
    fixtureDir = path.join(tmpDir, 'vision');
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.writeFileSync(
      path.join(fixtureDir, `${sha(SCREENSHOT_PNG)}.json`),
      JSON.stringify({
        screenType: 'SAP_GUI',
        transactionCode: 'VA01',
        screenTitle: 'Create Sales Order',
        titleConfidence: 0.93,
        fields: [
          { label: 'Ordr Amount', value: '12500.00', controlType: 'input', bbox: [20, 80, 180, 24], confidence: 0.85 },
          { label: 'Temp Note', value: 'x', controlType: 'input', bbox: [20, 120, 180, 24], confidence: 0.6 }
        ],
        buttons: [{ label: 'Approve', bbox: [15, 10, 80, 28], confidence: 0.92 }],
        tables: [],
        validationMessages: [{ text: 'Order Amount must be greater than zero', severity: 'ERROR', targetField: 'OrderAmount', bbox: [20, 200, 300, 24], confidence: 0.9 }]
      })
    );

    store = new GenerationProjectStore(path.join(tmpDir, 'projects'));
    const assessmentStore = new AssessmentStore({ storagePath: path.join(tmpDir, 'assessments.json') });
    projectService = new GenerationProjectService({ projectStore: store });
    evidenceService = new EvidenceService({
      projectStore: store,
      storageOptions: { storageRoot: path.join(tmpDir, 'artifacts') }
    });
    requirementsService = new RequirementsService({ projectStore: store, assessmentStore });
    specService = new ApplicationSpecService({ projectStore: store, evidenceService });

    const created = await projectService.createProject(
      { projectName: 'Z_S16_E2E_APP', sourceTransactionCode: 'ZVA01', sourceType: 'CUSTOM_Z_TCODE' },
      userA
    );
    projectId = (created.project || created).projectId;

    const uploaded = await evidenceService.uploadEvidence(
      projectId,
      { buffer: SCREENSHOT_PNG, filename: 'va01_order.png', category: 'SCREENSHOT' },
      userA
    );
    evidenceId = uploaded.evidenceId;

    tokenA = authService.generateToken(userA);
    tokenB = authService.generateToken(userB);

    server = createServer({
      generationProjectStore: store,
      generationProjectService: projectService,
      evidenceService,
      requirementsService,
      enforceAuth: true
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ------------------------------------------------------------------ S16-03
  describe('S16-03: Evidence Findings Management', () => {
    let fieldFindingId;
    let rejectFindingId;
    let validationFindingId;
    let promotedReqId;

    it('1. Extracts findings from screenshot and rejects promoting PROPOSED findings over HTTP', async () => {
      const prevAllow = process.env.FIORIX_ALLOW_MOCK_PROVIDERS;
      const prevDir = process.env.FIORIX_VISION_FIXTURE_DIR;
      process.env.FIORIX_ALLOW_MOCK_PROVIDERS = 'true';
      process.env.FIORIX_VISION_FIXTURE_DIR = fixtureDir;
      try {
        const intel = new EvidenceIntelligenceService({
          evidenceService,
          env: { FIORIX_VISION_PROVIDER: 'fixture', FIORIX_ALLOW_MOCK_PROVIDERS: 'true', FIORIX_VISION_FIXTURE_DIR: fixtureDir }
        });
        const processed = await intel.processEvidence(projectId, evidenceId, userA);
        assert.equal(processed.processingStatus, 'EXTRACTED');
        const findings = processed.extraction.findings;
        fieldFindingId = findings.find((f) => f.value.label === 'Ordr Amount').findingId;
        rejectFindingId = findings.find((f) => f.value.label === 'Temp Note').findingId;
        validationFindingId = findings.find((f) => f.type === 'VALIDATION_MESSAGE').findingId;

        const promoteProposed = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${fieldFindingId}/promote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({})
        });
        assert.equal(promoteProposed.status, 409);
      } finally {
        if (prevAllow === undefined) delete process.env.FIORIX_ALLOW_MOCK_PROVIDERS;
        else process.env.FIORIX_ALLOW_MOCK_PROVIDERS = prevAllow;
        if (prevDir === undefined) delete process.env.FIORIX_VISION_FIXTURE_DIR;
        else process.env.FIORIX_VISION_FIXTURE_DIR = prevDir;
      }
    });

    it('2. Corrects extracted finding while preserving original value, history, and server-managed fields', async () => {
      const res = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${fieldFindingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({
          decision: 'CORRECT',
          correctedValue: {
            label: 'Order Amount',
            // Attempt to spoof server-managed fields must be stripped
            confidence: 0.99,
            provenance: 'TAMPERED',
            findingId: 'FND-FAKE'
          },
          reason: 'Fixed OCR typo in label'
        })
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.finding.reviewStatus, 'CORRECTED');
      assert.equal(body.finding.value.label, 'Ordr Amount'); // Original preserved
      assert.equal(body.finding.correctedValue.label, 'Order Amount');
      assert.equal(body.finding.findingId, fieldFindingId);
      assert.equal(body.finding.provenance, 'MOCK_PROVIDER');
      assert.equal(body.finding.correctedBy, userA.id);
      assert.ok(body.finding.correctedAt);
      assert.equal(body.finding.correctionHistory.length, 1);
    });

    it('3. Enforces reject reason, supports undo (RESET), and blocks cross-tenant finding mutations', async () => {
      const badReject = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${rejectFindingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ decision: 'REJECT', reason: 'no' })
      });
      assert.equal(badReject.status, 400);

      const goodReject = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${rejectFindingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ decision: 'REJECT', reason: 'Temporary scratch field not needed' })
      });
      assert.equal(goodReject.status, 200);
      assert.equal((await goodReject.json()).finding.reviewStatus, 'REJECTED');

      // Undo works on unpromoted findings
      const undoRes = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${rejectFindingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ decision: 'RESET' })
      });
      assert.equal(undoRes.status, 200);
      assert.equal((await undoRes.json()).finding.reviewStatus, 'PROPOSED');

      // Cross-tenant access rejected
      const crossPatch = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${fieldFindingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
        body: JSON.stringify({ decision: 'ACCEPT' })
      });
      assert.ok([403, 404].includes(crossPatch.status));
    });

    it('4. Promotes corrected/accepted finding to a DRAFT requirement idempotently with screenshot traceability', async () => {
      // Accept validation finding too
      const acc = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${validationFindingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ decision: 'ACCEPT' })
      });
      assert.equal(acc.status, 200);

      const promo1 = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${fieldFindingId}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({})
      });
      assert.equal(promo1.status, 201);
      const p1Body = await promo1.json();
      const req = p1Body.requirement.requirement || p1Body.requirement;
      promotedReqId = req.requirementId;
      assert.equal(req.status, 'DRAFT');
      assert.equal(req.category, 'FIELD');
      assert.equal(req.title, 'Screen field Order Amount');
      assert.equal(req.relatedEvidenceReferences[0].evidenceId, evidenceId);
      assert.ok(req.relatedEvidenceReferences[0].location.includes('va01_order.png'));

      // Idempotent second promotion returns same requirement without creating duplicate
      const promo2 = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${fieldFindingId}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({})
      });
      assert.equal(promo2.status, 200);
      const p2Body = await promo2.json();
      assert.equal(p2Body.alreadyPromoted, true);
      assert.equal((p2Body.requirement.requirement || p2Body.requirement).requirementId, promotedReqId);

      // Cannot reject a finding after it has been promoted
      const rejectPromoted = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${fieldFindingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ decision: 'REJECT', reason: 'Should fail because promoted' })
      });
      assert.equal(rejectPromoted.status, 409);
    });
  });

  // ------------------------------------------------------------------ S16-04
  describe('S16-04: Business Rule Builder & Validation + Combined E2E', () => {
    it('5. Validates operators, operand types, AND/OR conditions, and execution boundaries', () => {
      // Incompatible operator for Boolean
      const badBool = validateBusinessRule({
        ruleType: 'FIELD_VALIDATION',
        targetField: 'IsActive',
        fieldType: 'Boolean',
        operator: 'GREATER_THAN',
        value: '5'
      });
      assert.equal(badBool.valid, false);
      assert.ok(badBool.errors.some((e) => e.includes('incompatible')));

      // Missing comparison operand
      const missingVal = validateBusinessRule({
        ruleType: 'FIELD_VALIDATION',
        targetField: 'OrderAmount',
        fieldType: 'Decimal',
        operator: 'GREATER_THAN',
        value: ''
      });
      assert.equal(missingVal.valid, false);

      // Invalid logic grouping
      const badLogic = validateBusinessRule({
        ruleType: 'FIELD_VALIDATION',
        logic: 'XOR',
        conditions: [{ field: 'OrderAmount', fieldType: 'Decimal', operator: 'GREATER_THAN', value: 0 }]
      });
      assert.equal(badLogic.valid, false);

      // Multi-condition OR rule is definitionValid but executable=false (honest boundary)
      const multiCond = validateBusinessRule({
        ruleCategory: 'BUSINESS_RULE',
        logic: 'OR',
        conditions: [
          { field: 'OrderAmount', fieldType: 'Decimal', operator: 'GREATER_THAN', value: 1000 },
          { field: 'Status', fieldType: 'String', operator: 'CONTAINS', value: 'VIP' }
        ],
        severity: 'WARNING',
        outcome: 'WARN'
      });
      assert.equal(multiCond.valid, true);
      assert.equal(multiCond.definitionValid, true);
      assert.equal(multiCond.executable, false);

      // Legacy deterministic rule remains valid and executable
      const legacy = validateBusinessRule({
        ruleType: 'FIELD_VALIDATION',
        targetField: 'Amount',
        operator: 'POSITIVE',
        threshold: 0,
        errorMessage: 'Amount must be > 0'
      });
      assert.equal(legacy.valid, true);
      assert.equal(legacy.executable, true);
    });

    it('6. Rejects orphaned requirement references and validates rules over HTTP', async () => {
      const orphanRes = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/rules/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({
          ruleSpec: {
            ruleType: 'FIELD_VALIDATION',
            targetField: 'OrderAmount',
            operator: 'GREATER_THAN',
            value: '0',
            requirementId: 'REQ-DOES-NOT-EXIST'
          }
        })
      });
      assert.equal(orphanRes.status, 400);
      const orphanData = await orphanRes.json();
      assert.equal(orphanData.configurationValid, false);
    });

    it('7. Combined E2E: links validated rule to promoted requirement and persists into ApplicationSpec', async () => {
      const proj = await store.getProject(projectId, userA);
      const promotedReq = proj.requirementsSpec.items.find((r) => !r.isSuperseded);
      assert.ok(promotedReq);

      // Confirm promoted requirement so ApplicationSpec includes it
      await requirementsService.confirmRequirement(projectId, promotedReq.requirementId, 'CONFIRM', 'Confirmed after screenshot review', userA);

      // Create a validated business rule linked to the promoted requirement (starts as DRAFT, then confirmed)
      const ruleReqRes = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/requirements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({
          title: 'Order Amount Must Be Positive',
          description: 'Enforce positive Order Amount before save.',
          category: 'VALIDATION',
          priority: 'MUST_HAVE',
          acceptanceCriteria: ['Order Amount > 0 enforced on save.'],
          ruleSpec: {
            ruleType: 'FIELD_VALIDATION',
            ruleName: 'Positive Order Amount',
            targetField: 'OrderAmount',
            fieldType: 'Decimal',
            operator: 'GREATER_THAN',
            value: 0,
            severity: 'ERROR',
            outcome: 'BLOCK_SAVE',
            active: true,
            requirementId: promotedReq.requirementId,
            errorMessage: 'Order Amount must be greater than zero.'
          }
        })
      });
      assert.equal(ruleReqRes.status, 201);
      const ruleReqBody = await ruleReqRes.json();
      const ruleReqId = (ruleReqBody.requirement?.requirement || ruleReqBody.requirement).requirementId;
      await requirementsService.confirmRequirement(projectId, ruleReqId, 'CONFIRM', 'Confirmed validated rule', userA);

      // Generate ApplicationSpec and verify full traceability
      const specResult = await specService.generateDraft(projectId, userA);
      const spec = specResult.spec || specResult;
      const ruleInSpec = spec.validations.find((v) => v.ruleName === 'Positive Order Amount');
      assert.ok(ruleInSpec, 'Expected validated rule in canonical ApplicationSpec');
      assert.equal(ruleInSpec.operator, 'GREATER_THAN');
      assert.equal(ruleInSpec.linkedRequirementId, promotedReq.requirementId);
      assert.equal(ruleInSpec.severity, 'ERROR');
      assert.equal(ruleInSpec.outcome, 'BLOCK_SAVE');
      assert.equal(ruleInSpec.active, true);
    });

    it('8. R35: promoting ACTION_CANDIDATE populates actionSpec and flows into ApplicationSpec.actions', async () => {
      const proj = await store.getProject(projectId, userA);
      const actFindingId = `FND-ACT-${Date.now()}`;
      const items = [...proj.evidenceRegister.items];
      const idx = items.findIndex((i) => i.evidenceId === evidenceId);
      assert.ok(idx >= 0, 'Expected uploaded evidence item');
      items[idx] = {
        ...items[idx],
        extraction: {
          ...items[idx].extraction,
          findings: [
            ...(items[idx].extraction?.findings || []),
            {
              findingId: actFindingId,
              evidenceId,
              type: 'ACTION_CANDIDATE',
              method: 'TEXT_PATTERN',
              confidenceScore: 0.92,
              confidenceLevel: 'HIGH',
              value: { label: 'Approve Supplier', actionName: 'ApproveSupplier' },
              reviewStatus: 'ACCEPTED',
              location: { section: 'Toolbar' }
            }
          ]
        }
      };
      await store.updateProject(projectId, { evidenceRegister: { ...proj.evidenceRegister, items } }, userA);

      const promoteRes = await fetch(
        `${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${actFindingId}/promote`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({})
        }
      );
      assert.equal(promoteRes.status, 201);
      const promoteData = await promoteRes.json();
      const createdReq = promoteData.requirement?.requirement || promoteData.requirement;
      assert.equal(createdReq.category, 'ACTION');
      assert.ok(createdReq.actionSpec, 'Expected synthesized actionSpec on promoted ACTION_CANDIDATE');
      assert.equal(createdReq.actionSpec.label, 'Approve Supplier');

      await requirementsService.confirmRequirement(
        projectId,
        createdReq.requirementId,
        'CONFIRM',
        'Confirmed action requirement',
        userA
      );
      const specResult = await specService.generateDraft(projectId, userA);
      const spec = specResult.spec || specResult;
      assert.ok(spec.actions.length > 0, 'Expected spec.actions.length > 0 after promoting & confirming ACTION_CANDIDATE');
      assert.ok(
        spec.actions.some((a) => a.label === 'Approve Supplier' || a.name === 'ApproveSupplier'),
        'Expected promoted action in ApplicationSpec.actions'
      );
    });

    it('9. R34: promoting BUSINESS_RULE_STATEMENT with ruleSpec override links promotedRequirementId and sourceFindingIds', async () => {
      const proj = await store.getProject(projectId, userA);
      const ruleFindingId = `FND-RULE-${Date.now()}`;
      const items = [...proj.evidenceRegister.items];
      const idx = items.findIndex((i) => i.evidenceId === evidenceId);
      items[idx] = {
        ...items[idx],
        extraction: {
          ...items[idx].extraction,
          findings: [
            ...(items[idx].extraction?.findings || []),
            {
              findingId: ruleFindingId,
              evidenceId,
              type: 'BUSINESS_RULE_STATEMENT',
              method: 'TEXT_PATTERN',
              confidenceScore: 0.88,
              confidenceLevel: 'HIGH',
              value: { statement: 'OrderAmount must not exceed 50000' },
              reviewStatus: 'ACCEPTED',
              location: { section: 'Header' }
            }
          ]
        }
      };
      await store.updateProject(projectId, { evidenceRegister: { ...proj.evidenceRegister, items } }, userA);

      const promoteRes = await fetch(
        `${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${evidenceId}/findings/${ruleFindingId}/promote`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({
            title: 'Max Order Amount 50000',
            description: 'Enforce RAP validation on save for OrderAmount: <= 50000.',
            category: 'VALIDATION',
            ruleSpec: {
              ruleType: 'FIELD_VALIDATION',
              ruleName: 'Max Order Amount 50000',
              targetField: 'OrderAmount',
              operator: 'MAX_VALUE',
              threshold: 50000,
              severity: 'ERROR',
              outcome: 'BLOCK_SAVE',
              active: true,
              errorMessage: 'OrderAmount must not exceed 50000.'
            }
          })
        }
      );
      assert.equal(promoteRes.status, 201);
      const promoteData = await promoteRes.json();
      const createdReq = promoteData.requirement?.requirement || promoteData.requirement;
      assert.equal(createdReq.ruleSpec.ruleName, 'Max Order Amount 50000');
      assert.deepEqual(createdReq.sourceFindingIds, [ruleFindingId]);

      const updatedProj = await store.getProject(projectId, userA);
      const updatedItem = updatedProj.evidenceRegister.items.find((i) => i.evidenceId === evidenceId);
      const updatedFinding = updatedItem.extraction.findings.find((f) => f.findingId === ruleFindingId);
      assert.equal(updatedFinding.promotedRequirementId, createdReq.requirementId);
    });

    it('10. B4: ZMM_SUPPONB with supplier-onboarding evidence suppresses purchasing-archetype PO requirements', async () => {
      const archetype = semanticArchetypeEngine.synthesizeArchetype({
        tcode: 'ZMM_SUPPONB',
        description: 'Supplier Onboarding',
        businessArea: 'Procurement',
        evidenceFindings: [
          {
            findingId: 'FND-SUP-1',
            type: 'PURPOSE_STATEMENT',
            reviewStatus: 'ACCEPTED',
            value: { statement: 'Buyers request new suppliers through ZMM_SUPPONB.' }
          },
          {
            findingId: 'FND-SUP-2',
            type: 'FIELD_DEFINITION',
            reviewStatus: 'ACCEPTED',
            value: { entity: 'SupplierRequest', name: 'SupplierName', label: 'Supplier Name', type: 'String', length: 80 }
          }
        ]
      });
      const titles = (archetype.initialRequirements || []).map((r) => `${r.title} ${r.description}`);
      assert.equal(archetype.domain, 'UNIVERSAL_BUSINESS_DOCUMENT');
      assert.ok(!titles.some((t) => /Procurement Document Header|Line Item Specification with Quantities|approvePurchaseOrder|Mandatory Supplier & Positive Quantity/i.test(t)), 'Must not emit PO archetype requirements');
      for (const req of archetype.initialRequirements || []) {
        assert.equal(req.status, 'DRAFT', 'Inferred requirements must never be auto-confirmed');
        assert.equal(req.inferredNote, 'Inferred — not in customer evidence');
      }
    });
  });
});
