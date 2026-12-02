#!/usr/bin/env node
/**
 * FioriX backend test runner with isolated lanes.
 *
 *   node backend/scripts/run-tests.mjs [--lane=sqlite|postgres|all] [file filters...]
 *
 * Lanes (see backend/test/lanes.json):
 *   sqlite   — default lane. Every test file not assigned to another lane.
 *              FIORIFY_PERSISTENCE=sqlite with a fresh temporary SQLite file.
 *   postgres — files that exercise PostgreSQL-specific behaviour. Requires
 *              DATABASE_URL pointing at a disposable test database. Skipped
 *              (and reported as SKIPPED, never as passed) when it is not set.
 *   live-sap — files that need a reachable, authorised SAP system. Never run
 *              automatically; run explicitly with --lane=live-sap.
 *   generated-app — runs the GENERATED application: npm ci from its lockfile,
 *              UI5 build, CAP server process, headless Chrome (browser E2E),
 *              clean-folder ZIP execution. Needs Google Chrome/Chromium
 *              (CHROME_PATH) and npm registry access on first run; reported
 *              as SKIPPED (not passed) when Chrome is missing.
 *
 * Every lane gets a fresh temporary FIORIFY_DATA_DIR so tests can never write
 * to tracked files under backend/data or leak state between runs.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '..');
const TEST_DIR = path.join(BACKEND_ROOT, 'test');

const args = process.argv.slice(2);
const laneArg = (args.find((a) => a.startsWith('--lane=')) || '--lane=sqlite').slice('--lane='.length);
const filters = args.filter((a) => !a.startsWith('--'));

const lanes = JSON.parse(fs.readFileSync(path.join(TEST_DIR, 'lanes.json'), 'utf8'));
const allFiles = fs.readdirSync(TEST_DIR).filter((f) => f.endsWith('.test.js')).sort();
const assigned = new Set([...(lanes.postgres || []), ...(lanes['live-sap'] || []), ...(lanes['generated-app'] || [])]);

for (const f of assigned) {
  if (!allFiles.includes(f)) {
    console.error(`[run-tests] lanes.json references missing test file: ${f}`);
    process.exit(2);
  }
}

const laneFiles = {
  sqlite: allFiles.filter((f) => !assigned.has(f)),
  postgres: lanes.postgres || [],
  'live-sap': lanes['live-sap'] || [],
  'generated-app': lanes['generated-app'] || []
};

const requested = laneArg === 'all' ? ['sqlite', 'postgres', 'generated-app'] : [laneArg];
for (const lane of requested) {
  if (!laneFiles[lane]) {
    console.error(`[run-tests] Unknown lane "${lane}". Use sqlite, postgres, generated-app, live-sap or all.`);
    process.exit(2);
  }
}

let failed = false;
const summary = [];

for (const lane of requested) {
  let files = laneFiles[lane];
  if (filters.length) files = files.filter((f) => filters.some((flt) => f.includes(flt)));
  if (files.length === 0) {
    summary.push(`${lane}: no matching files`);
    continue;
  }

  const env = { ...process.env };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `fiorix-test-${lane}-`));
  env.FIORIFY_DATA_DIR = path.join(tmp, 'data');
  env.NODE_ENV = env.NODE_ENV || 'test';
  // Content-addressed cache for generated-app dependencies, lockfiles and UI5 builds (safe to share across runs).
  env.FIORIX_RUNTIME_CACHE_DIR = env.FIORIX_RUNTIME_CACHE_DIR || path.join(os.tmpdir(), 'fiorix-runtime-cache');

  if (lane === 'sqlite') {
    env.FIORIFY_PERSISTENCE = 'sqlite';
    env.SQLITE_DB_PATH = path.join(tmp, 'fiorify-test.sqlite');
    delete env.DATABASE_URL;
  } else if (lane === 'postgres') {
    if (!env.DATABASE_URL) {
      summary.push('postgres: SKIPPED (DATABASE_URL not set — not verified)');
      if (laneArg === 'postgres') failed = true;
      continue;
    }
    delete env.FIORIFY_PERSISTENCE;
  } else if (lane === 'generated-app') {
    const chrome = env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
    if (!chrome) {
      summary.push('generated-app: SKIPPED (no Chrome/Chromium; set CHROME_PATH — not verified)');
      if (laneArg === 'generated-app') failed = true;
      continue;
    }
    env.CHROME_PATH = chrome;
    env.FIORIFY_PERSISTENCE = 'sqlite';
    env.SQLITE_DB_PATH = path.join(tmp, 'fiorify-test.sqlite');
    delete env.DATABASE_URL;
  } else if (lane === 'live-sap') {
    if (!env.SAP_LIVE_TESTS) {
      summary.push('live-sap: SKIPPED (set SAP_LIVE_TESTS=1 with an authorised SAP destination)');
      failed = true;
      continue;
    }
  }

  console.log(`\n[run-tests] Lane ${lane}: ${files.length} file(s), data dir ${env.FIORIFY_DATA_DIR}`);
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-concurrency=1', ...files.map((f) => path.join(TEST_DIR, f))],
    { cwd: path.resolve(BACKEND_ROOT, '..'), env, stdio: 'inherit' }
  );
  const ok = result.status === 0;
  summary.push(`${lane}: ${ok ? 'PASSED' : `FAILED (exit ${result.status})`}`);
  if (!ok) failed = true;
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n[run-tests] Summary\n  ${summary.join('\n  ')}`);
process.exit(failed ? 1 : 0);
