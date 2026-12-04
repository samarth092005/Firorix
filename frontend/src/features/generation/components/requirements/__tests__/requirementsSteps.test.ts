import { describe, it, expect } from 'vitest';
import {
  evaluateNoEvidenceApprovalLock,
  evaluateStepExitRule,
  getVisibleSteps,
  guardRequirementsStep,
  isRequirementsV2Enabled,
  resolveDefaultRequirementsStep,
  type RequirementsStepContext
} from '../requirementsSteps';
import { BANNERS } from '../requirementsDictionary';

const baseCtx: RequirementsStepContext = {
  isCustomZTcode: true,
  finishedFilesCount: 2,
  awaitingItemsCount: 0,
  acceptedItemsCount: 10,
  confirmedOrApprovedCount: 5,
  confirmedFieldCount: 2,
  mustHaveUnconfirmedCount: 0,
  missingAcceptanceCriteriaCount: 0,
  unresolvedConflictsCount: 0,
  floorplan: 'LIST_REPORT_OBJECT_PAGE',
  uiColumnsCount: 4,
  isSpecApproved: false,
  isStaleApproval: false,
  uiApproved: false
};

describe('Requirements V2 — Feature Flag, Step Resolution, Exit Rules, Guards & No-Evidence Lock', () => {
  it('respects VITE_REQUIREMENTS_V2 default-on and ?ui=v1 / ?ui=v2 overrides', () => {
    expect(isRequirementsV2Enabled(new URLSearchParams(''), undefined)).toBe(true);
    expect(isRequirementsV2Enabled(new URLSearchParams(''), 'false')).toBe(false);
    expect(isRequirementsV2Enabled(new URLSearchParams('ui=v2'), 'false')).toBe(true);
    expect(isRequirementsV2Enabled(new URLSearchParams('ui=v1'), 'true')).toBe(false);
  });

  it('hides Steps 1-2 for Standard SAP and shows all 5 for Custom Z*/Y*', () => {
    expect(getVisibleSteps(true)).toEqual(['upload', 'review', 'requirements', 'ui', 'approve']);
    expect(getVisibleSteps(false)).toEqual(['requirements', 'ui', 'approve']);
  });

  it('resolves default step correctly based on project state', () => {
    expect(resolveDefaultRequirementsStep({ ...baseCtx, finishedFilesCount: 0 })).toBe('upload');
    expect(resolveDefaultRequirementsStep({ ...baseCtx, awaitingItemsCount: 3 })).toBe('review');
    expect(resolveDefaultRequirementsStep({ ...baseCtx, acceptedItemsCount: 0 })).toBe('review');
    expect(resolveDefaultRequirementsStep(baseCtx)).toBe('requirements');
    expect(
      resolveDefaultRequirementsStep({
        ...baseCtx,
        isSpecApproved: true,
        isStaleApproval: false,
        uiApproved: true
      })
    ).toBe('approve');
    expect(resolveDefaultRequirementsStep({ ...baseCtx, isCustomZTcode: false, finishedFilesCount: 0 })).toBe('requirements');
  });

  it('enforces exit rules for all 5 steps with exact missing reasons', () => {
    expect(evaluateStepExitRule('upload', { ...baseCtx, finishedFilesCount: 0 })).toEqual({
      canExit: false,
      missingReason: 'Upload and finish reading at least 1 file'
    });
    expect(evaluateStepExitRule('review', { ...baseCtx, awaitingItemsCount: 2 })).toEqual({
      canExit: false,
      missingReason: '2 items still need review'
    });
    expect(evaluateStepExitRule('requirements', { ...baseCtx, mustHaveUnconfirmedCount: 3 })).toEqual({
      canExit: false,
      missingReason: '3 MUST_HAVE requirement(s) unconfirmed'
    });
    expect(evaluateStepExitRule('ui', { ...baseCtx, floorplan: null })).toEqual({
      canExit: false,
      missingReason: 'Choose a screen layout'
    });
    expect(evaluateStepExitRule('approve', baseCtx).canExit).toBe(true);
    expect(evaluateStepExitRule('requirements', { ...baseCtx, confirmedFieldCount: 0 })).toEqual({
      canExit: false,
      missingReason: 'Confirm at least 1 Field requirement to continue'
    });
    expect(evaluateStepExitRule('approve', { ...baseCtx, confirmedFieldCount: 0 })).toEqual({
      canExit: false,
      missingReason: 'Confirm at least 1 Field requirement before approval'
    });
    expect(evaluateStepExitRule('requirements', { ...baseCtx, isCustomZTcode: false, confirmedFieldCount: 0 }).canExit).toBe(true);
  });

  it('redirects deep links to earliest unmet prerequisite step with notice', () => {
    const res = guardRequirementsStep('approve', { ...baseCtx, awaitingItemsCount: 4 });
    expect(res.redirected).toBe(true);
    expect(res.step).toBe('review');
    expect(res.notice).toBe('4 items still need review');

    const ok = guardRequirementsStep('ui', baseCtx);
    expect(ok.redirected).toBe(false);
    expect(ok.step).toBe('ui');
  });

  it('locks Custom Z*/Y* projects approved with 0 accepted found items', () => {
    const lock = evaluateNoEvidenceApprovalLock({
      isCustomZTcode: true,
      isSpecApproved: true,
      acceptedItemsCount: 0
    });
    expect(lock.locked).toBe(true);
    expect(lock.reason).toBe(BANNERS.APPROVED_NO_FILES);
    expect(
      resolveDefaultRequirementsStep({
        ...baseCtx,
        finishedFilesCount: 0,
        acceptedItemsCount: 0,
        isSpecApproved: true,
        uiApproved: true
      })
    ).toBe('upload');
  });
});
