import React, { useEffect, useMemo, useState } from 'react';
import { Check, Pencil, X, FileText, ZoomIn } from 'lucide-react';
import { authFetch } from '../../services/generationProjectService';
import { applicationClient, type EvidenceFinding, type EvidenceIntelligence } from '../../services/applicationService';
import { type EvidenceItem } from '../../services/evidenceService';
import { type GenerationRequirement } from '../../types';
import { FOUND_ITEM_STATES } from './requirementsDictionary';
import { FindingsReviewPanel } from '../ApplicationLifecyclePanels';

interface StepReviewProps {
  projectId: string;
  files: EvidenceItem[];
  findings: EvidenceFinding[];
  processing: EvidenceIntelligence['processing'];
  requirements: GenerationRequirement[];
  onRefresh: () => Promise<void>;
  onNavigateToRequirement?: (reqId: string) => void;
}

const GROUP_ORDER = ['Fields', 'Actions', 'Rules', 'Statuses', 'Roles', 'Screens', 'Other'] as const;

function getReviewGroup(type: string): (typeof GROUP_ORDER)[number] {
  if (['FIELD_DEFINITION', 'SCREEN_FIELD', 'FIELD', 'FIELD_LABEL', 'TABLE_COLUMNS', 'TABLE', 'TABLE_COLUMN'].includes(type)) return 'Fields';
  if (['ACTION_CANDIDATE', 'BUTTON', 'NAVIGATION_HINT'].includes(type)) return 'Actions';
  if (['BUSINESS_RULE_STATEMENT', 'VALIDATION_MESSAGE'].includes(type)) return 'Rules';
  if (['STATUS_VALUE', 'STATUS_TRANSITION_HINT', 'STATUS_INDICATOR'].includes(type)) return 'Statuses';
  if (type === 'ROLE') return 'Roles';
  if (['SCREEN', 'TAB', 'UI_SECTION'].includes(type)) return 'Screens';
  return 'Other';
}

function formatFoundItemText(f: EvidenceFinding): string {
  const v = (f.correctedValue || f.value || {}) as Record<string, unknown>;
  if (f.type === 'NAVIGATION_HINT' || v.fromScreen || v.toScreen) {
    return `${String(v.fromScreen || '?')} → ${String(v.toScreen || '?')}${v.trigger ? ` (${String(v.trigger)})` : ''}`;
  }
  if (f.type === 'TABLE_COLUMNS' || Array.isArray(v.columns)) {
    const cols = Array.isArray(v.columns) ? v.columns.map(String).join(', ') : '';
    return v.screen ? `${String(v.screen)}: ${cols}` : cols;
  }
  if (f.type === 'SCREEN' && v.name) return String(v.name);
  if (f.type === 'FIELD_DEFINITION' || (v.name && v.type)) {
    const label = String(v.label || v.name || '');
    const len = v.length ? ` (${String(v.length)})` : '';
    const typePart = v.type && v.type !== 'Unknown' ? `${String(v.type)}${len}` : '';
    return [label, typePart, v.required === true || v.mandatory === true ? 'required' : ''].filter(Boolean).join(' · ');
  }
  if (typeof v.statement === 'string' && v.statement.trim()) return v.statement.trim();
  const primary = v.label || v.name || v.title || v.role || v.action || v.code;
  const extras = [v.meaning, v.responsibility].filter(Boolean).map(String);
  if (primary) return extras.length ? `${String(primary)} — ${extras.join(' · ')}` : String(primary);
  return Object.values(v).filter(Boolean).map(String).join(' · ').slice(0, 120);
}

const ScreenshotCardPreview: React.FC<{
  projectId: string;
  evidenceId: string;
  filename: string;
  activeBbox?: number[] | null;
}> = ({ projectId, evidenceId, filename, activeBbox }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    let active = true;
    let url: string | null = null;
    authFetch(`/api/v1/generation/projects/${encodeURIComponent(projectId)}/evidence/${encodeURIComponent(evidenceId)}/content`)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [projectId, evidenceId]);

  const highlightStyle = useMemo(() => {
    if (!activeBbox || activeBbox.length < 4 || !naturalSize) return null;
    const [x, y, w, h] = activeBbox;
    return {
      left: `${(x / naturalSize.w) * 100}%`,
      top: `${(y / naturalSize.h) * 100}%`,
      width: `${Math.max(2, (w / naturalSize.w) * 100)}%`,
      height: `${Math.max(2, (h / naturalSize.h) * 100)}%`
    };
  }, [activeBbox, naturalSize]);

  return (
    <>
      <div
        onClick={() => src && setZoomOpen(true)}
        style={{
          position: 'relative',
          width: '100%',
          minHeight: '180px',
          maxHeight: '280px',
          borderRadius: 'var(--req-radius-input)',
          backgroundColor: 'var(--req-bg-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          cursor: src ? 'zoom-in' : 'default'
        }}
      >
        {src ? (
          <>
            <img
              src={src}
              alt={filename}
              onLoad={(e) => setNaturalSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              style={{ maxWidth: '100%', maxHeight: '280px', objectFit: 'contain', display: 'block' }}
            />
            {highlightStyle && (
              <div
                style={{
                  position: 'absolute',
                  ...highlightStyle,
                  border: '2px solid #0066FF',
                  backgroundColor: 'rgba(0, 102, 255, 0.15)',
                  pointerEvents: 'none'
                }}
              />
            )}
            <span
              style={{
                position: 'absolute',
                right: 8,
                bottom: 8,
                backgroundColor: 'rgba(31, 41, 55, 0.75)',
                color: '#FFFFFF',
                borderRadius: 'var(--req-radius-input)',
                padding: '3px 6px',
                fontSize: 'var(--req-fs-caption)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              <ZoomIn size={12} /> Zoom
            </span>
          </>
        ) : (
          <span style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>Preview loading…</span>
        )}
      </div>

      {zoomOpen && src && (
        <div
          onClick={() => setZoomOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            zIndex: 1300,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px'
          }}
        >
          <img src={src} alt={filename} style={{ maxWidth: '92vw', maxHeight: '90vh', borderRadius: '8px', backgroundColor: '#FFFFFF' }} />
        </div>
      )}
    </>
  );
};

export const StepReview: React.FC<StepReviewProps> = ({
  projectId,
  files,
  findings,
  processing,
  requirements,
  onRefresh,
  onNavigateToRequirement
}) => {
  const [filterChip, setFilterChip] = useState<'ALL' | 'TO_CHECK' | 'ACCEPTED' | 'REJECTED'>('ALL');
  const [groupBy, setGroupBy] = useState<'FILE' | 'TYPE'>('FILE');
  const [tableView, setTableView] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ findingId: string; key: string; text: string } | null>(null);
  const [rejecting, setRejecting] = useState<{ findingId: string; reason: string } | null>(null);
  const [hoveredBboxByFile, setHoveredBboxByFile] = useState<Record<string, number[] | null>>({});

  const reqByFinding = useMemo(() => {
    const map = new Map<string, GenerationRequirement>();
    for (const r of requirements) {
      if (r.isSuperseded) continue;
      for (const fId of ((r as any).sourceFindingIds as string[] | undefined) || []) {
        if (!map.has(fId)) map.set(fId, r);
      }
    }
    return map;
  }, [requirements]);

  const reqById = useMemo(() => {
    const map = new Map<string, GenerationRequirement>();
    for (const r of requirements) {
      if (!r.isSuperseded) map.set(r.requirementId, r);
    }
    return map;
  }, [requirements]);

  const totalFound = findings.length;
  const totalToCheck = findings.filter((f) => f.reviewStatus === 'PROPOSED').length;
  const totalAccepted = findings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length;
  const totalRejected = findings.filter((f) => f.reviewStatus === 'REJECTED').length;

  const filteredFindings = useMemo(() => {
    return findings.filter((f) => {
      if (filterChip === 'TO_CHECK') return f.reviewStatus === 'PROPOSED';
      if (filterChip === 'ACCEPTED') return f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED';
      if (filterChip === 'REJECTED') return f.reviewStatus === 'REJECTED';
      return true;
    });
  }, [findings, filterChip]);

  const handleDecision = async (f: EvidenceFinding, decision: 'ACCEPT' | 'REJECT' | 'RESET', reason?: string) => {
    setBusyId(f.findingId);
    try {
      await applicationClient.reviewFinding(projectId, f.evidenceId, f.findingId, { decision, reason });
      if (decision === 'ACCEPT') {
        await applicationClient.promoteFinding(projectId, f.evidenceId, f.findingId).catch(() => {});
      }
      setRejecting(null);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (f: EvidenceFinding) => {
    if (!editing || !editing.text.trim()) return;
    setBusyId(f.findingId);
    try {
      await applicationClient.reviewFinding(projectId, f.evidenceId, f.findingId, {
        decision: 'CORRECT',
        correctedValue: { [editing.key]: editing.text.trim() }
      });
      await applicationClient.promoteFinding(projectId, f.evidenceId, f.findingId).catch(() => {});
      setEditing(null);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptAllHighForFile = async (evidenceId: string) => {
    const targets = findings.filter(
      (f) => f.evidenceId === evidenceId && f.reviewStatus === 'PROPOSED' && f.confidenceLevel === 'HIGH'
    );
    if (targets.length === 0) return;
    setBusyId(evidenceId);
    try {
      for (const f of targets) {
        await applicationClient.reviewFinding(projectId, f.evidenceId, f.findingId, { decision: 'ACCEPT' });
        await applicationClient.promoteFinding(projectId, f.evidenceId, f.findingId).catch(() => {});
      }
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const renderFindingRow = (f: EvidenceFinding, evidenceIdForHover?: string) => {
    const isToCheck = f.reviewStatus === 'PROPOSED';
    const isAccepted = f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED';
    const isEdited = f.reviewStatus === 'CORRECTED';
    const linkedReq = (f.promotedRequirementId ? reqById.get(f.promotedRequirementId) : null) || reqByFinding.get(f.findingId) || null;
    const uncertaintyText = Array.isArray(f.uncertainty) ? f.uncertainty.join(' ') : String(f.uncertainty || '');
    const bbox = Array.isArray((f.location as any)?.bbox) ? ((f.location as any).bbox as number[]) : null;

    return (
      <div
        key={f.findingId}
        data-testid={`req-v2-item-${f.findingId}`}
        onMouseEnter={() => {
          if (evidenceIdForHover && bbox) {
            setHoveredBboxByFile((prev) => ({ ...prev, [evidenceIdForHover]: bbox }));
          }
        }}
        onMouseLeave={() => {
          if (evidenceIdForHover && bbox) {
            setHoveredBboxByFile((prev) => ({ ...prev, [evidenceIdForHover]: null }));
          }
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--req-space-2)',
          padding: 'var(--req-space-2) var(--req-space-3)',
          borderRadius: 'var(--req-radius-input)',
          backgroundColor: isToCheck ? 'var(--req-warn-bg)' : 'var(--req-bg-subtle)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-2)', minWidth: 0, flex: 1, flexWrap: 'wrap' }}>
          {isToCheck && (
            <span className="req-v2-chip" title={uncertaintyText || 'Needs confirmation'} style={{ backgroundColor: '#FDE68A', color: 'var(--req-warn-fg)' }}>
              Check
            </span>
          )}
          {isEdited && (
            <span className="req-v2-chip" style={{ backgroundColor: 'var(--req-accent-soft)', color: 'var(--req-accent)' }}>
              {FOUND_ITEM_STATES.EDITED_TAG}
            </span>
          )}
          <span style={{ fontSize: 'var(--req-fs-body)', color: 'var(--req-text-primary)' }}>
            {formatFoundItemText(f)}
          </span>
          {linkedReq && (
            <button
              type="button"
              onClick={() => onNavigateToRequirement?.(linkedReq.requirementId)}
              title={`${linkedReq.title} (${linkedReq.requirementId})`}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: 'var(--req-accent)',
                fontSize: 'var(--req-fs-caption)',
                fontWeight: 'var(--req-fw-semibold)',
                cursor: onNavigateToRequirement ? 'pointer' : 'default'
              }}
            >
              → {linkedReq.title.length > 28 ? `${linkedReq.title.slice(0, 27)}…` : linkedReq.title}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-1)', flexShrink: 0 }}>
          {editing?.findingId === f.findingId ? (
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
              <input
                autoFocus
                aria-label="Edit found item"
                value={editing.text}
                onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                style={{ fontSize: 'var(--req-fs-caption)', padding: '3px 6px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)' }}
              />
              <button type="button" className="req-v2-btn-secondary" style={{ padding: '2px 6px', fontSize: '12px' }} onClick={() => void handleSaveEdit(f)}>Save</button>
              <button type="button" className="req-v2-btn-secondary" style={{ padding: '2px 6px', fontSize: '12px' }} onClick={() => setEditing(null)}>Cancel</button>
            </div>
          ) : rejecting?.findingId === f.findingId ? (
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
              <input
                autoFocus
                aria-label="Reason to reject"
                placeholder="Reason (min 5 chars)"
                value={rejecting.reason}
                onChange={(e) => setRejecting({ ...rejecting, reason: e.target.value })}
                style={{ fontSize: 'var(--req-fs-caption)', padding: '3px 6px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)' }}
              />
              <button
                type="button"
                className="req-v2-btn-secondary"
                disabled={rejecting.reason.trim().length < 5}
                style={{ padding: '2px 6px', fontSize: '12px', color: 'var(--req-danger-fg)' }}
                onClick={() => void handleDecision(f, 'REJECT', rejecting.reason.trim())}
              >
                Reject
              </button>
              <button type="button" className="req-v2-btn-secondary" style={{ padding: '2px 6px', fontSize: '12px' }} onClick={() => setRejecting(null)}>Cancel</button>
            </div>
          ) : (
            <>
              {!isAccepted && (
                <button
                  type="button"
                  title="Accept"
                  aria-label="Accept"
                  disabled={busyId === f.findingId}
                  onClick={() => void handleDecision(f, 'ACCEPT')}
                  style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '4px', color: 'var(--req-success-fg)' }}
                >
                  <Check size={15} />
                </button>
              )}
              <button
                type="button"
                title="Edit"
                aria-label="Edit"
                disabled={busyId === f.findingId}
                onClick={() => {
                  const val = (f.correctedValue || f.value || {}) as Record<string, unknown>;
                  const key = ['label', 'name', 'statement', 'text', 'title', 'role', 'code'].find((k) => typeof val[k] === 'string') || 'label';
                  setEditing({ findingId: f.findingId, key, text: String(val[key] ?? '') });
                }}
                style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '4px', color: 'var(--req-text-secondary)' }}
              >
                <Pencil size={14} />
              </button>
              {f.reviewStatus !== 'REJECTED' && (
                <button
                  type="button"
                  title="Reject"
                  aria-label="Reject"
                  disabled={busyId === f.findingId}
                  onClick={() => setRejecting({ findingId: f.findingId, reason: '' })}
                  style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '4px', color: 'var(--req-danger-fg)' }}
                >
                  <X size={15} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
      {/* Filter chips + Group by + Table view toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--req-space-2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-2)', flexWrap: 'wrap' }}>
          {(
            [
              { id: 'ALL', label: `All (${totalFound})` },
              { id: 'TO_CHECK', label: `${FOUND_ITEM_STATES.PROPOSED} (${totalToCheck})` },
              { id: 'ACCEPTED', label: `${FOUND_ITEM_STATES.ACCEPTED} (${totalAccepted})` },
              { id: 'REJECTED', label: `${FOUND_ITEM_STATES.REJECTED} (${totalRejected})` }
            ] as const
          ).map((c) => {
            const active = filterChip === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setFilterChip(c.id)}
                className="req-v2-chip"
                style={{
                  border: active ? '1px solid var(--req-accent)' : '1px solid var(--req-border)',
                  backgroundColor: active ? 'var(--req-accent-soft)' : 'var(--req-bg-card)',
                  color: active ? 'var(--req-accent)' : 'var(--req-text-secondary)',
                  cursor: 'pointer'
                }}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-2)' }}>
          <label style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <span>Group by:</span>
            <select
              aria-label="Group found items"
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as 'FILE' | 'TYPE')}
              style={{ fontSize: 'var(--req-fs-caption)', padding: '4px 8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', backgroundColor: 'var(--req-bg-card)' }}
            >
              <option value="FILE">File</option>
              <option value="TYPE">Type</option>
            </select>
          </label>
          <button
            type="button"
            className="req-v2-btn-secondary"
            data-testid="req-v2-table-toggle"
            onClick={() => setTableView((v) => !v)}
            style={{ padding: '4px 10px', fontSize: 'var(--req-fs-caption)' }}
          >
            {tableView ? 'Card view' : 'Table view'}
          </button>
        </div>
      </div>

      {tableView ? (
        <FindingsReviewPanel
          projectId={projectId}
          requirements={requirements}
          onChanged={() => void onRefresh()}
          onNavigateToRequirement={onNavigateToRequirement}
        />
      ) : groupBy === 'FILE' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
          {files.map((file) => {
            const fileItems = filteredFindings
              .filter((f) => f.evidenceId === file.evidenceId)
              .sort((a, b) => (a.reviewStatus === 'PROPOSED' ? -1 : 1) - (b.reviewStatus === 'PROPOSED' ? -1 : 1));
            const fileAll = findings.filter((f) => f.evidenceId === file.evidenceId);
            const fAccepted = fileAll.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length;
            const fToCheck = fileAll.filter((f) => f.reviewStatus === 'PROPOSED').length;
            const highProposed = fileAll.filter((f) => f.reviewStatus === 'PROPOSED' && f.confidenceLevel === 'HIGH').length;
            const proc = processing.find((p) => p.evidenceId === file.evidenceId);
            const isImg = ['PNG', 'JPEG', 'WEBP'].includes(String(file.detectedType || '').toUpperCase()) || String(file.mimeType || '').startsWith('image/');

            // Group right-side items by Fields / Actions / Rules / Statuses / Roles / Screens / Other
            const grouped = new Map<string, EvidenceFinding[]>();
            for (const g of GROUP_ORDER) grouped.set(g, []);
            for (const f of fileItems) {
              const g = getReviewGroup(f.type);
              grouped.get(g)!.push(f);
            }

            return (
              <section key={file.evidenceId} className="req-v2-card" data-testid={`req-v2-review-card-${file.evidenceId}`}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--req-space-2)', paddingBottom: 'var(--req-space-3)', borderBottom: '1px solid var(--req-border)', marginBottom: 'var(--req-space-4)' }}>
                  <div>
                    <div style={{ fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)' }}>
                      {file.originalFilename}
                    </div>
                    <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
                      {fileAll.length} found · {fAccepted} accepted · {fToCheck} to check
                      {proc?.methods?.includes('LOCAL_OCR') ? ' · Local OCR' : ''}
                    </div>
                  </div>
                  {highProposed > 0 && (
                    <button
                      type="button"
                      className="req-v2-btn-secondary"
                      disabled={busyId === file.evidenceId}
                      onClick={() => void handleAcceptAllHighForFile(file.evidenceId)}
                      style={{ fontSize: 'var(--req-fs-caption)' }}
                    >
                      Accept all high-confidence ({highProposed})
                    </button>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) 1fr', gap: 'var(--req-space-6)', alignItems: 'start' }}>
                  <div>
                    {isImg ? (
                      <ScreenshotCardPreview
                        projectId={projectId}
                        evidenceId={file.evidenceId}
                        filename={file.originalFilename}
                        activeBbox={hoveredBboxByFile[file.evidenceId] || null}
                      />
                    ) : (
                      <div style={{ height: '160px', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-bg-subtle)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', color: 'var(--req-text-secondary)' }}>
                        <FileText size={32} />
                        <span style={{ fontSize: 'var(--req-fs-caption)' }}>{file.detectedType || 'Document'}</span>
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-3)' }}>
                    {fileItems.length === 0 ? (
                      <div style={{ fontSize: 'var(--req-fs-body)', color: 'var(--req-text-secondary)' }}>
                        {filterChip !== 'ALL' ? 'No found items match this filter.' : 'No items found in this file yet.'}
                      </div>
                    ) : (
                      GROUP_ORDER.map((gName) => {
                        const itemsInGroup = grouped.get(gName) || [];
                        if (itemsInGroup.length === 0) return null;
                        return (
                          <div key={gName} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)' }}>
                              {gName} ({itemsInGroup.length})
                            </div>
                            {itemsInGroup.map((f) => renderFindingRow(f, isImg ? file.evidenceId : undefined))}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
          {GROUP_ORDER.map((gName) => {
            const itemsInGroup = filteredFindings
              .filter((f) => getReviewGroup(f.type) === gName)
              .sort((a, b) => (a.reviewStatus === 'PROPOSED' ? -1 : 1) - (b.reviewStatus === 'PROPOSED' ? -1 : 1));
            if (itemsInGroup.length === 0) return null;
            return (
              <section key={gName} className="req-v2-card">
                <div style={{ fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', marginBottom: 'var(--req-space-3)' }}>
                  {gName} ({itemsInGroup.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {itemsInGroup.map((f) => renderFindingRow(f))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
