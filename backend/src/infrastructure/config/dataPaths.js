/**
 * FioriX — Central data path resolution.
 *
 * Two kinds of local data exist:
 *
 *  - SEED data: tracked in git under `backend/data/` (catalogue snapshot, demo
 *    assessments, transaction master snapshot, demo handoffs). It is reference
 *    input and must never be rewritten by the running application or by tests.
 *
 *  - RUNTIME data: everything the application writes. It lives in
 *    `FIORIFY_DATA_DIR` (default `backend/data/runtime/`, gitignored).
 *    The first time a runtime file is needed it is initialised as a copy of
 *    its seed file (if one exists), so existing local data carries over.
 *
 * Tests set FIORIFY_DATA_DIR to a fresh temporary directory (see
 * `backend/scripts/run-tests.mjs`), so test runs can no longer contaminate
 * tracked files or leak state into each other.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '../../..');

export function getSeedDataDir() {
  return path.join(BACKEND_ROOT, 'data');
}

export function getRuntimeDataDir() {
  const configured = process.env.FIORIFY_DATA_DIR;
  const dir = configured ? path.resolve(configured) : path.join(getSeedDataDir(), 'runtime');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function resolveSeedDataFile(fileName) {
  return path.join(getSeedDataDir(), fileName);
}

/**
 * Returns the writable runtime path for `fileName`. When the runtime file does
 * not exist yet and `seedFromTracked` is true, it is initialised from the
 * tracked seed file of the same name.
 */
export function resolveRuntimeDataFile(fileName, { seedFromTracked = true } = {}) {
  const runtimePath = path.join(getRuntimeDataDir(), fileName);
  if (seedFromTracked && !fs.existsSync(runtimePath)) {
    const seedPath = resolveSeedDataFile(fileName);
    if (fs.existsSync(seedPath) && path.resolve(seedPath) !== path.resolve(runtimePath)) {
      try {
        fs.copyFileSync(seedPath, runtimePath);
      } catch {
        // Non-fatal: the store will start empty.
      }
    }
  }
  return runtimePath;
}
