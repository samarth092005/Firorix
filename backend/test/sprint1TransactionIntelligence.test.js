import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  defaultTransactionIntelligenceEngine,
  FOUR_CASE_CLASSIFICATIONS,
  EXISTENCE_STATES,
  analyzeCustomAbapSource,
  classifyDomainAndCapabilities
} from '../src/services/transactionIntelligenceEngine.js';
import { semanticArchetypeEngine } from '../src/generation/datamodel/semanticArchetypeEngine.js';
import { createServer } from '../src/server.js';

test('Sprint 1 — Transaction Intelligence & 4-Case Verification', async (t) => {
  await t.test('1. Rejects invalid standard T-code ABC123 as NOT_FOUND (never verified)', () => {
    const spec = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ABC123',
      discoveryResult: {
        tcode: 'ABC123',
        exists: null,
        verificationStatus: 'PENDING_VERIFICATION'
      },
      candidates: []
    });

    assert.equal(spec.classification, FOUR_CASE_CLASSIFICATIONS.NOT_FOUND);
    assert.equal(spec.existenceState, EXISTENCE_STATES.NOT_FOUND);
    assert.equal(spec.isVerifiedSource, false);
    assert.equal(spec.canProceedToBuild, false);
    assert.ok(spec.unknowns.length >= 1);
  });

  await t.test('2. Recognizes valid standard transaction with Fiori app (FB50 -> STANDARD_WITH_APP)', () => {
    const spec = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'FB50',
      discoveryResult: {
        tcode: 'FB50',
        exists: true,
        verificationStatus: 'VERIFIED',
        programName: 'SAPMF05A',
        packageName: 'FBAS',
        description: 'Enter G/L Account Document'
      },
      candidates: [{ appId: 'F0705', appName: 'Post General Journal Entries' }]
    });

    assert.equal(spec.classification, FOUR_CASE_CLASSIFICATIONS.STANDARD_WITH_APP);
    assert.equal(spec.existenceState, EXISTENCE_STATES.VERIFIED);
    assert.equal(spec.isVerifiedSource, true);
    assert.ok(spec.verifiedFacts.some((f) => f.evidenceType === 'VERIFIED_SAP'));
  });

  await t.test('3. Recognizes standard transaction without Fiori app (ST22 -> STANDARD_NO_APP)', () => {
    const spec = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ST22',
      discoveryResult: {
        tcode: 'ST22',
        exists: true,
        verificationStatus: 'VERIFIED',
        programName: 'SAPMS380',
        packageName: 'SABP',
        description: 'ABAP Dump Analysis (ABAP Runtime Errors)'
      },
      candidates: []
    });

    assert.equal(spec.classification, FOUR_CASE_CLASSIFICATIONS.STANDARD_NO_APP);
    assert.equal(spec.existenceState, EXISTENCE_STATES.VERIFIED);
    assert.equal(spec.isVerifiedSource, true);
    assert.equal(spec.canProceedToBuild, true);
  });

  await t.test('4. Handles Z* custom intake with ABAP source, DDIC tables, description, and screenshot', () => {
    const abapCode = `
      REPORT ZMM_GATEPASS.
      TABLES: ZGATE_HDR, EKKO.
      SELECT * FROM ZGATE_ITEM INTO TABLE @DATA(lt_items).
      AUTHORITY-CHECK OBJECT 'Z_GATE_AUTH' ID 'ACTVT' FIELD '03'.
      CALL FUNCTION 'Z_VALIDATE_GATEPASS'.
      PARAMETERS: p_bukrs TYPE bukrs.
    `;
    const parsed = analyzeCustomAbapSource(abapCode);
    assert.equal(parsed.provided, true);
    assert.ok(parsed.tables.includes('ZGATE_HDR'));
    assert.ok(parsed.tables.includes('EKKO'));
    assert.ok(parsed.tables.includes('ZGATE_ITEM'));
    assert.ok(parsed.authObjects.includes('Z_GATE_AUTH'));
    assert.ok(parsed.functionModules.includes('Z_VALIDATE_GATEPASS'));
    assert.ok(parsed.selectionFields.includes('P_BUKRS'));

    const spec = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'ZMM_GATEPASS',
      discoveryResult: { tcode: 'ZMM_GATEPASS', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      candidates: [],
      customIntake: {
        description: 'Vehicle Gate Pass & Weighbridge Tracking',
        ddicTables: ['ZGATE_HDR', 'ZGATE_ITEM'],
        abapSource: abapCode,
        hasScreenshot: true
      }
    });

    assert.equal(spec.classification, FOUR_CASE_CLASSIFICATIONS.CUSTOM_INTAKE);
    assert.equal(spec.existenceState, EXISTENCE_STATES.CUSTOM_INTAKE);
    assert.equal(spec.isVerifiedSource, false);
    assert.equal(spec.canProceedToBuild, true);
    assert.ok(spec.evidenceRefs.some((e) => e.provenance === 'CUSTOMER_PROVIDED' && e.type === 'CUSTOMER_ABAP_SOURCE'));
    assert.ok(spec.evidenceRefs.some((e) => e.provenance === 'CUSTOMER_PROVIDED' && e.type === 'CUSTOMER_SCREENSHOT'));
    assert.equal(spec.verifiedFacts.length, 0);
  });

  await t.test('5. Handles Y* custom intake cleanly', () => {
    const spec = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'YPO_APPROVAL',
      discoveryResult: { tcode: 'YPO_APPROVAL', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      candidates: [],
      customIntake: { description: 'Custom Purchase Order Escalation Approval' }
    });

    assert.equal(spec.classification, FOUR_CASE_CLASSIFICATIONS.CUSTOM_INTAKE);
    assert.equal(spec.existenceState, EXISTENCE_STATES.CUSTOM_INTAKE);
    assert.equal(spec.canProceedToBuild, true);
  });

  await t.test('6. SM13 classifies as Update Queue Monitoring, NOT ST22 Short Dump', () => {
    const cap = classifyDomainAndCapabilities('SM13');
    assert.ok(cap.capabilities.includes('UPDATE_QUEUE_MONITORING'));
    assert.ok(!cap.capabilities.includes('RUNTIME_DUMP_ANALYSIS'));

    const arch = semanticArchetypeEngine.synthesizeArchetype({ tcode: 'SM13' });
    assert.equal(arch.rootEntityName, 'Z_I_SM13UpdateRecord');
    assert.ok(!arch.rootEntityName.includes('Dump'));
  });

  await t.test('7. SM21 classifies as System Log Analysis, NOT ST22 Short Dump', () => {
    const cap = classifyDomainAndCapabilities('SM21');
    assert.ok(cap.capabilities.includes('SYSTEM_LOG_ANALYSIS'));
    assert.ok(!cap.capabilities.includes('RUNTIME_DUMP_ANALYSIS'));

    const arch = semanticArchetypeEngine.synthesizeArchetype({ tcode: 'SM21' });
    assert.equal(arch.rootEntityName, 'Z_I_SM21SystemLog');
    assert.ok(!arch.rootEntityName.includes('Dump'));
  });

  await t.test('8. SM50 classifies as Work Process Monitoring, NOT ST22 Short Dump', () => {
    const cap = classifyDomainAndCapabilities('SM50');
    assert.ok(cap.capabilities.includes('WORK_PROCESS_MONITORING'));
    assert.ok(!cap.capabilities.includes('RUNTIME_DUMP_ANALYSIS'));

    const arch = semanticArchetypeEngine.synthesizeArchetype({ tcode: 'SM50' });
    assert.equal(arch.rootEntityName, 'Z_I_SM50WorkProcess');
    assert.ok(!arch.rootEntityName.includes('Dump'));
  });

  await t.test('9. Custom Z* with missing SAP metadata & no intake enters NEEDS_CLARIFICATION', () => {
    const spec = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'Z_UNKNOWN_OBJ',
      discoveryResult: { tcode: 'Z_UNKNOWN_OBJ', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      candidates: [],
      customIntake: null
    });

    assert.equal(spec.classification, FOUR_CASE_CLASSIFICATIONS.CUSTOM_INTAKE);
    assert.equal(spec.existenceState, EXISTENCE_STATES.NEEDS_CLARIFICATION);
    assert.equal(spec.canProceedToBuild, false);
    assert.ok(spec.clarificationQuestions.length >= 1);
    assert.ok(spec.unknowns.length >= 1);
  });

  await t.test('10. Unverified exists: null never becomes verified existence', () => {
    const spec = defaultTransactionIntelligenceEngine.buildIntelligenceSpec({
      tcode: 'FOO999',
      discoveryResult: { tcode: 'FOO999', exists: null, verificationStatus: 'PENDING_VERIFICATION' },
      candidates: []
    });

    assert.equal(spec.isVerifiedSource, false);
    assert.notEqual(spec.existenceState, EXISTENCE_STATES.VERIFIED);
    assert.equal(spec.classification, FOUR_CASE_CLASSIFICATIONS.NOT_FOUND);
  });

  await t.test('11. HTTP POST /api/v1/discovery/match returns NOT_FOUND for ABC123 and intelligence for FB50', async () => {
    const server = createServer({ disableMcp: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    const postMatch = (body) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: '/api/v1/discovery/match',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          },
          (res) => {
            let data = '';
            res.on('data', (c) => (data += c));
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
          }
        );
        req.on('error', reject);
        req.write(JSON.stringify(body));
        req.end();
      });

    try {
      const abcRes = await postMatch({ tcode: 'ABC123', systemId: 'S21-200-DEMO' });
      assert.equal(abcRes.status, 200);
      assert.equal(abcRes.body.statusCode, 'NOT_FOUND');
      assert.equal(abcRes.body.discovery.exists, false);
      assert.equal(abcRes.body.intelligence.classification, 'NOT_FOUND');
      assert.equal(abcRes.body.candidates.length, 0);

      const fb50Res = await postMatch({ tcode: 'FB50', systemId: 'S21-200-DEMO' });
      assert.equal(fb50Res.status, 200);
      assert.equal(fb50Res.body.success, true);
      assert.equal(fb50Res.body.intelligence.classification, 'STANDARD_WITH_APP');
      assert.equal(fb50Res.body.intelligence.existenceState, 'VERIFIED');
      assert.ok(fb50Res.body.candidates.length >= 1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
