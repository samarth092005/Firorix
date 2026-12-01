/**
 * FioriX — Sprints 7–8 on PostgreSQL: specification versions and design
 * persist in generation_specifications and respect tenant isolation.
 * Runs in the postgres lane.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { ApplicationSpecService } from '../src/generation/specification/applicationSpecService.js';
import { createApplicationDesignService } from '../src/generation/design/applicationDesignService.js';
import { DatabasePool } from '../src/infrastructure/db/pool.js';
import { ANALYST, buildApprovedVendorInvoiceSpec, createScenarioServices } from './helpers/vendorInvoiceScenario.js';

it('persists approved specification versions and design in PostgreSQL', async () => {
  const projectStore = new GenerationProjectStore(undefined, { useDatabase: true, tenantId: ANALYST.tenantId });
  const svc = createScenarioServices(undefined, { projectStore });
  svc.projectId = `GEN-PG-S78-${Date.now()}`;
  try {
    const { projectId } = await buildApprovedVendorInvoiceSpec(svc);
    await createApplicationDesignService(svc).generate(projectId, ANALYST);

    const freshStore = new GenerationProjectStore(undefined, { useDatabase: true, tenantId: ANALYST.tenantId });
    const freshSpecs = new ApplicationSpecService({ projectStore: freshStore, evidenceService: svc.evidenceService });
    const approved = await freshSpecs.getApprovedSpec(projectId, ANALYST);
    assert.equal(approved.version, 1);
    assert.equal(approved.entities.length, 2);
    const design = await createApplicationDesignService({ projectStore: freshStore, applicationSpecService: freshSpecs }).getDesign(projectId, ANALYST);
    assert.equal(design.current.version, 1);
    assert.equal(design.semanticModel.relationships[0].type, 'COMPOSITION');
    await assert.rejects(() => freshSpecs.getApprovedSpec(projectId, { id: 'X', tenantId: 'TENANT-OTHER' }), { code: 'NOT_FOUND' });
  } finally {
    const pool = await DatabasePool.getPool();
    for (const t of ['generation_specifications', 'generation_activity_events', 'generation_artifacts', 'generation_projects']) {
      await pool.query(`DELETE FROM ${t} WHERE project_id = $1;`, [svc.projectId]);
    }
    fs.rmSync(svc.rootDir, { recursive: true, force: true });
  }
});
