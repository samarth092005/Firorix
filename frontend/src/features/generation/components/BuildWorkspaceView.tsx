import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  Code2,
  LayoutTemplate,
  ArrowRight,
  Minimize2,
  Maximize2,
  Play,
  Loader2,
  ShieldCheck,
  AlertCircle
} from 'lucide-react';
import { GenerationProject, StudioInternalView } from '../types';
import { AbapGenerator } from './AbapGenerator';
import { FioriUiGenerator } from './FioriUiGenerator';
import { frontendGenerationProjectService } from '../services/generationProjectService';

interface BuildWorkspaceViewProps {
  project: GenerationProject;
  onProjectUpdated: (updated: GenerationProject) => void;
  onNavigateView: (view: StudioInternalView) => void;
  initialBox?: 'abap' | 'fiori';
}

export const BuildWorkspaceView: React.FC<BuildWorkspaceViewProps> = ({
  project,
  onProjectUpdated,
  onNavigateView
}) => {
  const [activeCard, setActiveCard] = useState<'abap' | 'fiori' | null>(null);
  const [abapApproved, setAbapApproved] = useState<boolean>(false);
  const [fioriApproved, setFioriApproved] = useState<boolean>(false);
  const [isFullStackBuilding, setIsFullStackBuilding] = useState<boolean>(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [buildProgress, setBuildProgress] = useState<{
    abap: 'idle' | 'running' | 'done';
    fiori: 'idle' | 'running' | 'done';
    validation: 'idle' | 'running' | 'done';
    abapCount?: number;
    fioriCount?: number;
    validationStatus?: string;
    errorCount?: number;
    warningCount?: number;
  }>({ abap: 'idle', fiori: 'idle', validation: 'idle' });

  const isCapMode = (project as any).targetArchitecture === 'CAP' || (project as any).targetArchitecture === 'SAP_CAP';

  const handleGenerateFullStack = async () => {
    setIsFullStackBuilding(true);
    setBuildError(null);
    setBuildProgress({ abap: 'running', fiori: 'idle', validation: 'idle' });
    try {
      if (isCapMode) {
        await frontendGenerationProjectService.deriveDomainModel(project.projectId);
        await frontendGenerationProjectService.generateCapCds(project.projectId);
        const capRes = await frontendGenerationProjectService.generateCapBackend(project.projectId);
        setBuildProgress((p) => ({
          ...p,
          abap: 'done',
          abapCount: capRes.artifacts?.length || 0,
          fiori: 'running'
        }));

        const fioriRes = await frontendGenerationProjectService.generateCapFiori(project.projectId);
        setBuildProgress((p) => ({
          ...p,
          fiori: 'done',
          fioriCount: fioriRes.artifacts?.length || 0,
          validation: 'running'
        }));

        const qeRes = await frontendGenerationProjectService.runQualitySuite(project.projectId);
        setBuildProgress((p) => ({
          ...p,
          validation: 'done',
          validationStatus: qeRes.qualityReport?.overallStatus || 'PASSED',
          errorCount: qeRes.qualityReport?.failed ?? 0,
          warningCount: qeRes.qualityReport?.skipped ?? 0
        }));
      } else {
        const abapRes = await frontendGenerationProjectService.generateAbap(project.projectId, {
          forceOverwrite: true
        });
        setBuildProgress((p) => ({
          ...p,
          abap: 'done',
          abapCount: abapRes.totalGenerated,
          fiori: 'running'
        }));

        const rootEnt = project.dataModelSpec?.entities?.find((e: any) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
        const entityPrefix = (rootEnt?.name || project.projectId || 'custom').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
        const fioriRes = await frontendGenerationProjectService.generateFiori(project.projectId, {
          ...(project.requirementsSpec?.uiPreferences || {}),
          appId: `com.fiorify.custom.${entityPrefix}`,
          pageTitle: project.projectName,
          forceOverwrite: true
        });
        setBuildProgress((p) => ({
          ...p,
          fiori: 'done',
          fioriCount: fioriRes.totalGenerated,
          validation: 'running'
        }));

        const valRes = await frontendGenerationProjectService.validateGeneration(project.projectId);
        setBuildProgress((p) => ({
          ...p,
          validation: 'done',
          validationStatus: valRes.validationReport?.status || 'VALID',
          errorCount: valRes.validationReport?.errorsCount ?? 0,
          warningCount: valRes.validationReport?.warningsCount ?? 0
        }));
      }
      setAbapApproved(true);
      setFioriApproved(true);

      const updated = await frontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(updated);
    } catch (err: any) {
      setBuildError(err.message || 'Full-stack build failed');
    } finally {
      setIsFullStackBuilding(false);
    }
  };

  useEffect(() => {
    if (!activeCard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveCard(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeCard]);

  const rawRegistry = project.artifactRegistry?.artifacts;
  const artifacts: any[] = rawRegistry
    ? (Array.isArray(rawRegistry) ? rawRegistry : Object.values(rawRegistry))
    : [];
  const abapCount = artifacts.filter(
    (a) =>
      a.language === 'ABAP' ||
      (String(a.artifactType || '').startsWith('CAP_') && !String(a.filePath || '').startsWith('app/')) ||
      String(a.artifactType || '').startsWith('RAP_') ||
      String(a.artifactType || '').startsWith('CDS_') ||
      a.artifactType === 'DDL_SOURCE' ||
      a.objectName === 'README_ABAP'
  ).length;
  const fioriCount = artifacts.filter(
    (a) =>
      (String(a.filePath || '').startsWith('app/') && a.filePath !== 'app/.gitkeep') ||
      String(a.filePath || '').startsWith('webapp/') ||
      String(a.filePath || '').includes('ui5.yaml') ||
      a.objectName === 'README_FIORI'
  ).length;

  const runs: any[] = (project.artifactRegistry as any)?.generationRuns || [];
  const lastGenTs = runs.length > 0
    ? Math.max(...runs.map((r) => new Date(r.completedAt || r.startedAt || 0).getTime()))
    : 0;
  const specTs = Math.max(
    new Date((project.requirementsSpec as any)?.updatedAt || 0).getTime(),
    new Date((project.dataModelSpec as any)?.updatedAt || 0).getTime()
  );
  const isBuildStale = lastGenTs > 0 && specTs > lastGenTs;

  if (activeCard === 'abap') {
    return (
      <div className="studio-zoom-expanded" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div
          style={{
            padding: '10px 16px',
            backgroundColor: '#F8FAFC',
            border: '1px solid #E2E8F0',
            borderRadius: '8px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
            <Code2 size={16} color="#0066FF" />
            <span>{isCapMode ? '1. CAP Backend (CDS + Node.js)' : '1. ABAP RAP Core'}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                setAbapApproved(true);
                setActiveCard(null);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#16A34A',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <CheckCircle2 size={14} />
              <span>Approve &amp; Back</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveCard(null)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                borderRadius: '6px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                color: '#334155',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Minimize2 size={13} />
              <span>Close</span>
            </button>
          </div>
        </div>

        <AbapGenerator
          project={project}
          onProjectUpdated={onProjectUpdated}
          onNavigateView={() => {
            setAbapApproved(true);
            setActiveCard(null);
          }}
          hideNextButton
        />
      </div>
    );
  }

  if (activeCard === 'fiori') {
    return (
      <div className="studio-zoom-expanded" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div
          style={{
            padding: '10px 16px',
            backgroundColor: '#F8FAFC',
            border: '1px solid #E2E8F0',
            borderRadius: '8px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
            <LayoutTemplate size={16} color="#0066FF" />
            <span>2. Fiori UI5 App</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                setFioriApproved(true);
                setActiveCard(null);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#16A34A',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <CheckCircle2 size={14} />
              <span>Approve &amp; Back</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveCard(null)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                borderRadius: '6px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                color: '#334155',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Minimize2 size={13} />
              <span>Close</span>
            </button>
          </div>
        </div>

        <FioriUiGenerator
          project={project}
          onProjectUpdated={onProjectUpdated}
          onNavigateView={onNavigateView}
          hideNextButton
        />
      </div>
    );
  }

  return (
    <div className="studio-zoom-grid" style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      <div
        style={{
          padding: '16px 20px',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#0F172A' }}>
            Build Workspace (ABAP RAP Core &amp; Fiori UI5 App)
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: '13px', color: '#64748B' }}>
            Generate ABAP + Fiori together in one click, or open either card to inspect &amp; edit code.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={isFullStackBuilding}
            onClick={handleGenerateFullStack}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '9px 16px',
              borderRadius: '8px',
              border: 'none',
              background: isFullStackBuilding
                ? '#94A3B8'
                : 'linear-gradient(180deg, #1A75FF 0%, #005CE6 100%)',
              color: '#FFFFFF',
              fontSize: '13px',
              fontWeight: 600,
              cursor: isFullStackBuilding ? 'not-allowed' : 'pointer'
            }}
          >
            {isFullStackBuilding ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            <span>{isFullStackBuilding ? 'Generating Full Stack...' : 'Generate Full Stack (ABAP + Fiori)'}</span>
          </button>

          <button
            type="button"
            disabled={fioriCount === 0 || isFullStackBuilding}
            onClick={() => onNavigateView('preview-validation')}
            title={fioriCount === 0 ? 'Click Generate Full Stack (ABAP + Fiori) first' : 'Proceed to Live Preview'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '9px 16px',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              backgroundColor: fioriCount === 0 ? '#F1F5F9' : '#FFFFFF',
              color: fioriCount === 0 ? '#94A3B8' : '#0F172A',
              fontSize: '13px',
              fontWeight: 600,
              cursor: fioriCount === 0 || isFullStackBuilding ? 'not-allowed' : 'pointer'
            }}
          >
            <span>{isBuildStale ? 'Next: Live Preview (Outdated)' : 'Next: Live Preview'}</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      {isBuildStale && !isFullStackBuilding && buildProgress.validation !== 'done' && (
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: '#FFFBEB',
            border: '1px solid #FDE68A',
            borderRadius: '8px',
            color: '#92400E',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <span><strong>Specifications updated since last build:</strong> Click <strong>Generate Full Stack (ABAP + Fiori)</strong> to sync your latest Requirements, UI Floorplan, and CDS changes.</span>
        </div>
      )}

      {buildError && (
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '8px',
            color: '#B91C1C',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <AlertCircle size={15} />
          <span>{buildError}</span>
        </div>
      )}

      {(isFullStackBuilding || buildProgress.validation === 'done') && (
        <div
          style={{
            padding: '14px 18px',
            backgroundColor: buildProgress.validation === 'done' ? '#F0FDF4' : '#EFF6FF',
            border: `1px solid ${buildProgress.validation === 'done' ? '#BBF7D0' : '#BFDBFE'}`,
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px', flexWrap: 'wrap', fontSize: '13px' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: '#0F172A' }}>
              {buildProgress.abap === 'done' ? <CheckCircle2 size={15} color="#16A34A" /> : <Loader2 size={14} color="#0066FF" />}
              1. ABAP RAP Core {buildProgress.abapCount ? `(${buildProgress.abapCount} files)` : ''}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: '#0F172A' }}>
              {buildProgress.fiori === 'done' ? <CheckCircle2 size={15} color="#16A34A" /> : buildProgress.fiori === 'running' ? <Loader2 size={14} color="#0066FF" /> : <span style={{ color: '#94A3B8' }}>○</span>}
              2. Fiori UI5 App {buildProgress.fioriCount ? `(${buildProgress.fioriCount} files)` : ''}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: '#0F172A' }}>
              {buildProgress.validation === 'done' ? <ShieldCheck size={15} color="#16A34A" /> : buildProgress.validation === 'running' ? <Loader2 size={14} color="#0066FF" /> : <span style={{ color: '#94A3B8' }}>○</span>}
              3. Validation {buildProgress.validationStatus ? `(${buildProgress.validationStatus} · ${buildProgress.errorCount ?? 0} Errors)` : ''}
            </span>
          </div>

          {buildProgress.validation === 'done' && (
            <button
              type="button"
              onClick={() => onNavigateView('preview-validation')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '7px',
                border: 'none',
                backgroundColor: '#16A34A',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <span>Open Live Preview</span>
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
        <div
          role="button"
          tabIndex={0}
          className="studio-zoom-card"
          onClick={() => setActiveCard('abap')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setActiveCard('abap');
          }}
          style={{
            padding: '22px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '12px',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '16px',
            minHeight: '280px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#EFF6FF', color: '#0066FF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Code2 size={20} />
            </div>
            {(abapApproved || abapCount > 0) && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 600, color: '#16A34A', backgroundColor: '#F0FDF4', padding: '3px 9px', borderRadius: '999px', border: '1px solid #BBF7D0' }}>
                <CheckCircle2 size={13} /> {abapApproved ? 'Approved' : `${abapCount} ${abapCount === 1 ? 'File' : 'Files'}`}
              </span>
            )}
          </div>

          <div>
            <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
              1. ABAP RAP Core
            </h3>
            <p style={{ margin: '0 0 10px', fontSize: '13px', color: '#64748B', lineHeight: 1.5 }}>
              Synthesize Clean Core CDS View Entities, Behavior Definition (BDEF), Behavior Pool, and OData V4 Service Binding.
            </p>
            <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12.5px', color: '#475569', lineHeight: 1.6 }}>
              <li>Persistence DDIC Tables &amp; Draft Tables</li>
              <li><code>ZI_*</code> / <code>ZC_*</code> CDS Entities, <code>.ddlx</code> &amp; DCL Roles</li>
              <li><code>ZBP_I_*</code> Handler Class &amp; <code>ZUI_*_O4</code> Binding</li>
            </ul>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#0066FF' }}>
            <Maximize2 size={14} />
            <span>Open &amp; Generate ABAP</span>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          className="studio-zoom-card"
          onClick={() => setActiveCard('fiori')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setActiveCard('fiori');
          }}
          style={{
            padding: '22px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '12px',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '16px',
            minHeight: '280px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#EFF6FF', color: '#0066FF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <LayoutTemplate size={20} />
            </div>
            {(fioriApproved || fioriCount > 0) && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 600, color: '#16A34A', backgroundColor: '#F0FDF4', padding: '3px 9px', borderRadius: '999px', border: '1px solid #BBF7D0' }}>
                <CheckCircle2 size={13} /> {fioriApproved ? 'Approved' : `${fioriCount} ${fioriCount === 1 ? 'File' : 'Files'}`}
              </span>
            )}
          </div>

          <div>
            <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
              2. Fiori UI5 App
            </h3>
            <p style={{ margin: '0 0 10px', fontSize: '13px', color: '#64748B', lineHeight: 1.5 }}>
              Generate Fiori UI5 manifest, XML views/annotations, local mockserver, and Cloud Foundry runbook for your chosen floorplan.
            </p>
            <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12.5px', color: '#475569', lineHeight: 1.6 }}>
              <li><code>webapp/manifest.json</code> &amp; OData V4 annotations</li>
              <li>Interactive wireframe views, i18n &amp; custom actions</li>
              <li>Built-in mockserver for 1-click local execution</li>
            </ul>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#0066FF' }}>
            <Maximize2 size={14} />
            <span>Open &amp; Generate UI5</span>
          </div>
        </div>
      </div>
    </div>
  );
};
