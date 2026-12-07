import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Paperclip, AlertTriangle } from 'lucide-react';
import { GenerationProject, GenerationRequirement, StudioInternalView } from '../../types';
import { defaultFrontendGenerationProjectService } from '../../services/generationProjectService';
import { applicationClient, type EvidenceFinding, type EvidenceIntelligence } from '../../services/applicationService';
import { evidenceClient, type EvidenceItem } from '../../services/evidenceService';
import { getRequirementCounts, getRequirementConflictFlags } from '../../services/requirementsJourney';
import { BANNERS, STEP_META, type RequirementsStepId } from './requirementsDictionary';
import {
  evaluateNoEvidenceApprovalLock,
  evaluateStepExitRule,
  getVisibleSteps,
  guardRequirementsStep,
  type RequirementsStepContext
} from './requirementsSteps';
import { FilesDrawer, type DrawerFileItem } from './FilesDrawer';
import { StepUpload } from './StepUpload';
import { StepReview } from './StepReview';
import { StepRequirements, isEvidenceBackedRequirement } from './StepRequirements';
import { StepUiDesign, deriveUiFromEvidenceAndRequirements } from './StepUiDesign';
import { StepApprove } from './StepApprove';
import './requirementsTokens.css';

interface RequirementsV2ShellProps {
  project: GenerationProject;
  onProjectUpdated?: (updated: GenerationProject) => void;
  onNavigateView: (view: StudioInternalView) => void;
}

export const RequirementsV2Shell: React.FC<RequirementsV2ShellProps> = ({ project, onProjectUpdated, onNavigateView }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [requirements, setRequirements] = useState<GenerationRequirement[]>(project.requirementsSpec?.items || []);
  const [files, setFiles] = useState<EvidenceItem[]>([]);
  const [findings, setFindings] = useState<EvidenceFinding[]>([]);
  const [processing, setProcessing] = useState<EvidenceIntelligence['processing']>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [guardNotice, setGuardNotice] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);

  const isCustomZTcode = /^[ZY]/i.test((project.sourceTransactionCode || '').trim());

  const refreshAll = useCallback(async () => {
    const [reqRes, evRes, intelRes] = await Promise.all([
      defaultFrontendGenerationProjectService.listRequirements(project.projectId).catch(() => null),
      evidenceClient.list(project.projectId).catch(() => null),
      applicationClient.getIntelligence(project.projectId).catch(() => null)
    ]);
    if (reqRes?.requirements) setRequirements(reqRes.requirements);
    if (evRes?.items) setFiles(evRes.items);
    if (intelRes?.findings) setFindings(intelRes.findings);
    if (intelRes?.processing) setProcessing(intelRes.processing);
  }, [project.projectId]);

  useEffect(() => {
    let active = true;
    setIsLoaded(false);
    refreshAll().then(() => {
      if (active) setIsLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [refreshAll]);

  // P0 #1: Ensure every accepted/corrected found item has an evidence-backed Draft requirement
  const syncedFindingIdsRef = React.useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isLoaded) return;
    const linkedIds = new Set<string>();
    for (const r of requirements) {
      if (r.isSuperseded) continue;
      for (const fId of ((r as any).sourceFindingIds as string[] | undefined) || []) {
        linkedIds.add(fId);
      }
    }
    const unpromoted = findings.filter(
      (f) =>
        (f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED') &&
        !f.promotedRequirementId &&
        !linkedIds.has(f.findingId) &&
        !syncedFindingIdsRef.current.has(f.findingId)
    );
    if (unpromoted.length === 0) return;
    for (const f of unpromoted) syncedFindingIdsRef.current.add(f.findingId);
    Promise.all(
      unpromoted.map((f) =>
        applicationClient.promoteFinding(project.projectId, f.evidenceId, f.findingId).catch(() => null)
      )
    ).then(() => {
      void refreshAll();
    });
  }, [isLoaded, findings, requirements, project.projectId, refreshAll]);

  const evidenceBackedReqs = useMemo(
    () => requirements.filter((r) => !r.isSuperseded && isEvidenceBackedRequirement(r, isCustomZTcode)),
    [requirements, isCustomZTcode]
  );
  const counts = useMemo(() => getRequirementCounts(evidenceBackedReqs), [evidenceBackedReqs]);
  const acceptedFindings = useMemo(
    () => findings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED'),
    [findings]
  );
  const awaitingFindings = useMemo(
    () => findings.filter((f) => f.reviewStatus === 'PROPOSED'),
    [findings]
  );
  const conflictFlags = useMemo(
    () =>
      getRequirementConflictFlags(evidenceBackedReqs, acceptedFindings, {
        isCustomZTcode,
        targetArchitecture: (project as any).targetArchitecture,
        isDraftEnabled: (project.architectureSpec as any)?.isDraftEnabled
      }),
    [evidenceBackedReqs, acceptedFindings, isCustomZTcode, project]
  );

  const approvalMeta = (project.requirementsSpec as any)?.approval;
  const currentSpecVersion = Number((project.requirementsSpec as any)?.specVersion || 0);
  const approvedSpecVersion = Number(approvalMeta?.specVersion || 0);
  const isSpecApproved = Boolean(approvalMeta?.approved);
  const isStaleApproval = Boolean(isSpecApproved && approvedSpecVersion > 0 && currentSpecVersion > approvedSpecVersion);
  const uiPrefs = project.requirementsSpec?.uiPreferences;

  const finishedFilesCount = useMemo(
    () => files.filter((f) => (f.processingStatus || '').toUpperCase() !== 'FAILED').length,
    [files]
  );

  const derivedUi = useMemo(
    () => deriveUiFromEvidenceAndRequirements(evidenceBackedReqs, findings, isCustomZTcode, project.dataModelSpec?.entities || []),
    [evidenceBackedReqs, findings, isCustomZTcode, project.dataModelSpec]
  );
  const effectiveFloorplan = uiPrefs?.floorplan || 'LIST_REPORT_OBJECT_PAGE';
  const effectiveColumnsCount = Array.isArray((uiPrefs as any)?.visibleColumns)
    ? (uiPrefs as any).visibleColumns.length
    : derivedUi.columns.length;

  const confirmedFieldCount = useMemo(
    () => evidenceBackedReqs.filter((r) => r.category === 'FIELD' && (r.status === 'CONFIRMED' || r.status === 'APPROVED')).length,
    [evidenceBackedReqs]
  );

  const ctx: RequirementsStepContext = useMemo(
    () => ({
      isCustomZTcode,
      finishedFilesCount,
      awaitingItemsCount: awaitingFindings.length,
      acceptedItemsCount: acceptedFindings.length,
      confirmedOrApprovedCount: counts.confirmedOrApproved,
      confirmedFieldCount,
      mustHaveUnconfirmedCount: counts.mustHaveUnconfirmed,
      missingAcceptanceCriteriaCount: counts.missingAcceptanceCriteria,
      unresolvedConflictsCount: conflictFlags.size,
      floorplan: effectiveFloorplan,
      uiColumnsCount: effectiveColumnsCount,
      isSpecApproved,
      isStaleApproval,
      uiApproved: Boolean(uiPrefs?.uiApproved)
    }),
    [isCustomZTcode, finishedFilesCount, awaitingFindings.length, acceptedFindings.length, counts, confirmedFieldCount, conflictFlags.size, effectiveFloorplan, effectiveColumnsCount, isSpecApproved, isStaleApproval, uiPrefs]
  );

  const visibleSteps = useMemo(() => getVisibleSteps(isCustomZTcode), [isCustomZTcode]);
  const requestedStep = searchParams.get('step');
  const guardResult = useMemo(() => guardRequirementsStep(requestedStep, ctx), [requestedStep, ctx]);
  const currentStep = guardResult.step;

  useEffect(() => {
    if (!isLoaded) return;
    if (!requestedStep || guardResult.redirected) {
      if (guardResult.redirected && guardResult.notice) {
        setGuardNotice(guardResult.notice);
      }
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('view', 'requirements');
          next.set('step', currentStep);
          return next;
        },
        { replace: true }
      );
    }
  }, [isLoaded, requestedStep, guardResult.redirected, guardResult.notice, currentStep, setSearchParams]);

  const goToStep = (target: RequirementsStepId) => {
    setGuardNotice(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('view', 'requirements');
      next.set('step', target);
      return next;
    });
  };

  const stepIndex = visibleSteps.indexOf(currentStep);
  const prevStep = stepIndex > 0 ? visibleSteps[stepIndex - 1] : null;
  const nextStep = stepIndex < visibleSteps.length - 1 ? visibleSteps[stepIndex + 1] : null;
  const exitEval = evaluateStepExitRule(currentStep, ctx);
  const noEvidenceLock = evaluateNoEvidenceApprovalLock(ctx);
  const meta = STEP_META[currentStep];

  const drawerFiles: DrawerFileItem[] = useMemo(
    () =>
      files.map((f) => {
        const fnds = findings.filter((x) => x.evidenceId === f.evidenceId);
        return {
          evidenceId: f.evidenceId,
          originalFilename: f.originalFilename,
          sizeBytes: f.sizeBytes,
          detectedType: f.detectedType,
          reviewStatus: f.reviewStatus,
          findingCount: fnds.length,
          acceptedCount: fnds.filter((x) => x.reviewStatus === 'ACCEPTED' || x.reviewStatus === 'CORRECTED').length
        };
      }),
    [files, findings]
  );

  return (
    <div className="req-v2" data-testid="req-v2-root">
      {/* Single 5-step (or 3-step for Standard SAP) Stepper + Global Files Drawer trigger */}
      <nav className="req-v2-stepper" aria-label="Requirements steps" data-testid="req-v2-stepper">
        <div className="req-v2-steps">
          {visibleSteps.map((sId, idx) => {
            const sMeta = STEP_META[sId];
            const isActive = sId === currentStep;
            const sExit = evaluateStepExitRule(sId, ctx);
            const isDone = idx < stepIndex && sExit.canExit;
            return (
              <button
                key={sId}
                type="button"
                data-testid={`req-v2-step-${sId}`}
                aria-current={isActive ? 'step' : undefined}
                className={`req-v2-step-btn ${isActive ? 'active' : isDone ? 'done' : ''}`}
                onClick={() => goToStep(sId)}
              >
                <span>{idx + 1}.</span>
                <span>{sMeta.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="req-v2-btn-secondary"
          data-testid="req-v2-files-btn"
          onClick={() => setDrawerOpen(true)}
        >
          <Paperclip size={14} />
          <span>Files ({files.length})</span>
        </button>
      </nav>

      {/* Banners (guard notice / no-evidence lock / stale approval) */}
      {guardNotice && (
        <div className="req-v2-banner-info" role="status" data-testid="req-v2-guard-notice">
          <span>{guardNotice}</span>
        </div>
      )}

      {noEvidenceLock.locked && (
        <div className="req-v2-banner-warn" role="alert" data-testid="req-v2-no-files-banner">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={16} />
            <span>{noEvidenceLock.reason}</span>
          </span>
        </div>
      )}

      {!noEvidenceLock.locked && isStaleApproval && (
        <div className="req-v2-banner-warn" role="status" data-testid="req-v2-stale-banner">
          <span>{BANNERS.STALE_APPROVAL}</span>
        </div>
      )}

      {/* Page Title (H1) + One-Line Plain-Language Hint */}
      <header className="req-v2-header">
        <h1 className="req-v2-h1" data-testid="req-v2-title">
          {meta.title}
        </h1>
        <p className="req-v2-hint" data-testid="req-v2-hint">
          {meta.hint}
        </p>
      </header>

      {/* Step Content */}
      {currentStep === 'upload' ? (
        <StepUpload
          projectId={project.projectId}
          files={files}
          findings={findings}
          processing={processing}
          onRefresh={refreshAll}
        />
      ) : currentStep === 'review' ? (
        <StepReview
          projectId={project.projectId}
          files={files}
          findings={findings}
          processing={processing}
          requirements={requirements}
          onRefresh={refreshAll}
          onNavigateToRequirement={() => goToStep('requirements')}
        />
      ) : currentStep === 'requirements' ? (
        <StepRequirements
          project={project}
          requirements={requirements}
          files={files}
          findings={findings}
          isCustomZTcode={isCustomZTcode}
          onRefresh={refreshAll}
          onOpenFilesDrawer={() => setDrawerOpen(true)}
        />
      ) : currentStep === 'ui' ? (
        <StepUiDesign
          project={project}
          requirements={evidenceBackedReqs}
          findings={findings}
          isCustomZTcode={isCustomZTcode}
          onProjectUpdated={(updated) => onProjectUpdated?.(updated)}
        />
      ) : (
        <StepApprove
          project={project}
          requirements={evidenceBackedReqs}
          files={files}
          findings={findings}
          isCustomZTcode={isCustomZTcode}
          isApprovedAndCurrent={isSpecApproved && !isStaleApproval && Boolean(uiPrefs?.uiApproved) && !noEvidenceLock.locked}
          onEditRequirements={() => goToStep('requirements')}
        />
      )}

      {approveError && (
        <div role="alert" style={{ padding: 'var(--req-space-2) var(--req-space-3)', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-danger-bg)', color: 'var(--req-danger-fg)', fontSize: 'var(--req-fs-caption)' }}>
          {approveError}
        </div>
      )}

      {/* Sticky Footer: Back (secondary) ... status text ... ONE primary button */}
      <footer className="req-v2-footer" data-testid="req-v2-footer">
        <button
          type="button"
          className="req-v2-btn-secondary"
          data-testid="req-v2-back-btn"
          disabled={!prevStep || approving}
          onClick={() => {
            if (prevStep) goToStep(prevStep);
          }}
        >
          <ArrowLeft size={14} />
          <span>Back</span>
        </button>

        <div className="req-v2-footer-status" data-testid="req-v2-footer-status">
          {exitEval.canExit ? `Ready for ${nextStep ? STEP_META[nextStep].label : isCustomZTcode ? 'Build' : 'CDS Model'}` : exitEval.missingReason}
        </div>

        <button
          type="button"
          className="req-v2-btn-primary"
          data-testid="req-v2-primary-btn"
          disabled={!exitEval.canExit || approving}
          title={exitEval.missingReason || meta.primaryCta}
          onClick={async () => {
            if (!exitEval.canExit || approving) return;
            if (nextStep) {
              goToStep(nextStep);
              return;
            }
            // Step 5: Single unified approval (approveRequirementsSpec + uiApproved)
            const targetAfterApprove: StudioInternalView = isCustomZTcode ? 'ui-generator' : 'data-model';
            const isAlreadyApprovedAndCurrent = isSpecApproved && !isStaleApproval && Boolean(uiPrefs?.uiApproved) && !noEvidenceLock.locked;
            if (isAlreadyApprovedAndCurrent) {
              onNavigateView(targetAfterApprove);
              return;
            }
            setApproving(true);
            setApproveError(null);
            try {
              const prevUiPrefs = project.requirementsSpec?.uiPreferences || {};
              const nextUiPrefs = {
                ...prevUiPrefs,
                floorplan: effectiveFloorplan,
                uiApproved: true,
                uiApprovedAt: new Date().toISOString()
              };
              const updatedUi = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                requirementsSpec: { ...project.requirementsSpec, uiPreferences: nextUiPrefs }
              });
              try {
                const approvedRes = await defaultFrontendGenerationProjectService.approveRequirementsSpec(project.projectId);
                onProjectUpdated?.({
                  ...updatedUi,
                  requirementsSpec: { ...approvedRes.requirementsSpec, uiPreferences: nextUiPrefs }
                });
                onNavigateView(targetAfterApprove);
              } catch (specErr: any) {
                // Roll back uiApproved if approveRequirementsSpec failed
                await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                  requirementsSpec: { ...project.requirementsSpec, uiPreferences: prevUiPrefs }
                }).catch(() => {});
                throw specErr;
              }
            } catch (err: any) {
              setApproveError(err?.message || 'Approval failed.');
            } finally {
              setApproving(false);
            }
          }}
        >
          <span>{approving ? 'Approving…' : meta.primaryCta}</span>
          <ArrowRight size={14} />
        </button>
      </footer>

      <FilesDrawer open={drawerOpen} files={drawerFiles} onClose={() => setDrawerOpen(false)} />
    </div>
  );
};
