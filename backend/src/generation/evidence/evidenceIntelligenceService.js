/**
 * FioriX — Evidence Intelligence Service (Sprint 6)
 *
 * Processes stored evidence into structured findings:
 *   1. native extraction inside FioriX (DOCX, XLSX, CSV, TXT, searchable PDF)
 *   2. OCR only where text is image-only and a permitted OCR provider exists
 *   3. vision for screenshots only with a permitted provider (consent-gated
 *      when external)
 * and offers review, conflict detection, a multi-screen map and correlation
 * of findings with requirements. Originals are never modified.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extractInternally } from './extraction/extractors.js';
import { runLocalScreenshotOcr } from './localOcrExtractor.js';
import { deriveFindings, findingsFromVision, findingsFromScreenshotOcr, FINDING_REVIEW_STATUSES, FINDING_TYPES } from './extraction/findingRules.js';
import {
  describeProviders,
  evaluateProviderPermission,
  getConfiguredOcrProvider,
  getConfiguredVisionProvider,
  PROVIDER_LOCALITY
} from './providers.js';
import { EVIDENCE_REVIEW_STATUSES } from './evidenceContract.js';
import { defaultSecurityAuditLogger, SECURITY_ACTIONS } from '../../infrastructure/security/securityAuditLogger.js';
import { synthesizeAsIsRequirements } from '../requirements/ruleSpecEngine.js';
import { buildEvidenceModelFromRegister } from '../datamodel/dataModelService.js';
import {
  buildContextFingerprint,
  evaluateContextMatch,
  FIXED_FUNCTIONAL_CHECKLIST,
} from './contextFingerprint.js';

export const CONSENT_POLICY_VERSION = '2026-12-01';

/**
 * Phase 4: Validates whether a Vision-extracted screenshot is an SAP screen
 * belonging to the project's T-code and meets quality thresholds.
 */
export function validateScreenshotMatch(screen, project) {
  if (!screen || typeof screen !== 'object') {
    return { verdict: 'WARNING', score: 50, reasons: ['No structured screen metadata returned.'] };
  }
  const reasons = [];
  let score = 100;
  const isOther = screen.screenType === 'OTHER';
  const hasSapChrome = Boolean(screen.hasSapTitleBar || screen.hasOkCodeField || screen.hasStatusBar);
  if (isOther && !hasSapChrome) {
    return {
      verdict: 'REJECTED',
      score: 10,
      reasons: ['Image does not appear to be an SAP GUI or SAP Fiori screen (missing title bar, OK-code field, and status bar).'],
      checks: { isSapScreen: false, tcodeMatch: false, qualityOk: false }
    };
  }
  const projectTcode = String(project?.sourceTransactionCode || project?.sourceTcode || project?.tcode || '').trim().toUpperCase();
  const screenTcode = String(screen.transactionCode || '').trim().toUpperCase();
  let tcodeMatch = true;
  if (projectTcode && screenTcode && projectTcode !== screenTcode) {
    tcodeMatch = false;
    score -= 60;
    reasons.push(`Screenshot status bar shows T-code "${screenTcode}" instead of "${projectTcode}". Upload a screenshot belonging to ${projectTcode}.`);
  }
  const quality = String(screen.imageQuality || 'GOOD').toUpperCase();
  const qualityOk = quality === 'GOOD';
  if (!qualityOk) {
    score -= 20;
    reasons.push(`Screenshot image quality flagged as ${quality} (cropped, blurry, or low resolution).`);
  }
  if (screen.handwrittenNotes === true) {
    score -= 5;
    reasons.push('Handwritten notes or pen markups detected and ignored during extraction.');
  }
  const verdict = score < 50 ? 'REJECTED' : reasons.length > 0 ? 'WARNING' : 'ACCEPTED';
  return {
    verdict,
    score: Math.max(0, score),
    reasons,
    checks: { isSapScreen: !isOther || hasSapChrome, tcodeMatch, qualityOk }
  };
}

export const PROCESSING_STATUSES = Object.freeze({
  NOT_PROCESSED: 'NOT_PROCESSED',
  EXTRACTED: 'EXTRACTED',
  PARTIAL: 'PARTIAL',
  AWAITING_VISION: 'AWAITING_VISION',
  NEEDS_OCR: 'NEEDS_OCR',
  NO_TEXT: 'NO_TEXT',
  UNSUPPORTED: 'UNSUPPORTED',
  FAILED: 'FAILED'
});

const CONSENT_SCOPES = ['VISION', 'OCR'];

function err(code, message, details) {
  const e = new Error(message);
  e.code = code;
  if (details) e.details = details;
  return e;
}

function actor(user) {
  return { actorId: user?.id || user?.userId || 'anonymous', actorName: user?.name || user?.username || user?.id || 'anonymous' };
}

const tokens = (s) =>
  new Set(
    String(s || '')
      .toLowerCase()
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2 && !['the', 'and', 'for', 'with', 'must', 'not', 'are', 'invoice', 'invoices'].includes(t))
  );

function findingKeyText(f) {
  const v = f.value || {};
  return [v.name, v.label, v.statement, v.code, v.role, v.screen, v.toStatus, f.text].filter(Boolean).join(' ');
}

export class EvidenceIntelligenceService {
  constructor({ evidenceService, env = process.env, auditLogger = defaultSecurityAuditLogger } = {}) {
    if (!evidenceService) throw new Error('EvidenceIntelligenceService requires an evidenceService.');
    this.evidence = evidenceService;
    this.env = env;
    this.auditLogger = auditLogger;
  }

  providerStatus() {
    return describeProviders(this.env);
  }

  // ---------------------------------------------------------------- consent

  _requireAuthenticatedUser(user) {
    const actorId = user?.id || user?.userId;
    if (!actorId || actorId === 'anonymous') {
      throw err('FORBIDDEN', 'An authenticated user is required to access or modify AI processing consent.');
    }
    return actorId;
  }

  async getConsent(projectId, user) {
    this._requireAuthenticatedUser(user);
    const project = await this.evidence._getProject(projectId, user);
    const stored = this.evidence._register(project).processingConsent;
    return stored
      ? { availableScopes: CONSENT_SCOPES, policyVersion: CONSENT_POLICY_VERSION, projectId: project.projectId, tenantId: project.tenantId || null, ...stored }
      : {
          status: 'NOT_GRANTED',
          projectId: project.projectId,
          tenantId: project.tenantId || null,
          providers: [],
          scopes: [],
          availableScopes: CONSENT_SCOPES,
          policyVersion: CONSENT_POLICY_VERSION,
          history: []
        };
  }

  /**
   * Records or revokes customer consent for external processing. Consent is
   * per tenant, per project, per provider, and per explicit scope, and always
   * carries who, when, policy version and the statement the customer agreed to.
   */
  async setConsent(projectId, { decision, providers = [], scopes = [], statement = '', grantedOnBehalfOf = '', expiresAt = null, reason = '' } = {}, user) {
    const actorId = this._requireAuthenticatedUser(user);
    if (!['GRANT', 'REVOKE'].includes(decision)) throw err('VALIDATION_ERROR', 'decision must be GRANT or REVOKE.');
    if (decision === 'GRANT') {
      if (!Array.isArray(providers) || providers.length === 0) throw err('VALIDATION_ERROR', 'Name the provider(s) the consent covers.');
      if (String(statement).trim().length < 20) throw err('VALIDATION_ERROR', 'Record the consent statement the customer agreed to (at least 20 characters).');
      if (String(grantedOnBehalfOf).trim().length < 2) throw err('VALIDATION_ERROR', 'Record the customer organisation or person who gave consent.');
      if (!Array.isArray(scopes) || scopes.length === 0 || !scopes.every((s) => CONSENT_SCOPES.includes(s))) {
        throw err('VALIDATION_ERROR', `Select at least one explicit consent scope within ${CONSENT_SCOPES.join(', ')}.`);
      }
      if (expiresAt !== null && expiresAt !== undefined && expiresAt !== '') {
        const parsed = Date.parse(expiresAt);
        if (!Number.isFinite(parsed) || parsed <= Date.now()) {
          throw err('VALIDATION_ERROR', 'expiresAt must be a valid future ISO timestamp.');
        }
      }
    }
    return this.evidence._withLock(projectId, async () => {
      const project = await this.evidence._getProject(projectId, user);
      const register = this.evidence._register(project);
      const now = new Date().toISOString();
      const { actorName } = actor(user);
      const tenantId = project.tenantId || user?.tenantId || 'DEFAULT-TENANT-S21';
      const previous = register.processingConsent || { status: 'NOT_GRANTED', providers: [], scopes: [], history: [] };
      const normalizedProviders = decision === 'GRANT' ? [...new Set(providers.map((p) => String(p).trim()).filter(Boolean))] : [];
      const normalizedScopes = decision === 'GRANT' ? [...new Set(scopes.map(String))] : [];
      const next = decision === 'GRANT'
        ? {
            status: 'GRANTED',
            projectId: project.projectId,
            tenantId,
            policyVersion: CONSENT_POLICY_VERSION,
            providers: normalizedProviders,
            scopes: normalizedScopes,
            statement: String(statement).trim(),
            grantedOnBehalfOf: String(grantedOnBehalfOf).trim(),
            expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
            recordedBy: actorId,
            recordedByName: actorName,
            recordedAt: now,
            revokedBy: null,
            revokedByName: null,
            revokedAt: null,
            revokeReason: null
          }
        : {
            status: 'REVOKED',
            projectId: project.projectId,
            tenantId,
            policyVersion: CONSENT_POLICY_VERSION,
            providers: [],
            scopes: [],
            statement: null,
            grantedOnBehalfOf: null,
            expiresAt: null,
            recordedBy: actorId,
            recordedByName: actorName,
            recordedAt: now,
            revokedBy: actorId,
            revokedByName: actorName,
            revokedAt: now,
            revokeReason: reason ? String(reason).trim().slice(0, 300) : null
          };
      next.history = [
        ...(previous.history || []),
        {
          decision,
          providers: next.providers,
          scopes: next.scopes,
          policyVersion: CONSENT_POLICY_VERSION,
          by: actorId,
          byName: actorName,
          tenantId,
          at: now
        }
      ];
      await this.evidence.projectStore.updateProject(projectId, {
        evidenceRegister: { ...register, processingConsent: next, revision: (register.revision || 1) + 1, updatedAt: now }
      }, user);

      if (this.auditLogger && typeof this.auditLogger.logEvent === 'function') {
        await this.auditLogger.logEvent({
          actor: actorId,
          tenantId,
          action: decision === 'GRANT' ? SECURITY_ACTIONS.AI_CONSENT_GRANTED : SECURITY_ACTIONS.AI_CONSENT_REVOKED,
          resource: `project/${project.projectId}/evidence/consent`,
          outcome: 'SUCCESS',
          details: {
            projectId: project.projectId,
            decision,
            providers: next.providers,
            scopes: next.scopes,
            policyVersion: CONSENT_POLICY_VERSION,
            expiresAt: next.expiresAt
          }
        }).catch(() => {});
      }

      return { availableScopes: CONSENT_SCOPES, ...next };
    });
  }

  // ------------------------------------------------------------- processing

  _extractionPath(project, evidenceId) {
    const projectDir = this.evidence.storage._getProjectDir(project.tenantId || 'DEFAULT-TENANT', project.projectId);
    return path.join(projectDir, 'evidence', evidenceId, 'extraction.json');
  }

  async processEvidence(projectId, evidenceId, user) {
    // Read and verify the original outside the lock (read-only).
    const { buffer, item } = await this.evidence.readEvidenceContent(projectId, evidenceId, user);
    if (item.reviewStatus === EVIDENCE_REVIEW_STATUSES.WITHDRAWN) throw err('EVIDENCE_WITHDRAWN', `Evidence "${evidenceId}" has been withdrawn.`);
    const project = await this.evidence._getProject(projectId, user);
    const consent = this.evidence._register(project).processingConsent || null;

    const startedAt = new Date().toISOString();
    const runId = `RUN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const methods = [];
    const warnings = [];
    const providersUsed = [];
    const externalTransmissions = [];
    let findings = [];
    let blocks = [];
    let status;

    const native = extractInternally(buffer, item.detectedType);
    methods.push(native.method);
    blocks = native.blocks || [];
    if (native.warnings) warnings.push(...native.warnings);
    if (native.reason) warnings.push(native.reason);
    findings = deriveFindings({ evidenceId, method: native.method, blocks, baseConfidence: 0.9 });
    status = {
      EXTRACTED: PROCESSING_STATUSES.EXTRACTED,
      PARTIAL: PROCESSING_STATUSES.PARTIAL,
      NO_TEXT: PROCESSING_STATUSES.NO_TEXT,
      UNSUPPORTED: PROCESSING_STATUSES.UNSUPPORTED,
      FAILED: PROCESSING_STATUSES.FAILED,
      NEEDS_VISION: PROCESSING_STATUSES.AWAITING_VISION
    }[native.status] || PROCESSING_STATUSES.FAILED;

    const recordProvider = (provider, permission) => {
      providersUsed.push({ id: provider.id, locality: provider.locality, permission: permission.reason });
      if (provider.locality === PROVIDER_LOCALITY.EXTERNAL) {
        externalTransmissions.push({ provider: provider.id, at: new Date().toISOString(), bytes: buffer.length, consentRecordedAt: consent?.recordedAt || null });
      }
    };

    // OCR only for pages without decodable text, and only with a permitted provider.
    if (item.detectedType === 'PDF' && Array.isArray(native.pagesNeedingOcr) && native.pagesNeedingOcr.length) {
      const ocr = getConfiguredOcrProvider(this.env);
      const permission = evaluateProviderPermission(ocr, consent, this.env, 'OCR');
      if (permission.allowed) {
        try {
          recordProvider(ocr, permission);
          const pages = await ocr.recognize({ buffer, detectedType: 'PDF', pages: native.pagesNeedingOcr });
          methods.push(`OCR:${ocr.id}`);
          const ocrBlocks = pages.flatMap((p) => p.lines.map((text, i) => ({ kind: 'PARAGRAPH', text, location: { page: p.page, line: i + 1, ocr: true } })));
          blocks = blocks.concat(ocrBlocks);
          findings = findings.concat(deriveFindings({ evidenceId, method: `OCR:${ocr.id}`, blocks: ocrBlocks, baseConfidence: 0.7 })
            .map((f) => ({ ...f, uncertainty: [...f.uncertainty, 'Text recognised by OCR; characters may be misread.'] })));
          status = ocrBlocks.length ? (status === PROCESSING_STATUSES.NO_TEXT ? PROCESSING_STATUSES.EXTRACTED : status) : status;
          if (status === PROCESSING_STATUSES.PARTIAL && native.pagesNeedingOcr.length) status = PROCESSING_STATUSES.EXTRACTED;
        } catch (e) {
          warnings.push(`OCR failed: ${e.message}`);
          status = PROCESSING_STATUSES.NEEDS_OCR;
        }
      } else {
        warnings.push(`Pages ${native.pagesNeedingOcr.join(', ')} contain no extractable text (scanned images). Scanned PDF OCR not supported yet.`);
        status = blocks.length ? PROCESSING_STATUSES.PARTIAL : PROCESSING_STATUSES.NEEDS_OCR;
      }
    }

    // Screenshots: vision provider when permitted; otherwise optional local OCR text.
    if (native.status === 'NEEDS_VISION') {
      const vision = getConfiguredVisionProvider(this.env);
      const vPerm = evaluateProviderPermission(vision, consent, this.env, 'VISION');
      if (vPerm.allowed) {
        try {
          recordProvider(vision, vPerm);
          let screen;
          try {
            screen = await vision.analyzeImage({ buffer, mimeType: item.mimeType });
          } catch (firstErr) {
            // Single automatic retry after transient timeout/rate-limit
            await new Promise((r) => setTimeout(r, 600));
            screen = await vision.analyzeImage({ buffer, mimeType: item.mimeType });
          }
          const validation = validateScreenshotMatch(screen, project);
          if (validation.reasons?.length) {
            warnings.push(...validation.reasons);
          }
          const v = findingsFromVision({
            evidenceId,
            providerId: vision.id,
            screen,
            sourceFilename: item.originalFilename,
            provenance: vision.locality === PROVIDER_LOCALITY.MOCK ? 'MOCK_PROVIDER' : 'EXTERNAL_VISION_AI'
          });
          methods.push(`VISION:${vision.id}`);
          if (validation.verdict !== 'REJECTED') {
            findings = findings.concat(v.findings);
          }
          warnings.push(...v.warnings);
          status = validation.verdict === 'REJECTED'
            ? PROCESSING_STATUSES.FAILED
            : (v.findings.length ? PROCESSING_STATUSES.EXTRACTED : PROCESSING_STATUSES.FAILED);
        } catch (e) {
          warnings.push(`Vision failed: ${e.message}`);
          status = PROCESSING_STATUSES.FAILED;
        }
      } else {
        const ocr = getConfiguredOcrProvider(this.env);
        const oPerm = evaluateProviderPermission(ocr, consent, this.env, 'OCR');
        if (oPerm.allowed) {
          try {
            recordProvider(ocr, oPerm);
            const pages = await ocr.recognize({ buffer, detectedType: item.detectedType });
            methods.push(`OCR:${ocr.id}`);
            blocks = pages.flatMap((p) => p.lines.map((text, i) => ({ kind: 'PARAGRAPH', text, location: { line: i + 1, ocr: true } })));
            findings = findings.concat(findingsFromScreenshotOcr({ evidenceId, providerId: ocr.id, pages, sourceFilename: item.originalFilename }));
            warnings.push('Screenshot text was read by OCR; layout (fields, buttons) is not recognised without a vision provider.');
            status = PROCESSING_STATUSES.AWAITING_VISION;
          } catch (e) {
            warnings.push(`OCR failed — Retry (${e.message})`);
            status = PROCESSING_STATUSES.FAILED;
          }
        } else {
          // C3: Offline local tesseract.js OCR fallback for PNG/JPEG/WEBP
          try {
            const localFindings = await runLocalScreenshotOcr(buffer, {
              evidenceId,
              sourceFilename: item.originalFilename
            });
            methods.push('LOCAL_OCR');
            providersUsed.push({ id: 'tesseract-local', locality: 'LOCAL', permission: 'LOCAL_OFFLINE_OCR' });
            findings = findings.concat(localFindings);
            status = localFindings.length > 0 ? PROCESSING_STATUSES.EXTRACTED : PROCESSING_STATUSES.NO_TEXT;
            if (localFindings.length === 0) {
              warnings.push('Local OCR completed but found no readable SAP labels or actions.');
            }
          } catch (e) {
            warnings.push(`OCR failed — Retry (${e.message})`);
            status = PROCESSING_STATUSES.FAILED;
          }
        }
      }
    }

    // Preserve earlier review decisions for findings that are found again.
    return this.evidence._withLock(projectId, async () => {
      const fresh = await this.evidence._getProject(projectId, user);
      const register = this.evidence._register(fresh);
      const index = register.items.findIndex((i) => i.evidenceId === evidenceId);
      if (index < 0) throw err('NOT_FOUND', `Evidence "${evidenceId}" was not found in project "${projectId}".`);
      const current = register.items[index];
      const previousReviews = new Map((current.extraction?.findings || [])
        .filter((f) => f.reviewStatus !== FINDING_REVIEW_STATUSES.PROPOSED)
        .map((f) => [f.findingId, f]));
      const mergedFindings = findings.map((f) => {
        const prev = previousReviews.get(f.findingId);
        return prev
          ? {
              ...f,
              reviewStatus: prev.reviewStatus,
              correctedValue: prev.correctedValue,
              correctedBy: prev.correctedBy,
              correctedByName: prev.correctedByName,
              correctedAt: prev.correctedAt,
              correctionHistory: prev.correctionHistory,
              reviewedBy: prev.reviewedBy,
              reviewedAt: prev.reviewedAt,
              reviewReason: prev.reviewReason,
              promotedRequirementId: prev.promotedRequirementId,
              promotedBy: prev.promotedBy,
              promotedAt: prev.promotedAt
            }
          : f;
      });

      const completedAt = new Date().toISOString();
      const extraction = {
        runId,
        status,
        methods,
        providersUsed,
        startedAt,
        completedAt,
        blockCount: blocks.length,
        pageStatuses: native.pageStatuses || null,
        image: native.image || null,
        warnings,
        findings: mergedFindings
      };
      const extractionFile = this._extractionPath(fresh, evidenceId);
      fs.mkdirSync(path.dirname(extractionFile), { recursive: true });
      fs.writeFileSync(extractionFile, JSON.stringify({ evidenceId, runId, blocks }, null, 2));

      const { actorId, actorName } = actor(user);
      const history = [...(current.history || []), { action: 'PROCESSED', actorId, actorName, at: completedAt, details: { runId, status, methods, findingCount: mergedFindings.length } }];
      for (const t of externalTransmissions) {
        history.push({ action: 'EXTERNAL_PROCESSING', actorId, actorName, at: t.at, details: t });
      }
      const nextItem = { ...current, processingStatus: status, extraction, history, updatedAt: completedAt };
      const items = [...register.items];
      items[index] = nextItem;
      await this.evidence.projectStore.updateProject(projectId, {
        evidenceRegister: { ...register, items, revision: (register.revision || 1) + 1, updatedAt: completedAt }
      }, user);
      return this.evidence._decorate(nextItem, fresh);
    });
  }

  async processAll(projectId, user) {
    const project = await this.evidence._getProject(projectId, user);
    const items = this.evidence._register(project).items.filter((i) => ![EVIDENCE_REVIEW_STATUSES.WITHDRAWN, EVIDENCE_REVIEW_STATUSES.REJECTED].includes(i.reviewStatus));
    const results = [];
    for (let idx = 0; idx < items.length; idx++) {
      const i = items[idx];
      if (idx > 0) {
        await new Promise((r) => setTimeout(r, 250));
      }
      try {
        const r = await this.processEvidence(projectId, i.evidenceId, user);
        results.push({ evidenceId: i.evidenceId, processingStatus: r.processingStatus, findingCount: r.extraction.findings.length });
      } catch (e) {
        results.push({ evidenceId: i.evidenceId, processingStatus: 'FAILED', error: e.message });
      }
    }
    try {
      const updatedProject = await this.evidence._getProject(projectId, user);
      const allFindings = this.collectFindings(updatedProject);
      const entityFields = (updatedProject.dataModelSpec?.entities || []).flatMap((e) => e.fields || []);
      const existingItems = updatedProject.requirementsSpec?.items || [];
      const { newRequirements, openQuestions } = synthesizeAsIsRequirements(allFindings, entityFields, existingItems);
      const existingQuestions = updatedProject.requirementsSpec?.clarificationQuestions || [];
      const seenQIds = new Set(existingQuestions.map((q) => q.questionId || q.id));
      const mergedQuestions = [
        ...existingQuestions,
        ...openQuestions.filter((q) => !seenQIds.has(q.questionId || q.id))
      ];
      const nowIso = new Date().toISOString();
      const preservedSourceTypes = new Set(['SCREENSHOT', 'S21_ABAP', 'MANUAL_INPUT', 'HUMAN_EDITED']);
      const updatedExistingItems = newRequirements.length > 0
        ? existingItems.map((r) =>
            !r.isSuperseded &&
            r.status === 'DRAFT' &&
            !r.humanEdited &&
            !preservedSourceTypes.has(String(r.sourceType || '').toUpperCase())
              ? { ...r, isSuperseded: true, supersededReason: 'Superseded by screenshot-extracted requirements', supersededAt: nowIso }
              : r
          )
        : existingItems;
      const currentUiPrefs = updatedProject.requirementsSpec?.uiPreferences || {};
      const hasTabsOrWizard = allFindings.some((f) => f.type === 'TAB' || /step|wizard/i.test(String(f.value?.label || f.value?.title || '')));
      let nextUiPrefs =
        currentUiPrefs.floorplan === 'FREESTYLE_WIZARD' && !hasTabsOrWizard
          ? { ...currentUiPrefs, floorplan: 'LIST_REPORT_OBJECT_PAGE' }
          : currentUiPrefs;

      let rebuiltDataModelSpec = null;
      if (updatedProject.dataModelSpec?.seedSource === 'ARCHETYPE_STARTER') {
        const cleanTcode = String(updatedProject.sourceTransactionCode || updatedProject.tcode || 'CUSTOM')
          .replace(/[^A-Za-z0-9_]/g, '')
          .toUpperCase() || 'CUSTOM';
        const activeReqs = [...updatedExistingItems, ...newRequirements].filter(
          (r) => !r.isSuperseded && r.status !== 'REJECTED'
        );
        const rebuilt = buildEvidenceModelFromRegister(updatedProject.evidenceRegister, cleanTcode, activeReqs, []);
        if (rebuilt && Array.isArray(rebuilt.entities) && rebuilt.entities.length > 0) {
          rebuiltDataModelSpec = {
            specVersion: 1,
            rootEntity: rebuilt.entities[0].name,
            entities: rebuilt.entities,
            relationships: rebuilt.relationships || [],
            status: 'IN_PROGRESS'
          };
          const TECH_FIELDS = new Set(['CreatedBy', 'CreatedAt', 'LastChangedBy', 'LastChangedAt', 'LocalLastChangedAt']);
          const nonTechCols = (rebuilt.entities[0].fields || [])
            .filter(
              (f) =>
                f?.name &&
                !TECH_FIELDS.has(f.name) &&
                !/uuid$/i.test(f.name) &&
                f.type !== 'sysuuid_x16' &&
                f.semanticRole !== 'TECHNICAL_KEY'
            )
            .map((f) => f.name);
          const { columnsSeedSource: _dropColSeed, ...cleanUiPrefs } = nextUiPrefs;
          nextUiPrefs = {
            ...cleanUiPrefs,
            ...(nonTechCols.length > 0 ? { visibleColumns: nonTechCols } : {})
          };
        }
      }

      if (newRequirements.length > 0 || openQuestions.length > 0 || rebuiltDataModelSpec) {
        await this.evidence.projectStore.updateProject(projectId, {
          requirementsSpec: {
            ...(updatedProject.requirementsSpec || {}),
            items: [...updatedExistingItems, ...newRequirements],
            clarificationQuestions: mergedQuestions,
            uiPreferences: nextUiPrefs
          },
          ...(rebuiltDataModelSpec ? { dataModelSpec: rebuiltDataModelSpec } : {})
        }, user);
      }
    } catch {
      // Non-fatal: do not fail screenshot scan response if requirement synthesis fails
    }
    return { success: true, projectId, results };
  }

  // ----------------------------------------------------------------- review

  async reviewFinding(projectId, evidenceId, findingId, { decision, correctedValue, reason } = {}, user) {
    this._requireAuthenticatedUser(user);
    const map = { ACCEPT: FINDING_REVIEW_STATUSES.ACCEPTED, REJECT: FINDING_REVIEW_STATUSES.REJECTED, CORRECT: FINDING_REVIEW_STATUSES.CORRECTED, RESET: FINDING_REVIEW_STATUSES.PROPOSED };
    const target = map[decision];
    if (!target) throw err('VALIDATION_ERROR', 'decision must be ACCEPT, REJECT, CORRECT or RESET.');

    const FORBIDDEN_CORRECTION_KEYS = new Set([
      'findingId', 'evidenceId', 'tenantId', 'projectId', 'confidence', 'confidenceLevel',
      'provenance', 'method', 'location', 'rule', 'reviewStatus', 'reviewedBy', 'reviewedAt',
      'promotedRequirementId', 'promotedBy', 'promotedAt'
    ]);
    let sanitizedCorrection = null;
    if (target === FINDING_REVIEW_STATUSES.CORRECTED) {
      if (!correctedValue || typeof correctedValue !== 'object' || Array.isArray(correctedValue)) {
        throw err('VALIDATION_ERROR', 'CORRECT requires a correctedValue object.');
      }
      sanitizedCorrection = {};
      for (const [k, v] of Object.entries(correctedValue)) {
        if (!FORBIDDEN_CORRECTION_KEYS.has(k) && v !== undefined) {
          sanitizedCorrection[k] = v;
        }
      }
      if (Object.keys(sanitizedCorrection).length === 0) {
        throw err('VALIDATION_ERROR', 'CORRECT requires at least one editable finding field in correctedValue.');
      }
    }
    if (target === FINDING_REVIEW_STATUSES.REJECTED && String(reason || '').trim().length < 5) {
      throw err('VALIDATION_ERROR', 'A reason (at least 5 characters) is required to reject a finding.');
    }
    return this.evidence._withLock(projectId, async () => {
      const project = await this.evidence._getProject(projectId, user);
      const register = this.evidence._register(project);
      const index = register.items.findIndex((i) => i.evidenceId === evidenceId);
      if (index < 0) throw err('NOT_FOUND', `Evidence "${evidenceId}" was not found in project "${projectId}".`);
      const item = register.items[index];
      const fIdx = (item.extraction?.findings || []).findIndex((f) => f.findingId === findingId);
      if (fIdx < 0) throw err('NOT_FOUND', `Finding "${findingId}" was not found on evidence "${evidenceId}".`);
      const now = new Date().toISOString();
      const { actorId, actorName } = actor(user);
      const original = item.extraction.findings[fIdx];
      if (original.promotedRequirementId && (target === FINDING_REVIEW_STATUSES.REJECTED || target === FINDING_REVIEW_STATUSES.PROPOSED)) {
        throw err('INVALID_STATE_TRANSITION', `Finding "${findingId}" is already promoted to ${original.promotedRequirementId} and cannot be rejected or reset.`);
      }
      const correctionHistory = Array.isArray(original.correctionHistory) ? [...original.correctionHistory] : [];
      if (target === FINDING_REVIEW_STATUSES.CORRECTED) {
        correctionHistory.push({
          correctedBy: actorId,
          correctedByName: actorName,
          correctedAt: now,
          previousValue: original.correctedValue || original.value,
          correctedFields: Object.keys(sanitizedCorrection),
          reason: reason ? String(reason).slice(0, 500) : null
        });
      }
      const updated = {
        ...original,
        reviewStatus: target,
        correctedValue: target === FINDING_REVIEW_STATUSES.CORRECTED ? { ...original.value, ...sanitizedCorrection } : (target === FINDING_REVIEW_STATUSES.PROPOSED ? undefined : original.correctedValue),
        ...(target === FINDING_REVIEW_STATUSES.CORRECTED ? { correctedBy: actorId, correctedByName: actorName, correctedAt: now } : {}),
        ...(correctionHistory.length ? { correctionHistory } : {}),
        reviewedBy: actorId,
        reviewedByName: actorName,
        reviewedAt: now,
        reviewReason: reason ? String(reason).slice(0, 500) : null
      };
      const findings = [...item.extraction.findings];
      findings[fIdx] = updated;
      const nextItem = {
        ...item,
        extraction: { ...item.extraction, findings },
        history: [...(item.history || []), { action: 'FINDING_REVIEWED', actorId, actorName, at: now, details: { findingId, decision: target } }],
        updatedAt: now
      };
      const items = [...register.items];
      items[index] = nextItem;
      const updatePatch = {
        evidenceRegister: { ...register, items, revision: (register.revision || 1) + 1, updatedAt: now }
      };
      if (target === FINDING_REVIEW_STATUSES.REJECTED) {
        const v = original.correctedValue || original.value || {};
        const rejectedLabels = new Set(
          [v.name, v.label, ...(Array.isArray(v.columns) ? v.columns : [])]
            .filter(Boolean)
            .map((s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''))
        );
        const curCols = project.requirementsSpec?.uiPreferences?.visibleColumns;
        if (rejectedLabels.size > 0 && Array.isArray(curCols) && curCols.length > 0) {
          const filteredCols = curCols.filter(
            (c) => !rejectedLabels.has(String(c).toLowerCase().replace(/[^a-z0-9]/g, ''))
          );
          if (filteredCols.length !== curCols.length) {
            updatePatch.requirementsSpec = {
              ...(project.requirementsSpec || {}),
              uiPreferences: {
                ...(project.requirementsSpec?.uiPreferences || {}),
                visibleColumns: filteredCols
              }
            };
          }
        }
      }
      await this.evidence.projectStore.updateProject(projectId, updatePatch, user);
      return updated;
    });
  }

  // ---------------------------------------------------------- intelligence

  /** All usable findings of a project (rejected findings and evidence excluded unless includeRejected=true, cross-screen deduplicated). */
  collectFindings(project, { includeRejected = false } = {}) {
    const register = this.evidence._register(project);
    const raw = [];
    for (const item of register.items) {
      if ([EVIDENCE_REVIEW_STATUSES.WITHDRAWN, EVIDENCE_REVIEW_STATUSES.REJECTED].includes(item.reviewStatus)) continue;
      for (const f of item.extraction?.findings || []) {
        if (!includeRejected && f.reviewStatus === FINDING_REVIEW_STATUSES.REJECTED) continue;
        raw.push({ ...f, effectiveValue: f.correctedValue || f.value, evidenceFilename: item.originalFilename });
      }
    }
    const dedupTypes = new Set([FINDING_TYPES.SCREEN_FIELD, FINDING_TYPES.FIELD_DEFINITION, FINDING_TYPES.ACTION_CANDIDATE, FINDING_TYPES.STATUS_VALUE]);
    const byKey = new Map();
    const out = [];
    for (const f of raw) {
      if (!dedupTypes.has(f.type)) {
        out.push(f);
        continue;
      }
      const v = f.effectiveValue || {};
      const lbl = String(v.label || v.name || v.code || f.text || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!lbl) {
        out.push(f);
        continue;
      }
      const bucket = f.type === FINDING_TYPES.SCREEN_FIELD || f.type === FINDING_TYPES.FIELD_DEFINITION ? 'FIELD' : f.type;
      const k = `${bucket}:${lbl}`;
      const existing = byKey.get(k);
      if (!existing) {
        const idx = out.length;
        byKey.set(k, { idx, f });
        out.push(f);
      } else {
        const ev = existing.f.effectiveValue || {};
        const mergedVal = {
          ...ev,
          ...(v.mandatory ? { mandatory: true } : {}),
          ...(v.readonly ? { readonly: true } : {}),
          ...(v.f4Help ? { f4Help: true } : {}),
          ...(!ev.sampleValue && v.sampleValue ? { sampleValue: v.sampleValue } : {}),
          ...(!ev.options?.length && v.options?.length ? { options: v.options } : {})
        };
        const preferNew = (f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED') && existing.f.reviewStatus === 'PROPOSED';
        if (preferNew) {
          out[existing.idx] = { ...f, effectiveValue: { ...mergedVal, ...v } };
          byKey.set(k, { idx: existing.idx, f: out[existing.idx] });
        } else {
          out[existing.idx] = { ...existing.f, effectiveValue: mergedVal };
          byKey.set(k, { idx: existing.idx, f: out[existing.idx] });
        }
      }
    }
    return out;
  }

  detectConflicts(findings) {
    const conflicts = [];
    const byField = new Map();
    for (const f of findings.filter((x) => x.type === FINDING_TYPES.FIELD_DEFINITION)) {
      const v = f.effectiveValue;
      const key = `${(v.entity || '').toLowerCase()}.${String(v.name).toLowerCase()}`;
      if (!byField.has(key)) byField.set(key, []);
      byField.get(key).push(f);
    }
    for (const [key, list] of byField) {
      for (const attr of ['type', 'length', 'precision', 'scale', 'required']) {
        const values = new Map();
        for (const f of list) {
          const val = f.effectiveValue[attr];
          if (val === null || val === undefined) continue;
          const k = JSON.stringify(val);
          if (!values.has(k)) values.set(k, []);
          values.get(k).push({ findingId: f.findingId, evidenceId: f.evidenceId, value: val });
        }
        if (values.size > 1) {
          conflicts.push({ type: 'FIELD_ATTRIBUTE_CONFLICT', key, attribute: attr, variants: [...values.values()].flat(), resolution: 'CUSTOMER_REVIEW_REQUIRED' });
        }
      }
    }
    const statusCodes = new Set(findings.filter((f) => f.type === FINDING_TYPES.STATUS_VALUE).map((f) => f.effectiveValue.code));
    if (statusCodes.size > 0) {
      for (const f of findings.filter((x) => x.type === FINDING_TYPES.STATUS_TRANSITION_HINT)) {
        if (!statusCodes.has(f.effectiveValue.toStatus)) {
          conflicts.push({ type: 'UNKNOWN_STATUS_IN_TRANSITION', key: f.effectiveValue.toStatus, variants: [{ findingId: f.findingId, evidenceId: f.evidenceId, value: f.effectiveValue.toStatus }], resolution: 'CUSTOMER_REVIEW_REQUIRED' });
        }
      }
    }
    // Screen field labels that match a field definition label with different required flags cannot be
    // judged from a screenshot, so they are correlated (below), not reported as conflicts.
    return conflicts;
  }

  buildScreenMap(findings) {
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const screens = new Map();
    const ensure = (name) => {
      const k = norm(name);
      if (!k) return null;
      if (!screens.has(k)) screens.set(k, { screenKey: k, name, sources: [], fields: [], actions: [], tableColumns: [] });
      return screens.get(k);
    };
    for (const f of findings) {
      const v = f.effectiveValue;
      if (f.type === FINDING_TYPES.SCREEN) ensure(v.name)?.sources.push({ findingId: f.findingId, evidenceId: f.evidenceId, method: f.method });
      if (f.type === FINDING_TYPES.SCREEN_FIELD && v.screen) ensure(v.screen)?.fields.push({ label: v.label, findingId: f.findingId });
      if (f.type === FINDING_TYPES.ACTION_CANDIDATE && v.screen) ensure(v.screen)?.actions.push({ label: v.label, findingId: f.findingId });
      if (f.type === FINDING_TYPES.TABLE_COLUMNS && v.screen) ensure(v.screen)?.tableColumns.push(...v.columns);
    }
    const edges = findings
      .filter((f) => f.type === FINDING_TYPES.NAVIGATION_HINT)
      .map((f) => ({
        from: norm(f.effectiveValue.fromScreen),
        to: norm(f.effectiveValue.toScreen),
        trigger: f.effectiveValue.trigger,
        findingId: f.findingId,
        status: f.reviewStatus === FINDING_REVIEW_STATUSES.ACCEPTED || f.reviewStatus === FINDING_REVIEW_STATUSES.CORRECTED ? 'CONFIRMED' : 'HYPOTHESIS',
        targetKnown: screens.has(norm(f.effectiveValue.toScreen))
      }));
    const list = [...screens.values()].map((s) => ({
      ...s,
      corroboratedBy: new Set(s.sources.map((x) => x.evidenceId)).size,
      possibleDuplicate: s.sources.filter((x) => String(x.method).startsWith('VISION')).length > 1
    }));
    return { screens: list, edges };
  }

  correlate(findings, requirements) {
    const out = [];
    const active = requirements.filter((r) => !r.isSuperseded && r.status !== 'REJECTED');
    for (const f of findings) {
      if ([FINDING_TYPES.SAMPLE_RECORD_SET].includes(f.type)) continue;
      const ft = tokens(findingKeyText(f));
      if (ft.size === 0) continue;
      for (const r of active) {
        const linked = (r.relatedEvidenceReferences || []).some((ref) => (typeof ref === 'string' ? ref : ref?.evidenceId) === f.evidenceId);
        const rt = tokens(`${r.title} ${r.description}`);
        const shared = [...ft].filter((t) => rt.has(t));
        const score = shared.length / Math.max(2, Math.min(ft.size, 6));
        if (shared.length >= 2 || (shared.length === 1 && ft.size === 1)) {
          out.push({ findingId: f.findingId, evidenceId: f.evidenceId, requirementId: r.requirementId, score: Math.min(1, Math.round(score * 100) / 100), sharedTerms: shared, evidenceAlreadyLinked: linked, status: 'SUGGESTED' });
        }
      }
    }
    return out.sort((a, b) => b.score - a.score);
  }

  async getIntelligence(projectId, user) {
    const project = await this.evidence._getProject(projectId, user);
    const register = this.evidence._register(project);
    const findings = this.collectFindings(project, { includeRejected: true });
    const requirements = project.requirementsSpec?.items || [];
    const byType = {};
    const byConfidence = {};
    for (const f of findings) {
      byType[f.type] = (byType[f.type] || 0) + 1;
      byConfidence[f.confidenceLevel] = (byConfidence[f.confidenceLevel] || 0) + 1;
    }
    const fingerprint = buildContextFingerprint(project);
    const processingWithContext = register.items.map((i) => {
      const itemFindings = Array.isArray(i.extraction?.findings) ? i.extraction.findings : [];
      const screenMeta = i.extraction?.screen || i.extraction?.vision?.screen || null;
      return {
        evidenceId: i.evidenceId,
        originalFilename: i.originalFilename,
        detectedType: i.detectedType,
        mimeType: i.mimeType,
        image: i.extraction?.image || null,
        processingStatus: i.processingStatus,
        methods: i.extraction?.methods || [],
        warnings: i.extraction?.warnings || [],
        findingCount: itemFindings.length,
        contextMatch: evaluateContextMatch(itemFindings, screenMeta, fingerprint),
      };
    });
    return {
      success: true,
      projectId,
      providers: this.providerStatus(),
      consent: register.processingConsent || { status: 'NOT_GRANTED', providers: [] },
      contextFingerprint: fingerprint,
      functionalChecklist: FIXED_FUNCTIONAL_CHECKLIST,
      processing: processingWithContext,
      summary: { findings: findings.length, byType, byConfidence, awaitingReview: findings.filter((f) => f.reviewStatus === FINDING_REVIEW_STATUSES.PROPOSED).length },
      findings,
      conflicts: this.detectConflicts(findings),
      screenMap: this.buildScreenMap(findings),
      correlations: this.correlate(findings, requirements)
    };
  }

  /**
   * Proposes a requirement from a finding. The requirement is created as a
   * DRAFT linked to its source; confirmation stays with the customer.
   */
  async promoteFindingToRequirement(projectId, evidenceId, findingId, requirementsService, user, overrides = {}) {
    const actorId = this._requireAuthenticatedUser(user);
    const project = await this.evidence._getProject(projectId, user);
    const register = this.evidence._register(project);
    const item = register.items.find((i) => i.evidenceId === evidenceId);
    const f = item?.extraction?.findings?.find((x) => x.findingId === findingId);
    if (!f) throw err('NOT_FOUND', `Finding "${findingId}" was not found on evidence "${evidenceId}".`);
    if (f.reviewStatus === FINDING_REVIEW_STATUSES.REJECTED) throw err('INVALID_STATE_TRANSITION', 'A rejected finding cannot be promoted.');
    if (overrides.requireAccepted && ![FINDING_REVIEW_STATUSES.ACCEPTED, FINDING_REVIEW_STATUSES.CORRECTED].includes(f.reviewStatus)) {
      throw err('INVALID_STATE_TRANSITION', 'Only accepted or corrected findings can be promoted to requirements.');
    }

    // Idempotency: return existing linked requirement without creating duplicates or altering approved requirements.
    const reqItems = project.requirementsSpec?.items || [];
    const existingReq = (f.promotedRequirementId && reqItems.find((r) => r.requirementId === f.promotedRequirementId && !r.isSuperseded))
      || reqItems.find((r) => !r.isSuperseded && Array.isArray(r.sourceFindingIds) && r.sourceFindingIds.includes(findingId));
    if (existingReq) {
      if (!f.promotedRequirementId) {
        await this.evidence._withLock(projectId, async () => {
          const fresh = await this.evidence._getProject(projectId, user);
          const reg = this.evidence._register(fresh);
          const iIdx = reg.items.findIndex((i) => i.evidenceId === evidenceId);
          const fIdx = iIdx >= 0 ? (reg.items[iIdx].extraction?.findings || []).findIndex((x) => x.findingId === findingId) : -1;
          if (iIdx >= 0 && fIdx >= 0) {
            const now = new Date().toISOString();
            const findings = [...reg.items[iIdx].extraction.findings];
            findings[fIdx] = { ...findings[fIdx], promotedRequirementId: existingReq.requirementId };
            const items = [...reg.items];
            items[iIdx] = { ...reg.items[iIdx], extraction: { ...reg.items[iIdx].extraction, findings }, updatedAt: now };
            await this.evidence.projectStore.updateProject(projectId, {
              evidenceRegister: { ...reg, items, revision: (reg.revision || 1) + 1, updatedAt: now }
            }, user);
          }
        });
      }
      return { ...existingReq, alreadyPromoted: true };
    }

    const v = f.correctedValue || f.value;
    const categoryByType = {
      PURPOSE_STATEMENT: 'BUSINESS', ROLE: 'PERSONA', FIELD_DEFINITION: 'FIELD', SCREEN_FIELD: 'FIELD', FIELD: 'FIELD', FIELD_LABEL: 'FIELD',
      BUSINESS_RULE_STATEMENT: 'BUSINESS_RULE', VALIDATION_MESSAGE: 'VALIDATION_RULE',
      STATUS_VALUE: 'STATUS_LIFECYCLE', STATUS_TRANSITION_HINT: 'STATUS_LIFECYCLE', STATUS_INDICATOR: 'STATUS_LIFECYCLE',
      SCREEN: 'SCREEN', TAB: 'SCREEN', UI_SECTION: 'SCREEN',
      ACTION_CANDIDATE: 'ACTION', BUTTON: 'ACTION',
      NAVIGATION_HINT: 'UI_INTERACTION', TABLE_COLUMNS: 'TABLE', TABLE: 'TABLE', TABLE_COLUMN: 'TABLE',
      SAMPLE_RECORD_SET: 'ACCEPTANCE_SCENARIO'
    };
    const title = overrides.title || ({
      FIELD_DEFINITION: `Field ${v.entity ? `${v.entity}.` : ''}${v.label || v.name}`,
      SCREEN_FIELD: `Screen field ${v.label}`,
      ROLE: `Role ${v.role}`,
      STATUS_VALUE: `Status ${v.code}`,
      STATUS_INDICATOR: `Status ${v.label}${v.value ? `: ${v.value}` : ''}`,
      VALIDATION_MESSAGE: `Validation: ${String(v.text || '').slice(0, 80)}`,
      SCREEN: `Screen ${v.name}`,
      TAB: `Tab ${v.label}`,
      UI_SECTION: `Section ${v.title}`,
      ACTION_CANDIDATE: `Action ${v.label}${v.screen ? ` on ${v.screen}` : ''}`,
      TABLE_COLUMNS: `Table ${v.title || (Array.isArray(v.columns) ? v.columns.slice(0, 3).join(', ') : 'Columns')}`
    }[f.type] || String(v.statement || f.text || f.type).slice(0, 120));
    const typeSuffix = v.type && v.type !== 'Unknown' ? ` (${v.type}${v.length ? `(${v.length})` : ''})` : '';
    const reqSuffix = v.required === true || v.mandatory === true ? ', required' : '';
    const fieldDesc = f.type === FINDING_TYPES.FIELD_DEFINITION || f.type === FINDING_TYPES.SCREEN_FIELD
      ? `Display and capture field "${v.label || v.name}"${typeSuffix}${reqSuffix} from uploaded screenshot.`
      : f.type === FINDING_TYPES.STATUS_VALUE
        ? `Support status value "${v.code}" (${v.meaning || v.label || 'lifecycle state'}) in status management.`
        : '';
    const rawDesc = overrides.description || (fieldDesc || String(v.statement || v.responsibility || v.meaning || v.text || f.text || `${title} extracted from uploaded screenshot.`)).slice(0, 1000);
    const description = rawDesc.trim().length < 12 ? `${rawDesc.trim()} — extracted from uploaded screenshot.` : rawDesc;
    const isCustomProject = /^[ZY]/i.test(String(project.sourceTransactionCode || '').trim());
    const rootEntity =
      project.dataModelSpec?.entities?.[0]?.name ||
      project.assessmentContext?.sourceIntelligence?.rootEntity ||
      v.entity ||
      v.screen ||
      'MainEntity';

    const isActionFinding = f.type === FINDING_TYPES.ACTION_CANDIDATE || f.type === FINDING_TYPES.BUTTON;
    let synthesizedActionSpec = null;
    if (isActionFinding && !overrides.actionSpec) {
      const rawLabel = String(v.label || 'Execute Action').trim();
      const camel = rawLabel.replace(/[^A-Za-z0-9]+(.)/g, (_, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '');
      const actionName = camel ? camel[0].toLowerCase() + camel.slice(1) : 'executeAction';
      const toStatus = /reject/i.test(rawLabel)
        ? 'REJECTED'
        : /approve/i.test(rawLabel)
          ? 'APPROVED'
          : /submit/i.test(rawLabel)
            ? 'SUBMITTED'
            : /post/i.test(rawLabel)
              ? 'POSTED'
              : /close|complete/i.test(rawLabel)
                ? 'COMPLETED'
                : null;
      synthesizedActionSpec = {
        name: actionName,
        label: rawLabel,
        entity: rootEntity,
        fromStatuses: [],
        toStatus
      };
    }

    const isRuleFinding = [FINDING_TYPES.BUSINESS_RULE_STATEMENT, FINDING_TYPES.VALIDATION_MESSAGE].includes(f.type);
    let synthesizedRuleSpec = null;
    if (isCustomProject && isRuleFinding && !overrides.ruleSpec) {
      const stmt = `${title} ${description}`.trim();
      const mandMatch = stmt.match(/([A-Za-z][A-Za-z0-9_]*)\s+(?:is|must be)\s+(?:mandatory|required)/i)
        || stmt.match(/(?:mandatory|required)\s+(?:field\s+)?([A-Za-z][A-Za-z0-9_]*)/i);
      const gtMatch = stmt.match(/([A-Za-z][A-Za-z0-9_]*)\s+(?:must be\s+)?(?:greater than|>)\s*(-?\d+(?:\.\d+)?)/i);
      const ltMatch = stmt.match(/([A-Za-z][A-Za-z0-9_]*)\s+(?:must be\s+)?(?:less than|<)\s*(-?\d+(?:\.\d+)?)/i);
      if (mandMatch) {
        synthesizedRuleSpec = { entity: rootEntity, field: mandMatch[1], operator: 'MANDATORY', message: description };
      } else if (gtMatch) {
        synthesizedRuleSpec = { entity: rootEntity, field: gtMatch[1], operator: 'GT', threshold: Number(gtMatch[2]), message: description };
      } else if (ltMatch) {
        synthesizedRuleSpec = { entity: rootEntity, field: ltMatch[1], operator: 'LT', threshold: Number(ltMatch[2]), message: description };
      }
    }

    const defaultAcceptanceCriteria = overrides.acceptanceCriteria
      || (synthesizedActionSpec
        ? [`Action "${synthesizedActionSpec.label}" executes and persists cleanly.`]
        : isCustomProject
          ? [`Verified from uploaded evidence (${item.originalFilename || evidenceId}): ${title}.`]
          : []);

    const payload = {
      title,
      description,
      category: overrides.category || categoryByType[f.type] || 'OTHER',
      priority: overrides.priority || 'SHOULD_HAVE',
      status: 'DRAFT',
      sourceType: 'MANUAL_INPUT',
      evidenceClassification: 'CUSTOMER_PROVIDED',
      acceptanceCriteria: defaultAcceptanceCriteria,
      relatedEvidenceReferences: [{
        evidenceId,
        location: JSON.stringify(f.location || {}).slice(0, 200),
        note: `From finding ${findingId} (${f.type}, ${f.confidenceLevel} confidence${f.provenance ? `, ${f.provenance}` : ''})`
      }],
      sourceFindingIds: [findingId],
      ...(f.type === FINDING_TYPES.FIELD_DEFINITION ? { fieldSpec: { entity: v.entity, name: v.name, label: v.label, type: v.type, length: v.length, precision: v.precision, scale: v.scale, mandatory: v.required === true } } : {}),
      ...(f.type === FINDING_TYPES.SCREEN_FIELD ? { fieldSpec: { entity: v.entity || undefined, name: v.name || String(v.label || '').replace(/[^A-Za-z0-9]+/g, ''), label: v.label, type: v.type || 'String', mandatory: v.required === true } } : {}),
      ...(overrides.ruleSpec || synthesizedRuleSpec ? { ruleSpec: overrides.ruleSpec || synthesizedRuleSpec } : {}),
      ...(overrides.actionSpec || synthesizedActionSpec ? { actionSpec: overrides.actionSpec || synthesizedActionSpec } : {}),
      ...(overrides.statusSpec ? { statusSpec: overrides.statusSpec } : {}),
      ...(overrides.entitySpec ? { entitySpec: overrides.entitySpec } : {}),
      ...(overrides.personaSpec ? { personaSpec: overrides.personaSpec } : {})
    };
    const created = await requirementsService.createRequirement(projectId, payload, user);
    const createdReq = created?.requirement || created;

    await this.evidence._withLock(projectId, async () => {
      const fresh = await this.evidence._getProject(projectId, user);
      const reg = this.evidence._register(fresh);
      const iIdx = reg.items.findIndex((i) => i.evidenceId === evidenceId);
      const fIdx = iIdx >= 0 ? (reg.items[iIdx].extraction?.findings || []).findIndex((x) => x.findingId === findingId) : -1;
      if (iIdx >= 0 && fIdx >= 0) {
        const now = new Date().toISOString();
        const { actorName } = actor(user);
        const findings = [...reg.items[iIdx].extraction.findings];
        findings[fIdx] = {
          ...findings[fIdx],
          promotedRequirementId: createdReq.requirementId,
          promotedBy: actorId,
          promotedAt: now
        };
        const items = [...reg.items];
        items[iIdx] = {
          ...reg.items[iIdx],
          extraction: { ...reg.items[iIdx].extraction, findings },
          history: [...(reg.items[iIdx].history || []), { action: 'FINDING_PROMOTED', actorId, actorName, at: now, details: { findingId, requirementId: createdReq.requirementId } }],
          updatedAt: now
        };
        let nextDataModelSpec = fresh.dataModelSpec;
        let nextRequirementsSpec = fresh.requirementsSpec;
        if (isCustomProject && payload.fieldSpec?.name && nextDataModelSpec?.entities?.[0]) {
          const root = nextDataModelSpec.entities[0];
          const fName = String(payload.fieldSpec.name).replace(/[^A-Za-z0-9_]/g, '');
          const exists = (root.fields || []).some((ef) => String(ef.name || '').toLowerCase() === fName.toLowerCase());
          if (fName && !exists) {
            const abapType = payload.fieldSpec.type === 'Date'
              ? 'abap.dats'
              : payload.fieldSpec.type === 'Decimal'
                ? 'abap.curr'
                : payload.fieldSpec.type === 'Integer'
                  ? 'abap.int4'
                  : 'abap.char';
            const updatedRoot = {
              ...root,
              fields: [
                ...(root.fields || []),
                {
                  fieldId: `FLD-SCR-${fName}`,
                  name: fName,
                  label: payload.fieldSpec.label || fName,
                  dataType: abapType,
                  type: abapType,
                  length: abapType === 'abap.char' ? 40 : undefined,
                  isKey: false,
                  isMandatory: payload.fieldSpec.mandatory === true
                }
              ]
            };
            nextDataModelSpec = {
              ...nextDataModelSpec,
              entities: [updatedRoot, ...nextDataModelSpec.entities.slice(1)]
            };
          }
        }
        if (isCustomProject && f.type === FINDING_TYPES.SCREEN && v.name) {
          const uiPrefs = { ...(nextRequirementsSpec?.uiPreferences || {}) };
          if (!uiPrefs.pageTitle) {
            nextRequirementsSpec = {
              ...(nextRequirementsSpec || {}),
              uiPreferences: { ...uiPrefs, pageTitle: String(v.name).trim().slice(0, 80) }
            };
          }
        }
        if (isCustomProject && payload.fieldSpec?.name) {
          const uiPrefs = { ...(nextRequirementsSpec?.uiPreferences || {}) };
          const cols = Array.isArray(uiPrefs.visibleColumns) ? [...uiPrefs.visibleColumns] : [];
          const colName = String(payload.fieldSpec.name).replace(/[^A-Za-z0-9_]/g, '');
          if (colName && cols.length < 8 && !cols.includes(colName)) {
            cols.push(colName);
            nextRequirementsSpec = {
              ...(nextRequirementsSpec || {}),
              uiPreferences: { ...uiPrefs, visibleColumns: cols }
            };
          }
        }
        if (isCustomProject && isActionFinding && synthesizedActionSpec?.label) {
          const uiPrefs = { ...(nextRequirementsSpec?.uiPreferences || {}) };
          const existingActions = Array.isArray(uiPrefs.customActions) ? [...uiPrefs.customActions] : [];
          if (!existingActions.some((a) => String(a?.label || a).toLowerCase() === synthesizedActionSpec.label.toLowerCase())) {
            existingActions.push({ label: synthesizedActionSpec.label });
            const autoFloorplan = !uiPrefs.floorplan && /approve|reject|release/i.test(synthesizedActionSpec.label)
              ? 'WORKLIST'
              : uiPrefs.floorplan;
            nextRequirementsSpec = {
              ...(nextRequirementsSpec || {}),
              uiPreferences: { ...uiPrefs, ...(autoFloorplan ? { floorplan: autoFloorplan } : {}), customActions: existingActions }
            };
          }
        }
        if (isCustomProject && (f.type === FINDING_TYPES.TABLE_COLUMNS || f.type === 'TABLE') && Array.isArray(v.columns) && v.columns.length > 0 && nextDataModelSpec?.entities?.length) {
          const root = nextDataModelSpec.entities[0];
          const rootStem = String(root.name || 'Custom').replace(/^(Z_I_|ZI_|Z_)/i, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'Custom';
          const existingChild = nextDataModelSpec.entities.find((e) => !e.isRoot && e.entityType !== 'ROOT');
          if (!existingChild) {
            const childId = `ENT-SCR-${rootStem.toUpperCase()}-ITEM`;
            const childFields = [
              { fieldId: `FLD-${rootStem}-ITEMUUID`, name: 'ItemUUID', label: 'Item UUID', dataType: 'sysuuid_x16', type: 'sysuuid_x16', isKey: true },
              { fieldId: `FLD-${rootStem}-PARENTUUID`, name: root.fields?.[0]?.name || 'ParentUUID', label: 'Parent Reference', dataType: 'sysuuid_x16', type: 'sysuuid_x16', isKey: false },
              ...v.columns.slice(0, 8).map((col, idx) => {
                const cName = String(col || `Column${idx + 1}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || `Column${idx + 1}`;
                const cType = /amount|price|total|net|gross/i.test(col) ? 'abap.curr' : /qty|quantity|count/i.test(col) ? 'abap.int4' : /date/i.test(col) ? 'abap.dats' : 'abap.char';
                return { fieldId: `FLD-SCR-COL-${cName}`, name: cName, label: String(col), dataType: cType, type: cType, length: cType === 'abap.char' ? 40 : undefined, isKey: false };
              })
            ];
            nextDataModelSpec = {
              ...nextDataModelSpec,
              entities: [
                ...nextDataModelSpec.entities,
                { entityId: childId, name: `Z_I_${rootStem}Item`, businessName: `${v.title || 'Line'} Items`, entityType: 'CHILD', isRoot: false, fields: childFields }
              ],
              relationships: [
                ...(nextDataModelSpec.relationships || []),
                { relationshipId: `REL-SCR-${rootStem}`, name: '_Items', sourceEntityId: root.entityId, targetEntityId: childId, relationshipType: 'COMPOSITION', cardinality: '0..*' }
              ]
            };
          }
        }
        await this.evidence.projectStore.updateProject(projectId, {
          evidenceRegister: { ...reg, items, revision: (reg.revision || 1) + 1, updatedAt: now },
          ...(nextDataModelSpec !== fresh.dataModelSpec ? { dataModelSpec: nextDataModelSpec } : {}),
          ...(nextRequirementsSpec !== fresh.requirementsSpec ? { requirementsSpec: nextRequirementsSpec } : {})
        }, user);
      }
    });

    return created;
  }
}
