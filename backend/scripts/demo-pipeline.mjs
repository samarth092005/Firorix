#!/usr/bin/env node
/**
 * FioriX — end-to-end pipeline demonstration (Milestone Sprint 6–10).
 *
 *   node backend/scripts/demo-pipeline.mjs [outputDir] [reportFile]
 *
 * Runs the representative custom transaction ZFI_VENDINV through the real
 * pipeline services (mock mode, no SAP system):
 *   evidence → findings → requirements → approved specification → design →
 *   semantic model → CDS (compiled) → CAP project → separate server process →
 *   seeded data → OData operations → business rules → restart persistence.
 * Writes the generated project to outputDir and a Markdown report.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.FIORIFY_DATA_DIR = process.env.FIORIFY_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-demo-data-'));

const { ANALYST, buildApprovedVendorInvoiceSpec, createScenarioServices } = await import(path.join(ROOT, 'test/helpers/vendorInvoiceScenario.js'));
const { createApplicationDesignService } = await import(path.join(ROOT, 'src/generation/design/applicationDesignService.js'));
const { DataModelService } = await import(path.join(ROOT, 'src/generation/datamodel/dataModelService.js'));
const { CapBackendOrchestrator } = await import(path.join(ROOT, 'src/generation/cap/capBackendOrchestrator.js'));
const { writeProject, startProject, runProjectTests } = await import(path.join(ROOT, 'src/generation/cap/capProcessRunner.js'));

const outDir = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-demo-ZFI_VENDINV-')));
const reportFile = process.argv[3] ? path.resolve(process.argv[3]) : null;
const steps = [];
const step = (n, title, ok, detail) => {
  steps.push({ n, title, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}. ${title} — ${detail}`);
};

const svc = createScenarioServices();
const t0 = Date.now();

// 1–3: evidence, findings, requirements, approved specification
const { projectId, evidence } = await buildApprovedVendorInvoiceSpec(svc);
const project1 = await svc.projectStore.getProject(projectId);
const items = project1.evidenceRegister.items;
step(1, 'Provide transaction evidence and requirements', items.length === 4,
  `${items.length} files (${items.map((i) => i.detectedType).join(', ')}); ${project1.requirementsSpec.items.filter((r) => ['CONFIRMED', 'APPROVED'].includes(r.status)).length} confirmed structured requirements`);
const findings = items.flatMap((i) => i.extraction.findings);
const byType = findings.reduce((m, f) => ({ ...m, [f.type]: (m[f.type] || 0) + 1 }), {});
step(2, 'Produce structured findings', findings.length > 20,
  `${findings.length} findings via ${[...new Set(items.flatMap((i) => i.extraction.methods))].join(', ')}: ${Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(', ')}`);
const spec = await svc.applicationSpecService.getApprovedSpec(projectId, ANALYST);
step(3, 'Approve the canonical application specification', spec.status === 'APPROVED',
  `v${spec.version} approved by ${spec.approval.approvedByName} on behalf of "${spec.approval.approvedOnBehalfOf}"; ${spec.entities.length} entities, ${spec.validations.length} validations, ${spec.actions.length} actions, ${spec.roles.length} roles; completeness ${spec.completeness.score * 100}%; blocking issues ${spec.missingInformation.filter((m) => m.severity === 'BLOCKING').length}`);

// 4–5: design + semantic model
const design = await createApplicationDesignService(svc).generate(projectId, ANALYST);
step(4, 'Generate the application design', design.design.pages.length > 0,
  `${design.design.floorplans.map((f) => `${f.entity}: ${f.floorplan}`).join('; ')}; pages ${design.design.pages.map((p) => p.pageId).join(', ')}; deferred ${design.design.deferred.length}`);
step(5, 'Generate the semantic data model', design.design.semanticModelErrors.length === 0,
  `${design.semanticModel.entities.map((e) => `${e.name}(${e.attributes.length})`).join(', ')}; ${design.semanticModel.relationships.map((r) => `${r.from}→${r.to} ${r.type} ${r.cardinality}`).join(', ')}`);

// 6–7: CDS
await new DataModelService({ projectStore: svc.projectStore }).generateCapCds(projectId, {}, ANALYST);
const project2 = await svc.projectStore.getProject(projectId);
const schema = Object.values(project2.artifactRegistry.artifacts).find((a) => a.filePath === 'db/schema.cds');
step(6, 'Generate CDS source', Boolean(schema), `db/schema.cds ${schema.content.split('\n').length} lines`);
step(7, 'Compile CDS successfully', project2.cdsValidationReport.status === 'VALID', `@sap/cds compiler ${project2.cdsValidationReport.compilerVersion}: ${project2.cdsValidationReport.status}, ${project2.cdsValidationReport.errorsCount} errors`);

// 8–9: CAP project + server
const cap = await new CapBackendOrchestrator({ projectStore: svc.projectStore }).generateCapBackend(projectId, {}, ANALYST);
const project3 = await svc.projectStore.getProject(projectId);
const artifacts = Object.values(project3.artifactRegistry.artifacts);
fs.mkdirSync(outDir, { recursive: true });
writeProject(artifacts, outDir);
step(8, 'Generate a runnable CAP project', cap.validation.status === 'VALID',
  `${artifacts.length} files written to ${outDir}`);
let app = await startProject(outDir);
const status = await (await fetch(`${app.baseUrl}/fiorix/status`)).json();
step(9, 'Start the CAP server', status.mode === 'mock', `separate Node.js process on ${app.baseUrl}; mode=${status.mode}; database=${status.database.kind} ${status.database.file}`);

const auth = (u) => ({ Authorization: `Basic ${Buffer.from(`${u}:${u}`).toString('base64')}`, 'Content-Type': 'application/json' });
const call = async (method, p, user, body) => {
  const r = await fetch(`${app.baseUrl}${cap.serviceMeta.servicePath}${p}`, { method, headers: auth(user), body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
};

// 10: seeded data
const seeded = await call('GET', '/VendorInvoice?$count=true&$orderby=InvoiceNumber', 'apclerk');
step(10, 'Seed realistic mock data', seeded.body['@odata.count'] === 5,
  `${seeded.body['@odata.count']} invoices from the customer sample CSV (${seeded.body.value.map((v) => `${v.InvoiceNumber} ${v.Status}`).join(', ')}) + generated demo items`);

// 11: OData operations
const created = await call('POST', '/VendorInvoice', 'apclerk', { InvoiceNumber: 'INV-DEMO-9001', VendorId: 'V3001', VendorName: 'Harbor Freight Partners', InvoiceDate: '2026-11-28', Amount: 12850.4, Currency: 'EUR', CostCenter: 'CC4100', invoiceItems: [{ ItemNo: 10, Description: 'Ocean freight Hamburg–Rotterdam', Quantity: 1, UnitPrice: 12850.4 }] });
const id = created.body.ID;
const read = await call('GET', `/VendorInvoice(${id})?$expand=invoiceItems`, 'apapprover');
const patched = await call('PATCH', `/VendorInvoice(${id})`, 'apclerk', { VendorName: 'Harbor Freight Partners BV' });
const filtered = await call('GET', "/VendorInvoice?$filter=Status eq 'SUBMITTED'&$select=InvoiceNumber,Amount", 'apapprover');
const opsOk = created.status === 201 && read.status === 200 && read.body.invoiceItems.length === 1 && patched.status === 200 && filtered.status === 200;
step(11, 'Perform OData operations', opsOk,
  `POST deep insert ${created.status} (Status ${created.body.Status}); GET $expand ${read.status}; PATCH ${patched.status}; GET $filter/$select ${filtered.status} (${filtered.body.value.length} submitted)`);

// 12: business rules
const checks = [];
const expect = (label, r, code) => checks.push({ label, ok: r.status === code, got: r.status, message: r.body?.error?.message || '' });
expect('amount 0', await call('POST', '/VendorInvoice', 'apclerk', { InvoiceNumber: 'X1', VendorId: 'V1', InvoiceDate: '2026-11-01', Amount: 0, Currency: 'EUR' }), 400);
expect('future date', await call('POST', '/VendorInvoice', 'apclerk', { InvoiceNumber: 'X2', VendorId: 'V1', InvoiceDate: '2027-03-01', Amount: 10, Currency: 'EUR' }), 400);
expect('>10,000 without cost center', await call('POST', '/VendorInvoice', 'apclerk', { InvoiceNumber: 'X3', VendorId: 'V1', InvoiceDate: '2026-11-01', Amount: 20000, Currency: 'EUR' }), 400);
expect('unsupported currency', await call('POST', '/VendorInvoice', 'apclerk', { InvoiceNumber: 'X4', VendorId: 'V1', InvoiceDate: '2026-11-01', Amount: 10, Currency: 'JPY' }), 400);
expect('approver creates', await call('POST', '/VendorInvoice', 'apapprover', { InvoiceNumber: 'X5', VendorId: 'V1', InvoiceDate: '2026-11-01', Amount: 10, Currency: 'EUR' }), 403);
const act = (name, user, body = {}) => call('POST', `/VendorInvoice(${id})/${cap.serviceMeta.serviceName}.${name}`, user, body);
expect('approve while DRAFT', await act('approve', 'apapprover'), 409);
expect('submit by clerk', await act('submit', 'apclerk'), 200);
expect('approve by clerk', await act('approve', 'apclerk'), 403);
expect('reject without reason', await act('reject', 'apapprover'), 400);
expect('reject with reason', await act('reject', 'apapprover', { reason: 'PO number missing' }), 200);
expect('resubmit', await act('submit', 'apclerk'), 200);
const approved = await act('approve', 'apapprover', { note: 'Released for payment' });
expect('approve by approver', approved, 200);
expect('approve twice', await act('approve', 'apapprover'), 409);
step(12, 'Verify business rules and validation', checks.every((c) => c.ok),
  checks.map((c) => `${c.label} → ${c.got}${c.ok ? '' : ' (UNEXPECTED)'}`).join('; ') + `; final status ${approved.body.Status}, note "${approved.body.ApprovalNote}"`);

// 13: restart persistence
await app.stop();
app = await startProject(outDir);
const after = await call('GET', `/VendorInvoice(${id})?$expand=invoiceItems`, 'apclerk');
const count = await call('GET', '/VendorInvoice?$count=true', 'apclerk');
const statusAfter = await (await fetch(`${app.baseUrl}/fiorix/status`)).json();
step(13, 'Verify database persistence after restart', after.body.Status === 'APPROVED' && statusAfter.database.seededOnThisStart === false,
  `after restart: ${count.body['@odata.count']} invoices; INV-DEMO-9001 status ${after.body.Status}, name "${after.body.VendorName}", ${after.body.invoiceItems.length} item; seeded on this start: ${statusAfter.database.seededOnThisStart}`);
await app.stop();

const tests = runProjectTests(outDir);
step(14, 'Document generated files and limitations', tests.fail === 0,
  `generated project test suite: ${tests.pass}/${tests.tests} passed; files: ${artifacts.map((a) => a.filePath).sort().join(', ')}`);

const allOk = steps.every((s) => s.ok);
const md = [
  '# FioriX Milestone Sprint 6–10 — End-to-end pipeline demonstration',
  '',
  `Run: ${new Date().toISOString()} · Node ${process.version} · duration ${Math.round((Date.now() - t0) / 1000)} s · result **${allOk ? 'ALL STEPS PASSED' : 'FAILURES PRESENT'}**`,
  '',
  'Verification class: **LOCAL / MOCK MODE**. No SAP system, no external AI provider, no Cloud Foundry.',
  'Transaction: custom `ZFI_VENDINV` (Vendor Invoice Approval), fictitious demo evidence in `backend/test/fixtures/evidence`.',
  `Reproduce: \`node backend/scripts/demo-pipeline.mjs <outputDir> <report.md>\``,
  '',
  '| # | Step | Result | Evidence |',
  '|---|---|---|---|',
  ...steps.map((s) => `| ${s.n} | ${s.title} | ${s.ok ? 'PASS' : 'FAIL'} | ${s.detail.replace(/\|/g, '\\|')} |`),
  '',
  '## Generated project',
  '',
  '```',
  ...artifacts.map((a) => a.filePath).sort(),
  '```',
  '',
  '## Limitations',
  '',
  '- Mock mode only: the generated app uses its own SQLite database; no SAP service is involved in this scenario.',
  '- Development authentication uses mocked users (apclerk / apapprover / viewer). Production XSUAA is configured but not exercised.',
  '- HANA deployment is configured (CDS is HANA-compatible) but not verified.',
  '- Screenshots were not interpreted in this run (no vision provider configured; consent-gated).',
  '- Invoice items are generated demo values; invoices come from the customer sample CSV.',
  ''
].join('\n');
if (reportFile) fs.writeFileSync(reportFile, md);
console.log(allOk ? '\nALL STEPS PASSED' : '\nFAILURES PRESENT');
fs.rmSync(svc.rootDir, { recursive: true, force: true });
process.exit(allOk ? 0 : 1);
