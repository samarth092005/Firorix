import { BANNERS, type RequirementsStepId } from './requirementsDictionary';

export interface RequirementsStepContext {
  isCustomZTcode: boolean;
  finishedFilesCount: number;
  awaitingItemsCount: number;
  acceptedItemsCount: number;
  confirmedOrApprovedCount: number;
  confirmedFieldCount?: number;
  mustHaveUnconfirmedCount: number;
  missingAcceptanceCriteriaCount: number;
  unresolvedConflictsCount: number;
  floorplan: string | null;
  uiColumnsCount: number;
  isSpecApproved: boolean;
  isStaleApproval: boolean;
  uiApproved: boolean;
}

export interface StepExitEvaluation {
  canExit: boolean;
  missingReason: string | null;
}

export const ALL_STEPS: RequirementsStepId[] = ['upload', 'review', 'requirements', 'ui', 'approve'];
export const STANDARD_SAP_STEPS: RequirementsStepId[] = ['requirements', 'ui', 'approve'];

export function isRequirementsV2Enabled(
  searchParams: URLSearchParams | null | undefined,
  envFlag: string | undefined = (import.meta as any)?.env?.VITE_REQUIREMENTS_V2
): boolean {
  const override = searchParams?.get('ui');
  if (override === 'v1') return false;
  if (override === 'v2') return true;
  if (envFlag === 'false') return false;
  return true;
}

export function getVisibleSteps(isCustomZTcode: boolean): RequirementsStepId[] {
  return isCustomZTcode ? ALL_STEPS : STANDARD_SAP_STEPS;
}

export function evaluateNoEvidenceApprovalLock(ctx: Pick<RequirementsStepContext, 'isCustomZTcode' | 'isSpecApproved' | 'acceptedItemsCount'>): {
  locked: boolean;
  reason: string | null;
} {
  if (ctx.isCustomZTcode && ctx.isSpecApproved && ctx.acceptedItemsCount === 0) {
    return { locked: true, reason: BANNERS.APPROVED_NO_FILES };
  }
  return { locked: false, reason: null };
}

export function evaluateStepExitRule(step: RequirementsStepId, ctx: RequirementsStepContext): StepExitEvaluation {
  switch (step) {
    case 'upload': {
      if (ctx.finishedFilesCount >= 1) return { canExit: true, missingReason: null };
      return { canExit: false, missingReason: 'Upload and finish reading at least 1 file' };
    }
    case 'review': {
      if (ctx.awaitingItemsCount > 0) {
        return {
          canExit: false,
          missingReason: `${ctx.awaitingItemsCount} item${ctx.awaitingItemsCount === 1 ? '' : 's'} still need review`
        };
      }
      if (ctx.acceptedItemsCount === 0) {
        return { canExit: false, missingReason: 'Accept at least 1 found item to continue' };
      }
      return { canExit: true, missingReason: null };
    }
    case 'requirements': {
      if (ctx.mustHaveUnconfirmedCount > 0) {
        return { canExit: false, missingReason: `${ctx.mustHaveUnconfirmedCount} MUST_HAVE requirement(s) unconfirmed` };
      }
      if (ctx.missingAcceptanceCriteriaCount > 0) {
        return { canExit: false, missingReason: `${ctx.missingAcceptanceCriteriaCount} requirement(s) missing acceptance criteria` };
      }
      if (ctx.unresolvedConflictsCount > 0) {
        return { canExit: false, missingReason: `${ctx.unresolvedConflictsCount} unresolved conflict(s)` };
      }
      if (ctx.confirmedOrApprovedCount === 0) {
        return { canExit: false, missingReason: 'Confirm at least 1 requirement to continue' };
      }
      if (ctx.isCustomZTcode && (ctx.confirmedFieldCount ?? 0) < 1) {
        return { canExit: false, missingReason: 'Confirm at least 1 Field requirement to continue' };
      }
      return { canExit: true, missingReason: null };
    }
    case 'ui': {
      if (!ctx.floorplan) {
        return { canExit: false, missingReason: 'Choose a screen layout' };
      }
      if (ctx.uiColumnsCount < 1) {
        return { canExit: false, missingReason: 'Select at least 1 visible column' };
      }
      return { canExit: true, missingReason: null };
    }
    case 'approve': {
      const noEvidenceLock = evaluateNoEvidenceApprovalLock(ctx);
      if (noEvidenceLock.locked) {
        return { canExit: false, missingReason: noEvidenceLock.reason };
      }
      if (ctx.isCustomZTcode && (ctx.confirmedFieldCount ?? 0) < 1) {
        return { canExit: false, missingReason: 'Confirm at least 1 Field requirement before approval' };
      }
      const steps = getVisibleSteps(ctx.isCustomZTcode);
      for (const s of steps) {
        if (s === 'approve') continue;
        const evalRes = evaluateStepExitRule(s, ctx);
        if (!evalRes.canExit) return evalRes;
      }
      return { canExit: true, missingReason: null };
    }
  }
}

export function resolveDefaultRequirementsStep(ctx: RequirementsStepContext): RequirementsStepId {
  const noEvidenceLock = evaluateNoEvidenceApprovalLock(ctx);
  if (noEvidenceLock.locked) {
    return 'upload';
  }
  const isApprovedAndCurrent = ctx.isSpecApproved && !ctx.isStaleApproval && ctx.uiApproved;
  if (!ctx.isCustomZTcode) {
    return isApprovedAndCurrent ? 'approve' : 'requirements';
  }
  if (ctx.finishedFilesCount === 0) return 'upload';
  if (ctx.awaitingItemsCount > 0 || ctx.acceptedItemsCount === 0) return 'review';
  if (isApprovedAndCurrent && evaluateStepExitRule('approve', ctx).canExit) return 'approve';
  return 'requirements';
}

export function guardRequirementsStep(
  requestedStep: string | null | undefined,
  ctx: RequirementsStepContext
): {
  step: RequirementsStepId;
  redirected: boolean;
  notice: string | null;
} {
  const visible = getVisibleSteps(ctx.isCustomZTcode);
  const validRequested = visible.includes(requestedStep as RequirementsStepId)
    ? (requestedStep as RequirementsStepId)
    : null;

  if (!validRequested) {
    return {
      step: resolveDefaultRequirementsStep(ctx),
      redirected: Boolean(requestedStep),
      notice: requestedStep ? 'Moved to the current active step.' : null
    };
  }

  const targetIdx = visible.indexOf(validRequested);
  for (let i = 0; i < targetIdx; i++) {
    const priorStep = visible[i];
    const check = evaluateStepExitRule(priorStep, ctx);
    if (!check.canExit) {
      return {
        step: priorStep,
        redirected: true,
        notice: check.missingReason || 'Complete the earlier step first.'
      };
    }
  }

  return { step: validRequested, redirected: false, notice: null };
}
