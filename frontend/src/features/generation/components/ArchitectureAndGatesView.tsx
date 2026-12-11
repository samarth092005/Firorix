import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Settings2,
  X,
  RefreshCw,
  Loader2
} from 'lucide-react';
import { GenerationProject, ArchitectureSpec, StudioInternalView } from '../types';
import { frontendGenerationProjectService, authFetch } from '../services/generationProjectService';

interface ArchitectureAndGatesViewProps {
  project: GenerationProject;
  onProjectUpdated: (updated: GenerationProject) => void;
  onNavigateView: (view: StudioInternalView) => void;
  initialCard?: 'architecture' | 'gates' | null;
}

type AppBehaviorOption = 'MANAGED_RAP_DRAFT' | 'READ_ONLY_QUERY' | 'UNMANAGED_RAP';

const BEHAVIOR_OPTIONS: Array<{
  id: AppBehaviorOption;
  title: string;
  badge?: string;
  description: string;
}> = [
  {
    id: 'MANAGED_RAP_DRAFT',
    title: 'Full App (Create, Edit & Save Draft)',
    badge: 'Recommended',
    description: 'Users can view, create, edit, and delete records with automatic draft saving.'
  },
  {
    id: 'READ_ONLY_QUERY',
    title: 'Read-Only Report (View & Filter Only)',
    description: 'Users can search, filter, and export data without editing or draft tables.'
  },
  {
    id: 'UNMANAGED_RAP',
    title: 'Connect Existing SAP BAPI',
    description: 'Delegates save and business logic to an existing SAP BAPI or Function Module.'
  }
];

function deriveDefaultPrefix(project: GenerationProject, arch: ArchitectureSpec | null): string {
  const raw = (project.sourceTransactionCode || arch?.rootEntity?.name || 'ZAPP')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .toUpperCase();
  return raw.startsWith('Z') ? raw : `Z${raw}`;
}

function normalizeBehavior(profile?: string): AppBehaviorOption {
  if (profile === 'READ_ONLY_QUERY') return 'READ_ONLY_QUERY';
  if (profile === 'UNMANAGED_RAP') return 'UNMANAGED_RAP';
  return 'MANAGED_RAP_DRAFT';
}

function isApprovalGate(gate: any): boolean {
  const text = `${gate?.id || ''} ${gate?.name || ''} ${gate?.details || ''}`.toLowerCase();
  return text.includes('approval') || text.includes('gate_02');
}

export const ArchitectureAndGatesView: React.FC<ArchitectureAndGatesViewProps> = ({
  project,
  onProjectUpdated,
  onNavigateView
}) => {
  const [architecture, setArchitecture] = useState<ArchitectureSpec | null>(project.architectureSpec || null);
  const [readiness, setReadiness] = useState<any>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [ignoredGates, setIgnoredGates] = useState<Record<string, string>>({});

  // Core 4 customer inputs
  const [behavior, setBehavior] = useState<AppBehaviorOption>(
    normalizeBehavior(project.architectureSpec?.selectedProfile)
  );
  const [legacyDelegate, setLegacyDelegate] = useState<string>(project.architectureSpec?.legacyDelegate || '');
  const [securityRoles, setSecurityRoles] = useState<string>('');

  // Optional Custom Table / Auth Override modal state
  const [overrideOpen, setOverrideOpen] = useState<boolean>(false);
  const [rootTable, setRootTable] = useState<string>('');
  const [draftTable, setDraftTable] = useState<string>('');
  const [authObject, setAuthObject] = useState<string>('');
  const [dclField, setDclField] = useState<string>('');

  const isCapProject =
    (project as any).targetArchitecture === 'CAP' || (project as any).targetArchitecture === 'SAP_CAP';

  const syncFromArchitecture = useCallback(
    (arch: ArchitectureSpec) => {
      setArchitecture(arch);
      setBehavior(normalizeBehavior(arch.selectedProfile));
      setLegacyDelegate(arch.legacyDelegate || '');
      setRootTable(arch.rootEntity?.tableName || '');
      setDraftTable(arch.rootEntity?.draftTableName || '');

      const sec = (arch as any).security || (project as any).securitySpec || {};
      const existingRoles = Array.isArray(sec.roles) ? sec.roles.join(', ') : (sec.roles || '');
      if (existingRoles.trim()) {
        setSecurityRoles(existingRoles);
      } else {
        const prefix = deriveDefaultPrefix(project, arch);
        setSecurityRoles(`${prefix}_USER, ${prefix}_ADMIN`);
      }
      setAuthObject(sec.authObject || '');
      setDclField(sec.dclField || '');
    },
    [project]
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [archRes, readRes] = await Promise.all([
        frontendGenerationProjectService.getArchitecture(project.projectId),
        authFetch(`/api/v1/generation/projects/${encodeURIComponent(project.projectId)}/readiness`).then((r) =>
          r.json()
        )
      ]);
      if (archRes?.architecture) {
        syncFromArchitecture(archRes.architecture);
      }
      if (readRes?.success) {
        setReadiness(readRes.readiness);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load architecture and readiness checks.');
    } finally {
      setIsLoading(false);
    }
  }, [project.projectId, syncFromArchitecture]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const buildArchitecturePatch = (arch: ArchitectureSpec | null) => {
    const effectiveDraft = behavior === 'MANAGED_RAP_DRAFT';
    const resolvedRootTable = rootTable.trim() || arch?.rootEntity?.tableName || '';
    const resolvedDraftTable = effectiveDraft
      ? draftTable.trim() || arch?.rootEntity?.draftTableName || (resolvedRootTable ? `${resolvedRootTable.slice(0, 14)}_D` : '')
      : null;

    const rolesList = securityRoles
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);

    return {
      selectedProfile: behavior,
      serviceProtocol: 'ODATA_V4_UI',
      legacyDelegate: behavior === 'UNMANAGED_RAP' ? legacyDelegate.trim() || null : null,
      draftDecision: {
        ...(arch?.draftDecision || {}),
        enabled: effectiveDraft
      },
      rootEntity: arch?.rootEntity
        ? {
            ...arch.rootEntity,
            tableName: resolvedRootTable,
            draftTableName: resolvedDraftTable
          }
        : null,
      security: {
        authorizationStrategy: authObject.trim() || rolesList.length > 0 ? 'ROLE_AND_DCL' : undefined,
        authObject: authObject.trim() || undefined,
        roles: rolesList,
        dclField: dclField.trim() || undefined
      }
    };
  };

  const handleConfirmAndBuild = async () => {
    if (behavior === 'UNMANAGED_RAP' && !legacyDelegate.trim()) {
      setError('Please enter the SAP BAPI or Function Module name.');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      // 1. Save architecture with OData V4 locked for latest S/4HANA
      const archRes = await frontendGenerationProjectService.updateArchitecture(
        project.projectId,
        buildArchitecturePatch(architecture)
      );
      if (archRes?.architecture) {
        syncFromArchitecture(archRes.architecture);
      }

      // 2. Re-evaluate 13-gate readiness
      const readRes = await authFetch(
        `/api/v1/generation/projects/${encodeURIComponent(project.projectId)}/readiness`
      ).then((r) => r.json());

      if (readRes?.success && readRes.readiness) {
        setReadiness(readRes.readiness);
        const allChecks: any[] = readRes.readiness.checks || [];
        const blockers = allChecks.filter((g) => !g.passed && !isApprovalGate(g));
        if (blockers.length > 0) {
          setError(`${blockers.length} check(s) need attention before building. See details below.`);
          return;
        }
      }

      // 3. Auto-approve specification if not already approved
      const alreadyApproved =
        Boolean(project.approvedBy) ||
        ['APPROVED_FOR_GENERATION', 'READY_FOR_GENERATION', 'GENERATED', 'VALIDATION_COMPLETED', 'EXPORTED'].includes(
          project.lifecycleStatus || ''
        );

      if (!alreadyApproved) {
        const approveRes = await authFetch(
          `/api/v1/generation/projects/${encodeURIComponent(project.projectId)}/approve`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              decision: 'APPROVED',
              comments: 'Approved via Guided Architecture & Build'
            })
          }
        ).then((r) => r.json());

        if (!approveRes?.success) {
          throw new Error(approveRes?.errorMessage || 'Could not approve project for build.');
        }
      }

      // 4. Refresh project & navigate directly to Build Workspace
      const freshProject = await frontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(freshProject);
      const isCustom = /^[ZY]/i.test(String(freshProject?.sourceTransactionCode || '').trim());
      onNavigateView(isCustom ? 'ui-generator' : 'abap-generator');
    } catch (err: any) {
      setError(err?.message || 'Failed to save architecture and start build.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const allChecks: any[] = readiness?.checks || [];
  const failingBlockers = allChecks.filter((g) => !g.passed && !isApprovalGate(g));
  const hasBlockers = failingBlockers.length > 0;

  if (isLoading) {
    return (
      <div
        style={{
          padding: '48px 24px',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '12px',
          textAlign: 'center',
          color: '#64748B'
        }}
      >
        <RefreshCw size={22} className="animate-spin" style={{ margin: '0 auto 10px', color: '#0066FF' }} />
        <div style={{ fontSize: '14px', fontWeight: 600, color: '#0F172A' }}>
          Preparing Architecture &amp; Build Readiness...
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '1120px' }}>
      {/* Header */}
      <div
        style={{
          padding: '18px 22px',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '12px'
        }}
      >
        <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#0F172A' }}>
          App Architecture &amp; Build Readiness
        </h2>
        <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748B' }}>
          Choose how your {isCapProject ? 'SAP CAP' : 'SAP Fiori (OData V4)'} app works, confirm access, and start building.
        </p>
      </div>

      {error && (
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '8px',
            color: '#991B1B',
            fontSize: '13px',
            fontWeight: 500
          }}
        >
          {error}
        </div>
      )}

      {/* 1. App Behavior & 2. Who Can Access (Side-by-Side) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
          gap: '16px',
          alignItems: 'stretch'
        }}
      >
        {/* 1. App Behavior */}
        <div
          style={{
            padding: '18px 22px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A' }}>1. App Behavior</div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {BEHAVIOR_OPTIONS.map((opt) => {
              const selected = behavior === opt.id;
              return (
                <div
                  key={opt.id}
                  onClick={() => {
                    setBehavior(opt.id);
                    setError(null);
                  }}
                  role="radio"
                  aria-checked={selected}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setBehavior(opt.id);
                      setError(null);
                    }
                  }}
                  style={{
                    padding: '12px 14px',
                    borderRadius: '8px',
                    border: `1.5px solid ${selected ? '#0066FF' : '#E2E8F0'}`,
                    backgroundColor: selected ? '#F8FAFF' : '#FFFFFF',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span
                        style={{
                          width: '16px',
                          height: '16px',
                          borderRadius: '50%',
                          border: `2px solid ${selected ? '#0066FF' : '#94A3B8'}`,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}
                      >
                        {selected && (
                          <span
                            style={{
                              width: '8px',
                              height: '8px',
                              borderRadius: '50%',
                              backgroundColor: '#0066FF'
                            }}
                          />
                        )}
                      </span>
                      <span style={{ fontSize: '13.5px', fontWeight: 600, color: '#0F172A' }}>{opt.title}</span>
                    </div>
                    {opt.badge && (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          backgroundColor: '#EFF6FF',
                          color: '#1D4ED8'
                        }}
                      >
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#64748B', paddingLeft: '26px' }}>{opt.description}</div>

                  {opt.id === 'UNMANAGED_RAP' && selected && (
                    <div
                      style={{ paddingLeft: '26px', marginTop: '6px' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <label
                        style={{
                          display: 'block',
                          fontSize: '12px',
                          fontWeight: 600,
                          color: '#334155',
                          marginBottom: '4px'
                        }}
                      >
                        SAP BAPI / Function Module Name
                      </label>
                      <input
                        type="text"
                        value={legacyDelegate}
                        onChange={(e) => setLegacyDelegate(e.target.value.toUpperCase())}
                        placeholder="e.g. BAPI_SALESORDER_CREATEFROMDAT2"
                        style={{
                          width: '100%',
                          maxWidth: '420px',
                          padding: '7px 10px',
                          borderRadius: '6px',
                          border: '1px solid #CBD5E1',
                          fontSize: '13px',
                          fontFamily: 'monospace'
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 2. Who Can Access (Optional) */}
        <div
          id="arch-security-section"
          style={{
            padding: '18px 22px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
          }}
        >
          <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A' }}>
            2. Who Can Access <span style={{ fontWeight: 400, color: '#64748B', fontSize: '12.5px' }}>(Optional)</span>
          </div>
          <label
            style={{
              fontSize: '12px',
              fontWeight: 600,
              color: '#334155'
            }}
          >
            Allowed User Roles
          </label>
          <input
            type="text"
            value={securityRoles}
            onChange={(e) => setSecurityRoles(e.target.value)}
            placeholder="e.g. ZAPP_USER, ZAPP_ADMIN"
            style={{
              width: '100%',
              padding: '9px 12px',
              borderRadius: '6px',
              border: '1px solid #CBD5E1',
              fontSize: '13px',
              color: '#0F172A'
            }}
          />
          <span style={{ fontSize: '12.5px', color: '#64748B', lineHeight: 1.5 }}>
            Standard user and admin roles are pre-filled automatically. Edit or leave as-is.
          </span>
        </div>
      </div>

      {/* 3. Build Readiness (Only expands blockers if any) */}
      <div
        style={{
          padding: '16px 22px',
          backgroundColor: hasBlockers ? '#FEF2F2' : '#F0FDF4',
          border: `1px solid ${hasBlockers ? '#FECACA' : '#BBF7D0'}`,
          borderRadius: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {hasBlockers ? (
              <XCircle size={18} color="#DC2626" />
            ) : (
              <CheckCircle2 size={18} color="#16A34A" />
            )}
            <span style={{ fontSize: '13.5px', fontWeight: 700, color: hasBlockers ? '#991B1B' : '#166534' }}>
              {hasBlockers
                ? `${failingBlockers.length} Check(s) Need Attention Before Building`
                : 'Ready to Build — All 13 SAP Clean Core & Quality checks passed'}
            </span>
          </div>
        </div>

        {hasBlockers && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
            {failingBlockers.map((gate: any) => {
              const text = `${gate.id || ''} ${gate.name || ''} ${gate.details || ''}`.toLowerCase();
              const locView = gate.location?.view;
              const isSecurityGate =
                locView === 'architecture' ||
                text.includes('security') ||
                text.includes('authoriz') ||
                text.includes('pfcg');
              const targetView: StudioInternalView = isSecurityGate
                ? 'architecture'
                : (locView === 'requirements' || text.includes('requirement') || text.includes('scope') ? 'requirements' : 'data-model');
              const targetLabel = isSecurityGate
                ? 'Fix in Access & Security ↑'
                : (targetView === 'requirements' ? 'Fix in Requirements →' : 'Fix in Data Model →');

              return (
                <div
                  key={gate.id}
                  style={{
                    padding: '10px 12px',
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #FECACA',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: '#0F172A' }}>{gate.name}</div>
                    <div style={{ fontSize: '12px', color: '#64748B' }}>{gate.details}</div>
                    {gate.explanation && (
                      <div style={{ fontSize: '11.5px', color: '#991B1B', marginTop: '2px' }}>{gate.explanation}</div>
                    )}
                    {ignoredGates[gate.id] && (
                      <div style={{ fontSize: '11.5px', color: '#92400E', marginTop: '2px', fontWeight: 600 }}>
                        Ignored (Soft Issue): {ignoredGates[gate.id]}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {!ignoredGates[gate.id] && (
                      <button
                        type="button"
                        onClick={() => {
                          const reason = window.prompt(`Reason for ignoring "${gate.name}"?`, 'Accepted for offline ZIP review');
                          if (reason && reason.trim()) {
                            setIgnoredGates((prev) => ({ ...prev, [gate.id]: reason.trim() }));
                          }
                        }}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          border: '1px solid #FCD34D',
                          backgroundColor: '#FFFBEB',
                          color: '#92400E',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Ignore with Reason
                      </button>
                    )}
                    {gate.autoFix?.action === 'APPLY_RECOMMENDED_ROLES' && (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={async () => {
                          setIsSubmitting(true);
                          setError(null);
                          try {
                            const tcodePrefix = (project.sourceTransactionCode || 'ZCUSTOM').toUpperCase().replace(/[^A-Z0-9_]/g, '');
                            const nextRoles = securityRoles.trim() || `${tcodePrefix}_USER, ${tcodePrefix}_ADMIN`;
                            setSecurityRoles(nextRoles);
                            const archRes = await frontendGenerationProjectService.updateArchitecture(
                              project.projectId,
                              {
                                ...buildArchitecturePatch(architecture),
                                security: {
                                  authorizationStrategy: 'ROLE_AND_DCL',
                                  authObject: authObject.trim() || `Z_${tcodePrefix.slice(0, 8)}`,
                                  roles: nextRoles.split(',').map((r) => r.trim()).filter(Boolean),
                                  dclField: dclField.trim() || undefined
                                }
                              }
                            );
                            if (archRes?.architecture) syncFromArchitecture(archRes.architecture);
                            const readRes = await authFetch(
                              `/api/v1/generation/projects/${encodeURIComponent(project.projectId)}/readiness`
                            ).then((r) => r.json());
                            if (readRes?.success && readRes.readiness) setReadiness(readRes.readiness);
                          } catch (err: any) {
                            setError(err?.message || 'Failed to apply recommended roles.');
                          } finally {
                            setIsSubmitting(false);
                          }
                        }}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: '#16A34A',
                          color: '#FFFFFF',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: isSubmitting ? 'wait' : 'pointer'
                        }}
                      >
                        {gate.autoFix.label || 'Auto-Fix'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (isSecurityGate) {
                          document.getElementById('arch-security-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        } else {
                          onNavigateView(targetView);
                        }
                      }}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: '1px solid #FCA5A5',
                        backgroundColor: '#FFFFFF',
                        color: '#B91C1C',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      {targetLabel}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          paddingTop: '4px'
        }}
      >
        <button
          type="button"
          onClick={() => setOverrideOpen(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 12px',
            borderRadius: '8px',
            border: '1px solid #CBD5E1',
            backgroundColor: '#FFFFFF',
            color: '#475569',
            fontSize: '12.5px',
            fontWeight: 600,
            cursor: 'pointer'
          }}
        >
          <Settings2 size={14} />
          <span>Custom Table / Auth Override</span>
        </button>

        <button
          type="button"
          disabled={isSubmitting || hasBlockers}
          onClick={handleConfirmAndBuild}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 20px',
            borderRadius: '8px',
            border: 'none',
            background:
              isSubmitting || hasBlockers
                ? '#CBD5E1'
                : 'linear-gradient(180deg, #1A75FF 0%, #005CE6 100%)',
            color: isSubmitting || hasBlockers ? '#64748B' : '#FFFFFF',
            fontSize: '13.5px',
            fontWeight: 700,
            cursor: isSubmitting ? 'wait' : hasBlockers ? 'not-allowed' : 'pointer'
          }}
        >
          {isSubmitting ? (
            <>
              <Loader2 size={15} className="animate-spin" />
              <span>Saving &amp; Starting Build...</span>
            </>
          ) : (
            <>
              <ShieldCheck size={15} />
              <span>Confirm &amp; Build App</span>
              <ArrowRight size={15} />
            </>
          )}
        </button>
      </div>

      {/* Optional Custom Table / Auth Override Modal */}
      {overrideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Custom Table and Auth Override"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px'
          }}
          onClick={() => setOverrideOpen(false)}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: '#FFFFFF',
              borderRadius: '12px',
              border: '1px solid #E2E8F0',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 700, color: '#0F172A' }}>
                Custom Table / Auth Override
              </h3>
              <button
                type="button"
                onClick={() => setOverrideOpen(false)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  color: '#64748B',
                  padding: '4px'
                }}
              >
                <X size={16} />
              </button>
            </div>

            {!isCapProject && (
              <>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '4px' }}>
                    Root Table Name (max 16 chars)
                  </label>
                  <input
                    type="text"
                    value={rootTable}
                    onChange={(e) => setRootTable(e.target.value.toUpperCase().slice(0, 16))}
                    placeholder="Auto-generated"
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: '1px solid #CBD5E1',
                      fontSize: '13px',
                      fontFamily: 'monospace'
                    }}
                  />
                </div>

                {behavior === 'MANAGED_RAP_DRAFT' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '4px' }}>
                      Draft Table Name (max 16 chars)
                    </label>
                    <input
                      type="text"
                      value={draftTable}
                      onChange={(e) => setDraftTable(e.target.value.toUpperCase().slice(0, 16))}
                      placeholder="Auto-generated"
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: '6px',
                        border: '1px solid #CBD5E1',
                        fontSize: '13px',
                        fontFamily: 'monospace'
                      }}
                    />
                  </div>
                )}
              </>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '4px' }}>
                SAP Auth Object (max 10 chars)
              </label>
              <input
                type="text"
                value={authObject}
                onChange={(e) => setAuthObject(e.target.value.toUpperCase().slice(0, 10))}
                placeholder="Optional (e.g. ZGATEPASS)"
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  fontSize: '13px',
                  fontFamily: 'monospace'
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '4px' }}>
                Restriction Field (DCL)
              </label>
              <input
                type="text"
                value={dclField}
                onChange={(e) => setDclField(e.target.value)}
                placeholder="Optional (e.g. Plant or CompanyCode)"
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  fontSize: '13px'
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => setOverrideOpen(false)}
                style={{
                  padding: '8px 14px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: '#0066FF',
                  color: '#FFFFFF',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
