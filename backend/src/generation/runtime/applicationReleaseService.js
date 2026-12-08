/**
 * FioriX — generation releases (Sprints 12 and 14).
 *
 * A release is an immutable snapshot of the generated application source in
 * the artifact registry (CAP backend + SAPUI5 frontend + lockfile), identified
 * by a source fingerprint. Preview and ZIP export both resolve the release
 * for the current registry state, so they always execute / package the same
 * files. Each release records:
 *   generationId, sequence, specification (id, version, hash), design (version, hash),
 *   sourceFingerprint, file inventory (path, sha256, size, origin), and the
 *   change set against the previous release (added / removed / modified files,
 *   files carrying customer modifications).
 *
 * The fingerprint algorithm is the same as the generated server's
 * /fiorix/status integrity check: sha256 over the sorted lines
 * "<path>\n<sha256(content)>" joined with "\n".
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const GENERATION_MANIFEST = 'fiorix-generation.json';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Files that are never part of generated source (runtime state, secrets, build output). */
export function isExcludedFromSource(filePath) {
  const p = String(filePath || '');
  return !p
    || p === GENERATION_MANIFEST
    || p.split('/').includes('node_modules')
    || /(^|\/)dist\//.test(p)
    || /^gen\//.test(p)
    || /\.sqlite(-\w+)?$/.test(p)
    || /(^|\/)\.env$/.test(p)
    || /\.log$/.test(p)
    || p.startsWith('/') || p.includes('..');
}

export function sourceArtifacts(project) {
  return Object.values(project.artifactRegistry?.artifacts || {})
    .filter((a) => a && typeof a.content === 'string' && !isExcludedFromSource(a.filePath) && a.status !== 'RETIRED');
}

export function computeInventory(artifacts) {
  return artifacts
    .map((a) => ({
      path: a.filePath,
      sha256: sha256(Buffer.from(a.content, 'utf8')),
      sizeBytes: Buffer.byteLength(a.content, 'utf8'),
      artifactId: a.artifactId,
      artifactType: a.artifactType,
      origin: a.manualEditStatus === 'MODIFIED' ? 'CUSTOMER_MODIFIED' : 'GENERATED'
    }))
    .sort((x, y) => x.path.localeCompare(y.path));
}

export function fingerprintOf(inventory) {
  return sha256(Buffer.from(inventory.map((f) => `${f.path}\n${f.sha256}`).sort().join('\n'), 'utf8'));
}

export function compareInventories(before = [], after = []) {
  const a = new Map(before.map((f) => [f.path, f]));
  const b = new Map(after.map((f) => [f.path, f]));
  const added = [...b.keys()].filter((p) => !a.has(p));
  const removed = [...a.keys()].filter((p) => !b.has(p));
  const modified = [...b.keys()].filter((p) => a.has(p) && a.get(p).sha256 !== b.get(p).sha256);
  const unchanged = [...b.keys()].filter((p) => a.has(p) && a.get(p).sha256 === b.get(p).sha256).length;
  return { added, removed, modified, unchangedCount: unchanged };
}

function sourceRefs(project, artifacts) {
  const pkg = artifacts.find((a) => a.filePath === 'package.json');
  let spec = null;
  try { spec = pkg ? JSON.parse(pkg.content).fiorix?.sourceSpec || null : null; } catch { spec = null; }
  const ui = artifacts.find((a) => /^app\/[^/]+\/package\.json$/.test(a.filePath));
  let ui5 = null;
  let design = null;
  try {
    const j = ui ? JSON.parse(ui.content) : null;
    ui5 = j?.fiorix?.ui5 || null;
    design = j?.fiorix?.design || null;
  } catch { ui5 = null; }
  return {
    specification: spec,
    design: design || (project.applicationDesign?.current ? { version: project.applicationDesign.current.version, contentHash: project.applicationDesign.current.contentHash } : null),
    ui: ui ? { appSlug: ui.filePath.split('/')[1], ...(ui5 || {}) } : null
  };
}

/**
 * The CAP backend and the SAPUI5 app of a release must come from the same
 * approved specification; otherwise preview/export would mix generations.
 */
export function assertConsistentGeneration(project) {
  const artifacts = Object.values(project.artifactRegistry?.artifacts || {}).filter((a) => a && a.status !== 'RETIRED');
  const pkg = artifacts.find((a) => a.filePath === 'package.json');
  let capSpec = null;
  try { capSpec = pkg ? JSON.parse(pkg.content).fiorix?.sourceSpec || null : null; } catch { capSpec = null; }
  const uiSpec = project.fioriConfig?.sourceSpec || null;
  if (capSpec && uiSpec && capSpec.contentHash !== uiSpec.contentHash) {
    const e = new Error(`The CAP backend was generated from specification v${capSpec.version} but the SAPUI5 app from v${uiSpec.version}. Regenerate the application so both come from the same approved specification.`);
    e.code = 'INCONSISTENT_GENERATION';
    e.details = { capSpecification: capSpec, uiSpecification: uiSpec };
    throw e;
  }

  const schemaArt = artifacts.find((a) => a.filePath === 'db/schema.cds');
  const serviceArt = artifacts.find((a) => a.filePath === 'srv/service.cds');
  if (schemaArt && serviceArt) {
    const schemaHash = schemaArt.checksum || (typeof schemaArt.content === 'string' ? sha256(Buffer.from(schemaArt.content, 'utf8')) : null);
    const svcSchemaHash = serviceArt.upstreamHashes?.cdsSchemaHash || null;
    const schemaDomVer = schemaArt.upstreamHashes?.domainModelSpecVersion || null;
    const svcDomVer = serviceArt.upstreamHashes?.domainModelSpecVersion || null;
    if ((svcSchemaHash && schemaHash && svcSchemaHash !== schemaHash) || (svcDomVer && schemaDomVer && svcDomVer !== schemaDomVer)) {
      const e = new Error(
        `The CAP service definition (srv/service.cds${svcDomVer ? `, domain model v${svcDomVer}` : ''}) is out of sync with db/schema.cds${schemaDomVer ? ` (domain model v${schemaDomVer})` : ''}. Regenerate the CAP backend (Build App) before previewing or exporting.`
      );
      e.code = 'INCONSISTENT_GENERATION';
      e.details = {
        schemaDomainModelSpecVersion: schemaDomVer,
        serviceDomainModelSpecVersion: svcDomVer,
        schemaHash,
        serviceCdsSchemaHash: svcSchemaHash
      };
      throw e;
    }
  }
  return { capSpec, uiSpec };
}

export class ApplicationReleaseService {
  constructor({ projectStore }) {
    this.projectStore = projectStore;
  }

  /** Current (unsaved) view of the registry: inventory + fingerprint. */
  snapshot(project) {
    const artifacts = sourceArtifacts(project);
    const inventory = computeInventory(artifacts);
    return { artifacts, inventory, sourceFingerprint: fingerprintOf(inventory), refs: sourceRefs(project, artifacts) };
  }

  listReleases(project) {
    return Array.isArray(project.applicationReleases?.releases) ? project.applicationReleases.releases : [];
  }

  /**
   * Returns the release matching the current registry state, recording a new
   * one when the source changed since the last release.
   */
  async resolveRelease(projectId, user, { reason = 'RESOLVE' } = {}) {
    const project = await this.projectStore.getProject(projectId, user);
    if (!project) throw Object.assign(new Error(`Project "${projectId}" was not found.`), { code: 'NOT_FOUND' });
    const snap = this.snapshot(project);
    if (!snap.inventory.length) throw Object.assign(new Error('No generated application source exists for this project.'), { code: 'NO_ARTIFACTS' });
    const releases = this.listReleases(project);
    const last = releases[releases.length - 1];
    if (last && last.sourceFingerprint === snap.sourceFingerprint) return { release: last, created: false, project, artifacts: snap.artifacts };
    const sequence = (last?.sequence || 0) + 1;
    const changes = compareInventories(last?.inventory || [], snap.inventory);
    const release = {
      generationId: `GEN-${String(sequence).padStart(3, '0')}-${snap.sourceFingerprint.slice(0, 10)}`,
      sequence,
      createdAt: new Date().toISOString(),
      createdBy: user?.id || 'system',
      reason,
      projectId: project.projectId,
      tenantId: project.tenantId || null,
      specification: snap.refs.specification,
      design: snap.refs.design,
      ui: snap.refs.ui,
      sourceFingerprint: snap.sourceFingerprint,
      fileCount: snap.inventory.length,
      inventory: snap.inventory.map(({ path: p, sha256: h, sizeBytes, origin, artifactType }) => ({ path: p, sha256: h, sizeBytes, origin, artifactType })),
      previousGenerationId: last?.generationId || null,
      changes,
      customerModifiedFiles: snap.inventory.filter((f) => f.origin === 'CUSTOMER_MODIFIED').map((f) => f.path)
    };
    const keep = [...releases, release].slice(-50);
    await this.projectStore.updateProject(projectId, { applicationReleases: { releases: keep }, isEngineOperation: true }, user);
    return { release, created: true, project, artifacts: snap.artifacts };
  }

  /** Content of fiorix-generation.json for a release (no secrets, no absolute paths). */
  generationManifest(project, release) {
    return {
      manifestVersion: '1.0',
      generator: 'FioriX',
      generationId: release.generationId,
      generatedAt: release.createdAt,
      project: { projectId: project.projectId, projectName: project.projectName || null, transactionCode: project.sourceTransactionCode || null },
      specification: release.specification,
      design: release.design,
      ui: release.ui,
      sourceFingerprint: release.sourceFingerprint,
      fingerprintAlgorithm: 'sha256 over sorted "<path>\\n<sha256>" lines joined by "\\n"',
      files: release.inventory.map(({ path: p, sha256: h, sizeBytes, origin }) => ({ path: p, sha256: h, sizeBytes, origin }))
    };
  }

  /** Writes the release's files and generation manifest into dir (no node_modules, no database). */
  materialize(project, release, artifacts, dir) {
    const byPath = new Map(artifacts.map((a) => [a.filePath, a]));
    const root = path.resolve(dir);
    for (const f of release.inventory) {
      const art = byPath.get(f.path);
      if (!art) throw Object.assign(new Error(`Release ${release.generationId} references ${f.path}, which is no longer in the registry.`), { code: 'RELEASE_SOURCE_MISSING' });
      if (sha256(Buffer.from(art.content, 'utf8')) !== f.sha256) throw Object.assign(new Error(`${f.path} changed after release ${release.generationId} was recorded.`), { code: 'RELEASE_SOURCE_CHANGED' });
      const target = path.resolve(root, f.path);
      if (!target.startsWith(root + path.sep)) throw Object.assign(new Error(`Refusing to write outside the project: ${f.path}`), { code: 'PATH_TRAVERSAL' });
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, art.content, 'utf8');
    }
    fs.writeFileSync(path.join(root, GENERATION_MANIFEST), `${JSON.stringify(this.generationManifest(project, release), null, 2)}\n`);
    return root;
  }

  /** Before/after comparison of two releases of a project. */
  compare(project, fromId, toId) {
    const rel = this.listReleases(project);
    const a = rel.find((r) => r.generationId === fromId);
    const b = rel.find((r) => r.generationId === toId);
    if (!a || !b) throw Object.assign(new Error('Unknown generation id.'), { code: 'NOT_FOUND' });
    return {
      from: { generationId: a.generationId, specification: a.specification, sourceFingerprint: a.sourceFingerprint },
      to: { generationId: b.generationId, specification: b.specification, sourceFingerprint: b.sourceFingerprint },
      ...compareInventories(a.inventory, b.inventory)
    };
  }
}
