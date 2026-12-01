/**
 * FioriX — Sprint 5 evidence register persistence on PostgreSQL.
 * Runs in the postgres lane (requires DATABASE_URL to a disposable database).
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { GenerationProjectService } from '../src/generation/projects/generationProjectService.js';
import { EvidenceService } from '../src/generation/evidence/evidenceService.js';
import { DatabasePool } from '../src/infrastructure/db/pool.js';

it('persists the evidence register in PostgreSQL with tenant isolation', async () => {
  const user = { id: 'USR-PG-S5', tenantId: 'TENANT-PG-S5', name: 'PG tester' };
  const projectId = `GEN-PG-S5-${Date.now()}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s5-pg-'));
  try {
    const store = new GenerationProjectStore(undefined, { useDatabase: true, tenantId: user.tenantId });
    const created = await new GenerationProjectService({ projectStore: store }).createProject(
      { projectName: 'PG evidence check', sourceTransactionCode: 'ZPG_EVIDENCE', projectId },
      user
    );
    assert.equal((created.project || created).projectId, projectId);

    const service = new EvidenceService({ projectStore: store, storageOptions: { storageRoot: root } });
    const uploaded = await service.uploadEvidence(projectId, { buffer: Buffer.from('%PDF-1.4\n%%EOF\n'), filename: 'spec.pdf' }, user);
    await service.updateEvidence(projectId, uploaded.evidenceId, { reviewStatus: 'ACCEPTED' }, user);

    const fresh = new EvidenceService({
      projectStore: new GenerationProjectStore(undefined, { useDatabase: true, tenantId: user.tenantId }),
      storageOptions: { storageRoot: root }
    });
    const list = await fresh.listEvidence(projectId, user);
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].reviewStatus, 'ACCEPTED');
    assert.equal(list.items[0].history.length, 2);

    await assert.rejects(() => fresh.listEvidence(projectId, { id: 'X', tenantId: 'TENANT-OTHER' }), (e) => e.code === 'NOT_FOUND');
  } finally {
    const pool = await DatabasePool.getPool();
    await pool.query('DELETE FROM generation_specifications WHERE project_id = $1;', [projectId]);
    await pool.query('DELETE FROM generation_activity_events WHERE project_id = $1;', [projectId]);
    await pool.query('DELETE FROM generation_projects WHERE project_id = $1;', [projectId]);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
