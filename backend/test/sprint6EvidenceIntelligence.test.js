/**
 * FioriX — Sprint 6: Evidence Intelligence
 *
 * Uses realistic fixtures (backend/test/fixtures/evidence, generated with
 * python-docx / openpyxl / reportlab) for custom transaction ZFI_VENDINV.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { GenerationProjectService } from '../src/generation/projects/generationProjectService.js';
import { RequirementsService } from '../src/generation/requirements/requirementsService.js';
import { AssessmentStore } from '../src/services/assessmentStore.js';
import { EvidenceService } from '../src/generation/evidence/evidenceService.js';
import { EvidenceIntelligenceService } from '../src/generation/evidence/evidenceIntelligenceService.js';
import { evaluateProviderPermission, PROVIDER_LOCALITY } from '../src/generation/evidence/providers.js';
import { extractPdfText } from '../src/generation/evidence/extraction/pdfText.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'evidence');
const read = (f) => fs.readFileSync(path.join(FIX, f));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hasTesseract = spawnSync('which', ['tesseract']).status === 0 && spawnSync('which', ['pdftoppm']).status === 0;

describe('Sprint 6 — evidence intelligence', () => {
  let dir;
  let store;
  let evidence;
  let reqs;
  let intel;
  let projectId;
  const ids = {};
  const user = { id: 'USR-S6', name: 'S6 Analyst', tenantId: 'DEFAULT-TENANT-S21' };

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s6-'));
    store = new GenerationProjectStore(path.join(dir, 'projects'));
    evidence = new EvidenceService({ projectStore: store, storageOptions: { storageRoot: path.join(dir, 'artifacts') } });
    reqs = new RequirementsService({ projectStore: store, assessmentStore: new AssessmentStore({ storagePath: path.join(dir, 'a.json') }) });
    intel = new EvidenceIntelligenceService({ evidenceService: evidence, env: {} });
    const created = await new GenerationProjectService({ projectStore: store }).createProject(
      { projectName: 'Vendor invoice approval', sourceTransactionCode: 'ZFI_VENDINV' }, user
    );
    projectId = (created.project || created).projectId;
    for (const [key, file] of [
      ['docx', 'ZFI_VENDINV_functional_spec.docx'],
      ['xlsx', 'ZFI_VENDINV_field_list.xlsx'],
      ['csv', 'ZFI_VENDINV_sample_invoices.csv'],
      ['pdf', 'ZFI_VENDINV_process_description.pdf'],
      ['scan', 'ZFI_VENDINV_scanned_note.pdf'],
      ['png', 'ZFI_VENDINV_invoice_details.png']
    ]) {
      ids[key] = (await evidence.uploadEvidence(projectId, { buffer: read(file), filename: file }, user)).evidenceId;
    }
  });

  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('reads searchable PDFs natively and flags scanned pages instead of guessing', () => {
    const text = extractPdfText(read('ZFI_VENDINV_process_description.pdf'));
    assert.equal(text.status, 'EXTRACTED');
    assert.ok(text.pages[0].lines.some((l) => l.includes('The AP Clerk submits the invoice')));
    const scan = extractPdfText(read('ZFI_VENDINV_scanned_note.pdf'));
    assert.equal(scan.pages[0].status, 'IMAGE_ONLY');
  });

  it('extracts structured findings with source locations from DOCX, XLSX, CSV and PDF', async () => {
    const docx = await intel.processEvidence(projectId, ids.docx, user);
    assert.equal(docx.processingStatus, 'EXTRACTED');
    assert.deepEqual(docx.extraction.methods, ['NATIVE_DOCX']);
    const types = new Set(docx.extraction.findings.map((f) => f.type));
    for (const t of ['PURPOSE_STATEMENT', 'ROLE', 'BUSINESS_RULE_STATEMENT', 'STATUS_VALUE', 'SCREEN', 'ACTION_CANDIDATE', 'NAVIGATION_HINT']) {
      assert.ok(types.has(t), `missing ${t}`);
    }
    const rule = docx.extraction.findings.find((f) => f.type === 'BUSINESS_RULE_STATEMENT' && /greater than 0/.test(f.value.statement));
    assert.deepEqual(rule.value.hints, { field: 'invoice amount', operator: 'GT', threshold: 0 });
    assert.ok(rule.location.paragraph > 0);
    assert.ok(rule.uncertainty.some((u) => /confirmed by the customer/.test(u)));
    assert.equal(rule.reviewStatus, 'PROPOSED');

    const xlsx = await intel.processEvidence(projectId, ids.xlsx, user);
    const amount = xlsx.extraction.findings.find((f) => f.type === 'FIELD_DEFINITION' && f.value.name === 'Amount');
    assert.deepEqual(
      { type: amount.value.type, precision: amount.value.precision, scale: amount.value.scale, required: amount.value.required, entity: amount.value.entity },
      { type: 'Decimal', precision: 13, scale: 2, required: true, entity: 'VendorInvoice' }
    );
    assert.deepEqual(amount.location, { sheet: 'Fields', firstRow: 1, row: 6 });
    assert.equal(amount.confidenceLevel, 'HIGH');

    const csv = await intel.processEvidence(projectId, ids.csv, user);
    const sample = csv.extraction.findings.find((f) => f.type === 'SAMPLE_RECORD_SET');
    assert.equal(sample.value.rowCount, 5);

    const pdf = await intel.processEvidence(projectId, ids.pdf, user);
    assert.ok(pdf.extraction.findings.some((f) => f.type === 'STATUS_TRANSITION_HINT' && f.value.toStatus === 'SUBMITTED' && f.location.page === 1));
  });

  it('does not run OCR unless a permitted OCR provider is configured', async () => {
    const scan = await intel.processEvidence(projectId, ids.scan, user);
    assert.equal(scan.processingStatus, 'NEEDS_OCR');
    assert.ok(scan.extraction.warnings.some((w) => /no extractable text/.test(w) && /NO_PROVIDER_CONFIGURED/.test(w)));
  });

  it('uses local OCR for image-only pages when configured', { skip: !hasTesseract && 'tesseract/pdftoppm not installed' }, async () => {
    const local = new EvidenceIntelligenceService({ evidenceService: evidence, env: { FIORIX_OCR_PROVIDER: 'tesseract' } });
    const scan = await local.processEvidence(projectId, ids.scan, user);
    assert.equal(scan.processingStatus, 'EXTRACTED');
    assert.deepEqual(scan.extraction.methods, ['NATIVE_PDF_TEXT', 'OCR:tesseract']);
    assert.equal(scan.extraction.providersUsed[0].locality, 'LOCAL');
    const rule = scan.extraction.findings.find((f) => f.type === 'BUSINESS_RULE_STATEMENT' && /rejection reason/i.test(f.value.statement));
    assert.ok(rule, 'OCR text produced a rule statement');
    assert.ok(rule.uncertainty.some((u) => /OCR/.test(u)));
    assert.ok(!scan.history.some((h) => h.action === 'EXTERNAL_PROCESSING'));
  });

  it('never sends screenshots to an external provider by default', async () => {
    const png = await intel.processEvidence(projectId, ids.png, user);
    assert.equal(png.processingStatus, 'AWAITING_VISION');
    assert.ok(png.extraction.warnings.some((w) => /NO_PROVIDER_CONFIGURED/.test(w)));
    assert.deepEqual(png.extraction.image, { width: 1000, height: 560 });
    assert.ok(!png.history.some((h) => h.action === 'EXTERNAL_PROCESSING'));
  });

  it('requires both platform enablement and recorded project consent for external providers', async () => {
    const external = { id: 'gemini', locality: PROVIDER_LOCALITY.EXTERNAL, isAvailable: () => true };
    assert.equal(evaluateProviderPermission(external, null, {}).reason, 'EXTERNAL_PROCESSING_DISABLED_BY_PLATFORM');
    assert.equal(evaluateProviderPermission(external, null, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }).reason, 'CUSTOMER_CONSENT_NOT_RECORDED');
    assert.equal(evaluateProviderPermission(external, { status: 'GRANTED', providers: ['other'] }, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }).reason, 'CONSENT_DOES_NOT_COVER_PROVIDER');
    assert.equal(evaluateProviderPermission(external, { status: 'REVOKED', providers: [] }, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }).allowed, false);
    assert.equal(evaluateProviderPermission(external, { status: 'GRANTED', providers: ['gemini'] }, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }).allowed, true);

    await assert.rejects(() => intel.setConsent(projectId, { decision: 'GRANT', providers: ['gemini'], statement: 'ok' }, user), /consent statement/);
    const granted = await intel.setConsent(projectId, {
      decision: 'GRANT', providers: ['gemini'], scopes: ['VISION'],
      statement: 'Customer agrees that screenshots may be sent to Google Gemini for screen analysis.', grantedOnBehalfOf: 'Demo Customer AG'
    }, user);
    assert.equal(granted.status, 'GRANTED');
    assert.equal(granted.recordedBy, 'USR-S6');
    const revoked = await intel.setConsent(projectId, { decision: 'REVOKE' }, user);
    assert.equal(revoked.status, 'REVOKED');
    assert.equal(revoked.history.length, 2);
  });

  it('interprets screenshots through a vision provider and labels mock output', async () => {
    const fixtureDir = path.join(dir, 'vision');
    fs.mkdirSync(fixtureDir);
    fs.writeFileSync(path.join(fixtureDir, `${sha(read('ZFI_VENDINV_invoice_details.png'))}.json`), JSON.stringify({
      screenTitle: 'Invoice Details', titleConfidence: 0.92,
      fields: [
        { label: 'Invoice Number', value: 'INV-2026-0002', controlType: 'input', bbox: [220, 66, 300, 26], confidence: 0.9 },
        { label: 'Amount', value: '18,400.00', controlType: 'input', bbox: [220, 186, 300, 26], confidence: 0.88 },
        { label: '', value: 'x' }
      ],
      buttons: [{ label: 'Approve', bbox: [170, 380, 120, 34], confidence: 0.9 }, { label: 'Reject', bbox: [310, 380, 120, 34] }],
      tables: [], navigationHints: []
    }));
    const mockVision = new EvidenceIntelligenceService({
      evidenceService: evidence,
      env: { FIORIX_VISION_PROVIDER: 'fixture', FIORIX_ALLOW_MOCK_PROVIDERS: 'true', FIORIX_VISION_FIXTURE_DIR: fixtureDir }
    });
    // fixture provider reads env from process for availability
    Object.assign(process.env, { FIORIX_ALLOW_MOCK_PROVIDERS: 'true', FIORIX_VISION_FIXTURE_DIR: fixtureDir });
    try {
      const png = await mockVision.processEvidence(projectId, ids.png, user);
      assert.equal(png.processingStatus, 'EXTRACTED');
      assert.deepEqual(png.extraction.methods, ['IMAGE_METADATA', 'VISION:fixture']);
      const amountField = png.extraction.findings.find((f) => f.type === 'SCREEN_FIELD' && f.value.label === 'Amount');
      assert.deepEqual(amountField.location.region, [220, 186, 300, 26]);
      assert.equal(amountField.provenance, 'MOCK_PROVIDER');
      assert.ok(png.extraction.warnings.includes('Dropped a field without a label.'));
      assert.ok(!png.history.some((h) => h.action === 'EXTERNAL_PROCESSING'));
    } finally {
      delete process.env.FIORIX_ALLOW_MOCK_PROVIDERS;
      delete process.env.FIORIX_VISION_FIXTURE_DIR;
    }
  });

  it('builds a multi-screen map with hypotheses and corroboration', async () => {
    const result = await intel.getIntelligence(projectId, user);
    const details = result.screenMap.screens.find((s) => s.screenKey === 'invoicedetails');
    assert.ok(details);
    assert.equal(details.corroboratedBy, 2, 'DOCX section + screenshot');
    assert.ok(details.actions.some((a) => a.label === 'Approve'));
    const edge = result.screenMap.edges.find((e) => e.from === 'invoiceoverview' && e.to === 'invoicedetails');
    assert.equal(edge.status, 'HYPOTHESIS');
    assert.equal(edge.targetKnown, true);
  });

  it('keeps conflicting sources side by side for customer review', async () => {
    const other = Buffer.from('Entity,Field,Label,Type,Length,Required\nVendorInvoice,Amount,Amount,Decimal(15,2),,No\n', 'utf8');
    const otherId = (await evidence.uploadEvidence(projectId, { buffer: other, filename: 'legacy_fields.csv' }, user)).evidenceId;
    await intel.processEvidence(projectId, otherId, user);
    const result = await intel.getIntelligence(projectId, user);
    const precision = result.conflicts.find((c) => c.key === 'vendorinvoice.amount' && c.attribute === 'precision');
    assert.ok(precision);
    assert.deepEqual(precision.variants.map((v) => v.value).sort(), [13, 15]);
    assert.ok(result.conflicts.find((c) => c.key === 'vendorinvoice.amount' && c.attribute === 'required'));
    assert.equal(precision.resolution, 'CUSTOMER_REVIEW_REQUIRED');
  });

  it('reviews findings and preserves decisions when evidence is processed again', async () => {
    const project = await store.getProject(projectId);
    const item = project.evidenceRegister.items.find((i) => i.evidenceId === ids.xlsx);
    const glAccount = item.extraction.findings.find((f) => f.value.name === 'GLAccount');
    const vendorName = item.extraction.findings.find((f) => f.value.name === 'VendorName');
    await assert.rejects(() => intel.reviewFinding(projectId, ids.xlsx, glAccount.findingId, { decision: 'REJECT' }, user), /reason/);
    await intel.reviewFinding(projectId, ids.xlsx, glAccount.findingId, { decision: 'REJECT', reason: 'Not used in this application' }, user);
    await intel.reviewFinding(projectId, ids.xlsx, vendorName.findingId, { decision: 'CORRECT', correctedValue: { length: 120 } }, user);
    const again = await intel.processEvidence(projectId, ids.xlsx, user);
    const gl2 = again.extraction.findings.find((f) => f.findingId === glAccount.findingId);
    const vn2 = again.extraction.findings.find((f) => f.findingId === vendorName.findingId);
    assert.equal(gl2.reviewStatus, 'REJECTED');
    assert.equal(vn2.reviewStatus, 'CORRECTED');
    assert.equal(vn2.correctedValue.length, 120);
    const result = await intel.getIntelligence(projectId, user);
    assert.ok(!result.findings.some((f) => f.findingId === glAccount.findingId), 'rejected findings are excluded');
  });

  it('correlates findings with requirements and promotes a finding to a draft requirement', async () => {
    await reqs.createRequirement(projectId, {
      title: 'Approve vendor invoice',
      description: 'The approver can approve a submitted invoice.',
      category: 'ACTION', priority: 'MUST_HAVE', acceptanceCriteria: ['Status becomes APPROVED']
    }, user);
    const result = await intel.getIntelligence(projectId, user);
    assert.ok(result.correlations.some((c) => c.sharedTerms.includes('approve') || c.sharedTerms.includes('approver')));

    const project = await store.getProject(projectId);
    const item = project.evidenceRegister.items.find((i) => i.evidenceId === ids.xlsx);
    const amount = item.extraction.findings.find((f) => f.value.name === 'Amount');
    const requirement = await intel.promoteFindingToRequirement(projectId, ids.xlsx, amount.findingId, reqs, user);
    assert.ok(!['CONFIRMED', 'APPROVED'].includes(requirement.status), 'promotion never confirms');
    assert.equal(requirement.category, 'FIELD');
    assert.deepEqual(requirement.fieldSpec, { entity: 'VendorInvoice', name: 'Amount', label: 'Amount', type: 'Decimal', length: null, precision: 13, scale: 2, mandatory: true });
    assert.equal(requirement.relatedEvidenceReferences[0].evidenceId, ids.xlsx);
    assert.deepEqual(requirement.sourceFindingIds, [amount.findingId]);
  });

  it('handles corrupt documents without crashing and never alters originals', async () => {
    const corrupt = read('ZFI_VENDINV_functional_spec.docx').subarray(0, 3000);
    const id = (await evidence.uploadEvidence(projectId, { buffer: corrupt, filename: 'broken.docx' }, user)).evidenceId;
    const r = await intel.processEvidence(projectId, id, user);
    assert.equal(r.processingStatus, 'FAILED');
    assert.ok(r.extraction.warnings.some((w) => /CORRUPT_ARCHIVE/.test(w)));
    const { buffer } = await evidence.readEvidenceContent(projectId, ids.docx, user);
    assert.equal(sha(buffer), sha(read('ZFI_VENDINV_functional_spec.docx')));
  });

  it('exposes intelligence, processing and consent over HTTP', async () => {
    process.env.Fiorify_ADMIN_SECRET = 'S6_SECRET';
    const server = createServer({ generationProjectStore: store, evidenceService: evidence, requirementsService: reqs, enforceAuth: false });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}/api/v1/generation/projects/${projectId}`;
    const h = { 'x-Fiorify-admin-secret': 'S6_SECRET', 'Content-Type': 'application/json' };
    try {
      const all = await (await fetch(`${base}/evidence/process-all`, { method: 'POST', headers: h })).json();
      assert.ok(all.results.length >= 6);
      const intelRes = await fetch(`${base}/evidence-intelligence`, { headers: h });
      assert.equal(intelRes.status, 200);
      const body = await intelRes.json();
      assert.ok(body.summary.findings > 20);
      assert.equal(body.providers.externalProcessingEnabledByPlatform, false);
      const badConsent = await fetch(`${base}/evidence/consent`, { method: 'POST', headers: h, body: JSON.stringify({ decision: 'GRANT', providers: [] }) });
      assert.equal(badConsent.status, 400);
      const unknownFinding = await fetch(`${base}/evidence/${ids.docx}/findings/FND-NOPE`, { method: 'PATCH', headers: h, body: JSON.stringify({ decision: 'ACCEPT' }) });
      assert.equal(unknownFinding.status, 404);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
