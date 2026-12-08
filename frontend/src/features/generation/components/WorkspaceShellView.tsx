import React, { Suspense, lazy } from 'react';
import {
  FileText,
  Database,
  Cpu,
  Code2,
  LayoutTemplate,
  CheckCircle2,
  PackageCheck,
  Send,
  Wrench,
  AlertCircle,
  HardDrive,
  Info,
  Layers,
  ArrowRight,
  LucideIcon
} from 'lucide-react';
import { GenerationProject, StudioInternalView } from '../types';
import { LaunchpadView } from './LaunchpadView';
import { isCustomTransaction } from './ApplicationLifecyclePanels';
import { defaultFrontendGenerationProjectService } from '../services/generationProjectService';

const RequirementsDesigner = lazy(() => import('./RequirementsDesigner').then((m) => ({ default: m.RequirementsDesigner })));
const DataModelDesigner = lazy(() => import('./DataModelDesigner').then((m) => ({ default: m.DataModelDesigner })));
const PreviewValidationView = lazy(() => import('./PreviewValidationView').then((m) => ({ default: m.PreviewValidationView })));
const ReviewExportView = lazy(() => import('./ReviewExportView').then((m) => ({ default: m.ReviewExportView })));
const ToolchainView = lazy(() => import('./ToolchainView').then((m) => ({ default: m.ToolchainView })));
const DeploymentWorkspaceView = lazy(() => import('./DeploymentWorkspaceView').then((m) => ({ default: m.DeploymentWorkspaceView })));
const BuildWorkspaceView = lazy(() => import('./BuildWorkspaceView').then((m) => ({ default: m.BuildWorkspaceView })));
const SpecificationDesignView = lazy(() => import('./ApplicationLifecyclePanels').then((m) => ({ default: m.SpecificationDesignView })));
const ApplicationBuildPanel = lazy(() => import('./ApplicationLifecyclePanels').then((m) => ({ default: m.ApplicationBuildPanel })));
const ApplicationRuntimePanel = lazy(() => import('./ApplicationLifecyclePanels').then((m) => ({ default: m.ApplicationRuntimePanel })));
const ApplicationExportPanel = lazy(() => import('./ApplicationLifecyclePanels').then((m) => ({ default: m.ApplicationExportPanel })));
const ArchitectureAndGatesView = lazy(() => import('./ArchitectureAndGatesView').then((m) => ({ default: m.ArchitectureAndGatesView })));

const StageFallback: React.FC = () => (
  <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
    <div className="studio-skeleton" style={{ height: '56px', width: '100%' }} />
    <div className="studio-skeleton" style={{ height: '240px', width: '100%' }} />
  </div>
);

interface WorkspaceShellViewProps {
  viewId: StudioInternalView;
  project: GenerationProject | null;
  onNavigateView: (view: StudioInternalView) => void;
  onProjectUpdated?: (updatedProject: GenerationProject) => void;
  onOpenGuide?: () => void;
}

interface ViewMetadata {
  title: string;
  icon: LucideIcon;
  phaseName: string;
  phaseNumber: number;
  purpose: string;
  prerequisites: string[];
  emptyStateTitle: string;
  emptyStateDescription: string;
}

const VIEW_METADATA: Record<Exclude<StudioInternalView, 'projects'>, ViewMetadata> = {
  launchpad: {
    title: 'Modernization Launchpad',
    icon: Layers,
    phaseName: 'Overview: 6-Stage Modernization Hub',
    phaseNumber: 1,
    purpose: 'Review target T-Code context, 6-stage pipeline progress, and start modernization.',
    prerequisites: ['Active Project Workspace'],
    emptyStateTitle: 'Modernization Launchpad',
    emptyStateDescription: 'Overview of your modernization pipeline.'
  },
  requirements: {
    title: 'Requirements Designer',
    icon: FileText,
    phaseName: 'Phase 2: Requirements Specification & Scope Definition',
    phaseNumber: 2,
    purpose: 'Structure, prioritize, and categorize functional capabilities, user stories, acceptance criteria, and Clean Core compliance rules.',
    prerequisites: ['Active Project Workspace in DRAFT state'],
    emptyStateTitle: 'Requirements Workspace Active',
    emptyStateDescription: 'Configure business and technical requirements.'
  },
  'data-model': {
    title: 'Data Model Designer',
    icon: Database,
    phaseName: 'Phase 3: CDS Data Model Specification',
    phaseNumber: 3,
    purpose: 'Define root and composition business object entity structures, field types, semantic annotations, and C1 released associations.',
    prerequisites: ['Phase 2: Confirmed business requirements'],
    emptyStateTitle: 'CDS Data Model Designer Active',
    emptyStateDescription: 'Model RAP entities, ABAP types, and relationships.'
  },
  architecture: {
    title: 'Architecture Designer',
    icon: Cpu,
    phaseName: 'RAP Architecture & Capabilities Specification',
    phaseNumber: 4,
    purpose: 'Formulate the technical RAP scenario profile (Managed with Draft), standard operations, custom actions, and Clean Core Tier 2 settings.',
    prerequisites: ['CDS data model defined'],
    emptyStateTitle: 'RAP Architecture Workspace',
    emptyStateDescription: 'Configure RAP Managed behavior definition, draft table configuration, and action definitions.'
  },
  'spec-lifecycle': {
    title: 'Specification Lifecycle & Governance',
    icon: CheckCircle2,
    phaseName: 'Specification Readiness & Governance',
    phaseNumber: 5,
    purpose: 'Verify 13 deterministic readiness gates, snapshot immutable versions, and govern Lead/Chief Architect approval.',
    prerequisites: ['Requirements, Data Model and Architecture definitions confirmed'],
    emptyStateTitle: 'Specification Lifecycle Active',
    emptyStateDescription: '13-Gate Readiness, Immutable Version History & Architect Approvals.'
  },
  'abap-generator': {
    title: 'ABAP Generator',
    icon: Code2,
    phaseName: 'Automated ABAP Cloud Artifact Generation',
    phaseNumber: 6,
    purpose: 'Synthesize clean ABAP Cloud artifacts: CDS View Entities, Behavior Definitions (BDEF), Service Definitions (SRVD), and Service Bindings (SRVB).',
    prerequisites: ['Architecture specification confirmed'],
    emptyStateTitle: 'ABAP Cloud Generator Engine Active',
    emptyStateDescription: 'Deterministic template-based generation of ABAP Cloud source code and syntax verification.'
  },
  'ui-generator': {
    title: 'Fiori UI Generator',
    icon: LayoutTemplate,
    phaseName: 'SAP Fiori Elements Generation',
    phaseNumber: 7,
    purpose: 'Generate List Report / Object Page floorplan manifests, UI annotations, local mock data sets, and ui5.yaml configuration.',
    prerequisites: ['Architecture profile and service definitions confirmed'],
    emptyStateTitle: 'Fiori Elements Generator Active',
    emptyStateDescription: 'Automated synthesis of UI5 application manifests and realistic mock data sets.'
  },
  'preview-validation': {
    title: 'Preview & Validation',
    icon: CheckCircle2,
    phaseName: 'Interactive Preview & Syntax Validation',
    phaseNumber: 8,
    purpose: 'Run the standalone preview server, inspect rendered Fiori UI, test draft handling, and run validation lint suites.',
    prerequisites: ['ABAP artifacts and UI5 application synthesized'],
    emptyStateTitle: 'Preview & Validation Suite Active',
    emptyStateDescription: 'Interactive mock server hosting and AST-level syntax validation.'
  },
  'review-export': {
    title: 'Review & Export',
    icon: PackageCheck,
    phaseName: 'Audit Review & Transport Packaging',
    phaseNumber: 9,
    purpose: 'Inspect cryptographic provenance, download the complete ZIP project bundle, and review Clean Core compliance certificate.',
    prerequisites: ['Validation passed with zero errors'],
    emptyStateTitle: 'Review & Export Manager Ready',
    emptyStateDescription: 'Final ZIP bundle packaging, checksum verification, and Clean Core sign-off certificate export.'
  },
  'application-spec': {
    title: 'Specification & Design',
    icon: FileText,
    phaseName: 'Application Specification & Design Review',
    phaseNumber: 3,
    purpose: 'Approve the canonical application specification on behalf of the customer and review the application design derived from it.',
    prerequisites: ['Confirmed requirements', 'Reviewed evidence findings'],
    emptyStateTitle: 'No specification yet',
    emptyStateDescription: 'Generate a specification draft from the confirmed requirements.'
  },
  deployment: {
    title: 'SAP DEV Deployment',
    icon: Send,
    phaseName: 'SAP S/4HANA Deployment & Verification',
    phaseNumber: 10,
    purpose: 'Execute preflight checks, generate dependency-ordered deployment plans, sign off approvals, and verify active SAP repository objects.',
    prerequisites: ['Export package verified'],
    emptyStateTitle: 'Deployment Orchestration Ready',
    emptyStateDescription: 'Target landscape S21 / Client 200 ready for deployment plan staging.'
  },
  environment: {
    title: 'Environment & Toolchain',
    icon: Wrench,
    phaseName: 'System & Toolchain Diagnostics',
    phaseNumber: 0,
    purpose: 'View backend health, persistence storage statistics, local mock server status, and connected SAP system configuration.',
    prerequisites: ['Admin or SAP Consultant role'],
    emptyStateTitle: 'Toolchain Configuration Operational',
    emptyStateDescription: 'Inspect live backend health, database migrations, and SAP landscape connectivity.'
  }
};

export const WorkspaceShellView: React.FC<WorkspaceShellViewProps> = ({
  viewId,
  project,
  onNavigateView,
  onProjectUpdated,
  onOpenGuide
}) => {
  if ((viewId === 'launchpad' || (viewId as string) === 'workspace') && project) {
    return (
      <div className="workspace-canvas">
        <LaunchpadView
          project={project}
          onStartStep={onNavigateView}
          onOpenGuide={onOpenGuide || (() => {})}
        />
      </div>
    );
  }

  // Standard SAP transactions and unified Custom Z*/Y* ABAP RAP + Fiori Elements projects use the same clean Studio flow.
  // Only explicit CAP projects use the CAP spec-driven panels.
  const specDriven = Boolean(
    project &&
      ((project as { targetArchitecture?: string }).targetArchitecture === 'CAP' ||
        (project as { targetArchitecture?: string }).targetArchitecture === 'SAP_CAP')
  );
  const appGenerated = (project as { fioriConfig?: { technology?: string } } | null)?.fioriConfig?.technology === 'SAPUI5_FREESTYLE';
  const buildFirst = (
    <div style={{ padding: '22px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px' }} data-testid="build-first-notice">
      <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>Generate the application first</h3>
      <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#64748B' }}>Approve your Requirements &amp; UI Design, then click Build &amp; Prepare Preview in Build.</p>
      <button type="button" onClick={() => onNavigateView?.('ui-generator')} style={{ fontSize: '13px', fontWeight: 600, padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0066FF', color: '#FFFFFF', cursor: 'pointer' }}>Go to Build</button>
    </div>
  );

  // Lazy-loaded stage views wrapped cleanly in Suspense
  if (project && (viewId === 'requirements' || viewId === 'data-model' || viewId === 'architecture' || viewId === 'spec-lifecycle' || viewId === 'application-spec' || viewId === 'abap-generator' || viewId === 'ui-generator' || viewId === 'preview-validation' || viewId === 'review-export' || viewId === 'deployment')) {
    return (
      <div className="workspace-canvas">
        <Suspense fallback={<StageFallback />}>
          {viewId === 'requirements' && (
            <RequirementsDesigner
              project={project}
              onProjectUpdated={onProjectUpdated || (() => {})}
              onNavigateView={onNavigateView}
            />
          )}
          {viewId === 'data-model' && (
            <DataModelDesigner
              project={project}
              onProjectUpdated={onProjectUpdated || (() => {})}
              onNavigateView={onNavigateView}
            />
          )}
          {(viewId === 'architecture' || viewId === 'spec-lifecycle') && (
            <ArchitectureAndGatesView
              project={project}
              onProjectUpdated={onProjectUpdated || (() => {})}
              onNavigateView={onNavigateView}
              initialCard={viewId === 'spec-lifecycle' ? 'gates' : null}
            />
          )}
          {viewId === 'application-spec' && (
            <SpecificationDesignView projectId={project.projectId} />
          )}
          {viewId === 'ui-generator' && specDriven && (
            <ApplicationBuildPanel
              projectId={project.projectId}
              onBuilt={async () => {
                if (!onProjectUpdated) return;
                try {
                  const fresh = await defaultFrontendGenerationProjectService.getProject(project.projectId);
                  onProjectUpdated(fresh);
                } catch {
                  // non-fatal if refresh fails
                }
              }}
              onOpenPreview={onNavigateView ? () => onNavigateView('preview-validation') : undefined}
            />
          )}
          {(viewId === 'abap-generator' || (viewId === 'ui-generator' && !specDriven)) && (
            <BuildWorkspaceView
              project={project}
              onProjectUpdated={onProjectUpdated || (() => {})}
              onNavigateView={onNavigateView}
              initialBox={viewId === 'ui-generator' ? 'fiori' : 'abap'}
            />
          )}
          {viewId === 'preview-validation' && specDriven && (appGenerated ? <ApplicationRuntimePanel projectId={project.projectId} /> : buildFirst)}
          {viewId === 'review-export' && specDriven && (appGenerated ? <ApplicationExportPanel projectId={project.projectId} onOpenDeployment={onNavigateView ? () => onNavigateView('deployment') : undefined} /> : buildFirst)}
          {viewId === 'preview-validation' && !specDriven && (
            <PreviewValidationView
              project={project}
              onProjectUpdated={onProjectUpdated}
              onNavigateView={onNavigateView}
            />
          )}
          {viewId === 'review-export' && !specDriven && (
            <ReviewExportView
              project={project}
              onProjectUpdated={onProjectUpdated}
            />
          )}
          {viewId === 'deployment' && (
            <DeploymentWorkspaceView
              project={project}
              onNavigateView={onNavigateView}
            />
          )}
        </Suspense>
      </div>
    );
  }

  // If viewing environment / toolchain, render ToolchainView (GEN-09)
  if (viewId === 'environment') {
    return (
      <div className="workspace-canvas">
        <Suspense fallback={<StageFallback />}>
          <ToolchainView project={project} />
        </Suspense>
      </div>
    );
  }

  if (viewId === 'projects') {
    return null;
  }

  const meta = VIEW_METADATA[viewId] || {
    title: 'Workspace View',
    icon: Info,
    phaseName: 'Phase Overview',
    phaseNumber: 0,
    purpose: 'Workspace functionality overview.',
    prerequisites: [],
    emptyStateTitle: 'View Scheduled',
    emptyStateDescription: 'This module is scheduled for upcoming milestones.'
  };

  const Icon = meta.icon;

  return (
    <div className="workspace-canvas">
      {/* Structured Workspace Overview Card */}
      <div className="canvas-header-card">
        <div className="canvas-title-group">
          <div className="canvas-icon-wrap">
            <Icon size={22} />
          </div>
          <div>
            <h2 className="canvas-title">
              {meta.title}
            </h2>
            <div className="canvas-desc">
              {project ? `Project: ${project.projectName} (${project.projectId})` : 'No Active Project Selected'}
            </div>
          </div>
        </div>

        <span className="studio-chip primary">
          Milestone: {meta.phaseName.split(':')[0]}
        </span>
      </div>

      {/* View Purpose & Context */}
      <div className="canvas-surface-card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        <div>
          <h4 style={{ margin: '0 0 6px 0', fontSize: '13px', fontWeight: 700, color: 'var(--studio-text-main)' }}>
            Workspace Purpose
          </h4>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--studio-text-muted)', lineHeight: 1.6 }}>
            {meta.purpose}
          </p>
        </div>

        <div>
          <h4 style={{ margin: '0 0 6px 0', fontSize: '13px', fontWeight: 700, color: 'var(--studio-text-main)' }}>
            Milestone Dependencies
          </h4>
          <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', color: 'var(--studio-text-muted)', lineHeight: 1.6 }}>
            {meta.prerequisites.map((req, idx) => (
              <li key={idx}>{req}</li>
            ))}
          </ul>
        </div>

        {/* Meaningful Empty State Card */}
        <div
          style={{
            padding: '36px 24px',
            backgroundColor: 'var(--studio-surface-subtle)',
            border: '1px dashed var(--studio-border-hover)',
            borderRadius: 'var(--studio-radius-md)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '50%',
              backgroundColor: 'var(--studio-surface)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--studio-text-muted)',
              boxShadow: 'var(--studio-shadow-sm)'
            }}
          >
            <AlertCircle size={24} />
          </div>
          <div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--studio-text-main)' }}>
              {meta.emptyStateTitle}
            </div>
            <div style={{ fontSize: '13px', color: 'var(--studio-text-muted)', maxWidth: '520px', margin: '4px auto 0 auto' }}>
              {meta.emptyStateDescription}
            </div>
          </div>

          {project ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginTop: '8px',
                padding: '8px 14px',
                backgroundColor: 'var(--studio-surface)',
                border: '1px solid var(--studio-border)',
                borderRadius: 'var(--studio-radius-sm)',
                fontSize: '12px',
                color: 'var(--studio-text-muted)'
              }}
            >
              <Layers size={14} color="var(--studio-primary)" />
              Active Project Context: <strong style={{ color: 'var(--studio-text-main)' }}>{project.projectName}</strong>
              <span style={{ color: 'var(--studio-text-subtle)' }}>•</span>
              Lifecycle: <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{project.lifecycleStatus}</span>
            </div>
          ) : (
            <div style={{ marginTop: '8px' }}>
              <button
                className="btn-open-workspace"
                onClick={() => onNavigateView('projects')}
              >
                Return to Projects Dashboard <ArrowRight size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
