import React from 'react';
import {
  FolderKanban,
  FileText,
  Database,
  Cpu,
  ShieldCheck,
  Code2,
  LayoutTemplate,
  CheckCircle2,
  PackageCheck,
  Send,
  Wrench,
  Check,
  Lock,
  LucideIcon
} from 'lucide-react';
import { GenerationProject, StudioInternalView } from '../types';
import { evaluateRequirementsJourney, getRequirementCounts } from '../services/requirementsJourney';

interface StudioNavigationProps {
  activeView: StudioInternalView;
  onSelectView: (view: StudioInternalView) => void;
  hasActiveProject: boolean;
  project?: GenerationProject | null;
  viewMode?: 'TECHNICAL' | 'BUSINESS';
}

interface SubItem {
  id: StudioInternalView;
  label: string;
  icon: LucideIcon;
}

interface StageDefinition {
  id: number;
  title: string;
  subtitle: string;
  views: StudioInternalView[];
  defaultView: StudioInternalView;
  subItems: SubItem[];
}

const STAGES: StageDefinition[] = [
  {
    id: 1,
    title: 'Scope & UI',
    subtitle: 'Requirements & Layout',
    views: ['requirements'],
    defaultView: 'requirements',
    subItems: []
  },
  {
    id: 2,
    title: 'Data Model',
    subtitle: 'Tables & Fields',
    views: ['data-model'],
    defaultView: 'data-model',
    subItems: []
  },
  {
    id: 3,
    title: 'App Setup & Access',
    subtitle: 'Behavior, Roles & Checks',
    views: ['architecture', 'spec-lifecycle', 'application-spec'],
    defaultView: 'architecture',
    subItems: [
      { id: 'architecture', label: 'Setup & Readiness', icon: ShieldCheck }
    ]
  },
  {
    id: 4,
    title: 'Build & Preview',
    subtitle: 'Generate & Live Sandbox',
    views: ['abap-generator', 'ui-generator', 'preview-validation'],
    defaultView: 'abap-generator',
    subItems: [
      { id: 'abap-generator', label: 'Build App', icon: Code2 },
      { id: 'preview-validation', label: 'Live Preview', icon: CheckCircle2 }
    ]
  },
  {
    id: 5,
    title: 'Export & Handover',
    subtitle: 'ZIP & CF Runbook',
    views: ['review-export', 'deployment'],
    defaultView: 'review-export',
    subItems: []
  }
];

export const StudioNavigation: React.FC<StudioNavigationProps> = ({
  activeView,
  onSelectView,
  hasActiveProject,
  project,
  viewMode = 'TECHNICAL'
}) => {
  const isDashboard = activeView === 'projects';
  const isEnvironment = activeView === 'environment';

  // Find stage containing the active view, defaulting to Stage 1 if unknown or in environment
  const currentStage = STAGES.find((s) => s.views.includes(activeView)) || STAGES[0];
  // Specification & Design runs automatically behind Build; hide the manual sub-tab from main navigation.
  const isCustom = project?.generationMode
    ? project.generationMode === 'CUSTOM_EVIDENCE'
    : /^[ZY]/i.test(String(project?.sourceTransactionCode || '').trim());
  const visibleSubItems = currentStage.subItems.filter((sub) => sub.id !== 'application-spec');
  const journey = project
    ? (() => {
        const reqs = project.requirementsSpec?.items || [];
        const counts = getRequirementCounts(reqs);
        const specAny = project.requirementsSpec as any;
        const currentVer = specAny?.version ?? specAny?.specVersion ?? 1;
        const approvedVer = specAny?.approvedSpecVersion ?? specAny?.approval?.specVersion;
        const isSpecApproved = Boolean(specAny?.approvedAt || specAny?.approval?.approved);
        const isStale = isSpecApproved && approvedVer !== undefined && currentVer > approvedVer;
        const evItems = ((project as any).evidenceRegister?.items || []) as Array<{ extraction?: { findings?: Array<{ reviewStatus?: string }> } }>;
        const acceptedFindingsCount = evItems.flatMap((i) => i?.extraction?.findings || []).filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length;
        const noEvidenceLock = isCustom && isSpecApproved && acceptedFindingsCount === 0 && counts.confirmedOrApproved === 0;
        const isGateSatisfied =
          counts.mustHaveUnconfirmed === 0 &&
          counts.missingAcceptanceCriteria === 0 &&
          counts.confirmedOrApproved > 0;
        return evaluateRequirementsJourney({
          isCustomZTcode: isCustom,
          totalFindingsCount: acceptedFindingsCount,
          awaitingFindingsCount: 0,
          requirementsCount: counts.total,
          confirmedRequirementsCount: counts.confirmedOrApproved,
          mustHaveUnconfirmed: counts.mustHaveUnconfirmed,
          missingAcceptanceCriteria: counts.missingAcceptanceCriteria,
          functionalApproved: isSpecApproved && !isStale && !noEvidenceLock && counts.mustHaveUnconfirmed === 0 && counts.missingAcceptanceCriteria === 0,
          uiApproved: Boolean(project.requirementsSpec?.uiPreferences?.uiApproved) && !noEvidenceLock,
          hasUiPreferences: Boolean(project.requirementsSpec?.uiPreferences?.floorplan),
          isSpecApproved: isSpecApproved && !noEvidenceLock,
          isStaleApproval: isStale,
          isGateSatisfied
        });
      })()
    : null;

  // Helper to determine stage completion from canonical project status
  const isStageCompleted = (stageId: number): boolean => {
    if (!project) return false;
    const rawRegistry = project.artifactRegistry?.artifacts;
    const artifacts: any[] = rawRegistry
      ? (Array.isArray(rawRegistry) ? rawRegistry : Object.values(rawRegistry))
      : [];
    const hasArtifacts = artifacts.length > 0;
    const lifecycle = project.lifecycleStatus || '';

    const hasEntities = (project.dataModelSpec?.entities?.length || 0) > 0;

    switch (stageId) {
      case 1:
        return Boolean(journey?.canUnlockDataModel);
      case 2:
        return (
          hasEntities &&
          Boolean(journey?.canUnlockDataModel) &&
          (project.dataModelSpec?.status === 'VALIDATED' ||
            ['DATA_MODEL_VALIDATED', 'APPROVED_FOR_GENERATION', 'READY_FOR_GENERATION', 'GENERATED', 'VALIDATION_COMPLETED', 'EXPORTED'].includes(lifecycle) ||
            hasArtifacts)
        );
      case 3:
        return Boolean(project.approvedBy) || lifecycle === 'APPROVED_FOR_GENERATION' || lifecycle === 'READY_FOR_GENERATION' || lifecycle === 'GENERATED' || lifecycle === 'VALIDATION_COMPLETED' || lifecycle === 'EXPORTED';
      case 4:
        return (lifecycle === 'GENERATED' || lifecycle === 'VALIDATION_COMPLETED' || lifecycle === 'EXPORTED') || (hasArtifacts && Boolean(journey?.canUnlockDataModel));
      case 5:
        return lifecycle === 'EXPORTED' || Boolean(project.reviewRecord);
      default:
        return false;
    }
  };

  const isSubCompleted = (subId: StudioInternalView): boolean => {
    if (!project) return false;
    const rawRegistry = project.artifactRegistry?.artifacts;
    const artifacts: any[] = rawRegistry
      ? (Array.isArray(rawRegistry) ? rawRegistry : Object.values(rawRegistry))
      : [];
    const hasArtifacts = artifacts.length > 0;
    const reqItems = project.requirementsSpec?.items || [];
    switch (subId) {
      case 'requirements':
        return reqItems.length > 0 && reqItems.every((r) => r.status === 'CONFIRMED' || r.status === 'DEFERRED');
      case 'data-model':
        return (project.dataModelSpec?.entities?.length || 0) > 0;
      case 'architecture':
        return Boolean(project.architectureSpec);
      case 'spec-lifecycle':
        return isStageCompleted(3);
      case 'application-spec':
        return Boolean((project.applicationSpec?.versions as Array<{ status?: string }> | undefined)?.some((v) => v.status === 'APPROVED')) && Boolean(project.applicationDesign?.current);
      case 'abap-generator':
      case 'ui-generator':
        return hasArtifacts;
      case 'preview-validation':
        return project.lifecycleStatus === 'VALIDATION_COMPLETED' || project.lifecycleStatus === 'EXPORTED';
      case 'review-export':
        return project.lifecycleStatus === 'EXPORTED';
      default:
        return false;
    }
  };

  // Dashboard & Launchpad already have their own clean canvas
  if (isDashboard || activeView === 'launchpad') {
    return null;
  }

  return (
    <div className="studio-stepper-container" aria-label="Generation Studio 5-Stage Stepper Navigation">
      {/* ========================================================================= */}
      {/* TIER 1: 5-STAGE PIPELINE STEPPER                                          */}
      {/* ========================================================================= */}
      <div className="studio-stage-stepper" role="tablist" aria-label="Generation Pipeline">
        {STAGES.map((stage) => {
          const isActiveStage = currentStage.id === stage.id && !isEnvironment;
          const isLocked = isCustom && stage.id > 1 && !journey?.canUnlockDataModel;
          const isCompleted = !isLocked && isStageCompleted(stage.id);

          return (
            <button
              key={stage.id}
              type="button"
              role="tab"
              aria-selected={isActiveStage}
              disabled={!hasActiveProject || isLocked}
              onClick={() => {
                if (isLocked) return;
                // If clicked, open the stage's default view (custom Z*/Y* Build goes directly to ApplicationBuildPanel)
                if (!isActiveStage) {
                  onSelectView(stage.id === 4 && isCustom ? 'ui-generator' : stage.defaultView);
                }
              }}
              className={`studio-stage-step ${isActiveStage ? 'active' : ''} ${isCompleted ? 'completed' : ''}`}
              title={isLocked ? (journey?.dataModelLockReason || 'Approve Functional & UI Design first') : stage.subtitle}
              style={isLocked ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
            >
              <div className="studio-step-indicator">
                {isLocked ? <Lock size={12} /> : isCompleted ? <Check size={14} strokeWidth={2.5} /> : stage.id}
              </div>
              <div className="studio-step-text">
                <span className="studio-step-title">{stage.id === 6 && isCustom ? 'Export' : stage.title}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* ========================================================================= */}
      {/* TIER 2: FOCUSED SUB-VIEW PILL SWITCHER                                     */}
      {/* ========================================================================= */}
      {!isEnvironment && visibleSubItems.length > 1 && (
        <div className="studio-pill-bar">
          <div className="studio-pills-group" role="tablist" aria-label="Stage Workspace Views">
            {visibleSubItems.map((sub) => {
              const SubIcon = sub.icon;
              const isSubActive = activeView === sub.id;
              const subDone = isSubCompleted(sub.id);
              const isDisabled = sub.id === 'deployment';

              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={isSubActive}
                  disabled={isDisabled}
                  onClick={() => {
                    if (!isDisabled) onSelectView(sub.id);
                  }}
                  className={`studio-pill-btn ${isSubActive ? 'active' : ''}`}
                  title={isDisabled ? 'SAP DEV Deployment is currently On Hold / Coming Soon' : `Open ${sub.label}`}
                  style={isDisabled ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                >
                  <SubIcon size={14} />
                  <span>{sub.label}</span>
                  {subDone && !isSubActive && !isDisabled && (
                    <Check size={12} strokeWidth={2.5} color="#16A34A" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
