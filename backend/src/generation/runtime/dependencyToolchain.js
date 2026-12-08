/**
 * FioriX — dependency and build toolchain for generated applications (Sprint 11–12).
 *
 *   resolveLockfile(packageFiles)      npm lockfile for the generated package.json set
 *                                      (root + app workspaces); cached by content hash
 *   ensureDependencies(dir)            `npm ci` from the generated lockfile into a shared,
 *                                      content-addressed cache; links dir/node_modules to it
 *   buildUi(dir, appSlug)              UI5 Tooling self-contained build of app/<slug>
 *                                      (the same `npm run build` the exported project uses)
 *
 * Everything runs from the generated project's own package.json / lockfile, so
 * preview and exported ZIP resolve identical dependency versions. Network access
 * to the npm registry is needed the first time a dependency set or UI5 version
 * is used; afterwards the cache is reused. Failures are reported, never hidden.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getRuntimeDataDir } from '../../infrastructure/config/dataPaths.js';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const inflight = new Map();

export function runtimeCacheDir() {
  const dir = process.env.FIORIX_RUNTIME_CACHE_DIR || path.join(getRuntimeDataDir(), 'runtime-cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function npmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

/** Runs a command; resolves { code, out } (never rejects on non-zero exit). */
export function run(cmd, args, { cwd, env = {}, timeoutMs = 600000, onLine } = {}) {
  return new Promise((resolve) => {
    const useShell = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(String(cmd));
    const execDir = path.dirname(process.execPath);
    const mergedEnv = { ...process.env, ...env };
    const pathKey = Object.keys(mergedEnv).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    mergedEnv[pathKey] = `${execDir}${path.delimiter}${mergedEnv[pathKey] || ''}`;
    const child = spawn(cmd, args, { cwd, env: mergedEnv, shell: useShell, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const add = (d) => {
      const s = String(d);
      out += s;
      if (out.length > 400000) out = out.slice(-300000);
      if (onLine) s.split('\n').filter(Boolean).forEach(onLine);
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => { out += `\n[FioriX] timed out after ${timeoutMs} ms`; child.kill('SIGKILL'); }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, out: `${out}\n${err.message}` }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => fn())().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/**
 * @param {Array<{path:string, content:string}>} packageFiles  package.json files (root first)
 * @returns {Promise<{status:'RESOLVED'|'FAILED', content?:string, cacheKey:string, fromCache?:boolean, error?:string}>}
 */
export async function resolveLockfile(packageFiles) {
  const files = [...packageFiles].sort((a, b) => a.path.localeCompare(b.path));
  // Only fields that influence dependency resolution form the cache key (metadata such as the
  // source specification hash does not), so projects with the same dependency set share a lockfile.
  const RESOLUTION_FIELDS = ['name', 'version', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'workspaces', 'overrides', 'engines'];
  const relevant = (content) => {
    try {
      const j = JSON.parse(content);
      return JSON.stringify(Object.fromEntries(RESOLUTION_FIELDS.filter((k) => j[k] !== undefined).map((k) => [k, j[k]])));
    } catch {
      return content;
    }
  };
  const cacheKey = sha256(files.map((f) => `${f.path}\n${relevant(f.content)}`).join('\n'));
  const cacheFile = path.join(runtimeCacheDir(), 'lockfiles', `${cacheKey}.json`);
  if (fs.existsSync(cacheFile)) return { status: 'RESOLVED', content: fs.readFileSync(cacheFile, 'utf8'), cacheKey, fromCache: true };
  return once(`lock:${cacheKey}`, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-lock-'));
    try {
      for (const f of files) {
        fs.mkdirSync(path.dirname(path.join(tmp, f.path)), { recursive: true });
        fs.writeFileSync(path.join(tmp, f.path), f.content);
      }
      const r = await run(npmCommand(), ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: tmp, timeoutMs: 300000 });
      const lock = path.join(tmp, 'package-lock.json');
      if (r.code !== 0 || !fs.existsSync(lock)) return { status: 'FAILED', cacheKey, error: r.out.slice(-2000) || `npm exited with ${r.code}` };
      const content = fs.readFileSync(lock, 'utf8');
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, content);
      return { status: 'RESOLVED', content, cacheKey, fromCache: false };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

/**
 * Installs the project's dependencies (npm ci from its package-lock.json) into
 * a shared cache directory keyed by the lockfile hash and links
 * <dir>/node_modules to it. Returns { status, cacheKey, nodeModules, fromCache, durationMs, log }.
 */
export async function ensureDependencies(dir) {
  const lockPath = path.join(dir, 'package-lock.json');
  if (!fs.existsSync(lockPath)) return { status: 'FAILED', error: 'The generated project has no package-lock.json; regenerate the application so its lockfile is resolved.' };
  const lock = fs.readFileSync(lockPath, 'utf8');
  const cacheKey = sha256(`${lock}\n${process.versions.modules}\n${process.platform}\n${process.arch}`).slice(0, 32);
  const target = path.join(runtimeCacheDir(), 'deps', cacheKey);
  const nodeModules = path.join(target, 'node_modules');
  const link = () => {
    const nm = path.join(dir, 'node_modules');
    try { fs.rmSync(nm, { recursive: true, force: true }); } catch { /* not present */ }
    fs.symlinkSync(nodeModules, nm, 'junction');
  };
  if (fs.existsSync(path.join(target, '.complete'))) {
    link();
    return { status: 'READY', cacheKey, nodeModules, fromCache: true, durationMs: 0 };
  }
  return once(`deps:${cacheKey}`, async () => {
    const t0 = Date.now();
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(path.join(dir, 'package.json'), path.join(target, 'package.json'));
    fs.writeFileSync(path.join(target, 'package-lock.json'), lock);
    const appDir = path.join(dir, 'app');
    if (fs.existsSync(appDir)) {
      for (const d of fs.readdirSync(appDir)) {
        const pj = path.join(appDir, d, 'package.json');
        if (fs.existsSync(pj)) {
          fs.mkdirSync(path.join(target, 'app', d), { recursive: true });
          fs.copyFileSync(pj, path.join(target, 'app', d, 'package.json'));
        }
      }
    }
    const r = await run(npmCommand(), ['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: target, timeoutMs: 900000 });
    if (r.code !== 0) return { status: 'FAILED', cacheKey, error: r.out.slice(-3000) || `npm ci exited with ${r.code}`, durationMs: Date.now() - t0 };
    fs.writeFileSync(path.join(target, '.complete'), new Date().toISOString());
    link();
    return { status: 'READY', cacheKey, nodeModules, fromCache: false, durationMs: Date.now() - t0, log: r.out.slice(-2000) };
  });
}

/** Hash of the UI sources that determine the build output. */
export function uiSourceHash(dir, appSlug) {
  const appDir = path.join(dir, 'app', appSlug);
  const h = crypto.createHash('sha256');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (['dist', 'node_modules', 'test'].includes(e.name) || e.isSymbolicLink()) continue; // build output / links are not sources
      if (e.isDirectory()) walk(p); else {
        h.update(path.relative(appDir, p));
        h.update(fs.readFileSync(p));
      }
    }
  };
  walk(appDir);
  return h.digest('hex').slice(0, 32);
}

/**
 * Runs the project's UI build (UI5 Tooling, OpenUI5 framework from npm) and
 * links app/<slug>/dist to a build cache keyed by the UI source hash.
 */
export async function buildUi(dir, appSlug, { onLine } = {}) {
  const appDir = path.join(dir, 'app', appSlug);
  if (!fs.existsSync(path.join(appDir, 'ui5.yaml'))) return { status: 'FAILED', error: `app/${appSlug}/ui5.yaml is missing.` };
  const key = uiSourceHash(dir, appSlug);
  const cached = path.join(runtimeCacheDir(), 'ui-builds', key);
  const linkDist = () => {
    const dist = path.join(appDir, 'dist');
    try { fs.rmSync(dist, { recursive: true, force: true }); } catch { /* none */ }
    fs.symlinkSync(path.join(cached, 'dist'), dist, 'junction');
  };
  if (fs.existsSync(path.join(cached, '.complete'))) {
    linkDist();
    return { status: 'BUILT', buildKey: key, fromCache: true, durationMs: 0 };
  }
  return once(`ui:${key}`, async () => {
    const t0 = Date.now();
    const cli = path.join(dir, 'node_modules', '@ui5', 'cli', 'bin', 'ui5.cjs');
    if (!fs.existsSync(cli)) return { status: 'FAILED', error: '@ui5/cli is not installed (dependencies missing).' };
    fs.rmSync(cached, { recursive: true, force: true });
    fs.mkdirSync(cached, { recursive: true });
    const r = await run(process.execPath, [cli, 'build', 'self-contained', '--all', '--clean-dest', '--dest', path.join(cached, 'dist')], {
      cwd: appDir,
      env: { UI5_DATA_DIR: path.join(runtimeCacheDir(), 'ui5-framework') },
      timeoutMs: 600000,
      onLine
    });
    if (r.code !== 0 || !fs.existsSync(path.join(cached, 'dist', 'index.html'))) {
      return { status: 'FAILED', buildKey: key, error: r.out.slice(-3000), durationMs: Date.now() - t0 };
    }
    fs.writeFileSync(path.join(cached, '.complete'), new Date().toISOString());
    linkDist();
    return { status: 'BUILT', buildKey: key, fromCache: false, durationMs: Date.now() - t0 };
  });
}

const ALLOWED_DEPENDENCY_PREFIXES = ['@sap/', '@sap-cloud-sdk/', '@cap-js/', '@openui5/', '@ui5/'];
const ALLOWED_EXACT_DEPENDENCIES = new Set(['express', 'sqlite3', 'better-sqlite3', 'passport', 'xsenv']);
const UNSAFE_RESOLVED_URL_RE = /^(?:http:|git\+|file:|ssh:|git:)/i;

/**
 * Validates that generated package.json files only declare allow-listed
 * runtime/build dependencies and pinned/semver versions (no git/file/http URLs).
 */
export function validateGeneratedDependencies(packageFiles = []) {
  const findings = [];
  for (const f of packageFiles) {
    let pkg;
    try {
      pkg = typeof f.content === 'string' ? JSON.parse(f.content) : JSON.parse(Buffer.from(f.content).toString('utf8'));
    } catch {
      findings.push({ path: f.path, code: 'INVALID_PACKAGE_JSON', message: 'Invalid JSON in package.json.' });
      continue;
    }
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      const deps = pkg[section] || {};
      for (const [name, version] of Object.entries(deps)) {
        const allowed = ALLOWED_EXACT_DEPENDENCIES.has(name) || ALLOWED_DEPENDENCY_PREFIXES.some((p) => name.startsWith(p));
        if (!allowed) {
          findings.push({ path: f.path, package: name, code: 'UNAPPROVED_DEPENDENCY', message: `Dependency "${name}" is not in the generated-app allow-list.` });
        }
        if (UNSAFE_RESOLVED_URL_RE.test(String(version || '')) || String(version || '').trim() === '*') {
          findings.push({ path: f.path, package: name, code: 'UNSAFE_VERSION_SPEC', message: `Dependency "${name}" uses unsafe version specifier "${version}".` });
        }
      }
    }
  }
  return { valid: findings.length === 0, findings };
}

/**
 * Verifies package-lock.json integrity: lockfileVersion >= 2, SHA integrity
 * hashes present for registry packages, and no non-HTTPS resolved URLs.
 */
export function verifyLockfileIntegrity(lockfileContent) {
  let lock;
  try {
    lock = typeof lockfileContent === 'string' ? JSON.parse(lockfileContent) : JSON.parse(Buffer.from(lockfileContent).toString('utf8'));
  } catch {
    return { valid: false, packageCount: 0, findings: [{ code: 'INVALID_LOCKFILE_JSON', message: 'package-lock.json is not valid JSON.' }] };
  }
  const findings = [];
  if (!Number.isInteger(lock.lockfileVersion) || lock.lockfileVersion < 2) {
    findings.push({ code: 'UNSUPPORTED_LOCKFILE_VERSION', message: `Expected lockfileVersion >= 2, got ${lock.lockfileVersion}.` });
  }
  const packages = lock.packages || {};
  let packageCount = 0;
  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (!pkgPath || pkgPath === '' || !pkgPath.includes('node_modules/')) continue;
    if (meta.link) continue;
    packageCount += 1;
    if (meta.resolved && UNSAFE_RESOLVED_URL_RE.test(meta.resolved)) {
      findings.push({ package: pkgPath, code: 'UNSAFE_RESOLVED_URL', message: `Package "${pkgPath}" resolved from non-HTTPS source: ${meta.resolved}` });
    }
    if (!meta.integrity || !/^sha(?:256|384|512)-[A-Za-z0-9+/=]+$/.test(meta.integrity)) {
      findings.push({ package: pkgPath, code: 'MISSING_INTEGRITY_HASH', message: `Package "${pkgPath}" has no valid SRI integrity hash.` });
    }
  }
  return { valid: findings.length === 0, packageCount, findings };
}

/**
 * Generates a CycloneDX 1.5 SBOM JSON object from a resolved package-lock.json.
 */
export function generateSbom(lockfileContent, metadata = {}) {
  const lock = typeof lockfileContent === 'string' ? JSON.parse(lockfileContent) : JSON.parse(Buffer.from(lockfileContent).toString('utf8'));
  const packages = lock.packages || {};
  const seen = new Set();
  const components = [];
  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (!pkgPath || !pkgPath.includes('node_modules/') || meta.link) continue;
    const idx = pkgPath.lastIndexOf('node_modules/');
    const name = pkgPath.slice(idx + 'node_modules/'.length);
    const version = meta.version || '0.0.0';
    const key = `${name}@${version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const purl = `pkg:npm/${name.startsWith('@') ? name.replace('/', '%2F') : name}@${version}`;
    const hashes = [];
    if (meta.integrity && meta.integrity.includes('-')) {
      const [alg, b64] = meta.integrity.split('-');
      hashes.push({ alg: alg.toUpperCase().replace('SHA', 'SHA-'), content: Buffer.from(b64, 'base64').toString('hex') });
    }
    components.push({
      type: 'library',
      name,
      version,
      purl,
      ...(meta.license ? { licenses: [{ license: { id: meta.license } }] } : {}),
      ...(hashes.length ? { hashes } : {})
    });
  }
  components.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      component: {
        type: 'application',
        name: metadata.name || lock.name || 'fiorix-generated-app',
        version: metadata.version || lock.version || '1.0.0'
      }
    },
    components
  };
}
