/**
 * Fiorify — Generation Studio Requirements Service (GEN-03 + Sprint 2)
 *
 * Implements requirement management, Discovery/Intelligence import,
 * safe non-destructive regeneration, duplicate/contradiction detection,
 * server-side spec approval, and validation gate checks.
 */

import {
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
  REQUIREMENT_SOURCE_TYPES,
  EVIDENCE_CLASSIFICATIONS,
  isConfirmedOrApproved,
  createRequirementRecord,
  validateRequirementConfirmation
} from './requirementsContract.js';
import { defaultRequirementsIntelligenceEngine } from './requirementsIntelligenceEngine.js';
import { defaultTransactionIntelligenceEngine } from '../../services/transactionIntelligenceEngine.js';
import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { defaultAssessmentStore } from '../../services/assessmentStore.js';
import { LIFECYCLE_STATUSES } from '../contracts/generationProjectContract.js';
import { normalizeRequirementEvidenceLinks } from '../evidence/evidenceService.js';
import { validateBusinessRule } from './businessRuleValidator.js';

/**
 * Confirmation and approval have dedicated, audited actions
 * (confirmRequirement / approveRequirementsSpec). The generic create/update
 * endpoints may not set them or forge their audit fields.
 */
const GOVERNED_REQUIREMENT_STATUSES = new Set([REQUIREMENT_STATUSES.CONFIRMED, REQUIREMENT_STATUSES.APPROVED]);
const GOVERNED_REQUIREMENT_FIELDS = Object.freeze([
  'approvedBy', 'approvedAt', 'confirmedBy', 'confirmedAt', 'confirmationStatus', 'approval'
]);
const IMMUTABLE_REQUIREMENT_FIELDS = Object.freeze([
  'requirementId', 'id', 'projectId', 'createdAt', 'createdBy', 'history', 'version', 'isSuperseded'
]);

function assertNoGovernedRequirementFields(payload = {}, operation) {
  if (payload.status && GOVERNED_REQUIREMENT_STATUSES.has(payload.status)) {
    const err = new Error(
      `Requirement status ${payload.status} can only be set through the confirm/approve actions, not by ${operation}.`
    );
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  const forged = GOVERNED_REQUIREMENT_FIELDS.filter((f) => payload[f] !== undefined);
  if (forged.length > 0) {
    const err = new Error(`Field(s) ${forged.join(', ')} are set only by the confirm/approve actions.`);
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
}

export class RequirementsService {
  constructor(options = {}) {
    this.projectStore = options.projectStore || defaultGenerationProjectStore;
    this.assessmentStore = options.assessmentStore || defaultAssessmentStore;
    this.intelligenceEngine = options.intelligenceEngine || defaultRequirementsIntelligenceEngine;
    this.txIntelligenceEngine = options.txIntelligenceEngine || defaultTransactionIntelligenceEngine;
  }

  async listRequirements(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const allItems = project.requirementsSpec?.items || [];
    const activeItems = allItems.filter((r) => !r.isSuperseded);
    const conflicts = project.requirementsSpec?.conflicts || [];
    const summary = this.computeRequirementsSummary(allItems, conflicts);

    return {
      success: true,
      projectId,
      totalCount: activeItems.length,
      summary,
      requirements: activeItems,
      businessProcessUnderstanding: project.requirementsSpec?.businessProcessUnderstanding || null,
      dataRequirements: project.requirementsSpec?.dataRequirements || null,
      clarificationQuestions: project.requirementsSpec?.clarificationQuestions || [],
      conflicts,
      duplicates: project.requirementsSpec?.duplicates || [],
      approval: project.requirementsSpec?.approval || null
    };
  }

  async getRequirement(projectId, requirementId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const items = project.requirementsSpec?.items || [];
    const req = items.find((r) => r.requirementId === requirementId);
    if (!req) {
      const err = new Error(`Requirement "${requirementId}" was not found in project "${projectId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    return req;
  }

  async createRequirement(projectId, payload = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    assertNoGovernedRequirementFields(payload, 'create');
    if (payload.ruleSpec !== undefined && payload.ruleSpec !== null) {
      const entityFields = project.dataModelSpec?.entities?.[0]?.fields || [];
      const existingItems = project.requirementsSpec?.items || [];
      const ruleCheck = validateBusinessRule(payload.ruleSpec, { requirements: existingItems, entityFields });
      if (!ruleCheck.valid) {
        const err = new Error(ruleCheck.errors.join(' '));
        err.code = 'VALIDATION_ERROR';
        err.details = { errors: ruleCheck.errors, warnings: ruleCheck.warnings };
        throw err;
      }
      payload = { ...payload, ruleSpec: ruleCheck.normalizedRuleSpec };
    }
    if (payload.relatedEvidenceReferences !== undefined) {
      payload = {
        ...payload,
        relatedEvidenceReferences: normalizeRequirementEvidenceLinks(payload.relatedEvidenceReferences, project.evidenceRegister, userContext)
      };
    }

    const newReq = createRequirementRecord(
      {
        evidenceClassification: EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED,
        sourceType: REQUIREMENT_SOURCE_TYPES.MANUAL_INPUT,
        sourceTransaction: project.sourceTransactionCode || null,
        ...payload,
        projectId,
        humanEdited: payload.humanEdited !== undefined ? Boolean(payload.humanEdited) : true
      },
      userContext
    );

    const currentSpec = project.requirementsSpec || { specVersion: 1, items: [], status: 'EMPTY' };
    const items = [...(currentSpec.items || []), newReq];
    const sourceIntel = project.assessmentContext?.sourceIntelligence || null;
    const { duplicates, conflicts } = this.intelligenceEngine.detectDuplicatesAndContradictions(items, sourceIntel);
    const summary = this.computeRequirementsSummary(items, conflicts);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      items,
      duplicates,
      conflicts,
      summary,
      approval: null, // Any new requirement invalidates prior frozen spec approval
      status: items.length > 0 ? 'DRAFT_IN_PROGRESS' : 'EMPTY'
    };

    const patch = { requirementsSpec: nextSpec };
    if (project.lifecycleStatus === LIFECYCLE_STATUSES.DRAFT || project.lifecycleStatus === LIFECYCLE_STATUSES.REQUIREMENTS_CONFIRMED) {
      patch.lifecycleStatus = LIFECYCLE_STATUSES.REQUIREMENTS_IN_PROGRESS;
      patch.currentPhase = 'PHASE_2_REQUIREMENTS';
    }

    await this.projectStore.updateProject(projectId, patch, userContext);
    return newReq;
  }

  async updateRequirement(projectId, requirementId, patch = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const currentSpec = project.requirementsSpec || { specVersion: 1, items: [] };
    const items = [...(currentSpec.items || [])];
    const index = items.findIndex((r) => r.requirementId === requirementId);

    if (index === -1) {
      const err = new Error(`Requirement "${requirementId}" was not found in project "${projectId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const existing = items[index];
    const now = new Date().toISOString();
    const actorName = userContext?.name || userContext?.username || 'Lead SAP Architect';

    assertNoGovernedRequirementFields(patch, 'update');
    patch = { ...patch };
    for (const field of IMMUTABLE_REQUIREMENT_FIELDS) delete patch[field];
    if (patch.ruleSpec !== undefined && patch.ruleSpec !== null) {
      const entityFields = project.dataModelSpec?.entities?.[0]?.fields || [];
      const ruleCheck = validateBusinessRule(patch.ruleSpec, { requirements: items, entityFields });
      if (!ruleCheck.valid) {
        const err = new Error(ruleCheck.errors.join(' '));
        err.code = 'VALIDATION_ERROR';
        err.details = { errors: ruleCheck.errors, warnings: ruleCheck.warnings };
        throw err;
      }
      patch.ruleSpec = ruleCheck.normalizedRuleSpec;
    }
    if (patch.relatedEvidenceReferences !== undefined) {
      patch.relatedEvidenceReferences = normalizeRequirementEvidenceLinks(
        patch.relatedEvidenceReferences,
        project.evidenceRegister,
        userContext
      );
    }

    const historyEntry = {
      version: existing.version || 1,
      title: existing.title,
      description: existing.description,
      status: existing.status,
      updatedAt: existing.updatedAt || now,
      updatedBy: actorName
    };

    const nextStatus = patch.status
      ? (REQUIREMENT_STATUSES[patch.status] || existing.status)
      : (isConfirmedOrApproved(existing.status) ? REQUIREMENT_STATUSES.HUMAN_EDITED : REQUIREMENT_STATUSES.HUMAN_EDITED);

    const updated = {
      ...existing,
      ...patch,
      requirementId: existing.requirementId,
      projectId: existing.projectId,
      humanEdited: true,
      status: nextStatus,
      confirmationStatus: nextStatus === REQUIREMENT_STATUSES.CONFIRMED
        ? 'CONFIRMED'
        : nextStatus === REQUIREMENT_STATUSES.APPROVED
          ? 'APPROVED'
          : 'UNCONFIRMED',
      updatedAt: now,
      version: (existing.version || 1) + 1,
      versionHistory: [...(existing.versionHistory || []), historyEntry]
    };

    items[index] = updated;

    const sourceIntel = project.assessmentContext?.sourceIntelligence || null;
    const { duplicates, conflicts } = this.intelligenceEngine.detectDuplicatesAndContradictions(items, sourceIntel);
    const summary = this.computeRequirementsSummary(items, conflicts);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      items,
      duplicates,
      conflicts,
      summary,
      approval: null,
      status: summary.isGateSatisfied ? 'CONFIRMED' : 'DRAFT_IN_PROGRESS'
    };

    await this.projectStore.updateProject(projectId, { requirementsSpec: nextSpec }, userContext);
    return updated;
  }

  async deleteRequirement(projectId, requirementId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const currentSpec = project.requirementsSpec || { specVersion: 1, items: [] };
    const items = [...(currentSpec.items || [])];
    const index = items.findIndex((r) => r.requirementId === requirementId);

    if (index === -1) {
      const err = new Error(`Requirement "${requirementId}" was not found in project "${projectId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    items.splice(index, 1);

    const sourceIntel = project.assessmentContext?.sourceIntelligence || null;
    const { duplicates, conflicts } = this.intelligenceEngine.detectDuplicatesAndContradictions(items, sourceIntel);
    const summary = this.computeRequirementsSummary(items, conflicts);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      items,
      duplicates,
      conflicts,
      summary,
      status: items.length > 0 ? (summary.isGateSatisfied ? 'CONFIRMED' : 'DRAFT_IN_PROGRESS') : 'EMPTY'
    };

    await this.projectStore.updateProject(projectId, { requirementsSpec: nextSpec }, userContext);
    return {
      success: true,
      deletedRequirementId: requirementId,
      remainingCount: items.length
    };
  }

  /**
   * Non-destructive merge for AI/intelligence regeneration:
   * - Preserves stable requirementIds
   * - Preserves all humanEdited, CONFIRMED, APPROVED, DEFERRED, REJECTED items
   * - Marks superseded unedited AI/DRAFT items with isSuperseded=true instead of silently deleting
   */
  safeMergeRegeneratedRequirements(existingItems = [], incomingItems = [], sourceIntelligence = null) {
    const now = new Date().toISOString();
    const preserved = [];
    const uneditedDrafts = [];

    for (const item of existingItems) {
      if (item.isSuperseded) {
        preserved.push(item);
        continue;
      }
      const isProtected =
        Boolean(item.humanEdited) ||
        item.sourceType === REQUIREMENT_SOURCE_TYPES.MANUAL_INPUT ||
        item.sourceType === REQUIREMENT_SOURCE_TYPES.FIT_GAP_FINDING ||
        item.status === REQUIREMENT_STATUSES.HUMAN_EDITED ||
        item.status === REQUIREMENT_STATUSES.CONFIRMED ||
        item.status === REQUIREMENT_STATUSES.APPROVED ||
        item.status === REQUIREMENT_STATUSES.DEFERRED ||
        item.status === REQUIREMENT_STATUSES.REJECTED;

      if (isProtected) {
        preserved.push(item);
      } else {
        uneditedDrafts.push(item);
      }
    }

    const protectedTitles = new Set(preserved.map((r) => String(r.title || '').toLowerCase().trim()));
    const protectedIds = new Set(preserved.map((r) => r.requirementId));
    const mergedIncoming = [];

    for (const inc of incomingItems) {
      const normTitle = String(inc.title || '').toLowerCase().trim();
      if (protectedIds.has(inc.requirementId) || protectedTitles.has(normTitle)) {
        continue;
      }
      mergedIncoming.push(inc);
      protectedIds.add(inc.requirementId);
      protectedTitles.add(normTitle);
    }

    // Mark replaced unedited AI drafts as superseded rather than silently deleting
    const supersededDrafts = uneditedDrafts.map((d) => ({
      ...d,
      isSuperseded: true,
      supersededBy: mergedIncoming[0]?.requirementId || 'AI_REGENERATION',
      supersededAt: now
    }));

    const finalItems = [...preserved, ...mergedIncoming, ...supersededDrafts];
    const { duplicates, conflicts } = this.intelligenceEngine.detectDuplicatesAndContradictions(finalItems, sourceIntelligence);

    return { items: finalItems, duplicates, conflicts };
  }

  /**
   * Generates or refreshes Requirements Intelligence on an existing project safely.
   */
  async generateFromIntelligence(projectId, options = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const existingIntel = project.assessmentContext?.sourceIntelligence || null;
    const sourceIntelligence = options.sourceIntelligence || this.txIntelligenceEngine.buildIntelligenceSpec({
      tcode: project.sourceTransactionCode || 'ZCUSTOM',
      discoveryResult: {
        tcode: project.sourceTransactionCode,
        exists: existingIntel ? existingIntel.isVerifiedSource : null,
        programName: project.assessmentContext?.programName,
        packageName: project.assessmentContext?.packageName,
        description: project.description
      },
      customIntake: options.customIntake || null
    });

    const intelBundle = this.intelligenceEngine.generate({
      projectId,
      sourceIntelligence,
      customerContext: {
        tcode: project.sourceTransactionCode,
        description: options.description || project.description,
        businessProcess: options.businessProcess || project.assessmentContext?.businessDomain,
        primaryScenario: options.primaryScenario || options.businessContextText,
        ddicTables: options.ddicTables,
        abapSource: options.abapSource,
        documentationText: options.documentationText
      },
      userContext
    });

    const currentSpec = project.requirementsSpec || { specVersion: 1, items: [] };
    const { items, duplicates, conflicts } = this.safeMergeRegeneratedRequirements(
      currentSpec.items || [],
      intelBundle.requirements,
      sourceIntelligence
    );
    const summary = this.computeRequirementsSummary(items, conflicts);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      items,
      businessProcessUnderstanding: intelBundle.businessProcessUnderstanding,
      dataRequirements: intelBundle.dataRequirements,
      clarificationQuestions: intelBundle.clarificationQuestions,
      duplicates,
      conflicts,
      summary,
      status: summary.isGateSatisfied ? 'CONFIRMED' : 'DRAFT_IN_PROGRESS'
    };

    const updated = await this.projectStore.updateProject(
      projectId,
      {
        requirementsSpec: nextSpec,
        assessmentContext: {
          ...(project.assessmentContext || {}),
          sourceIntelligence
        }
      },
      userContext
    );

    return {
      success: true,
      projectId,
      requirementsSpec: updated.requirementsSpec,
      summary
    };
  }

  async importFromAssessment(projectId, targetAssessmentId = null, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const assessmentId = targetAssessmentId || project.sourceAssessmentId;
    if (!assessmentId) {
      const err = new Error(`Project "${projectId}" does not have an associated source assessment ID to import from.`);
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    const assessment = await this.assessmentStore.getById(assessmentId);
    if (!assessment) {
      const err = new Error(`Assessment "${assessmentId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const currentSpec = project.requirementsSpec || { specVersion: 1, items: [], status: 'EMPTY' };
    const existingItems = currentSpec.items || [];

    const existingGapRefs = new Set(existingItems.map((r) => r.relatedGapReference).filter(Boolean));
    const existingTitles = new Set(existingItems.map((r) => r.title.toLowerCase().trim()));
    const importedRequirements = [];

    const gaps = Array.isArray(assessment.identifiedGaps) && assessment.identifiedGaps.length > 0
      ? assessment.identifiedGaps
      : (assessment.recommendation?.outstandingChecks || []);

    let gapIdx = 1;
    for (const rawGap of gaps) {
      const gapText = typeof rawGap === 'string' ? rawGap.trim() : (rawGap.description || rawGap.text || rawGap.title || '').trim();
      if (!gapText) continue;

      const gapRef = typeof rawGap === 'object' && rawGap.gapId ? rawGap.gapId : `GAP-${gapIdx}`;
      gapIdx++;

      if (existingGapRefs.has(gapRef) || existingTitles.has(gapText.toLowerCase())) {
        continue;
      }

      let category = REQUIREMENT_CATEGORIES.BUSINESS_RULE;
      const lower = gapText.toLowerCase();
      if (lower.includes('create') || lower.includes('entry') || lower.includes('post') || lower.includes('new')) {
        category = REQUIREMENT_CATEGORIES.DATA_CREATE;
      } else if (lower.includes('validat') || lower.includes('check') || lower.includes('rule') || lower.includes('require')) {
        category = REQUIREMENT_CATEGORIES.VALIDATION;
      } else if (lower.includes('display') || lower.includes('read') || lower.includes('list') || lower.includes('view')) {
        category = REQUIREMENT_CATEGORIES.DATA_READ;
      } else if (lower.includes('action') || lower.includes('release') || lower.includes('approve') || lower.includes('reject')) {
        category = REQUIREMENT_CATEGORIES.ACTION;
      } else if (lower.includes('auth') || lower.includes('pfcg') || lower.includes('role')) {
        category = REQUIREMENT_CATEGORIES.AUTHORIZATION;
      } else if (lower.includes('workflow') || lower.includes('ui') || lower.includes('screen')) {
        category = REQUIREMENT_CATEGORIES.UI_INTERACTION;
      }

      const isBrief = gapText.length < 25;
      const status = isBrief ? REQUIREMENT_STATUSES.NEEDS_CLARIFICATION : REQUIREMENT_STATUSES.DRAFT;

      const req = createRequirementRecord(
        {
          projectId,
          title: gapText.length > 60 ? `${gapText.slice(0, 57)}...` : gapText,
          description: gapText,
          requirementType: category === REQUIREMENT_CATEGORIES.AUTHORIZATION ? 'SECURITY' : 'FUNCTIONAL',
          category,
          priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
          status,
          evidenceClassification: EVIDENCE_CLASSIFICATIONS.INFERRED,
          sourceTransaction: assessment.tcode || project.sourceTransactionCode || null,
          acceptanceCriteria: [
            `Application enforces "${gapText}".`,
            'Fiori UI exposes relevant fields and actions for this requirement.'
          ],
          sourceType: REQUIREMENT_SOURCE_TYPES.FIT_GAP_FINDING,
          sourceAssessmentReference: assessment.id,
          relatedGapReference: gapRef,
          relatedEvidenceReferences: [
            assessment.tcode ? `SAP T-Code: ${assessment.tcode}` : null,
            assessment.targetRelease ? `Target: ${assessment.targetRelease}` : null
          ].filter(Boolean),
          cleanCoreImpact: 'TIER_2_CLOUD_DEVELOPMENT',
          developerNotes: `Imported from Discovery Assessment ${assessment.id}. Identified as critical functional gap.`
        },
        userContext
      );

      importedRequirements.push(req);
      existingGapRefs.add(gapRef);
      existingTitles.add(req.title.toLowerCase());
    }

    const updatedItems = [...existingItems, ...importedRequirements];
    const sourceIntel = project.assessmentContext?.sourceIntelligence || null;
    const { duplicates, conflicts } = this.intelligenceEngine.detectDuplicatesAndContradictions(updatedItems, sourceIntel);
    const summary = this.computeRequirementsSummary(updatedItems, conflicts);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      items: updatedItems,
      duplicates,
      conflicts,
      summary,
      status: updatedItems.length > 0 ? 'DRAFT_IN_PROGRESS' : 'EMPTY'
    };

    const patch = { requirementsSpec: nextSpec };
    if (project.lifecycleStatus === LIFECYCLE_STATUSES.DRAFT) {
      patch.lifecycleStatus = LIFECYCLE_STATUSES.REQUIREMENTS_IN_PROGRESS;
      patch.currentPhase = 'PHASE_2_REQUIREMENTS';
    }

    await this.projectStore.updateProject(projectId, patch, userContext);

    return {
      success: true,
      assessmentId: assessment.id,
      importedCount: importedRequirements.length,
      totalCount: updatedItems.length,
      importedRequirements,
      requirements: updatedItems
    };
  }

  /**
   * Executes lifecycle transitions on a requirement:
   * Actions: SUBMIT_FOR_REVIEW, CONFIRM, APPROVE, DEFER, REJECT, REQUEST_CLARIFICATION
   */
  async confirmRequirement(projectId, requirementId, action = 'CONFIRM', reason = '', userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const currentSpec = project.requirementsSpec || { specVersion: 1, items: [] };
    const items = [...(currentSpec.items || [])];
    const index = items.findIndex((r) => r.requirementId === requirementId);

    if (index === -1) {
      const err = new Error(`Requirement "${requirementId}" was not found in project "${projectId}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const req = { ...items[index] };
    const now = new Date().toISOString();
    const actorName = userContext?.name || userContext?.username || 'Lead SAP Architect';
    const normalizedAction = String(action).toUpperCase().trim();

    if (normalizedAction === 'SUBMIT_FOR_REVIEW') {
      req.status = REQUIREMENT_STATUSES.IN_REVIEW;
      req.confirmationStatus = 'IN_REVIEW';
    } else if (normalizedAction === 'CONFIRM' || normalizedAction === 'APPROVE') {
      const gateValidation = validateRequirementConfirmation(req, { comment: reason, reason });
      if (!gateValidation.isEligible) {
        const err = new Error(`Requirement confirmation blocked: ${gateValidation.issues.join('; ')}`);
        err.code = 'VALIDATION_ERROR';
        err.issues = gateValidation.issues;
        throw err;
      }

      if (normalizedAction === 'APPROVE') {
        req.status = REQUIREMENT_STATUSES.APPROVED;
        req.confirmationStatus = 'APPROVED';
        req.confirmedBy = req.confirmedBy || actorName;
        req.confirmedAt = req.confirmedAt || now;
        req.approvedBy = actorName;
        req.approvedAt = now;
      } else {
        req.status = REQUIREMENT_STATUSES.CONFIRMED;
        req.confirmationStatus = 'CONFIRMED';
        req.confirmedBy = actorName;
        req.confirmedAt = now;
      }
      req.deferralOrRejectionReason = null;
    } else if (normalizedAction === 'DEFER') {
      if (!reason || !reason.trim()) {
        const err = new Error('A documented reason is mandatory when deferring a requirement.');
        err.code = 'VALIDATION_ERROR';
        throw err;
      }
      req.status = REQUIREMENT_STATUSES.DEFERRED;
      req.confirmationStatus = 'DEFERRED';
      req.deferralOrRejectionReason = reason.trim();
    } else if (normalizedAction === 'REJECT') {
      if (!reason || !reason.trim()) {
        const err = new Error('A documented reason is mandatory when rejecting a requirement.');
        err.code = 'VALIDATION_ERROR';
        throw err;
      }
      req.status = REQUIREMENT_STATUSES.REJECTED;
      req.confirmationStatus = 'REJECTED';
      req.deferralOrRejectionReason = reason.trim();
    } else if (normalizedAction === 'REQUEST_CLARIFICATION') {
      req.status = REQUIREMENT_STATUSES.NEEDS_CLARIFICATION;
      req.confirmationStatus = 'UNCONFIRMED';
      if (reason && reason.trim()) {
        req.developerNotes = req.developerNotes
          ? `${req.developerNotes}\n[Clarification Needed]: ${reason.trim()}`
          : `[Clarification Needed]: ${reason.trim()}`;
      }
    } else {
      const err = new Error(`Invalid confirmation action "${action}". Allowed: SUBMIT_FOR_REVIEW, CONFIRM, APPROVE, DEFER, REJECT, REQUEST_CLARIFICATION.`);
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    req.updatedAt = now;
    req.version = (req.version || 1) + 1;
    items[index] = req;

    const sourceIntel = project.assessmentContext?.sourceIntelligence || null;
    const { duplicates, conflicts } = this.intelligenceEngine.detectDuplicatesAndContradictions(items, sourceIntel);
    const summary = this.computeRequirementsSummary(items, conflicts);

    const nextSpec = {
      ...currentSpec,
      specVersion: (currentSpec.specVersion || 1) + 1,
      items,
      duplicates,
      conflicts,
      summary,
      status: summary.isSpecApproved ? 'APPROVED' : (summary.isGateSatisfied ? 'CONFIRMED' : 'DRAFT_IN_PROGRESS')
    };

    const patch = { requirementsSpec: nextSpec };
    if (summary.isGateSatisfied && (project.lifecycleStatus === LIFECYCLE_STATUSES.REQUIREMENTS_IN_PROGRESS || project.lifecycleStatus === LIFECYCLE_STATUSES.DRAFT)) {
      patch.lifecycleStatus = LIFECYCLE_STATUSES.REQUIREMENTS_CONFIRMED;
    }

    await this.projectStore.updateProject(projectId, patch, userContext);

    return {
      success: true,
      requirement: req,
      summary
    };
  }

  /**
   * Server-side specification-level approval:
   * Transitions CONFIRMED requirements to APPROVED and persists spec approval metadata.
   */
  async approveRequirementsSpec(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const currentSpec = project.requirementsSpec || { specVersion: 1, items: [] };
    let items = [...(currentSpec.items || [])];
    const isCustomTcode = /^[ZY]/i.test(String(project.sourceTransactionCode || '').trim());
    if (isCustomTcode) {
      const isEvidenceBacked = (r) =>
        (Array.isArray(r.sourceFindingIds) && r.sourceFindingIds.length > 0) ||
        r.evidenceClassification === 'CUSTOMER_PROVIDED' ||
        (r.sourceType === 'MANUAL_INPUT' && r.evidenceClassification !== 'AI_INFERRED' && r.source !== 'DOMAIN_ARCHETYPE');
      const hasConfirmedEvidenceReq = items.some(
        (r) => !r.isSuperseded && isEvidenceBacked(r) && (r.status === REQUIREMENT_STATUSES.CONFIRMED || r.status === REQUIREMENT_STATUSES.APPROVED)
      );
      if (hasConfirmedEvidenceReq) {
        const supersedeNow = new Date().toISOString();
        items = items.map((r) =>
          !r.isSuperseded && !isEvidenceBacked(r) && r.status === REQUIREMENT_STATUSES.DRAFT
            ? { ...r, isSuperseded: true, supersededReason: 'Superseded in favor of customer evidence-backed requirements', updatedAt: supersedeNow }
            : r
        );
      }
    }
    const sourceIntel = project.assessmentContext?.sourceIntelligence || null;
    const { duplicates, conflicts } = this.intelligenceEngine.detectDuplicatesAndContradictions(items, sourceIntel);
    const summary = this.computeRequirementsSummary(items, conflicts);

    if (!summary.isGateSatisfied || summary.missingAcceptanceCriteriaCount > 0) {
      const parts = [];
      if (summary.mustHaveOutstandingCount > 0) {
        parts.push(`${summary.mustHaveOutstandingCount} MUST_HAVE unconfirmed (${summary.mustHaveOutstandingIds.join(', ')})`);
      }
      if (summary.missingAcceptanceCriteriaCount > 0) {
        parts.push(`${summary.missingAcceptanceCriteriaCount} missing acceptance criteria (${summary.missingAcceptanceCriteriaIds.join(', ')})`);
      }
      if (summary.needsClarificationCount > 0) {
        parts.push(`${summary.needsClarificationCount} needing clarification`);
      }
      if (summary.unresolvedCriticalConflicts > 0) {
        parts.push(`${summary.unresolvedCriticalConflicts} critical conflicts`);
      }
      const err = new Error(
        `Cannot approve Requirements Specification: ${parts.length > 0 ? parts.join('; ') : `confirmed=${summary.confirmedCount + summary.approvedCount}`}.`
      );
      err.code = 'VALIDATION_ERROR';
      err.details = {
        mustHaveOutstandingIds: summary.mustHaveOutstandingIds,
        missingAcceptanceCriteriaIds: summary.missingAcceptanceCriteriaIds
      };
      throw err;
    }

    const now = new Date().toISOString();
    const actorName = userContext?.name || userContext?.username || 'Lead SAP Architect';

    const approvedItems = items.map((r) => {
      if (!r.isSuperseded && r.status === REQUIREMENT_STATUSES.CONFIRMED) {
        return {
          ...r,
          status: REQUIREMENT_STATUSES.APPROVED,
          confirmationStatus: 'APPROVED',
          approvedBy: actorName,
          approvedAt: now,
          updatedAt: now
        };
      }
      return r;
    });

    const nextSpecVersion = (currentSpec.specVersion || 1) + 1;
    const nextSummary = this.computeRequirementsSummary(approvedItems, conflicts);
    const approval = {
      approved: true,
      approvedBy: actorName,
      approvedAt: now,
      specVersion: nextSpecVersion
    };

    const nextSpec = {
      ...currentSpec,
      specVersion: nextSpecVersion,
      items: approvedItems,
      duplicates,
      conflicts,
      summary: nextSummary,
      approval,
      status: 'APPROVED'
    };

    const patch = {
      requirementsSpec: nextSpec,
      lifecycleStatus:
        project.lifecycleStatus === LIFECYCLE_STATUSES.DRAFT ||
        project.lifecycleStatus === LIFECYCLE_STATUSES.REQUIREMENTS_IN_PROGRESS
          ? LIFECYCLE_STATUSES.REQUIREMENTS_CONFIRMED
          : project.lifecycleStatus
    };

    const updated = await this.projectStore.updateProject(projectId, patch, userContext);

    return {
      success: true,
      approval,
      summary: nextSummary,
      requirementsSpec: updated.requirementsSpec
    };
  }

  computeRequirementsSummary(items = [], conflicts = []) {
    const activeItems = (items || []).filter((r) => !r.isSuperseded);
    const totalCount = activeItems.length;
    let confirmedCount = 0;
    let approvedCount = 0;
    let humanEditedCount = 0;
    let inReviewCount = 0;
    let needsClarificationCount = 0;
    let deferredCount = 0;
    let rejectedCount = 0;
    let draftCount = 0;
    let mustHaveOutstandingCount = 0;
    const mustHaveOutstandingIds = [];
    const missingAcceptanceCriteriaIds = [];

    for (const r of activeItems) {
      if (r.status === REQUIREMENT_STATUSES.APPROVED) {
        approvedCount++;
      } else if (r.status === REQUIREMENT_STATUSES.CONFIRMED) {
        confirmedCount++;
      } else if (r.status === REQUIREMENT_STATUSES.IN_REVIEW) {
        inReviewCount++;
      } else if (r.status === REQUIREMENT_STATUSES.HUMAN_EDITED) {
        humanEditedCount++;
      } else if (r.status === REQUIREMENT_STATUSES.NEEDS_CLARIFICATION) {
        needsClarificationCount++;
      } else if (r.status === REQUIREMENT_STATUSES.DEFERRED) {
        deferredCount++;
      } else if (r.status === REQUIREMENT_STATUSES.REJECTED) {
        rejectedCount++;
      } else {
        draftCount++;
      }

      if (r.priority === REQUIREMENT_PRIORITIES.MUST_HAVE) {
        if (
          r.status === REQUIREMENT_STATUSES.DRAFT ||
          r.status === REQUIREMENT_STATUSES.HUMAN_EDITED ||
          r.status === REQUIREMENT_STATUSES.IN_REVIEW ||
          r.status === REQUIREMENT_STATUSES.NEEDS_CLARIFICATION
        ) {
          mustHaveOutstandingCount++;
          mustHaveOutstandingIds.push(r.requirementId);
        }
      }

      if (r.status !== REQUIREMENT_STATUSES.REJECTED && r.status !== REQUIREMENT_STATUSES.DEFERRED) {
        const criteria = Array.isArray(r.acceptanceCriteria) ? r.acceptanceCriteria : [];
        if (criteria.length === 0) {
          missingAcceptanceCriteriaIds.push(r.requirementId);
        }
      }
    }

    const unresolvedCriticalConflicts = (conflicts || []).filter((c) => c.severity === 'CRITICAL').length;
    const pendingCount = draftCount + humanEditedCount + inReviewCount + needsClarificationCount;
    const confirmedOrApprovedCount = confirmedCount + approvedCount;
    const isGateSatisfied =
      totalCount > 0 &&
      confirmedOrApprovedCount > 0 &&
      mustHaveOutstandingCount === 0 &&
      needsClarificationCount === 0 &&
      unresolvedCriticalConflicts === 0;
    const isSpecApproved = isGateSatisfied && approvedCount > 0 && confirmedCount === 0 && pendingCount === 0;
    const allConfirmedOrResolved = totalCount > 0 && pendingCount === 0;

    return {
      totalCount,
      confirmedCount,
      approvedCount,
      humanEditedCount,
      inReviewCount,
      needsClarificationCount,
      deferredCount,
      rejectedCount,
      draftCount,
      pendingCount,
      mustHaveOutstandingCount,
      mustHaveOutstandingIds,
      missingAcceptanceCriteriaCount: missingAcceptanceCriteriaIds.length,
      missingAcceptanceCriteriaIds,
      unresolvedCriticalConflicts,
      isGateSatisfied,
      isSpecApproved,
      allConfirmedOrResolved
    };
  }
}

export const defaultRequirementsService = new RequirementsService();
