/**
 * FioriX — Sprint 16 Phase 2 (S16-02): SAP GUI & Fiori Screenshot Intelligence Tests
 *
 * Uses fixture screenshots and mocked/fixture vision providers (no live external AI calls).
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { createServer } from '../src/server.js';
import { AuthService, USER_ROLES } from '../src/services/authService.js';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { GenerationProjectService } from '../src/generation/projects/generationProjectService.js';
import { EvidenceService } from '../src/generation/evidence/evidenceService.js';
import { EvidenceIntelligenceService } from '../src/generation/evidence/evidenceIntelligenceService.js';
import { runLocalScreenshotOcr, extractOcrFindingsFromResult } from '../src/generation/evidence/localOcrExtractor.js';
import { FINDING_TYPES, findingsFromScreenshotOcr, findingsFromVision } from '../src/generation/evidence/extraction/findingRules.js';
import { evaluateProviderPermission, PROVIDER_LOCALITY } from '../src/generation/evidence/providers.js';

const SAP_GUI_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d494844520000002000000020080600000073' +
  '7a7af4000000017352474200aece1ce900000006624b474400ff00ff00ff' +
  'a0bda793000000164944415448c763601805a360148c8251300a46c10000' +
  '00420001c7c4e7440000000049454e44ae426082',
  'hex'
);

const SAP_FIORI_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000018000000180806000000e0' +
  '773df8000000017352474200aece1ce900000006624b474400ff00ff00ff' +
  'a0bda793000000164944415438cb63601805a360148c8251300a46c10000' +
  '00320001e31e9a870000000049454e44ae426082',
  'hex'
);

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

describe('Sprint 16 (S16-02) — SAP GUI & Fiori Screenshot Intelligence', () => {
  let tmpDir;
  let fixtureDir;
  let store;
  let projectService;
  let evidenceService;
  let server;
  let baseUrl;

  const authService = new AuthService();
  const userA = {
    id: 'USR-S16-02-A',
    email: 'arch.a@acme.test',
    name: 'Architect A',
    role: USER_ROLES.LEAD_ARCHITECT,
    tenantId: 'TENANT-S16-02-A'
  };
  const userB = {
    id: 'USR-S16-02-B',
    email: 'arch.b@globex.test',
    name: 'Architect B',
    role: USER_ROLES.LEAD_ARCHITECT,
    tenantId: 'TENANT-S16-02-B'
  };

  let tokenA;
  let tokenB;
  let projectId;
  let guiEvidenceId;
  let fioriEvidenceId;
  let docEvidenceId;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s16-02-'));
    fixtureDir = path.join(tmpDir, 'vision-fixtures');
    fs.mkdirSync(fixtureDir, { recursive: true });

    // Write SAP GUI fixture response keyed by SHA-256
    fs.writeFileSync(
      path.join(fixtureDir, `${sha(SAP_GUI_PNG)}.json`),
      JSON.stringify({
        screenType: 'SAP_GUI',
        transactionCode: 'VA01',
        screenTitle: 'Create Sales Order: Overview',
        titleConfidence: 0.94,
        tabs: [{ label: 'Sales', active: true, bbox: [10, 40, 80, 24], confidence: 0.9 }],
        sections: [{ title: 'Header Data', bbox: [10, 70, 600, 120], confidence: 0.88 }],
        fields: [
          { label: 'Sold-To Party', value: '100045', controlType: 'input', bbox: [20, 90, 220, 24], confidence: 0.92 },
          { label: 'Net Value', value: '12,500.00', controlType: 'display', bbox: [260, 90, 180, 24], confidence: 0.89 }
        ],
        buttons: [{ label: 'Save', bbox: [15, 10, 70, 26], confidence: 0.95 }],
        tables: [{ title: 'All Items', columns: ['Item', 'Material', 'Order Quantity'], bbox: [10, 210, 600, 180], confidence: 0.91 }],
        statusIndicators: [{ label: 'Order Status', value: 'Open', status: 'OPEN', bbox: [460, 90, 120, 24], confidence: 0.85 }],
        validationMessages: [{ text: 'Enter a valid Purchase Order number', severity: 'WARNING', targetField: 'PO Number', bbox: [10, 400, 400, 24], confidence: 0.86 }],
        navigationHints: [{ trigger: 'Item', toScreen: 'Item Detail', confidence: 0.65 }]
      })
    );

    // Write SAP Fiori fixture response keyed by SHA-256
    fs.writeFileSync(
      path.join(fixtureDir, `${sha(SAP_FIORI_PNG)}.json`),
      JSON.stringify({
        screenType: 'SAP_FIORI',
        transactionCode: 'F1600',
        screenTitle: 'Manage Sales Orders',
        titleConfidence: 0.95,
        tabs: [{ label: 'Items', active: true, bbox: [20, 140, 90, 28], confidence: 0.91 }],
        sections: [{ title: 'General Information', bbox: [20, 180, 700, 140], confidence: 0.9 }],
        fields: [{ label: 'Sales Organization', value: '1710', controlType: 'dropdown', bbox: [30, 200, 200, 28], confidence: 0.9 }],
        buttons: [{ label: 'Approve', bbox: [620, 40, 90, 32], confidence: 0.93 }],
        tables: [{ title: 'Sales Order Items', columns: ['Product', 'Net Amount'], bbox: [20, 340, 700, 200], confidence: 0.9 }],
        statusIndicators: [{ label: 'Approval Status', value: 'In Approval', status: 'IN_APPROVAL', bbox: [500, 40, 100, 24], confidence: 0.88 }],
        validationMessages: [],
        navigationHints: []
      })
    );

    store = new GenerationProjectStore(path.join(tmpDir, 'projects'));
    projectService = new GenerationProjectService({ projectStore: store });
    evidenceService = new EvidenceService({
      projectStore: store,
      storageOptions: { storageRoot: path.join(tmpDir, 'artifacts') }
    });

    const created = await projectService.createProject(
      { projectName: 'Z_S16_SCREENSHOT_APP', sourceTransactionCode: 'ZVA01', sourceType: 'CUSTOM_Z_TCODE' },
      userA
    );
    projectId = (created.project || created).projectId;

    const guiItem = await evidenceService.uploadEvidence(
      projectId,
      { buffer: SAP_GUI_PNG, filename: 'va01_overview.png', category: 'SCREENSHOT' },
      userA
    );
    guiEvidenceId = guiItem.evidenceId;

    const fioriItem = await evidenceService.uploadEvidence(
      projectId,
      { buffer: SAP_FIORI_PNG, filename: 'fiori_manage_orders.png', category: 'SCREENSHOT' },
      userA
    );
    fioriEvidenceId = fioriItem.evidenceId;

    const docItem = await evidenceService.uploadEvidence(
      projectId,
      { buffer: Buffer.from('Order Amount must be greater than 0.', 'utf8'), filename: 'business_rules.txt', category: 'BUSINESS_RULES' },
      userA
    );
    docEvidenceId = docItem.evidenceId;

    tokenA = authService.generateToken(userA);
    tokenB = authService.generateToken(userB);

    server = createServer({
      generationProjectStore: store,
      generationProjectService: projectService,
      evidenceService,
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

  it('1. Intakes SAP GUI and SAP Fiori screenshots and preserves SHA-256 verified originals', async () => {
    const gui = await evidenceService.readEvidenceContent(projectId, guiEvidenceId, userA);
    assert.equal(gui.item.detectedType, 'PNG');
    assert.equal(sha(gui.buffer), sha(SAP_GUI_PNG));

    const fiori = await evidenceService.readEvidenceContent(projectId, fioriEvidenceId, userA);
    assert.equal(fiori.item.detectedType, 'PNG');
    assert.equal(sha(fiori.buffer), sha(SAP_FIORI_PNG));
  });

  it('2. Extracts structured SAP GUI & Fiori findings with bounding boxes, traceability, confidence, and uncertainty', async () => {
    const prevAllow = process.env.FIORIX_ALLOW_MOCK_PROVIDERS;
    const prevDir = process.env.FIORIX_VISION_FIXTURE_DIR;
    process.env.FIORIX_ALLOW_MOCK_PROVIDERS = 'true';
    process.env.FIORIX_VISION_FIXTURE_DIR = fixtureDir;

    try {
      const intel = new EvidenceIntelligenceService({
        evidenceService,
        env: {
          FIORIX_VISION_PROVIDER: 'fixture',
          FIORIX_ALLOW_MOCK_PROVIDERS: 'true',
          FIORIX_VISION_FIXTURE_DIR: fixtureDir
        }
      });

      const guiRes = await intel.processEvidence(projectId, guiEvidenceId, userA);
      assert.equal(guiRes.processingStatus, 'EXTRACTED');
      const guiFindings = guiRes.extraction.findings;

      const types = new Set(guiFindings.map((f) => f.type));
      for (const expectedType of [
        FINDING_TYPES.SCREEN,
        FINDING_TYPES.TAB,
        FINDING_TYPES.UI_SECTION,
        FINDING_TYPES.SCREEN_FIELD,
        FINDING_TYPES.ACTION_CANDIDATE,
        FINDING_TYPES.TABLE_COLUMNS,
        FINDING_TYPES.STATUS_INDICATOR,
        FINDING_TYPES.VALIDATION_MESSAGE,
        FINDING_TYPES.NAVIGATION_HINT
      ]) {
        assert.ok(types.has(expectedType), `Expected finding type ${expectedType}`);
      }

      const soldTo = guiFindings.find((f) => f.type === FINDING_TYPES.SCREEN_FIELD && f.value.label === 'Sold-To Party');
      assert.ok(soldTo);
      assert.equal(soldTo.evidenceId, guiEvidenceId);
      assert.equal(soldTo.location.screenshot, 'va01_overview.png');
      assert.deepEqual(soldTo.location.region, [20, 90, 220, 24]);
      assert.equal(soldTo.provenance, 'MOCK_PROVIDER');
      assert.equal(soldTo.confidence, 0.92);
      assert.ok(Array.isArray(soldTo.uncertainty) && soldTo.uncertainty.length > 0);

      const fioriRes = await intel.processEvidence(projectId, fioriEvidenceId, userA);
      assert.equal(fioriRes.processingStatus, 'EXTRACTED');
      const fioriScreen = fioriRes.extraction.findings.find((f) => f.type === FINDING_TYPES.SCREEN);
      assert.equal(fioriScreen.value.screenType, 'SAP_FIORI');
      assert.equal(fioriScreen.value.transactionCode, 'F1600');
      assert.equal(fioriScreen.location.screenshot, 'fiori_manage_orders.png');

      // Intelligence endpoint exposes screenshot metadata & findings
      const summary = await intel.getIntelligence(projectId, userA);
      const guiProc = summary.processing.find((p) => p.evidenceId === guiEvidenceId);
      assert.equal(guiProc.detectedType, 'PNG');
      assert.equal(guiProc.mimeType, 'image/png');
    } finally {
      if (prevAllow === undefined) delete process.env.FIORIX_ALLOW_MOCK_PROVIDERS;
      else process.env.FIORIX_ALLOW_MOCK_PROVIDERS = prevAllow;
      if (prevDir === undefined) delete process.env.FIORIX_VISION_FIXTURE_DIR;
      else process.env.FIORIX_VISION_FIXTURE_DIR = prevDir;
    }
  });

  it('3. Missing or revoked VISION consent blocks external vision while preserving local document & OCR paths', async () => {
    const externalGemini = { id: 'gemini', locality: PROVIDER_LOCALITY.EXTERNAL, isAvailable: () => true };

    const missingPerm = evaluateProviderPermission(externalGemini, null, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }, 'VISION');
    assert.equal(missingPerm.allowed, false);
    assert.equal(missingPerm.reason, 'CUSTOMER_CONSENT_NOT_RECORDED');

    const revokedPerm = evaluateProviderPermission(
      externalGemini,
      { status: 'REVOKED', providers: [], scopes: [] },
      { FIORIX_EXTERNAL_AI_ENABLED: 'true' },
      'VISION'
    );
    assert.equal(revokedPerm.allowed, false);
    assert.equal(revokedPerm.reason, 'CUSTOMER_CONSENT_REVOKED');

    // Existing document processing works locally without external consent
    const intelNoExt = new EvidenceIntelligenceService({ evidenceService, env: {} });
    const docRes = await intelNoExt.processEvidence(projectId, docEvidenceId, userA);
    assert.equal(docRes.processingStatus, 'EXTRACTED');
    assert.ok(docRes.extraction.findings.length >= 1);

    // Local OCR fallback produces conservative findings with explicit uncertainty
    const ocrFindings = findingsFromScreenshotOcr({
      evidenceId: guiEvidenceId,
      providerId: 'tesseract',
      sourceFilename: 'va01_overview.png',
      pages: [{ page: 1, lines: ['Sold-To Party: 100045', 'Status: Open', 'Error: Enter PO Number'] }]
    });
    assert.equal(ocrFindings.length, 3);
    assert.ok(ocrFindings.every((f) => f.provenance === 'LOCAL_OCR' && f.location.screenshot === 'va01_overview.png'));
  });

  it('4. Cross-tenant screenshot & intelligence access is rejected over HTTP', async () => {
    const crossIntel = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence-intelligence`, {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.ok([403, 404].includes(crossIntel.status));

    const crossContent = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence/${guiEvidenceId}/content`, {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.ok([403, 404].includes(crossContent.status));

    const ownIntel = await fetch(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence-intelligence`, {
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(ownIntel.status, 200);
  });

  it('5. findingsFromVision handles null/malformed payloads safely without guessing', () => {
    const empty = findingsFromVision({ evidenceId: guiEvidenceId, providerId: 'gemini', screen: null });
    assert.deepEqual(empty.findings, []);
    assert.ok(empty.warnings.length > 0);
  });

  it('6. C3a: offline local OCR runs without any network/CDN fetch', async () => {
    // Build a valid 8x8 white PNG so libpng/tesseract reads it cleanly
    const crc32 = (buf) => {
      let c = 0xffffffff;
      for (const b of buf) {
        c ^= b;
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const t = Buffer.from(type, 'ascii');
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
      return Buffer.concat([len, t, data, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(8, 0);
    ihdr.writeUInt32BE(8, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    const raw = Buffer.alloc(8 * (1 + 8 * 3), 255);
    for (let y = 0; y < 8; y++) raw[y * (1 + 8 * 3)] = 0;
    const validPng = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0))
    ]);

    const origFetch = globalThis.fetch;
    let fetchAttempted = false;
    globalThis.fetch = async (...args) => {
      fetchAttempted = true;
      throw new Error(`NETWORK_FETCH_FORBIDDEN: ${String(args[0])}`);
    };
    try {
      const res = await runLocalScreenshotOcr(validPng, {
        evidenceId: guiEvidenceId,
        sourceFilename: 'valid_blank.png',
        timeoutMs: 30000
      });
      assert.equal(fetchAttempted, false, 'OCR must not attempt any network/CDN fetch');
      assert.ok(Array.isArray(res));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('7. C3d: OCR heuristics classify screen, fields, actions, statuses, and table columns with LOCAL_OCR + MEDIUM confidence', () => {
    const extracted = extractOcrFindingsFromResult({
      evidenceId: guiEvidenceId,
      sourceFilename: 'zmm_supponb.png',
      data: {
        lines: [
          { text: 'Supplier Onboarding Requests', bbox: { x0: 10, y0: 10, x1: 300, y1: 35 } },
          { text: 'Supplier Name: Acme Corp', bbox: { x0: 20, y0: 60, x1: 260, y1: 80 } },
          { text: 'Status: DRAFT', bbox: { x0: 20, y0: 95, x1: 180, y1: 115 } },
          { text: 'Request Number | Supplier Name | Country | Status', bbox: { x0: 20, y0: 140, x1: 500, y1: 165 } },
          { text: 'Submit  Approve  Reject', bbox: { x0: 20, y0: 200, x1: 240, y1: 230 } }
        ]
      }
    });
    assert.ok(extracted.some((f) => f.type === 'SCREEN' && f.value.name === 'Supplier Onboarding Requests'));
    assert.ok(extracted.some((f) => f.type === 'FIELD_DEFINITION' && f.value.label === 'Supplier Name' && f.value.type === 'Unknown'));
    assert.ok(extracted.some((f) => f.type === 'STATUS_VALUE' && f.value.code === 'DRAFT'));
    assert.ok(extracted.some((f) => f.type === 'TABLE_COLUMNS' && f.value.columns.length === 4));
    assert.ok(extracted.some((f) => f.type === 'ACTION_CANDIDATE' && f.value.label === 'Submit'));
    for (const f of extracted) {
      assert.equal(f.method, 'LOCAL_OCR');
      assert.equal(f.confidenceLevel, 'MEDIUM');
      assert.deepEqual(f.uncertainty, ['OCR — please verify']);
      assert.ok(Array.isArray(f.location?.bbox) && f.location.bbox.length === 4);
    }
  });
});
