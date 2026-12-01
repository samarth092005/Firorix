/**
 * FioriX — runs a generated CAP project as its own Node.js process.
 *
 * Used to verify that a generated project really starts (Sprint 9) and to
 * exercise its API against its own database (Sprint 10). The project is
 * written to a directory; node_modules is linked to the FioriX backend's
 * installed CAP runtime (no network install needed).
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_NODE_MODULES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../node_modules');

export function writeProject(artifacts, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-cap-'))) {
  for (const art of artifacts) {
    if (!art.filePath || art.content === undefined) continue;
    const target = path.join(dir, art.filePath);
    if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(`Refusing to write outside project: ${art.filePath}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, art.content, 'utf8');
  }
  const nm = path.join(dir, 'node_modules');
  if (!fs.existsSync(nm)) fs.symlinkSync(BACKEND_NODE_MODULES, nm, 'junction');
  return dir;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** Starts `node server.js` in dir and waits for /health. */
export async function startProject(dir, { env = {}, timeoutMs = 30000 } = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: dir,
    env: { ...process.env, ...env, PORT: String(port), NODE_ENV: env.NODE_ENV || 'development', CDS_ENV: env.CDS_ENV || '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw Object.assign(new Error(`Generated project exited during start (code ${child.exitCode}).`), { code: 'CAP_START_FAILED', log });
    try {
      const r = await fetch(`${baseUrl}/health`);
      if (r.ok) break;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (Date.now() >= deadline) {
    child.kill('SIGKILL');
    throw Object.assign(new Error('Generated project did not become healthy in time.'), { code: 'CAP_START_TIMEOUT', log });
  }
  return {
    baseUrl,
    port,
    dir,
    getLog: () => log,
    stop: () => new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    })
  };
}

/** Runs the generated project's own test suite (`node --test test/service.test.js`). */
export function runProjectTests(dir, { timeoutMs = 180000 } = {}) {
  const env = { ...process.env };
  delete env.CDS_ENV;
  delete env.NODE_TEST_CONTEXT; // otherwise a nested node --test reports to the parent runner instead of TAP
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/service.test.js'], { cwd: dir, encoding: 'utf8', timeout: timeoutMs, env });
  const count = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] || 0);
  return { exitCode: r.status, tests: count('tests'), pass: count('pass'), fail: count('fail'), output: r.stdout + r.stderr };
}
