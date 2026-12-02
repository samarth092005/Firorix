/**
 * FioriX — generated application runtime manager (Sprint 12).
 *
 * Runs the ACTUAL generated application (CAP server + built SAPUI5 app) for a
 * project as its own Node.js process, from the files of a generation release:
 *
 *   resolve release (same files as ZIP export) → materialize into a
 *   project/generation-specific workspace → npm ci from the generated lockfile
 *   (shared cache) → UI5 build → start `node server.js` on a free loopback
 *   port → health check → verify the running server reports the release's
 *   source fingerprint → RUNNING.
 *
 * Isolation: every runtime is keyed by tenant + project, lives in its own
 * workspace with its own SQLite database, binds to 127.0.0.1 only and is
 * reachable from browsers solely through the authenticated FioriX proxy
 * (projectStore.getProject enforces the tenant). Browser-supplied paths are
 * never used to locate files.
 *
 * Lifecycle: start / stop / restart / reset-data, startup timeout, port
 * conflict retry, crash detection, idle shutdown, max concurrent runtimes,
 * shutdown of all children when FioriX exits. Failures carry the phase, a
 * code and the log tail; nothing waits forever.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { getRuntimeDataDir } from '../../infrastructure/config/dataPaths.js';
import { redactSecretsFromLog } from '../preview/previewSecurity.js';
import { ApplicationReleaseService, assertConsistentGeneration } from './applicationReleaseService.js';
import { buildUi, ensureDependencies } from './dependencyToolchain.js';

export const RUNTIME_STATUSES = Object.freeze({
  PREPARING: 'PREPARING',
  INSTALLING_DEPENDENCIES: 'INSTALLING_DEPENDENCIES',
  BUILDING_UI: 'BUILDING_UI',
  STARTING: 'STARTING',
  RUNNING: 'RUNNING',
  STOPPED: 'STOPPED',
  FAILED: 'FAILED',
  CRASHED: 'CRASHED'
});
const ACTIVE = new Set(['PREPARING', 'INSTALLING_DEPENDENCIES', 'BUILDING_UI', 'STARTING', 'RUNNING']);
const safe = (s) => String(s || '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80);

function err(code, message, details) {
  const e = new Error(message);
  e.code = code;
  if (details) e.details = details;
  return e;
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

export class AppRuntimeManager {
  constructor({
    projectStore,
    releaseService = null,
    workRoot = null,
    maxRuntimes = Number(process.env.FIORIX_RUNTIME_MAX || 6),
    idleMs = Number(process.env.FIORIX_RUNTIME_IDLE_MS || 20 * 60 * 1000),
    startTimeoutMs = Number(process.env.FIORIX_RUNTIME_START_TIMEOUT_MS || 90000),
    maxOldSpaceMb = Number(process.env.FIORIX_RUNTIME_MAX_OLD_SPACE_MB || 512)
  } = {}) {
    this.projectStore = projectStore;
    this.releases = releaseService || new ApplicationReleaseService({ projectStore });
    this.workRootOverride = workRoot;
    this.maxRuntimes = maxRuntimes;
    this.idleMs = idleMs;
    this.startTimeoutMs = startTimeoutMs;
    this.maxOldSpaceMb = maxOldSpaceMb;
    this.runtimes = new Map();
    this.reaper = setInterval(() => this._reap(), 60000);
    this.reaper.unref();
  }

  get workRoot() {
    const dir = this.workRootOverride || process.env.FIORIX_RUNTIME_WORK_DIR || path.join(getRuntimeDataDir(), 'app-runtimes');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  _key(tenantId, projectId) {
    return `${tenantId || 'DEFAULT'}::${projectId}`;
  }

  /** Tenant-scoped project lookup; the only way a runtime is resolved for a caller. */
  async _authorizedProject(projectId, user) {
    if (!user) throw err('UNAUTHORIZED', 'Authentication is required to use the application runtime.');
    const project = await this.projectStore.getProject(projectId, user);
    if (!project) throw err('NOT_FOUND', `Project "${projectId}" was not found.`);
    return project;
  }

  _log(rt, line) {
    rt.log.push(`${new Date().toISOString()} ${redactSecretsFromLog(line)}`);
    if (rt.log.length > 400) rt.log.splice(0, rt.log.length - 400);
  }

  _phase(rt, status, note) {
    rt.status = status;
    rt.phaseChangedAt = new Date().toISOString();
    this._log(rt, `[FioriX] ${status}${note ? ` — ${note}` : ''}`);
  }

  /** Public, path-free view of a runtime record. */
  view(rt) {
    if (!rt) return null;
    return {
      runtimeId: rt.runtimeId,
      projectId: rt.projectId,
      tenantId: rt.tenantId,
      generationId: rt.generationId,
      specification: rt.specification,
      sourceFingerprint: rt.sourceFingerprint,
      mode: rt.mode,
      status: rt.status,
      error: rt.error,
      startedAt: rt.startedAt,
      readyAt: rt.readyAt || null,
      lastAccessAt: rt.lastAccessAt,
      timings: rt.timings,
      appPath: rt.appPath,
      runningStatus: rt.runningStatus || null,
      parity: rt.parity || null,
      isolationBoundary: {
        level: 'PROCESS_WORKSPACE',
        osContainerSandbox: false,
        loopbackOnly: true,
        workspaceScopedByTenantAndProject: true,
        nodeMaxOldSpaceMb: this.maxOldSpaceMb,
        outboundNetworkPolicy: rt.mode === 'mock' ? 'MOCK_ISOLATED' : 'CONNECTED_DESTINATION_ONLY'
      },
      restarts: rt.restarts,
      logTail: rt.log.slice(-60)
    };
  }

  async status(projectId, user) {
    const project = await this._authorizedProject(projectId, user);
    const rt = this.runtimes.get(this._key(project.tenantId, project.projectId));
    return { success: true, projectId, runtime: this.view(rt) };
  }

  /**
   * Starts (or reuses) the runtime for the project's current release.
   * options: { mode: 'mock'|'connected', wait: boolean }
   */
  async start(projectId, user, options = {}) {
    const project = await this._authorizedProject(projectId, user);
    const mode = options.mode === 'connected' ? 'connected' : 'mock';
    if (!project.applicationSpec || !project.domainModelSpec?.applicationSemantics) {
      throw err('RUNTIME_NOT_SUPPORTED', 'Only applications generated from an approved application specification can be run. Generate the application first.');
    }
    assertConsistentGeneration(project);
    const { release, artifacts } = await this.releases.resolveRelease(projectId, user, { reason: 'PREVIEW' });
    if (!release.ui) throw err('UI_NOT_GENERATED', 'The SAPUI5 application has not been generated for this project yet.');
    const key = this._key(project.tenantId, project.projectId);
    const existing = this.runtimes.get(key);
    if (existing && ACTIVE.has(existing.status) && existing.generationId === release.generationId && existing.mode === mode) {
      existing.lastAccessAt = new Date().toISOString();
      if (options.wait) await existing.ready;
      return { success: true, reused: true, runtime: this.view(existing) };
    }
    if (existing) await this._stopRecord(existing, 'replaced by a newer generation or mode');
    await this._enforceCapacity(key);

    const dir = path.join(this.workRoot, safe(project.tenantId || 'DEFAULT'), safe(project.projectId), safe(release.generationId));
    if (!fs.existsSync(path.join(dir, '.materialized'))) {
      this.releases.materialize(project, release, artifacts, dir);
      fs.writeFileSync(path.join(dir, '.materialized'), release.sourceFingerprint);
    }
    const rt = {
      runtimeId: crypto.randomUUID(),
      key,
      tenantId: project.tenantId || null,
      projectId: project.projectId,
      generationId: release.generationId,
      specification: release.specification,
      sourceFingerprint: release.sourceFingerprint,
      appSlug: release.ui.appSlug,
      appPath: `/app/${release.ui.appSlug}/index.html`,
      mode,
      dir,
      status: RUNTIME_STATUSES.PREPARING,
      error: null,
      startedAt: new Date().toISOString(),
      lastAccessAt: new Date().toISOString(),
      timings: {},
      restarts: 0,
      log: [],
      child: null,
      port: null
    };
    this.runtimes.set(key, rt);
    rt.ready = this._launch(rt).catch(() => { /* recorded on rt */ });
    if (options.wait) await rt.ready;
    return { success: true, reused: false, runtime: this.view(rt) };
  }

  async _launch(rt) {
    const t0 = Date.now();
    try {
      this._phase(rt, RUNTIME_STATUSES.INSTALLING_DEPENDENCIES, 'npm ci from the generated package-lock.json (shared cache)');
      const deps = await ensureDependencies(rt.dir);
      rt.timings.dependenciesMs = Date.now() - t0;
      if (deps.status !== 'READY') throw err('DEPENDENCY_INSTALL_FAILED', 'Dependencies of the generated application could not be installed.', { log: String(deps.error || '').slice(-1500) });
      this._log(rt, `[FioriX] dependencies ${deps.fromCache ? 'reused from cache' : 'installed'} (${deps.cacheKey})`);

      if (rt.status === RUNTIME_STATUSES.STOPPED) return;
      const t1 = Date.now();
      this._phase(rt, RUNTIME_STATUSES.BUILDING_UI, `UI5 build of app/${rt.appSlug}`);
      const build = await buildUi(rt.dir, rt.appSlug, { onLine: (l) => this._log(rt, `[ui5] ${l}`) });
      rt.timings.uiBuildMs = Date.now() - t1;
      if (build.status !== 'BUILT') throw err('UI_BUILD_FAILED', 'The SAPUI5 application could not be built.', { log: String(build.error || '').slice(-1500) });
      this._log(rt, `[FioriX] UI build ${build.fromCache ? 'reused from cache' : 'completed'} (${build.buildKey})`);

      if (rt.status === RUNTIME_STATUSES.STOPPED) return;
      await this._startProcess(rt);
      rt.timings.totalMs = Date.now() - t0;
    } catch (e) {
      rt.error = { code: e.code || 'RUNTIME_ERROR', message: e.message, phase: rt.status, details: e.details || null };
      this._phase(rt, RUNTIME_STATUSES.FAILED, `${rt.error.code}: ${e.message}`);
      if (rt.child && rt.child.exitCode === null) rt.child.kill('SIGKILL');
      throw e;
    }
  }

  async _startProcess(rt) {
    const t0 = Date.now();
    let attempt = 0;
    for (;;) {
      attempt += 1;
      this._phase(rt, RUNTIME_STATUSES.STARTING, `node server.js (${rt.mode} mode), attempt ${attempt}`);
      rt.port = await freePort();
      const child = spawn(process.execPath, ['server.js'], {
        cwd: rt.dir,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          PORT: String(rt.port),
          HOST: '127.0.0.1',
          FIORIX_APP_MODE: rt.mode,
          FIORIX_OUTBOUND_NETWORK: rt.mode === 'mock' ? 'BLOCKED' : 'DESTINATION_ONLY',
          NODE_OPTIONS: `--max-old-space-size=${this.maxOldSpaceMb}`,
          NODE_ENV: 'development',
          CDS_ENV: rt.mode === 'connected' ? 'development,connected' : 'development'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      rt.child = child;
      const onData = (d) => String(d).split('\n').filter(Boolean).forEach((l) => this._log(rt, l));
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('exit', (code, signal) => {
        this._log(rt, `[FioriX] process exited (code ${code}, signal ${signal || 'none'})`);
        if (rt.child === child && rt.status === RUNTIME_STATUSES.RUNNING) {
          rt.error = { code: 'RUNTIME_CRASHED', message: `The application process exited unexpectedly (code ${code}).`, phase: 'RUNNING' };
          rt.status = RUNTIME_STATUSES.CRASHED;
        }
      });
      const deadline = Date.now() + this.startTimeoutMs;
      let healthy = false;
      while (Date.now() < deadline) {
        if (child.exitCode !== null) break;
        try {
          const r = await fetch(`http://127.0.0.1:${rt.port}/health`, { signal: AbortSignal.timeout(2000) });
          if (r.ok) { healthy = true; break; }
        } catch { /* not listening yet */ }
        await new Promise((r) => setTimeout(r, 200));
      }
      if (healthy) break;
      const tail = rt.log.slice(-20).join('\n');
      if (child.exitCode !== null && /already in use|EADDRINUSE/.test(tail) && attempt < 3) {
        this._log(rt, '[FioriX] port conflict detected; retrying on another port');
        continue;
      }
      if (child.exitCode === null) child.kill('SIGKILL');
      throw err(child.exitCode !== null ? 'START_FAILED' : 'START_TIMEOUT',
        child.exitCode !== null ? `The application process exited during startup (code ${child.exitCode}).` : `The application did not become healthy within ${Math.round(this.startTimeoutMs / 1000)} s.`,
        { log: tail.slice(-1500) });
    }
    rt.timings.startMs = Date.now() - t0;
    const status = await (await fetch(`http://127.0.0.1:${rt.port}/fiorix/status`)).json();
    rt.runningStatus = {
      mode: status.mode,
      modeLabel: status.modeLabel,
      database: status.database,
      connection: status.connection,
      specification: status.specification,
      ui: status.ui,
      generation: status.generation ? { status: status.generation.status, generationId: status.generation.generationId, sourceFingerprint: status.generation.sourceFingerprint, modifiedFiles: status.generation.modifiedFiles } : null
    };
    rt.parity = {
      status: status.generation?.status === 'MATCHES_GENERATION' && status.generation.sourceFingerprint === rt.sourceFingerprint ? 'VERIFIED' : 'MISMATCH',
      releaseFingerprint: rt.sourceFingerprint,
      runningFingerprint: status.generation?.sourceFingerprint || null
    };
    if (rt.parity.status !== 'VERIFIED') {
      throw err('PARITY_MISMATCH', 'The running application does not match the generation release it was started from.', rt.parity);
    }
    rt.readyAt = new Date().toISOString();
    this._phase(rt, RUNTIME_STATUSES.RUNNING, `http://127.0.0.1:${rt.port} — fingerprint ${rt.sourceFingerprint.slice(0, 12)} verified`);
  }

  async _stopRecord(rt, reason = 'stopped') {
    const child = rt.child;
    const wasActive = ACTIVE.has(rt.status);
    rt.status = RUNTIME_STATUSES.STOPPED;
    this._log(rt, `[FioriX] STOPPED — ${reason}`);
    if (child && child.exitCode === null) {
      await new Promise((resolve) => {
        const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
        child.kill('SIGTERM');
      });
    }
    rt.child = null;
    rt.port = null;
    return wasActive;
  }

  async stop(projectId, user) {
    const project = await this._authorizedProject(projectId, user);
    const rt = this.runtimes.get(this._key(project.tenantId, project.projectId));
    if (!rt) return { success: true, runtime: null };
    await this._stopRecord(rt, 'stopped by user');
    return { success: true, runtime: this.view(rt) };
  }

  /** Restarts the backend process of the current generation; its database is kept. */
  async restart(projectId, user, { wait = true } = {}) {
    const project = await this._authorizedProject(projectId, user);
    const rt = this.runtimes.get(this._key(project.tenantId, project.projectId));
    if (!rt) throw err('RUNTIME_NOT_STARTED', 'The application runtime has not been started.');
    await this._stopRecord(rt, 'restart requested');
    rt.restarts += 1;
    rt.error = null;
    rt.ready = this._launch(rt).catch(() => { /* recorded */ });
    if (wait) await rt.ready;
    return { success: true, runtime: this.view(rt) };
  }

  /** Deletes the runtime's demo database and starts again (re-seeded). */
  async resetData(projectId, user, { wait = true } = {}) {
    const project = await this._authorizedProject(projectId, user);
    const rt = this.runtimes.get(this._key(project.tenantId, project.projectId));
    if (!rt) throw err('RUNTIME_NOT_STARTED', 'The application runtime has not been started.');
    await this._stopRecord(rt, 'demo data reset requested');
    const dbDir = path.join(rt.dir, 'db');
    if (fs.existsSync(dbDir)) for (const f of fs.readdirSync(dbDir)) if (/\.sqlite/.test(f)) fs.rmSync(path.join(dbDir, f), { force: true });
    rt.error = null;
    rt.ready = this._launch(rt).catch(() => { /* recorded */ });
    if (wait) await rt.ready;
    return { success: true, runtime: this.view(rt) };
  }

  /** For the proxy: the running runtime of a project the caller may access. */
  async resolveForProxy(projectId, user) {
    const project = await this._authorizedProject(projectId, user);
    const rt = this.runtimes.get(this._key(project.tenantId, project.projectId));
    if (!rt || rt.status !== RUNTIME_STATUSES.RUNNING || !rt.port) {
      throw err('RUNTIME_NOT_RUNNING', rt ? `The application runtime is ${rt.status}${rt.error ? `: ${rt.error.message}` : ''}.` : 'The application runtime has not been started.', rt ? this.view(rt) : null);
    }
    rt.lastAccessAt = new Date().toISOString();
    return { port: rt.port, runtimeId: rt.runtimeId, generationId: rt.generationId };
  }

  async _enforceCapacity(exceptKey) {
    const active = [...this.runtimes.values()].filter((r) => r.key !== exceptKey && ACTIVE.has(r.status));
    if (active.length < this.maxRuntimes) return;
    active.sort((a, b) => String(a.lastAccessAt).localeCompare(String(b.lastAccessAt)));
    await this._stopRecord(active[0], `capacity limit (${this.maxRuntimes} runtimes) reached; least recently used runtime stopped`);
  }

  async _reap() {
    const now = Date.now();
    for (const rt of this.runtimes.values()) {
      if (rt.status === RUNTIME_STATUSES.RUNNING && now - Date.parse(rt.lastAccessAt) > this.idleMs) {
        await this._stopRecord(rt, `idle for more than ${Math.round(this.idleMs / 60000)} minutes`);
      }
    }
  }

  async shutdownAll() {
    clearInterval(this.reaper);
    await Promise.all([...this.runtimes.values()].map((rt) => this._stopRecord(rt, 'FioriX shutting down')));
  }

  /** Synchronous kill for process exit handlers. */
  killAllSync() {
    for (const rt of this.runtimes.values()) if (rt.child && rt.child.exitCode === null) rt.child.kill('SIGKILL');
  }
}

let defaultManager = null;
export function getDefaultAppRuntimeManager(projectStore) {
  if (!defaultManager) {
    defaultManager = new AppRuntimeManager({ projectStore });
    process.once('exit', () => defaultManager.killAllSync());
  }
  return defaultManager;
}
