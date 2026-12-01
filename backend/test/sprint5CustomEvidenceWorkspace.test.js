/**
 * FioriX — Sprint 5: Custom Evidence Intake & Requirements Workspace
 *
 * Acceptance criteria covered:
 *  - A custom transaction can create a workspace without the standard autonomous path.
 *  - Multiple evidence files attach to the correct project and are retrieved safely.
 *  - Requirements can be captured, edited and linked to evidence.
 *  - Originals are never overwritten (write-once, checksum verified).
 *  - Unsupported files and upload failures are explained accurately.
 *  - Review state is persistent and auditable.
 *  - No extraction/OCR is required to accept an upload.
 *  - No cross-project or cross-tenant evidence access.
 *  - Governed fields cannot be forged through generic PATCH endpoints.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import XLSX from 'xlsx';
import { createServer } from '../src/server.js';
import { AssessmentStore } from '../src/services/assessmentStore.js';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { GenerationProjectService } from '../src/generation/projects/generationProjectService.js';
import { RequirementsService } from '../src/generation/requirements/requirementsService.js';
import { EvidenceService } from '../src/generation/evidence/evidenceService.js';
import {
  classifyUpload,
  detectEvidenceType,
  sanitizeEvidenceFilename,
  CAPTURE_AREAS
} from '../src/generation/evidence/evidenceContract.js';
import { createZipArchive } from '../src/generation/export/zipArchiver.js';

// ---------- real-format fixtures ----------
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const JPEG_MIN = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const PDF_MIN = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const DOCX = createZipArchive([
  { path: '[Content_Types].xml', content: '<?xml version="1.0"?><Types/>' },
  { path: 'word/document.xml', content: '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>Approval process</w:t></w:r></w:p></w:body></w:document>' }
]);
const XLSX_BUF = (() => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Field', 'Type'], ['Vendor', 'CHAR10']]), 'Fields');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
})();
const CSV = Buffer.from('field,required\nvendor,yes\namount,yes\n', 'utf8');
const EXE = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(64)]);
const OLE_DOC = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);
const PLAIN_ZIP = createZipArchive([{ path: 'notes.txt', content: 'hello' }]);

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

describe('Sprint 5 — evidence contract', () => {
  it('detects supported types from content, not from the file name', () => {
    assert.equal(detectEvidenceType(PNG_1PX).type, 'PNG');
    assert.equal(detectEvidenceType(JPEG_MIN).type, 'JPEG');
    assert.equal(detectEvidenceType(PDF_MIN).type, 'PDF');
    assert.equal(detectEvidenceType(DOCX).type, 'DOCX');
    assert.equal(detectEvidenceType(XLSX_BUF).type, 'XLSX');
    assert.equal(detectEvidenceType(CSV).type, 'TEXT');
  });

  it('explains why unsupported content is rejected', () => {
    assert.equal(detectEvidenceType(EXE).type, null);
    assert.match(detectEvidenceType(OLE_DOC).reason, /Legacy Office formats/);
    assert.match(detectEvidenceType(PLAIN_ZIP).reason, /ZIP archives are not accepted/);
    assert.match(detectEvidenceType(Buffer.alloc(0)).reason, /empty/);
  });

  it('rejects a declared extension that contradicts the content', () => {
    assert.throws(() => classifyUpload({ buffer: PNG_1PX, filename: 'spec.pdf' }), (e) => e.code === 'UNSUPPORTED_MEDIA_TYPE' && /content is PNG/.test(e.message));
    assert.throws(() => classifyUpload({ buffer: CSV, filename: 'data.exe' }), (e) => e.code === 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('enforces the per-file size limit before storing anything', () => {
    assert.throws(
      () => classifyUpload({ buffer: PDF_MIN, filename: 'a.pdf', limits: { maxFileBytes: 10 } }),
      (e) => e.code === 'PAYLOAD_TOO_LARGE'
    );
  });

  it('strips path components and unsafe characters from file names', () => {
    assert.equal(sanitizeEvidenceFilename('../../etc/passwd.png'), 'passwd.png');
    assert.equal(sanitizeEvidenceFilename('C:\\Users\\x\\Screen <1>.png'), 'Screen _1_.png');
    assert.equal(sanitizeEvidenceFilename('   '), null);
  });

  it('defines the 12 requirement capture areas', () => {
    assert.equal(CAPTURE_AREAS.length, 12);
  });
});

const TEST_ADMIN_SECRET = 'S5_TEST_ADMIN_SECRET';
function api(url, opts = {}) {
  return fetch(url, { ...opts, headers: { 'x-Fiorify-admin-secret': TEST_ADMIN_SECRET, ...(opts.headers || {}) } });
}

describe('Sprint 5 — custom evidence workspace over HTTP', () => {
  let testDir;
  let projectsDir;
  let server;
  let baseUrl;
  let projectStore;
  let evidenceService;
  let projectA;
  let projectB;
  const ids = {};

  const json = { 'Content-Type': 'application/json' };

  async function upload(projectId, buffer, filename, extraHeaders = {}) {
    const res = await api(`${baseUrl}/api/v1/generation/projects/${projectId}/evidence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Evidence-Filename': encodeURIComponent(filename), ...extraHeaders },
      body: buffer
    });
    return { status: res.status, body: await res.json() };
  }

  before(async () => {
    process.env.Fiorify_ADMIN_SECRET = TEST_ADMIN_SECRET;
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s5-'));
    projectsDir = path.join(testDir, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });
    const assessmentStore = new AssessmentStore({ storagePath: path.join(testDir, 'assessments.json') });
    projectStore = new GenerationProjectStore(projectsDir);
    evidenceService = new EvidenceService({
      projectStore,
      storageOptions: { storageRoot: path.join(testDir, 'artifacts') },
      limits: { maxFileBytes: 64 * 1024, maxFilesPerProject: 20, maxTotalBytesPerProject: 1024 * 1024 }
    });
    server = createServer({
      assessmentStore,
      generationProjectStore: projectStore,
      generationProjectService: new GenerationProjectService({ projectStore, assessmentStore }),
      requirementsService: new RequirementsService({ projectStore, assessmentStore }),
      evidenceService,
      enforceAuth: false
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  it('creates a custom Z-transaction workspace without the standard autonomous path', async () => {
    for (const [key, tcode] of [['A', 'ZFI_VENDOR_APPROVAL'], ['B', 'ZMM_STOCK_TRANSFER']]) {
      const res = await api(`${baseUrl}/api/v1/generation/projects`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ projectName: `Custom ${tcode}`, sourceTransactionCode: tcode, origin: 'STANDALONE' })
      });
      const body = await res.json();
      assert.equal(res.status, 201, body.errorMessage);
      assert.equal(body.project.sourceTransactionCode, tcode);
      assert.equal(body.project.origin, 'STANDALONE');
      assert.equal(body.project.sourceAssessmentId, null);
      assert.equal(body.project.assessmentContext?.standardTransactionAnalysis, undefined);
      if (key === 'A') projectA = body.project.projectId;
      else projectB = body.project.projectId;
    }
  });

  it('accepts multiple evidence files without any extraction, attached to the right project', async () => {
    const files = [
      ['png', PNG_1PX, 'ZFI vendor screen 1.png'],
      ['jpg', JPEG_MIN, 'popup.jpg'],
      ['pdf', PDF_MIN, 'Process description.pdf'],
      ['docx', DOCX, 'Functional spec.docx'],
      ['xlsx', XLSX_BUF, 'Field list.xlsx'],
      ['csv', CSV, 'sample-data.csv']
    ];
    for (const [key, buf, name] of files) {
      const { status, body } = await upload(projectA, buf, name);
      assert.equal(status, 201, body.errorMessage);
      assert.equal(body.evidence.projectId, projectA);
      assert.equal(body.evidence.sha256, sha(buf));
      assert.equal(body.evidence.processingStatus, 'NOT_PROCESSED');
      assert.equal(body.evidence.reviewStatus, 'UNREVIEWED');
      assert.equal(body.evidence.evidenceClassification, 'CUSTOMER_PROVIDED');
      assert.equal(body.evidence.storageKey, undefined, 'storage location must not be exposed');
      ids[key] = body.evidence.evidenceId;
    }
    const list = await (await api(`${baseUrl}/api/v1/generation/projects/${projectA}/evidence`)).json();
    assert.equal(list.items.length, 6);
    assert.equal(list.items.find((i) => i.evidenceId === ids.png).category, 'SCREENSHOT');
    assert.equal(list.items.find((i) => i.evidenceId === ids.xlsx).category, 'FIELD_DEFINITIONS');
    const listB = await (await api(`${baseUrl}/api/v1/generation/projects/${projectB}/evidence`)).json();
    assert.equal(listB.items.length, 0);
  });

  it('uses the category chosen by the customer when one is given', async () => {
    const txt = Buffer.from('Users: AP clerk creates, AP lead approves above 10,000 EUR.', 'utf8');
    const { status, body } = await upload(projectA, txt, 'roles.txt', { 'X-Evidence-Category': 'BUSINESS_RULES' });
    assert.equal(status, 201);
    assert.equal(body.evidence.category, 'BUSINESS_RULES');
    assert.equal(body.evidence.categorySource, 'CUSTOMER_SELECTED');
    ids.txt = body.evidence.evidenceId;
  });

  it('explains rejected uploads accurately', async () => {
    const exe = await upload(projectA, EXE, 'tool.exe');
    assert.equal(exe.status, 415);
    assert.match(exe.body.errorMessage, /not a supported type/);

    const mismatch = await upload(projectA, PNG_1PX, 'renamed.pdf');
    assert.equal(mismatch.status, 415);
    assert.match(mismatch.body.errorMessage, /content is PNG/);

    const legacy = await upload(projectA, OLE_DOC, 'old.doc');
    assert.equal(legacy.status, 415);
    assert.match(legacy.body.errorMessage, /\.docx or \.xlsx/);

    const big = await upload(projectA, crypto.randomBytes(70 * 1024), 'big.png');
    assert.equal(big.status, 413);

    const noName = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/evidence`, { method: 'POST', body: PDF_MIN });
    assert.equal(noName.status, 400);

    const dup = await upload(projectA, PDF_MIN, 'same content again.pdf');
    assert.equal(dup.status, 409);
    assert.equal(dup.body.details.existingEvidenceId, ids.pdf);

    const unknownCategory = await upload(projectA, Buffer.from('a,b\n1,2\n'), 'x.csv', { 'X-Evidence-Category': 'MAGIC' });
    assert.equal(unknownCategory.status, 400);
  });

  it('returns the exact original bytes with safe download headers', async () => {
    const res = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/evidence/${ids.docx}/content`);
    assert.equal(res.status, 200);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(sha(bytes), sha(DOCX));
    assert.match(res.headers.get('content-disposition'), /^attachment;/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-evidence-sha256'), sha(DOCX));
  });

  it('never lets one project read another project\u2019s evidence', async () => {
    const meta = await api(`${baseUrl}/api/v1/generation/projects/${projectB}/evidence/${ids.png}`);
    assert.equal(meta.status, 404);
    const content = await api(`${baseUrl}/api/v1/generation/projects/${projectB}/evidence/${ids.png}/content`);
    assert.equal(content.status, 404);
    const patch = await api(`${baseUrl}/api/v1/generation/projects/${projectB}/evidence/${ids.png}`, {
      method: 'PATCH', headers: json, body: JSON.stringify({ reviewStatus: 'ACCEPTED' })
    });
    assert.equal(patch.status, 404);
  });

  it('never lets another tenant read the project or its evidence', async () => {
    const outsider = { id: 'USR-OTHER', tenantId: 'TENANT-OTHER' };
    await assert.rejects(() => evidenceService.listEvidence(projectA, outsider), (e) => e.code === 'NOT_FOUND');
    await assert.rejects(() => evidenceService.readEvidenceContent(projectA, ids.png, outsider), (e) => e.code === 'NOT_FOUND');
  });

  it('captures, edits and links requirements to evidence with validated links', async () => {
    const create = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/requirements`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        title: 'Vendor approval screen',
        description: 'Clerk enters vendor, amount and cost centre; lead approves.',
        category: 'SCREEN',
        priority: 'MUST_HAVE',
        acceptanceCriteria: ['All visible fields from the screenshot are available.'],
        relatedEvidenceReferences: [{ evidenceId: ids.png, location: 'whole screen' }, ids.pdf, 'DISC-EVIDENCE-LEGACY-1']
      })
    });
    const created = await create.json();
    assert.equal(create.status, 201, created.errorMessage);
    const refs = created.requirement.relatedEvidenceReferences;
    assert.equal(refs[0].evidenceId, ids.png);
    assert.equal(refs[0].location, 'whole screen');
    assert.equal(refs[1].evidenceId, ids.pdf);
    assert.equal(refs[2], 'DISC-EVIDENCE-LEGACY-1', 'non-evidence legacy references are kept unchanged');
    ids.req = created.requirement.requirementId;

    const edit = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/requirements/${ids.req}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ description: 'Clerk enters vendor, amount, cost centre and due date.', relatedEvidenceReferences: [ids.png, ids.xlsx] })
    });
    const edited = await edit.json();
    assert.equal(edit.status, 200, edited.errorMessage);
    assert.deepEqual(edited.requirement.relatedEvidenceReferences.map((r) => r.evidenceId), [ids.png, ids.xlsx]);

    const listed = await (await api(`${baseUrl}/api/v1/generation/projects/${projectA}/evidence/${ids.png}`)).json();
    assert.deepEqual(listed.evidence.linkedRequirementIds, [ids.req]);
  });

  it('rejects links to missing or foreign evidence', async () => {
    const foreign = await upload(projectB, PNG_1PX, 'b-screen.png');
    assert.equal(foreign.status, 201);
    for (const badRef of ['EVD-DOESNOTEXIST-0000', foreign.body.evidence.evidenceId]) {
      const res = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/requirements/${ids.req}`, {
        method: 'PATCH', headers: json, body: JSON.stringify({ relatedEvidenceReferences: [badRef] })
      });
      assert.equal(res.status, 400);
      assert.match((await res.json()).errorMessage, /does not exist in this project/);
    }
  });

  it('keeps review state with an audit trail and enforces the review lifecycle', async () => {
    const patch = (id, body) => api(`${baseUrl}/api/v1/generation/projects/${projectA}/evidence/${id}`, {
      method: 'PATCH', headers: json, body: JSON.stringify(body)
    });

    let res = await patch(ids.png, { reviewStatus: 'ACCEPTED' });
    assert.equal(res.status, 200);
    let ev = (await res.json()).evidence;
    assert.equal(ev.reviewStatus, 'ACCEPTED');
    assert.ok(ev.reviewedBy);
    assert.equal(ev.history.at(-1).action, 'REVIEW_STATUS_CHANGED');

    res = await patch(ids.png, { reviewStatus: 'REJECTED', reason: 'wrong screen' });
    assert.equal(res.status, 409, 'ACCEPTED → REJECTED is not an allowed transition');

    res = await patch(ids.jpg, { reviewStatus: 'REJECTED' });
    assert.equal(res.status, 400, 'a reason is required to reject');

    res = await patch(ids.jpg, { reviewStatus: 'NEEDS_CLARIFICATION', reason: 'Which popup is this?' });
    assert.equal(res.status, 200);

    res = await patch(ids.csv, { sha256: 'forged' });
    assert.equal(res.status, 400, 'checksum is immutable');

    res = await patch(ids.csv, { reviewStatus: 'WITHDRAWN', reason: 'Customer sent the wrong sample file' });
    assert.equal(res.status, 200);
    res = await patch(ids.csv, { description: 'edit after withdrawal' });
    assert.equal(res.status, 409);

    const link = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/requirements/${ids.req}`, {
      method: 'PATCH', headers: json, body: JSON.stringify({ relatedEvidenceReferences: [ids.csv] })
    });
    assert.equal(link.status, 400);
    assert.match((await link.json()).errorMessage, /withdrawn/);
  });

  it('leaves the stored original untouched by metadata and review changes', async () => {
    const project = await projectStore.getProject(projectA);
    const item = project.evidenceRegister.items.find((i) => i.evidenceId === ids.png);
    const onDisk = fs.readFileSync(path.join(testDir, 'artifacts', item.storageKey));
    assert.equal(sha(onDisk), sha(PNG_1PX));
    assert.throws(() => fs.writeFileSync(path.join(testDir, 'artifacts', item.storageKey), 'x', { flag: 'wx' }));
  });

  it('detects tampering with a stored original', async () => {
    const project = await projectStore.getProject(projectA);
    const item = project.evidenceRegister.items.find((i) => i.evidenceId === ids.txt);
    fs.appendFileSync(path.join(testDir, 'artifacts', item.storageKey), 'tampered');
    const res = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/evidence/${ids.txt}/content`);
    assert.equal(res.status, 500);
    assert.equal((await res.json()).statusCode, 'EVIDENCE_INTEGRITY_ERROR');
  });

  it('persists evidence, links and review state across a restart', async () => {
    const reloadedStore = new GenerationProjectStore(projectsDir);
    const reloaded = new EvidenceService({ projectStore: reloadedStore, storageOptions: { storageRoot: path.join(testDir, 'artifacts') } });
    const list = await reloaded.listEvidence(projectA);
    assert.equal(list.items.length, 7);
    const png = list.items.find((i) => i.evidenceId === ids.png);
    assert.equal(png.reviewStatus, 'ACCEPTED');
    assert.deepEqual(png.linkedRequirementIds, [ids.req]);
    const { buffer } = await reloaded.readEvidenceContent(projectA, ids.png);
    assert.equal(sha(buffer), sha(PNG_1PX));
  });

  it('reports capture-area coverage, missing inputs and open review items', async () => {
    const res = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/workspace/coverage`);
    const cov = await res.json();
    assert.equal(res.status, 200);
    assert.equal(cov.totalAreaCount, 12);
    assert.equal(cov.areas.find((a) => a.areaId === 'SCREENS').state, 'CAPTURED_UNCONFIRMED');
    assert.ok(cov.missingAreas.includes('PERSONAS'));
    assert.ok(cov.reviewItems.some((r) => r.type === 'EVIDENCE_NOT_LINKED'));
    assert.ok(cov.reviewItems.some((r) => r.type === 'EVIDENCE_AWAITING_REVIEW' && r.evidenceId === ids.jpg));
  });

  it('blocks forging governed state through generic PATCH endpoints', async () => {
    const forgedRegister = await api(`${baseUrl}/api/v1/generation/projects/${projectA}`, {
      method: 'PATCH', headers: json, body: JSON.stringify({ evidenceRegister: { items: [] } })
    });
    assert.equal(forgedRegister.status, 400);
    assert.equal((await forgedRegister.json()).statusCode, 'GOVERNED_FIELD');

    const forgedApproval = await api(`${baseUrl}/api/v1/generation/projects/${projectA}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ requirementsSpec: { status: 'APPROVED', approval: { approvedBy: 'attacker' }, items: [], uiPreferences: { theme: 'dark' } } })
    });
    assert.equal(forgedApproval.status, 200);
    const project = await projectStore.getProject(projectA);
    assert.deepEqual(project.requirementsSpec.uiPreferences, { theme: 'dark' });
    assert.notEqual(project.requirementsSpec.status, 'APPROVED');
    assert.ok(project.requirementsSpec.items.length >= 1, 'requirements were not wiped');
    assert.equal(project.requirementsSpec.approval ?? null, null);

    const forgedStatus = await api(`${baseUrl}/api/v1/generation/projects/${projectA}/requirements/${ids.req}`, {
      method: 'PATCH', headers: json, body: JSON.stringify({ status: 'APPROVED', approvedBy: 'attacker' })
    });
    assert.equal(forgedStatus.status, 400);
  });
});
