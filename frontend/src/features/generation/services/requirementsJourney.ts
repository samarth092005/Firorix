/**
 * FioriX — Guided Requirements Journey & Single-Source Count Selectors (Sprint 17, S17-01)
 */

import type { GenerationRequirement } from '../types';

export type JourneyStage = 'evidence' | 'functional' | 'ui' | 'final-review';
export type BoxStatus = 'Not started' | 'In progress' | 'Approved' | 'Outdated';

export interface RequirementCounts {
  total: number;
  draft: number;
  confirmed: number;
  approved: number;
  confirmedOrApproved: number;
  actionableUnconfirmed: number;
  rejected: number;
  deferred: number;
  mustHaveUnconfirmed: number;
  missingAcceptanceCriteria: number;
  mustHaveUnconfirmedIds: string[];
  missingAcceptanceCriteriaIds: string[];
}

export function getRequirementCounts(requirements: GenerationRequirement[] = []): RequirementCounts {
  const active = (requirements || []).filter((r) => !r.isSuperseded);
  let draft = 0;
  let confirmed = 0;
  let approved = 0;
  let rejected = 0;
  let deferred = 0;
  let actionableUnconfirmed = 0;
  const mustHaveUnconfirmedIds: string[] = [];
  const missingAcceptanceCriteriaIds: string[] = [];

  for (const r of active) {
    if (r.status === 'APPROVED') {
      approved++;
    } else if (r.status === 'CONFIRMED') {
      confirmed++;
    } else if (r.status === 'REJECTED') {
      rejected++;
    } else if (r.status === 'DEFERRED') {
      deferred++;
    } else {
      actionableUnconfirmed++;
      if (r.status === 'DRAFT') draft++;
    }

    const excluded = r.status === 'REJECTED' || r.status === 'DEFERRED';
    if (!excluded) {
      const isConfirmedOrApproved = r.status === 'CONFIRMED' || r.status === 'APPROVED';
      if (r.priority === 'MUST_HAVE' && !isConfirmedOrApproved) {
        mustHaveUnconfirmedIds.push(r.requirementId);
      }
      const criteria = Array.isArray(r.acceptanceCriteria) ? r.acceptanceCriteria : [];
      if (criteria.length === 0) {
        missingAcceptanceCriteriaIds.push(r.requirementId);
      }
    }
  }

  return {
    total: active.length,
    draft,
    confirmed,
    approved,
    confirmedOrApproved: confirmed + approved,
    actionableUnconfirmed,
    rejected,
    deferred,
    mustHaveUnconfirmed: mustHaveUnconfirmedIds.length,
    missingAcceptanceCriteria: missingAcceptanceCriteriaIds.length,
    mustHaveUnconfirmedIds,
    missingAcceptanceCriteriaIds
  };
}

export function getBoxStatuses(params: {
  counts: RequirementCounts;
  isSpecApproved: boolean;
  isStaleApproval: boolean;
  uiApproved: boolean;
  hasUiPreferences: boolean;
}): { functionalStatus: BoxStatus; uiStatus: BoxStatus } {
  const { counts, isSpecApproved, isStaleApproval, uiApproved, hasUiPreferences } = params;

  const functionalStatus: BoxStatus = isStaleApproval
    ? 'Outdated'
    : isSpecApproved
      ? 'Approved'
      : counts.total > 0
        ? 'In progress'
        : 'Not started';

  const uiStatus: BoxStatus = uiApproved
    ? 'Approved'
    : hasUiPreferences
      ? 'In progress'
      : 'Not started';

  return { functionalStatus, uiStatus };
}

export interface JourneyEligibilityInput {
  isCustomZTcode: boolean;
  awaitingFindingsCount: number;
  totalFindingsCount: number;
  requirementsCount: number;
  confirmedRequirementsCount: number;
  mustHaveUnconfirmed?: number;
  missingAcceptanceCriteria?: number;
  functionalApproved: boolean;
  uiApproved: boolean;
  hasUiPreferences: boolean;
  isSpecApproved: boolean;
  isStaleApproval?: boolean;
  isGateSatisfied: boolean;
}

export interface JourneyEligibility {
  canApproveAndConfigure: boolean;
  approveAndConfigureReason: string | null;
  canEnterUiDesign: boolean;
  uiDesignLockReason: string | null;
  canFinalApprove: boolean;
  finalApproveReason: string | null;
  canUnlockDataModel: boolean;
  dataModelLockReason: string | null;
}

export function evaluateRequirementsJourney(input: JourneyEligibilityInput): JourneyEligibility {
  const canApproveAndConfigure = !input.isCustomZTcode || input.awaitingFindingsCount === 0;
  const approveAndConfigureReason = canApproveAndConfigure
    ? null
    : `Review ${input.awaitingFindingsCount} pending finding(s) before continuing to configuration.`;

  const functionalDone = input.functionalApproved || input.isGateSatisfied || input.confirmedRequirementsCount > 0;
  const canEnterUiDesign = functionalDone;
  const uiDesignLockReason = canEnterUiDesign
    ? null
    : 'Complete and confirm your Functional & Business Requirements before designing the UI.';

  const mustHaveCount = input.mustHaveUnconfirmed ?? 0;
  const missingAcCount = input.missingAcceptanceCriteria ?? 0;
  const isIncomplete = mustHaveCount > 0 || missingAcCount > 0;
  const isStale = Boolean(input.isStaleApproval);

  const uiDone = Boolean(input.uiApproved);
  const canFinalApprove = (!input.isSpecApproved || isStale) && input.isGateSatisfied && !isIncomplete && uiDone;
  const finalApproveReason = input.isSpecApproved && !isStale && !isIncomplete
    ? null
    : mustHaveCount > 0
      ? `${mustHaveCount} MUST_HAVE requirement(s) unconfirmed`
      : missingAcCount > 0
        ? `${missingAcCount} requirement(s) missing acceptance criteria`
        : !input.isGateSatisfied
          ? 'Confirm all draft functional requirements and resolve any blocking items first.'
          : !uiDone
            ? 'UI Design not approved'
            : null;

  // Next: CDS Model is enabled ONLY when BOTH boxes are approved and not stale/incomplete.
  const reasons: string[] = [];
  if (!input.isSpecApproved) reasons.push('Functional specification not approved');
  if (isStale) reasons.push('Functional approval is outdated — re-approve');
  if (mustHaveCount > 0) reasons.push(`${mustHaveCount} MUST_HAVE unconfirmed`);
  if (missingAcCount > 0) reasons.push(`${missingAcCount} missing acceptance criteria`);
  if (!uiDone) reasons.push('UI Design not approved');

  const canUnlockDataModel = reasons.length === 0;
  const dataModelLockReason = canUnlockDataModel ? null : reasons.join(' · ');

  return {
    canApproveAndConfigure,
    approveAndConfigureReason,
    canEnterUiDesign,
    uiDesignLockReason,
    canFinalApprove,
    finalApproveReason,
    canUnlockDataModel,
    dataModelLockReason
  };
}

export function getRequirementConflictFlags(
  requirements: Array<{
    requirementId: string;
    title: string;
    description?: string;
    category?: string;
    status?: string;
    isSuperseded?: boolean;
    sourceFindingIds?: string[];
    evidenceClassification?: string;
  }>,
  acceptedFindings: Array<{
    findingId: string;
    type?: string;
    value?: Record<string, unknown> | null;
    correctedValue?: Record<string, unknown> | null;
  }>,
  options: { isCustomZTcode: boolean; targetArchitecture?: string; isDraftEnabled?: boolean }
): Map<string, string> {
  const flags = new Map<string, string>();
  if (!options.isCustomZTcode) return flags;

  const corpus = acceptedFindings
    .map((f) => JSON.stringify(f.correctedValue || f.value || '').toLowerCase())
    .join(' ');
  const isCap = options.targetArchitecture === 'CAP' || options.targetArchitecture === 'SAP_CAP';
  const active = requirements.filter((r) => !r.isSuperseded && r.status !== 'REJECTED');

  const authReqs = active.filter((r) => r.category === 'AUTHORIZATION');
  const seenAuthIds = new Set<string>();

  for (const r of active) {
    const text = `${r.title || ''} ${r.description || ''}`.toLowerCase();
    const hasEvidenceLink = Array.isArray(r.sourceFindingIds) && r.sourceFindingIds.length > 0;
    if (hasEvidenceLink) continue;

    if (
      acceptedFindings.length > 0 &&
      /\b(purchasing order|purchase order|approvepurchaseorder|line item specification|quantities & units)\b/i.test(text) &&
      !/\b(purchase order|purchasing order|approvepurchaseorder)\b/i.test(corpus)
    ) {
      flags.set(r.requirementId, 'Possible conflict / not in evidence — Purchase Order template does not match customer evidence');
      continue;
    }

    if (
      /\b(draft handling|rap draft)\b/i.test(text) &&
      isCap &&
      options.isDraftEnabled !== true
    ) {
      flags.set(r.requirementId, 'Possible conflict / not in evidence — Draft handling conflicts with CAP non-draft stack');
      continue;
    }

    if (r.category === 'AUTHORIZATION' && authReqs.length > 1) {
      if (seenAuthIds.size > 0 && !hasEvidenceLink) {
        flags.set(r.requirementId, 'Possible conflict / not in evidence — Duplicate authorization requirement');
        continue;
      }
      seenAuthIds.add(r.requirementId);
    }

    if (acceptedFindings.length > 0 && !hasEvidenceLink && r.evidenceClassification === 'AI_INFERRED') {
      flags.set(r.requirementId, 'Inferred — not in customer evidence');
    }
  }

  return flags;
}
