/**
 * FioriX — Sprint 6E + 6F: E2E Quality Engineering, Security & Performance Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { DataModelService } from '../src/generation/datamodel/dataModelService.js';
import { CapBackendOrchestrator } from '../src/generation/cap/capBackendOrchestrator.js';
import { FioriGeneratorEngine } from '../src/generation/fiori/fioriGeneratorEngine.js';
import { QualityEngineeringService } from '../src/generation/quality/qualityEngineeringService.js';

test('Sprint 6E + 6F — E2E Quality Engineering, Security, Performance & Unified Report', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s6ef-'));
  const store = new GenerationProjectStore(tmpDir);
  const dataModelService = new DataModelService({ projectStore: store });
  const capOrchestrator = new CapBackendOrchestrator({ projectStore: store });
  const fioriEngine = new FioriGeneratorEngine(store);
  const qeService = new QualityEngineeringService({ projectStore: store });

  t.after(() => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  await store.createProject({
    projectId: 'S6-QE-VA05',
    projectName: 'QE VA05',
    sourceTransactionCode: 'VA05',
    targetArchitecture: 'CAP'
  });
  await store.updateProject('S6-QE-VA05', {
    requirementsSpec: {
      specVersion: 1,
      approval: { approved: true, specVersion: 1, approvedBy: 'architect', approvedAt: new Date().toISOString() },
      items: [
        { id: 'REQ-1', title: 'Display Sales Orders', category: 'DATA_DISPLAY', priority: 'MUST_HAVE', status: 'APPROVED', evidenceClassification: 'VERIFIED' }
      ]
    }
  });
  const p = await store.getProject('S6-QE-VA05');
  p.transactionIntel = { isVerifiedSource: true, businessDomain: 'Sales', capabilities: { isReadOnly: true } };
  await store._atomicSaveProject(p);
  await dataModelService.deriveDomainModel('S6-QE-VA05');
  await dataModelService.generateCapCds('S6-QE-VA05');
  await capOrchestrator.generateCapBackend('S6-QE-VA05');
  await fioriEngine.generateCapFioriApplication('S6-QE-VA05');

  await t.test('1. Executes Security, E2E CAP + Fiori UI, and Concurrent Performance Benchmarks', async () => {
    const report = await qeService.runProjectQualitySuite('S6-QE-VA05');
    assert.equal(report.failed, 0);
    assert.ok(report.passed >= 8);
    assert.equal(report.skipped, 1); // headless browser explicitly marked SKIPPED without Playwright
    assert.equal(report.overallStatus, 'PASSED_WITH_SKIPPED_BROWSER');
    assert.equal(report.performanceMeasurements.sampleCount, 10);
    assert.ok(report.performanceMeasurements.p95Ms >= 0);
    assert.ok(report.securityFindings.every((c) => c.passed));

    const persisted = await qeService.getQualityReport('S6-QE-VA05');
    assert.equal(persisted.qualityReport.projectId, 'S6-QE-VA05');
    assert.equal(persisted.qualityReport.passed, report.passed);
  });
});
