import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SqlitePool } from '../src/infrastructure/db/sqlitePool.js';
import { MigrationRunner } from '../src/infrastructure/db/migrator.js';

test('SqlitePool initializes schema via MigrationRunner and persists JSON/CRUD rows', async () => {
  const tmpDb = path.join(os.tmpdir(), `fiorify-sqlite-${Date.now()}.sqlite`);
  const pool = await SqlitePool.create(tmpDb);

  try {
    const runner = new MigrationRunner();
    const client = await pool.connect();
    await runner.ensureMigrationsTable(client);

    // Run 001_initial_schema.sql and 006_specification_lifecycle.sql through SqlitePool
    const available = runner.getAvailableMigrations();
    for (const mig of available) {
      await pool.query(mig.content);
    }

    await pool.query(
      'INSERT INTO tenants (tenant_id, name) VALUES ($1, $2) ON CONFLICT (tenant_id) DO NOTHING;',
      ['TENANT-SQLITE', 'SQLite Test Tenant']
    );
    const res = await pool.query('SELECT tenant_id, name FROM tenants WHERE tenant_id = $1;', ['TENANT-SQLITE']);
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].name, 'SQLite Test Tenant');

    const health = await pool.query('SELECT version(), CURRENT_TIMESTAMP as time;');
    assert.match(health.rows[0].version, /SQLite 3/);

    await pool.end();
    assert.ok(fs.existsSync(tmpDb), 'SQLite database file must be persisted on disk');
  } finally {
    if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
  }
});
