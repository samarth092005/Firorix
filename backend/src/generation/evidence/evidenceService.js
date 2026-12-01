/**
 * FioriX — Custom Evidence Service (Sprint 5)
 *
 * Accepts customer evidence files for a project, stores each original once
 * (write-once, hash-verified on read), keeps a per-project evidence register
 * with review status and an audit trail, validates requirement ↔ evidence
 * links and reports coverage of the 12 requirement capture areas.
 *
 * Project access always goes through the project store with the caller's
 * user context, so tenant isolation is enforced there; evidence IDs are only
 * resolved inside the register of the project named in the request, so one
 * project can never read another project's evidence.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { LocalFileSystemArtifactStorage } from '../../infrastructure/db/artifactStorage.js';
import {
  CAPTURE_AREAS,
  EVIDENCE_CATEGORIES,
  EVIDENCE_PROCESSING_STATUSES,
  EVIDENCE_REVIEW_STATUSES,
  EVIDENCE_REVIEW_TRANSITIONS,
  REASON_REQUIRED_STATUSES,
  classifyUpload,
  createEmptyEvidenceRegister,
  defaultCategoryForFamily,
  resolveEvidenceLimits,
  EVIDENCE_CONTRACT_VERSION
} from './evidenceContract.js';

function serviceError(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details) err.details = details;
  return err;
}

function actorOf(userContext) {
  return {
    actorId: userContext?.id || userContext?.userId || 'anonymous',
    actorName: userContext?.name || userContext?.username || userContext?.id || 'anonymous'
  };
}

const EVIDENCE_ID_PATTERN = /^EVD-[0-9A-Z-]{6,60}$/;

/**
 * Normalises requirement evidence references. Typed links
 * ({ evidenceId, location?, note? }) and bare "EVD-…" strings must point to a
 * non-withdrawn evidence item of the same project. Other strings are legacy
 * references (e.g. discovery evidence) and are kept unchanged.
 */
export function normalizeRequirementEvidenceLinks(refs, evidenceRegister, userContext = null) {
  if (refs === undefined || refs === null) return [];
  if (!Array.isArray(refs)) {
    throw serviceError('VALIDATION_ERROR', 'relatedEvidenceReferences must be an array.');
  }
  const items = new Map((evidenceRegister?.items || []).map((i) => [i.evidenceId, i]));
  const { actorId } = actorOf(userContext);
  const seen = new Set();
  const out = [];
  for (const ref of refs) {
    let link = null;
    if (typeof ref === 'string') {
      if (!EVIDENCE_ID_PATTERN.test(ref)) {
        out.push(ref); // legacy, non-evidence reference
        continue;
      }
      link = { evidenceId: ref };
    } else if (ref && typeof ref === 'object' && typeof ref.evidenceId === 'string') {
      link = ref;
    } else {
      throw serviceError('VALIDATION_ERROR', 'Each evidence link must be an evidence ID or an object with an evidenceId.');
    }
    const item = items.get(link.evidenceId);
    if (!item) {
      throw serviceError('VALIDATION_ERROR', `Evidence "${link.evidenceId}" does not exist in this project.`);
    }
    if (item.reviewStatus === EVIDENCE_REVIEW_STATUSES.WITHDRAWN) {
      throw serviceError('VALIDATION_ERROR', `Evidence "${link.evidenceId}" has been withdrawn and cannot be linked.`);
    }
    if (seen.has(link.evidenceId)) continue;
    seen.add(link.evidenceId);
    out.push({
      evidenceId: link.evidenceId,
      location: link.location ? String(link.location).slice(0, 200) : null,
      note: link.note ? String(link.note).slice(0, 500) : null,
      linkedBy: link.linkedBy || actorId,
      linkedAt: link.linkedAt || new Date().toISOString()
    });
  }
  return out;
}

function linkedEvidenceIds(requirement) {
  return (requirement.relatedEvidenceReferences || [])
    .map((r) => (typeof r === 'string' ? r : r?.evidenceId))
    .filter((id) => typeof id === 'string' && EVIDENCE_ID_PATTERN.test(id));
}

export class EvidenceService {
  constructor(options = {}) {
    this.projectStore = options.projectStore || defaultGenerationProjectStore;
    this.storage = options.storage || new LocalFileSystemArtifactStorage(options.storageOptions || {});
    this.limits = options.limits || resolveEvidenceLimits();
    this._locks = new Map();
  }

  async _withLock(projectId, fn) {
    const previous = this._locks.get(projectId) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    const chained = previous.then(() => current);
    this._locks.set(projectId, chained);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this._locks.get(projectId) === chained) this._locks.delete(projectId);
    }
  }

  async _getProject(projectId, userContext) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      throw serviceError('NOT_FOUND', `Project "${projectId}" was not found.`);
    }
    return project;
  }

  _register(project) {
    const reg = project.evidenceRegister;
    if (reg && Array.isArray(reg.items)) return reg;
    return createEmptyEvidenceRegister();
  }

  _blobPath(project, evidenceId, extension) {
    const tenantId = project.tenantId || 'DEFAULT-TENANT';
    const projectDir = this.storage._getProjectDir(tenantId, project.projectId);
    return path.join(projectDir, 'evidence', evidenceId, `original${extension}`);
  }

  _decorate(item, project) {
    const requirements = project.requirementsSpec?.items || [];
    const linkedRequirementIds = requirements
      .filter((r) => !r.isSuperseded && linkedEvidenceIds(r).includes(item.evidenceId))
      .map((r) => r.requirementId);
    const { storageKey, ...publicItem } = item;
    return { ...publicItem, linkedRequirementIds };
  }

  _summary(items) {
    const byReviewStatus = {};
    const byCategory = {};
    let totalBytes = 0;
    for (const i of items) {
      byReviewStatus[i.reviewStatus] = (byReviewStatus[i.reviewStatus] || 0) + 1;
      byCategory[i.category] = (byCategory[i.category] || 0) + 1;
      if (i.reviewStatus !== EVIDENCE_REVIEW_STATUSES.WITHDRAWN) totalBytes += i.sizeBytes || 0;
    }
    return { total: items.length, totalBytes, byReviewStatus, byCategory };
  }

  async listEvidence(projectId, userContext = null) {
    const project = await this._getProject(projectId, userContext);
    const register = this._register(project);
    return {
      success: true,
      projectId,
      contractVersion: EVIDENCE_CONTRACT_VERSION,
      revision: register.revision,
      limits: this.limits,
      summary: this._summary(register.items),
      items: register.items.map((i) => this._decorate(i, project))
    };
  }

  async getEvidence(projectId, evidenceId, userContext = null) {
    const project = await this._getProject(projectId, userContext);
    const item = this._register(project).items.find((i) => i.evidenceId === evidenceId);
    if (!item) {
      throw serviceError('NOT_FOUND', `Evidence "${evidenceId}" was not found in project "${projectId}".`);
    }
    return this._decorate(item, project);
  }

  /**
   * Reads an original file and verifies it against the SHA-256 recorded at
   * upload time.
   */
  async readEvidenceContent(projectId, evidenceId, userContext = null) {
    const project = await this._getProject(projectId, userContext);
    const item = this._register(project).items.find((i) => i.evidenceId === evidenceId);
    if (!item) {
      throw serviceError('NOT_FOUND', `Evidence "${evidenceId}" was not found in project "${projectId}".`);
    }
    const blobPath = this._blobPath(project, item.evidenceId, item.extension);
    if (!fs.existsSync(blobPath)) {
      throw serviceError('EVIDENCE_CONTENT_MISSING', `The stored original for evidence "${evidenceId}" is missing.`);
    }
    const buffer = fs.readFileSync(blobPath);
    const hash = crypto.createHash('sha256').update(buffer).digest('hex');
    if (hash !== item.sha256) {
      throw serviceError('EVIDENCE_INTEGRITY_ERROR', `The stored original for evidence "${evidenceId}" does not match its recorded checksum.`);
    }
    return { buffer, item: this._decorate(item, project) };
  }

  async uploadEvidence(projectId, upload = {}, userContext = null) {
    const { buffer, filename, category, description } = upload;
    return this._withLock(projectId, async () => {
      const project = await this._getProject(projectId, userContext);
      if (project.lifecycleStatus === 'ARCHIVED') {
        throw serviceError('PROJECT_ARCHIVED', `Project "${projectId}" is archived and read-only.`);
      }

      const classified = classifyUpload({ buffer, filename, limits: this.limits });
      const register = this._register(project);
      const active = register.items.filter((i) => i.reviewStatus !== EVIDENCE_REVIEW_STATUSES.WITHDRAWN);

      if (active.length >= this.limits.maxFilesPerProject) {
        throw serviceError('EVIDENCE_LIMIT_REACHED', `The project already holds ${active.length} evidence files (limit ${this.limits.maxFilesPerProject}).`);
      }
      const activeBytes = active.reduce((sum, i) => sum + (i.sizeBytes || 0), 0);
      if (activeBytes + classified.sizeBytes > this.limits.maxTotalBytesPerProject) {
        throw serviceError('EVIDENCE_LIMIT_REACHED', `Uploading this file would exceed the project evidence limit of ${this.limits.maxTotalBytesPerProject} bytes.`);
      }
      const duplicate = active.find((i) => i.sha256 === classified.sha256);
      if (duplicate) {
        throw serviceError('DUPLICATE_EVIDENCE', `This file was already uploaded as evidence "${duplicate.evidenceId}" (${duplicate.originalFilename}).`, { existingEvidenceId: duplicate.evidenceId });
      }

      let resolvedCategory = defaultCategoryForFamily(classified.family);
      let categorySource = 'INFERRED_FROM_FILE_TYPE';
      if (category !== undefined && category !== null && category !== '') {
        if (!EVIDENCE_CATEGORIES[category]) {
          throw serviceError('VALIDATION_ERROR', `Unknown evidence category "${category}". Allowed: ${Object.keys(EVIDENCE_CATEGORIES).join(', ')}.`);
        }
        resolvedCategory = category;
        categorySource = 'CUSTOMER_SELECTED';
      }

      const now = new Date().toISOString();
      const { actorId, actorName } = actorOf(userContext);
      const evidenceId = `EVD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const blobPath = this._blobPath(project, evidenceId, classified.extension);

      fs.mkdirSync(path.dirname(blobPath), { recursive: true });
      // Write-once: 'wx' fails if the path exists, so an original can never be overwritten.
      fs.writeFileSync(blobPath, buffer, { flag: 'wx' });

      const item = {
        evidenceId,
        projectId: project.projectId,
        tenantId: project.tenantId || null,
        transactionCode: project.sourceTransactionCode || project.sourceAssessment?.transactionCode || null,
        category: resolvedCategory,
        categorySource,
        description: description ? String(description).slice(0, 2000) : '',
        originalFilename: classified.safeFilename,
        extension: classified.extension,
        detectedType: classified.detectedType,
        mimeType: classified.mimeType,
        family: classified.family,
        sizeBytes: classified.sizeBytes,
        sha256: classified.sha256,
        contentNotes: classified.notes,
        storageKey: path.relative(this.storage.storageRoot, blobPath),
        evidenceClassification: 'CUSTOMER_PROVIDED',
        processingStatus: EVIDENCE_PROCESSING_STATUSES.NOT_PROCESSED,
        reviewStatus: EVIDENCE_REVIEW_STATUSES.UNREVIEWED,
        uploadedBy: actorId,
        uploadedByName: actorName,
        uploadedAt: now,
        updatedAt: now,
        history: [
          { action: 'UPLOADED', actorId, actorName, at: now, details: { sha256: classified.sha256, sizeBytes: classified.sizeBytes } }
        ]
      };

      const nextRegister = {
        ...register,
        contractVersion: EVIDENCE_CONTRACT_VERSION,
        revision: (register.revision || 1) + 1,
        items: [...register.items, item],
        updatedAt: now
      };
      try {
        await this.projectStore.updateProject(projectId, { evidenceRegister: nextRegister }, userContext);
      } catch (err) {
        fs.rmSync(path.dirname(blobPath), { recursive: true, force: true });
        throw err;
      }
      return this._decorate(item, project);
    });
  }

  /**
   * Updates descriptive metadata and/or the review status. The original file
   * and its checksum are immutable.
   */
  async updateEvidence(projectId, evidenceId, patch = {}, userContext = null) {
    const forbidden = ['sha256', 'sizeBytes', 'originalFilename', 'storageKey', 'detectedType', 'mimeType', 'uploadedBy', 'uploadedAt', 'history', 'evidenceId', 'projectId', 'tenantId'];
    const attempted = forbidden.filter((f) => patch[f] !== undefined);
    if (attempted.length > 0) {
      throw serviceError('VALIDATION_ERROR', `Field(s) ${attempted.join(', ')} are immutable for an evidence item.`);
    }

    return this._withLock(projectId, async () => {
      const project = await this._getProject(projectId, userContext);
      const register = this._register(project);
      const index = register.items.findIndex((i) => i.evidenceId === evidenceId);
      if (index < 0) {
        throw serviceError('NOT_FOUND', `Evidence "${evidenceId}" was not found in project "${projectId}".`);
      }
      const current = register.items[index];
      if (current.reviewStatus === EVIDENCE_REVIEW_STATUSES.WITHDRAWN) {
        throw serviceError('EVIDENCE_WITHDRAWN', `Evidence "${evidenceId}" has been withdrawn and is read-only.`);
      }

      const now = new Date().toISOString();
      const { actorId, actorName } = actorOf(userContext);
      const next = { ...current, history: [...(current.history || [])] };
      let changed = false;

      if (patch.category !== undefined && patch.category !== current.category) {
        if (!EVIDENCE_CATEGORIES[patch.category]) {
          throw serviceError('VALIDATION_ERROR', `Unknown evidence category "${patch.category}".`);
        }
        next.history.push({ action: 'CATEGORY_CHANGED', actorId, actorName, at: now, details: { from: current.category, to: patch.category } });
        next.category = patch.category;
        next.categorySource = 'CUSTOMER_SELECTED';
        changed = true;
      }
      if (patch.description !== undefined && String(patch.description) !== current.description) {
        next.description = String(patch.description).slice(0, 2000);
        next.history.push({ action: 'DESCRIPTION_CHANGED', actorId, actorName, at: now });
        changed = true;
      }
      if (patch.reviewStatus !== undefined && patch.reviewStatus !== current.reviewStatus) {
        const target = patch.reviewStatus;
        if (!EVIDENCE_REVIEW_STATUSES[target]) {
          throw serviceError('VALIDATION_ERROR', `Unknown review status "${target}".`);
        }
        const allowed = EVIDENCE_REVIEW_TRANSITIONS[current.reviewStatus] || [];
        if (!allowed.includes(target)) {
          throw serviceError('INVALID_STATE_TRANSITION', `Evidence review status cannot change from ${current.reviewStatus} to ${target}. Allowed: ${allowed.join(', ') || 'none'}.`);
        }
        const reason = patch.reason ? String(patch.reason).trim() : '';
        if (REASON_REQUIRED_STATUSES.includes(target) && reason.length < 5) {
          throw serviceError('VALIDATION_ERROR', `A reason (at least 5 characters) is required to set ${target}.`);
        }
        next.history.push({ action: 'REVIEW_STATUS_CHANGED', actorId, actorName, at: now, details: { from: current.reviewStatus, to: target, reason: reason || null } });
        next.reviewStatus = target;
        next.reviewedBy = actorId;
        next.reviewedByName = actorName;
        next.reviewedAt = now;
        next.reviewReason = reason || null;
        changed = true;
      }

      if (!changed) return this._decorate(current, project);

      next.updatedAt = now;
      const items = [...register.items];
      items[index] = next;
      const nextRegister = { ...register, revision: (register.revision || 1) + 1, items, updatedAt: now };
      await this.projectStore.updateProject(projectId, { evidenceRegister: nextRegister }, userContext);
      return this._decorate(next, project);
    });
  }

  /**
   * Coverage of the 12 capture areas by requirements and evidence, plus
   * open review items for the workspace.
   */
  async getWorkspaceCoverage(projectId, userContext = null) {
    const project = await this._getProject(projectId, userContext);
    const register = this._register(project);
    const requirements = (project.requirementsSpec?.items || []).filter((r) => !r.isSuperseded && r.status !== 'REJECTED');
    const usableEvidence = register.items.filter((i) => ![EVIDENCE_REVIEW_STATUSES.WITHDRAWN, EVIDENCE_REVIEW_STATUSES.REJECTED].includes(i.reviewStatus));
    const evidenceById = new Map(register.items.map((i) => [i.evidenceId, i]));

    const areas = CAPTURE_AREAS.map((area) => {
      const reqs = requirements.filter((r) => area.requirementCategories.includes(r.category));
      const confirmed = reqs.filter((r) => r.status === 'CONFIRMED' || r.status === 'APPROVED');
      const evidence = usableEvidence.filter((e) => area.evidenceCategories.includes(e.category));
      let state = 'MISSING';
      if (confirmed.length > 0) state = 'CONFIRMED';
      else if (reqs.length > 0) state = 'CAPTURED_UNCONFIRMED';
      else if (evidence.length > 0) state = 'EVIDENCE_ONLY';
      return {
        areaId: area.id,
        label: area.label,
        state,
        requirementCount: reqs.length,
        confirmedRequirementCount: confirmed.length,
        evidenceCount: evidence.length
      };
    });

    const linkedIds = new Set(requirements.flatMap(linkedEvidenceIds));
    const reviewItems = [];
    for (const r of requirements) {
      for (const id of linkedEvidenceIds(r)) {
        const ev = evidenceById.get(id);
        if (ev && [EVIDENCE_REVIEW_STATUSES.REJECTED, EVIDENCE_REVIEW_STATUSES.WITHDRAWN, EVIDENCE_REVIEW_STATUSES.NEEDS_CLARIFICATION].includes(ev.reviewStatus)) {
          reviewItems.push({ type: 'REQUIREMENT_LINKED_TO_UNUSABLE_EVIDENCE', requirementId: r.requirementId, evidenceId: id, evidenceStatus: ev.reviewStatus });
        }
      }
    }
    for (const e of usableEvidence) {
      if (!linkedIds.has(e.evidenceId)) {
        reviewItems.push({ type: 'EVIDENCE_NOT_LINKED', evidenceId: e.evidenceId, originalFilename: e.originalFilename });
      }
      if (e.reviewStatus === EVIDENCE_REVIEW_STATUSES.UNREVIEWED || e.reviewStatus === EVIDENCE_REVIEW_STATUSES.NEEDS_CLARIFICATION) {
        reviewItems.push({ type: 'EVIDENCE_AWAITING_REVIEW', evidenceId: e.evidenceId, reviewStatus: e.reviewStatus });
      }
    }
    const unsupportedRequirements = requirements
      .filter((r) => linkedEvidenceIds(r).length === 0 && r.evidenceClassification !== 'VERIFIED')
      .map((r) => ({ requirementId: r.requirementId, title: r.title, evidenceClassification: r.evidenceClassification }));

    const missingAreas = areas.filter((a) => a.state === 'MISSING').map((a) => a.areaId);
    return {
      success: true,
      projectId,
      transactionCode: project.sourceTransactionCode || null,
      areas,
      missingAreas,
      completeAreaCount: areas.filter((a) => a.state === 'CONFIRMED').length,
      totalAreaCount: areas.length,
      requirementsWithoutEvidence: unsupportedRequirements,
      reviewItems,
      evidenceSummary: this._summary(register.items)
    };
  }
}

export const defaultEvidenceService = new EvidenceService();
