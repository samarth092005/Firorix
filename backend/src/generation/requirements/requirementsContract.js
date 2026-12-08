/**
 * Fiorify — Generation Studio Requirements Data Contract & Schemas (GEN-03 + Sprint 2)
 *
 * Implements canonical schemas, enumerations, lifecycle semantics,
 * evidence/provenance separation, and validation for Requirements Intelligence.
 */

import crypto from 'node:crypto';

export const REQUIREMENT_CATEGORIES = Object.freeze({
  BUSINESS: 'BUSINESS',
  FUNCTIONAL: 'FUNCTIONAL',
  TECHNICAL: 'TECHNICAL',
  NON_FUNCTIONAL: 'NON_FUNCTIONAL',
  DATA_READ: 'DATA_READ',
  DATA_CREATE: 'DATA_CREATE',
  DATA_UPDATE: 'DATA_UPDATE',
  DATA_DELETE: 'DATA_DELETE',
  BUSINESS_RULE: 'BUSINESS_RULE',
  VALIDATION: 'VALIDATION',
  DETERMINATION: 'DETERMINATION',
  ACTION: 'ACTION',
  UI_INTERACTION: 'UI_INTERACTION',
  AUTHORIZATION: 'AUTHORIZATION',
  REPORTING: 'REPORTING',
  INTEGRATION: 'INTEGRATION',
  ERROR_HANDLING: 'ERROR_HANDLING',
  // Custom-transaction capture areas (Sprint 5)
  PROCESS: 'PROCESS',
  PERSONA: 'PERSONA',
  SCREEN: 'SCREEN',
  FIELD: 'FIELD',
  TABLE: 'TABLE',
  CALCULATION: 'CALCULATION',
  WORKFLOW: 'WORKFLOW',
  STATUS_LIFECYCLE: 'STATUS_LIFECYCLE',
  DATA_SOURCE: 'DATA_SOURCE',
  ACCEPTANCE_SCENARIO: 'ACCEPTANCE_SCENARIO',
  OTHER: 'OTHER'
});

export const REQUIREMENT_PRIORITIES = Object.freeze({
  MUST_HAVE: 'MUST_HAVE',
  SHOULD_HAVE: 'SHOULD_HAVE',
  NICE_TO_HAVE: 'NICE_TO_HAVE'
});

/**
 * Explicit Requirement Lifecycle States:
 * - DRAFT: Initial system/AI-generated candidate requirement, unedited and unreviewed.
 * - HUMAN_EDITED: Modified by a human user; preserved across AI regeneration.
 * - IN_REVIEW: Submitted for functional/architectural review.
 * - CONFIRMED: Individual requirement verified and accepted by reviewer.
 * - APPROVED: Governed specification-level baseline sign-off (frozen for downstream modelling).
 * - NEEDS_CLARIFICATION: Blocked on missing or contradictory information.
 * - DEFERRED: Intentionally postponed out of current scope with documented reason.
 * - REJECTED: Explicitly excluded with documented reason.
 */
export const REQUIREMENT_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  HUMAN_EDITED: 'HUMAN_EDITED',
  IN_REVIEW: 'IN_REVIEW',
  CONFIRMED: 'CONFIRMED',
  APPROVED: 'APPROVED',
  NEEDS_CLARIFICATION: 'NEEDS_CLARIFICATION',
  DEFERRED: 'DEFERRED',
  REJECTED: 'REJECTED'
});

/**
 * Evidence provenance classifications — strictly independent from AI confidence.
 */
export const EVIDENCE_CLASSIFICATIONS = Object.freeze({
  VERIFIED: 'VERIFIED',
  INFERRED: 'INFERRED',
  CUSTOMER_PROVIDED: 'CUSTOMER_PROVIDED',
  UNKNOWN: 'UNKNOWN'
});

export const CONFIDENCE_LEVELS = Object.freeze({
  HIGH: 'HIGH',
  MEDIUM: 'MEDIUM',
  LOW: 'LOW',
  NONE: 'NONE'
});

export const REQUIREMENT_SOURCE_TYPES = Object.freeze({
  DISCOVERY_ASSESSMENT: 'DISCOVERY_ASSESSMENT',
  FIT_GAP_FINDING: 'FIT_GAP_FINDING',
  TRANSACTION_INTELLIGENCE: 'TRANSACTION_INTELLIGENCE',
  AI_ARCHITECT: 'AI_ARCHITECT',
  MANUAL_INPUT: 'MANUAL_INPUT',
  DEVELOPER_REVIEW: 'DEVELOPER_REVIEW'
});

export const REQUIREMENT_TYPES = Object.freeze({
  FUNCTIONAL: 'FUNCTIONAL',
  NON_FUNCTIONAL: 'NON_FUNCTIONAL',
  SECURITY: 'SECURITY',
  INTEGRATION: 'INTEGRATION',
  REPORTING: 'REPORTING',
  DATA: 'DATA'
});

export const CLEAN_CORE_IMPACTS = Object.freeze({
  TIER_1_CORE_CLEAN: 'TIER_1_CORE_CLEAN',
  TIER_2_CLOUD_DEVELOPMENT: 'TIER_2_CLOUD_DEVELOPMENT',
  TIER_3_CLASSIC_EXT: 'TIER_3_CLASSIC_EXT',
  NOT_EVALUATED: 'NOT_EVALUATED'
});

export function isConfirmedOrApproved(status) {
  return status === REQUIREMENT_STATUSES.CONFIRMED || status === REQUIREMENT_STATUSES.APPROVED;
}

/**
 * Normalizes and creates a validated requirement object.
 */
export function createRequirementRecord(input = {}, userContext = null) {
  const title = String(input.title || '').trim();
  if (!title) {
    const err = new Error('Requirement title is required and cannot be empty.');
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const description = String(input.description || '').trim();
  if (!description) {
    const err = new Error('Requirement description is required.');
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const randSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const requirementId = input.requirementId || `REQ-${Date.now()}-${randSuffix}`;

  const category = REQUIREMENT_CATEGORIES[input.category] || REQUIREMENT_CATEGORIES.OTHER;
  const priority = REQUIREMENT_PRIORITIES[input.priority] || REQUIREMENT_PRIORITIES.SHOULD_HAVE;
  const status = REQUIREMENT_STATUSES[input.status] || REQUIREMENT_STATUSES.DRAFT;
  const sourceType = REQUIREMENT_SOURCE_TYPES[input.sourceType] || REQUIREMENT_SOURCE_TYPES.MANUAL_INPUT;
  const requirementType = REQUIREMENT_TYPES[input.requirementType] || REQUIREMENT_TYPES.FUNCTIONAL;
  const cleanCoreImpact = CLEAN_CORE_IMPACTS[input.cleanCoreImpact] || CLEAN_CORE_IMPACTS.TIER_2_CLOUD_DEVELOPMENT;

  // Evidence classification is strictly separated from confidence
  const defaultEvClass = sourceType === REQUIREMENT_SOURCE_TYPES.MANUAL_INPUT
    ? EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED
    : EVIDENCE_CLASSIFICATIONS.INFERRED;
  const evidenceClassification = EVIDENCE_CLASSIFICATIONS[input.evidenceClassification] || defaultEvClass;
  const confidence = CONFIDENCE_LEVELS[input.confidence] || (
    evidenceClassification === EVIDENCE_CLASSIFICATIONS.VERIFIED
      ? CONFIDENCE_LEVELS.HIGH
      : evidenceClassification === EVIDENCE_CLASSIFICATIONS.UNKNOWN
        ? CONFIDENCE_LEVELS.NONE
        : CONFIDENCE_LEVELS.MEDIUM
  );

  const now = new Date().toISOString();
  const actorName = userContext?.name || userContext?.username || input.createdBy || 'Lead SAP Architect';

  const rawCriteria = Array.isArray(input.acceptanceCriteria) ? input.acceptanceCriteria : [];
  const acceptanceCriteria = rawCriteria
    .map((c) => String(c).trim())
    .filter((c) => c.length > 0);

  const humanEdited = Boolean(
    input.humanEdited ||
    status === REQUIREMENT_STATUSES.HUMAN_EDITED ||
    sourceType === REQUIREMENT_SOURCE_TYPES.MANUAL_INPUT
  );

  return {
    id: requirementId,
    requirementId,
    projectId: input.projectId,
    title,
    description,
    requirementType,
    category,
    priority,
    status,
    acceptanceCriteria,
    sourceType,
    sourceTransaction: input.sourceTransaction || null,
    sourceAssessmentReference: input.sourceAssessmentReference || null,
    relatedGapReference: input.relatedGapReference || null,
    relatedEvidenceReferences: Array.isArray(input.relatedEvidenceReferences) ? input.relatedEvidenceReferences : [],
    evidenceClassification,
    confidence,
    assumptions: Array.isArray(input.assumptions) ? input.assumptions.map(String).filter(Boolean) : [],
    openQuestions: Array.isArray(input.openQuestions) ? input.openQuestions.map(String).filter(Boolean) : [],
    relatedCapabilities: Array.isArray(input.relatedCapabilities) ? input.relatedCapabilities.map(String).filter(Boolean) : [],
    dependencies: Array.isArray(input.dependencies) ? input.dependencies.map(String).filter(Boolean) : [],
    relatedEntities: Array.isArray(input.relatedEntities) ? input.relatedEntities : [],
    cleanCoreImpact,
    ruleSpec: input.ruleSpec && typeof input.ruleSpec === 'object' ? input.ruleSpec : null,
    // Structured specifications consumed by the canonical application specification (Sprint 7)
    fieldSpec: input.fieldSpec && typeof input.fieldSpec === 'object' ? input.fieldSpec : null,
    entitySpec: input.entitySpec && typeof input.entitySpec === 'object' ? input.entitySpec : null,
    actionSpec: input.actionSpec && typeof input.actionSpec === 'object' ? input.actionSpec : null,
    statusSpec: input.statusSpec && typeof input.statusSpec === 'object' ? input.statusSpec : null,
    personaSpec: input.personaSpec && typeof input.personaSpec === 'object' ? input.personaSpec : null,
    authSpec: input.authSpec && typeof input.authSpec === 'object' ? input.authSpec : null,
    serviceSpec: input.serviceSpec && typeof input.serviceSpec === 'object' ? input.serviceSpec : null,
    sourceFindingIds: Array.isArray(input.sourceFindingIds) ? input.sourceFindingIds.map(String) : [],
    developerNotes: input.developerNotes ? String(input.developerNotes).trim() : '',
    humanEdited,
    isSuperseded: Boolean(input.isSuperseded),
    supersededBy: input.supersededBy || null,
    supersededAt: input.supersededAt || null,
    confirmationStatus: status === REQUIREMENT_STATUSES.APPROVED
      ? 'APPROVED'
      : status === REQUIREMENT_STATUSES.CONFIRMED
        ? 'CONFIRMED'
        : status === REQUIREMENT_STATUSES.DEFERRED
          ? 'DEFERRED'
          : status === REQUIREMENT_STATUSES.REJECTED
            ? 'REJECTED'
            : status === REQUIREMENT_STATUSES.IN_REVIEW
              ? 'IN_REVIEW'
              : 'UNCONFIRMED',
    deferralOrRejectionReason: input.deferralOrRejectionReason || null,
    confirmedBy: isConfirmedOrApproved(status) ? (input.confirmedBy || actorName) : null,
    confirmedAt: isConfirmedOrApproved(status) ? (input.confirmedAt || now) : null,
    approvedBy: status === REQUIREMENT_STATUSES.APPROVED ? (input.approvedBy || actorName) : null,
    approvedAt: status === REQUIREMENT_STATUSES.APPROVED ? (input.approvedAt || now) : null,
    createdAt: input.createdAt || now,
    updatedAt: now,
    version: Number.isInteger(input.version) ? input.version : 1,
    versionHistory: Array.isArray(input.versionHistory) ? input.versionHistory : []
  };
}

/**
 * Validates a requirement against confirmation gate rules.
 */
export function validateRequirementConfirmation(requirement, options = {}) {
  const issues = [];

  if (!requirement.title || !requirement.title.trim()) {
    issues.push('Requirement title is missing or empty.');
  }

  const isEvidenceBacked = requirement.sourceType === 'CUSTOMER_EVIDENCE' ||
    (Array.isArray(requirement.sourceFindingIds) && requirement.sourceFindingIds.length > 0);
  const minDescLen = isEvidenceBacked ? 3 : 10;
  if (!requirement.description || requirement.description.trim().length < minDescLen) {
    issues.push('Requirement description is insufficient (minimum 10 characters required for architectural review).');
  }

  if (!Array.isArray(requirement.acceptanceCriteria) || requirement.acceptanceCriteria.length === 0) {
    issues.push('Mandatory acceptance criteria are missing. At least one explicit verifiable acceptance criterion is required.');
  }

  const hasResolutionComment = Boolean((options.comment && options.comment.trim()) || (options.reason && options.reason.trim()) || options.hasClarificationComment);
  if (requirement.status === REQUIREMENT_STATUSES.NEEDS_CLARIFICATION && !hasResolutionComment) {
    issues.push('Requirement is marked as NEEDS_CLARIFICATION. Clarification comment or justification must be provided before confirmation.');
  }

  return {
    isEligible: issues.length === 0,
    issues
  };
}
