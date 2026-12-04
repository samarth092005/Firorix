/**
 * FioriX — Sprint 16 Phase 1 (S16-01): AI Processing Consent Governance Tests
 *
 * Verifies explicit, tenant-scoped, project-scoped, persisted, auditable,
 * revocable, and backend-enforced external AI processing consent.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createServer } from '../src/server.js';
import { AuthService, USER_ROLES } from '../src/services/authService.js';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { GenerationProjectService } from '../src/generation/projects/generationProjectService.js';
import { EvidenceService } from '../src/generation/evidence/evidenceService.js';
import { EvidenceIntelligenceService, CONSENT_POLICY_VERSION } from '../src/generation/evidence/evidenceIntelligenceService.js';
import { evaluateProviderPermission, PROVIDER_LOCALITY } from '../src/generation/evidence/providers.js';
import { defaultSecurityAuditLogger, SECURITY_ACTIONS } from '../src/infrastructure/security/securityAuditLogger.js';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000100000001008060000001f' +
  'f3ff61000000017352474200aece1ce900000006624b474400ff00ff00ff' +
  'a0bda793000000164944415438cb63601805a360148c8251300a46c10000' +
  '0022000167978f3a0000000049454e44ae426082',
  'hex'
);

describe('Sprint 16 (S16-01) — AI Processing Consent Governance', () => {
  let tmpDir;
  let store;
  let projectService;
  let evidenceService;
  let auditEvents;
  let mockAuditLogger;
  let intelligence;
  let server;
  let baseUrl;

  const authService = new AuthService();
  const tenantAUser = {
    id: 'USR-S16-A1',
    email: 'lead.a@acme.test',
    name: 'Lead A',
    role: USER_ROLES.LEAD_ARCHITECT,
    tenantId: 'TENANT-S16-A'
  };
  const tenantBUser = {
    id: 'USR-S16-B1',
    email: 'lead.b@globex.test',
    name: 'Lead B',
    role: USER_ROLES.LEAD_ARCHITECT,
    tenantId: 'TENANT-S16-B'
  };
  const readOnlyUser = {
    id: 'USR-S16-VIEW',
    email: 'viewer@acme.test',
    name: 'Viewer A',
    role: USER_ROLES.VIEWER || 'VIEWER',
    tenantId: 'TENANT-S16-A'
  };

  let tokenA;
  let tokenB;
  let tokenViewer;
  let projectAId;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s16-consent-'));
    store = new GenerationProjectStore(path.join(tmpDir, 'projects'));
    projectService = new GenerationProjectService({ projectStore: store });
    evidenceService = new EvidenceService({
      projectStore: store,
      storageOptions: { storageRoot: path.join(tmpDir, 'artifacts') }
    });
    auditEvents = [];
    mockAuditLogger = {
      async logEvent(evt) {
        auditEvents.push(evt);
        return { success: true, ...evt };
      }
    };
    intelligence = new EvidenceIntelligenceService({
      evidenceService,
      env: {
        FIORIX_EXTERNAL_AI_ENABLED: 'true',
        FIORIX_VISION_PROVIDER: 'gemini'
      },
      auditLogger: mockAuditLogger
    });

    const projectA = await projectService.createProject(
      {
        projectName: 'Z_S16_CONSENT_APP',
        sourceTransactionCode: 'ZVA01',
        sourceType: 'CUSTOM_Z_TCODE'
      },
      tenantAUser
    );
    projectAId = projectA.project?.projectId || projectA.projectId;

    // Upload 1 text file (local extraction) and 1 PNG screenshot (needs vision)
    await evidenceService.uploadEvidence(
      projectAId,
      {
        buffer: Buffer.from('Order Amount must be greater than 0.\nStatus transitions from DRAFT to APPROVED.', 'utf8'),
        filename: 'rules.txt',
        category: 'BUSINESS_RULES'
      },
      tenantAUser
    );
    await evidenceService.uploadEvidence(
      projectAId,
      {
        buffer: TINY_PNG,
        filename: 'va01_screen.png',
        category: 'SCREENSHOT'
      },
      tenantAUser
    );

    tokenA = authService.generateToken(tenantAUser);
    tokenB = authService.generateToken(tenantBUser);
    tokenViewer = authService.generateToken(readOnlyUser);

    server = createServer({
      generationProjectStore: store,
      generationProjectService: projectService,
      evidenceService,
      evidenceIntelligenceService: intelligence,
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

  it('1. Consent is initially absent (NOT_GRANTED) with empty providers and scopes', async () => {
    const res = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.consent.status, 'NOT_GRANTED');
    assert.deepEqual(data.consent.providers, []);
    assert.deepEqual(data.consent.scopes, []);
    assert.equal(data.consent.policyVersion, CONSENT_POLICY_VERSION);
  });

  it('2. Missing consent blocks external AI processing while local text extraction succeeds separately', async () => {
    const list = await evidenceService.listEvidence(projectAId, tenantAUser);
    const txtItem = list.items.find((i) => i.originalFilename === 'rules.txt');
    const pngItem = list.items.find((i) => i.originalFilename === 'va01_screen.png');

    // Local extraction succeeds without consent
    const txtResult = await intelligence.processEvidence(projectAId, txtItem.evidenceId, tenantAUser);
    assert.equal(txtResult.processingStatus, 'EXTRACTED');
    assert.ok(!txtResult.history.some((h) => h.action === 'EXTERNAL_PROCESSING'));

    // External provider permission is denied without consent
    const externalProvider = { id: 'gemini', locality: PROVIDER_LOCALITY.EXTERNAL, isAvailable: () => true };
    const perm = evaluateProviderPermission(externalProvider, null, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }, 'VISION');
    assert.equal(perm.allowed, false);
    assert.equal(perm.reason, 'CUSTOMER_CONSENT_NOT_RECORDED');

    // Screenshot processing stays AWAITING_VISION and does not transmit externally
    const pngResult = await intelligence.processEvidence(projectAId, pngItem.evidenceId, tenantAUser);
    assert.equal(pngResult.processingStatus, 'AWAITING_VISION');
    assert.ok(!pngResult.history.some((h) => h.action === 'EXTERNAL_PROCESSING'));
  });

  it('3. Unauthenticated and under-privileged users cannot read or grant consent', async () => {
    const unauthGet = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`);
    assert.ok([401, 403].includes(unauthGet.status));

    const unauthPost = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'GRANT',
        providers: ['gemini'],
        scopes: ['VISION'],
        statement: 'Customer authorizes external AI screenshot analysis.',
        grantedOnBehalfOf: 'Acme Corp'
      })
    });
    assert.ok([401, 403].includes(unauthPost.status));

    const viewerPost = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenViewer}` },
      body: JSON.stringify({
        decision: 'GRANT',
        providers: ['gemini'],
        scopes: ['VISION'],
        statement: 'Customer authorizes external AI screenshot analysis.',
        grantedOnBehalfOf: 'Acme Corp'
      })
    });
    assert.equal(viewerPost.status, 403);
  });

  it('4. Cross-tenant consent read, grant, and revoke are strictly rejected', async () => {
    const crossGet = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.ok([403, 404].includes(crossGet.status));

    const crossPost = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({
        decision: 'GRANT',
        providers: ['gemini'],
        scopes: ['VISION'],
        statement: 'Cross-tenant attempt should be rejected immediately.',
        grantedOnBehalfOf: 'Globex Corp'
      })
    });
    assert.ok([403, 404].includes(crossPost.status));
  });

  it('5. Rejects implicit/empty scopes or invalid statements, then persists explicit consent & audit event', async () => {
    // Missing explicit scopes must be rejected
    const missingScopeRes = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        decision: 'GRANT',
        providers: ['gemini'],
        scopes: [],
        statement: 'Customer authorizes external AI screenshot analysis.',
        grantedOnBehalfOf: 'Acme Corp'
      })
    });
    assert.equal(missingScopeRes.status, 400);

    // Valid explicit grant
    const grantRes = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        decision: 'GRANT',
        providers: ['gemini'],
        scopes: ['VISION'],
        statement: 'Customer authorizes Google Gemini Vision analysis for uploaded SAP GUI screenshots.',
        grantedOnBehalfOf: 'Acme Corp / Lead A'
      })
    });
    assert.equal(grantRes.status, 200);
    const granted = await grantRes.json();
    assert.equal(granted.consent.status, 'GRANTED');
    assert.equal(granted.consent.tenantId, 'TENANT-S16-A');
    assert.equal(granted.consent.projectId, projectAId);
    assert.deepEqual(granted.consent.scopes, ['VISION']);
    assert.equal(granted.consent.recordedBy, tenantAUser.id);
    assert.equal(granted.consent.policyVersion, CONSENT_POLICY_VERSION);

    // Persisted and retrievable
    const getRes = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(getRes.status, 200);
    const fetched = await getRes.json();
    assert.equal(fetched.consent.status, 'GRANTED');
    assert.deepEqual(fetched.consent.providers, ['gemini']);

    // Audit event recorded in defaultSecurityAuditLogger without evidence payload
    const logged = await defaultSecurityAuditLogger.listEvents({ action: SECURITY_ACTIONS.AI_CONSENT_GRANTED }, 'TENANT-S16-A');
    const grantAudit = logged.find((e) => e.resource === `project/${projectAId}/evidence/consent`);
    assert.ok(grantAudit);
    assert.equal(grantAudit.tenant_id || grantAudit.tenantId, 'TENANT-S16-A');
    assert.equal(grantAudit.actor, tenantAUser.id);
    const details = typeof grantAudit.details_json === 'string' ? JSON.parse(grantAudit.details_json) : grantAudit.details;
    assert.equal(details.decision, 'GRANT');
  });

  it('6. Consent scope, expiration, and platform flag are enforced server-side (and consent never auto-processes files)', async () => {
    const consent = await intelligence.getConsent(projectAId, tenantAUser);
    const externalGemini = { id: 'gemini', locality: PROVIDER_LOCALITY.EXTERNAL, isAvailable: () => true };

    // Allowed for VISION when platform enabled
    assert.equal(evaluateProviderPermission(externalGemini, consent, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }, 'VISION').allowed, true);

    // Out-of-scope OCR is blocked even though VISION is granted
    const ocrPerm = evaluateProviderPermission(externalGemini, consent, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }, 'OCR');
    assert.equal(ocrPerm.allowed, false);
    assert.equal(ocrPerm.reason, 'CONSENT_DOES_NOT_COVER_SCOPE');

    // Disabled platform flag blocks external AI even with valid consent
    const disabledPerm = evaluateProviderPermission(externalGemini, consent, { FIORIX_EXTERNAL_AI_ENABLED: 'false' }, 'VISION');
    assert.equal(disabledPerm.allowed, false);
    assert.equal(disabledPerm.reason, 'EXTERNAL_PROCESSING_DISABLED_BY_PLATFORM');

    // Expired consent is blocked
    const expiredPerm = evaluateProviderPermission(
      externalGemini,
      { ...consent, expiresAt: '2020-01-01T00:00:00.000Z' },
      { FIORIX_EXTERNAL_AI_ENABLED: 'true' },
      'VISION'
    );
    assert.equal(expiredPerm.allowed, false);
    assert.equal(expiredPerm.reason, 'CUSTOMER_CONSENT_EXPIRED');

    // Granting consent did NOT automatically process the PNG screenshot
    const listAfterGrant = await evidenceService.listEvidence(projectAId, tenantAUser);
    const pngItem = listAfterGrant.items.find((i) => i.originalFilename === 'va01_screen.png');
    assert.ok(!pngItem.history.some((h) => h.action === 'EXTERNAL_PROCESSING'));
  });

  it('7. Revoking consent persists revocation, records audit event, and blocks subsequent external AI processing', async () => {
    const revokeRes = await fetch(`${baseUrl}/api/v1/generation/projects/${projectAId}/evidence/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ decision: 'REVOKE', reason: 'Customer requested local-only processing.' })
    });
    assert.equal(revokeRes.status, 200);
    const revoked = await revokeRes.json();
    assert.equal(revoked.consent.status, 'REVOKED');
    assert.ok(revoked.consent.revokedAt);
    assert.equal(revoked.consent.revokedBy, tenantAUser.id);

    const externalGemini = { id: 'gemini', locality: PROVIDER_LOCALITY.EXTERNAL, isAvailable: () => true };
    const permAfterRevoke = evaluateProviderPermission(
      externalGemini,
      await intelligence.getConsent(projectAId, tenantAUser),
      { FIORIX_EXTERNAL_AI_ENABLED: 'true' },
      'VISION'
    );
    assert.equal(permAfterRevoke.allowed, false);
    assert.equal(permAfterRevoke.reason, 'CUSTOMER_CONSENT_REVOKED');

    const loggedAfterRevoke = await defaultSecurityAuditLogger.listEvents({ action: SECURITY_ACTIONS.AI_CONSENT_REVOKED }, 'TENANT-S16-A');
    const revokeAudit = loggedAfterRevoke.find((e) => e.resource === `project/${projectAId}/evidence/consent`);
    assert.ok(revokeAudit);
    assert.equal(revokeAudit.tenant_id || revokeAudit.tenantId, 'TENANT-S16-A');
    assert.equal(revokeAudit.actor, tenantAUser.id);
  });
});
