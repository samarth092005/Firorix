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
import { deriveFindings, findingsFromVision, FINDING_REVIEW_STATUSES, FINDING_TYPES } from './extraction/findingRules.js';
import {
  describeProviders,
  evaluateProviderPermission,
  getConfiguredOcrProvider,
  getConfiguredVisionProvider,
  PROVIDER_LOCALITY
} from './providers.js';
import { EVIDENCE_REVIEW_STATUSES } from './evidenceContract.js';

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
  constructor({ evidenceService, env = process.env } = {}) {
    if (!evidenceService) throw new Error('EvidenceIntelligenceService requires an evidenceService.');
    this.evidence = evidenceService;
    this.env = env;
  }

  providerStatus() {
    return describeProviders(this.env);
  }

  // ---------------------------------------------------------------- consent

  async getConsent(projectId, user) {
    const project = await this.evidence._getProject(projectId, user);
    return this.evidence._register(project).processingConsent || { status: 'NOT_GRANTED', providers: [], history: [] };
  }

  /**
   * Records or revokes customer consent for external processing. Consent is
   * per project and per provider, and always carries who, when and the
   * statement the customer agreed to.
   */
  async setConsent(projectId, { decision, providers = [], scopes = CONSENT_SCOPES, statement = '', grantedOnBehalfOf = '' } = {}, user) {
    if (!['GRANT', 'REVOKE'].includes(decision)) throw err('VALIDATION_ERROR', 'decision must be GRANT or REVOKE.');
    if (decision === 'GRANT') {
      if (!Array.isArray(providers) || providers.length === 0) throw err('VALIDATION_ERROR', 'Name the provider(s) the consent covers.');
      if (String(statement).trim().length < 20) throw err('VALIDATION_ERROR', 'Record the consent statement the customer agreed to (at least 20 characters).');
      if (String(grantedOnBehalfOf).trim().length < 2) throw err('VALIDATION_ERROR', 'Record the customer organisation or person who gave consent.');
      if (!scopes.every((s) => CONSENT_SCOPES.includes(s))) throw err('VALIDATION_ERROR', `Scopes must be within ${CONSENT_SCOPES.join(', ')}.`);
    }
    return this.evidence._withLock(projectId, async () => {
      const project = await this.evidence._getProject(projectId, user);
      const register = this.evidence._register(project);
      const now = new Date().toISOString();
      const { actorId, actorName } = actor(user);
      const previous = register.processingConsent || { status: 'NOT_GRANTED', providers: [], history: [] };
      const next = decision === 'GRANT'
        ? { status: 'GRANTED', providers: [...new Set(providers.map(String))], scopes, statement: String(statement).trim(), grantedOnBehalfOf: String(grantedOnBehalfOf).trim(), recordedBy: actorId, recordedByName: actorName, recordedAt: now }
        : { status: 'REVOKED', providers: [], scopes: [], statement: null, grantedOnBehalfOf: null, recordedBy: actorId, recordedByName: actorName, recordedAt: now };
      next.history = [...(previous.history || []), { decision, providers: next.providers, by: actorId, at: now }];
      await this.evidence.projectStore.updateProject(projectId, {
        evidenceRegister: { ...register, processingConsent: next, revision: (register.revision || 1) + 1, updatedAt: now }
      }, user);
      return next;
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
      const permission = evaluateProviderPermission(ocr, consent, this.env);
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
        warnings.push(`Pages ${native.pagesNeedingOcr.join(', ')} contain no extractable text (scanned images). OCR not applied: ${permission.reason}.`);
        status = blocks.length ? PROCESSING_STATUSES.PARTIAL : PROCESSING_STATUSES.NEEDS_OCR;
      }
    }

    // Screenshots: vision provider when permitted; otherwise optional local OCR text.
    if (native.status === 'NEEDS_VISION') {
      const vision = getConfiguredVisionProvider(this.env);
      const vPerm = evaluateProviderPermission(vision, consent, this.env);
      if (vPerm.allowed) {
        try {
          recordProvider(vision, vPerm);
          const screen = await vision.analyzeImage({ buffer, mimeType: item.mimeType });
          const v = findingsFromVision({ evidenceId, providerId: vision.id, screen });
          methods.push(`VISION:${vision.id}`);
          findings = findings.concat(v.findings.map((f) => (vision.locality === PROVIDER_LOCALITY.MOCK ? { ...f, provenance: 'MOCK_PROVIDER' } : f)));
          warnings.push(...v.warnings);
          status = v.findings.length ? PROCESSING_STATUSES.EXTRACTED : PROCESSING_STATUSES.FAILED;
        } catch (e) {
          warnings.push(`Vision failed: ${e.message}`);
          status = PROCESSING_STATUSES.FAILED;
        }
      } else {
        warnings.push(`Screenshot not interpreted: ${vPerm.reason}. Describe the screen in requirements, or record consent for a vision provider.`);
        const ocr = getConfiguredOcrProvider(this.env);
        const oPerm = evaluateProviderPermission(ocr, consent, this.env);
        if (oPerm.allowed) {
          try {
            recordProvider(ocr, oPerm);
            const pages = await ocr.recognize({ buffer, detectedType: item.detectedType });
            methods.push(`OCR:${ocr.id}`);
            blocks = pages.flatMap((p) => p.lines.map((text, i) => ({ kind: 'PARAGRAPH', text, location: { line: i + 1, ocr: true } })));
            warnings.push('Screenshot text was read by OCR; layout (fields, buttons) is not recognised without a vision provider.');
          } catch (e) {
            warnings.push(`OCR failed: ${e.message}`);
          }
        }
        status = PROCESSING_STATUSES.AWAITING_VISION;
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
        return prev ? { ...f, reviewStatus: prev.reviewStatus, correctedValue: prev.correctedValue, reviewedBy: prev.reviewedBy, reviewedAt: prev.reviewedAt, reviewReason: prev.reviewReason } : f;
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
    for (const i of items) {
      try {
        const r = await this.processEvidence(projectId, i.evidenceId, user);
        results.push({ evidenceId: i.evidenceId, processingStatus: r.processingStatus, findingCount: r.extraction.findings.length });
      } catch (e) {
        results.push({ evidenceId: i.evidenceId, processingStatus: 'FAILED', error: e.message });
      }
    }
    return { success: true, projectId, results };
  }

  // ----------------------------------------------------------------- review

  async reviewFinding(projectId, evidenceId, findingId, { decision, correctedValue, reason } = {}, user) {
    const map = { ACCEPT: FINDING_REVIEW_STATUSES.ACCEPTED, REJECT: FINDING_REVIEW_STATUSES.REJECTED, CORRECT: FINDING_REVIEW_STATUSES.CORRECTED, RESET: FINDING_REVIEW_STATUSES.PROPOSED };
    const target = map[decision];
    if (!target) throw err('VALIDATION_ERROR', 'decision must be ACCEPT, REJECT, CORRECT or RESET.');
    if (target === FINDING_REVIEW_STATUSES.CORRECTED && (!correctedValue || typeof correctedValue !== 'object')) {
      throw err('VALIDATION_ERROR', 'CORRECT requires a correctedValue object.');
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
      const updated = {
        ...original,
        reviewStatus: target,
        correctedValue: target === FINDING_REVIEW_STATUSES.CORRECTED ? { ...original.value, ...correctedValue } : (target === FINDING_REVIEW_STATUSES.PROPOSED ? undefined : original.correctedValue),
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
      await this.evidence.projectStore.updateProject(projectId, {
        evidenceRegister: { ...register, items, revision: (register.revision || 1) + 1, updatedAt: now }
      }, user);
      return updated;
    });
  }

  // ---------------------------------------------------------- intelligence

  /** All usable findings of a project (rejected findings and evidence excluded). */
  collectFindings(project) {
    const register = this.evidence._register(project);
    const out = [];
    for (const item of register.items) {
      if ([EVIDENCE_REVIEW_STATUSES.WITHDRAWN, EVIDENCE_REVIEW_STATUSES.REJECTED].includes(item.reviewStatus)) continue;
      for (const f of item.extraction?.findings || []) {
        if (f.reviewStatus === FINDING_REVIEW_STATUSES.REJECTED) continue;
        out.push({ ...f, effectiveValue: f.correctedValue || f.value, evidenceFilename: item.originalFilename });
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
    const findings = this.collectFindings(project);
    const requirements = project.requirementsSpec?.items || [];
    const byType = {};
    const byConfidence = {};
    for (const f of findings) {
      byType[f.type] = (byType[f.type] || 0) + 1;
      byConfidence[f.confidenceLevel] = (byConfidence[f.confidenceLevel] || 0) + 1;
    }
    return {
      success: true,
      projectId,
      providers: this.providerStatus(),
      consent: register.processingConsent || { status: 'NOT_GRANTED', providers: [] },
      processing: register.items.map((i) => ({
        evidenceId: i.evidenceId,
        originalFilename: i.originalFilename,
        processingStatus: i.processingStatus,
        methods: i.extraction?.methods || [],
        warnings: i.extraction?.warnings || [],
        findingCount: i.extraction?.findings?.length || 0
      })),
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
    const project = await this.evidence._getProject(projectId, user);
    const item = this.evidence._register(project).items.find((i) => i.evidenceId === evidenceId);
    const f = item?.extraction?.findings?.find((x) => x.findingId === findingId);
    if (!f) throw err('NOT_FOUND', `Finding "${findingId}" was not found on evidence "${evidenceId}".`);
    if (f.reviewStatus === FINDING_REVIEW_STATUSES.REJECTED) throw err('VALIDATION_ERROR', 'A rejected finding cannot be promoted.');
    const v = f.correctedValue || f.value;
    const categoryByType = {
      PURPOSE_STATEMENT: 'BUSINESS', ROLE: 'PERSONA', FIELD_DEFINITION: 'FIELD', SCREEN_FIELD: 'FIELD', BUSINESS_RULE_STATEMENT: 'BUSINESS_RULE',
      STATUS_VALUE: 'STATUS_LIFECYCLE', STATUS_TRANSITION_HINT: 'STATUS_LIFECYCLE', SCREEN: 'SCREEN', ACTION_CANDIDATE: 'ACTION',
      NAVIGATION_HINT: 'UI_INTERACTION', TABLE_COLUMNS: 'TABLE', SAMPLE_RECORD_SET: 'ACCEPTANCE_SCENARIO'
    };
    const title = overrides.title || ({
      FIELD_DEFINITION: `Field ${v.entity ? `${v.entity}.` : ''}${v.name}`,
      SCREEN_FIELD: `Screen field ${v.label}`,
      ROLE: `Role ${v.role}`,
      STATUS_VALUE: `Status ${v.code}`,
      SCREEN: `Screen ${v.name}`,
      ACTION_CANDIDATE: `Action ${v.label}${v.screen ? ` on ${v.screen}` : ''}`
    }[f.type] || String(v.statement || f.text || f.type).slice(0, 120));
    const description = overrides.description || String(v.statement || v.responsibility || v.meaning || f.text || JSON.stringify(v)).slice(0, 1000);
    const payload = {
      title,
      description,
      category: overrides.category || categoryByType[f.type] || 'OTHER',
      priority: overrides.priority || 'SHOULD_HAVE',
      sourceType: 'MANUAL_INPUT',
      evidenceClassification: 'CUSTOMER_PROVIDED',
      acceptanceCriteria: overrides.acceptanceCriteria || [],
      relatedEvidenceReferences: [{ evidenceId, location: JSON.stringify(f.location || {}).slice(0, 200), note: `From finding ${findingId} (${f.type}, ${f.confidenceLevel} confidence)` }],
      sourceFindingIds: [findingId],
      ...(f.type === FINDING_TYPES.FIELD_DEFINITION ? { fieldSpec: { entity: v.entity, name: v.name, label: v.label, type: v.type, length: v.length, precision: v.precision, scale: v.scale, mandatory: v.required === true } } : {}),
      ...(overrides.ruleSpec ? { ruleSpec: overrides.ruleSpec } : {}),
      ...(overrides.actionSpec ? { actionSpec: overrides.actionSpec } : {}),
      ...(overrides.statusSpec ? { statusSpec: overrides.statusSpec } : {}),
      ...(overrides.entitySpec ? { entitySpec: overrides.entitySpec } : {}),
      ...(overrides.personaSpec ? { personaSpec: overrides.personaSpec } : {})
    };
    return requirementsService.createRequirement(projectId, payload, user);
  }
}
