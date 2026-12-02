import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ACCEPTED_FILE_TYPES,
  EVIDENCE_CATEGORY_OPTIONS,
  EVIDENCE_REVIEW_TRANSITIONS,
  REASON_REQUIRED,
  evidenceClient,
  type EvidenceCategory,
  type EvidenceItem,
  type EvidenceListResponse,
  type EvidenceReviewStatus,
  type WorkspaceCoverageResponse
} from '../services/evidenceService';

interface EvidenceWorkspacePanelProps {
  projectId: string;
  /** Called after evidence changes so the parent can refresh requirement links. */
  onChanged?: () => void;
  /** Called after a batch of files has been stored (used to start processing automatically). */
  onUploaded?: () => Promise<void> | void;
}

const STATUS_STYLE: Record<EvidenceReviewStatus, { bg: string; fg: string; label: string }> = {
  UNREVIEWED: { bg: '#F1F5F9', fg: '#475569', label: 'Unreviewed' },
  IN_REVIEW: { bg: '#E0F2FE', fg: '#075985', label: 'In review' },
  ACCEPTED: { bg: '#DCFCE7', fg: '#166534', label: 'Accepted' },
  NEEDS_CLARIFICATION: { bg: '#FEF3C7', fg: '#92400E', label: 'Needs clarification' },
  REJECTED: { bg: '#FEE2E2', fg: '#991B1B', label: 'Rejected' },
  WITHDRAWN: { bg: '#E5E7EB', fg: '#6B7280', label: 'Withdrawn' }
};

const AREA_STYLE: Record<string, { bg: string; fg: string }> = {
  MISSING: { bg: '#FEE2E2', fg: '#991B1B' },
  EVIDENCE_ONLY: { bg: '#FEF3C7', fg: '#92400E' },
  CAPTURED_UNCONFIRMED: { bg: '#E0F2FE', fg: '#075985' },
  CONFIRMED: { bg: '#DCFCE7', fg: '#166534' }
};

const ACTION_LABEL: Partial<Record<EvidenceReviewStatus, string>> = {
  IN_REVIEW: 'Start review',
  ACCEPTED: 'Accept',
  NEEDS_CLARIFICATION: 'Needs clarification',
  REJECTED: 'Reject',
  WITHDRAWN: 'Withdraw'
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const cell: React.CSSProperties = { padding: '8px 10px', borderBottom: '1px solid #E2E8F0', fontSize: '12.5px', verticalAlign: 'top' };
const smallButton: React.CSSProperties = {
  padding: '4px 8px',
  borderRadius: '5px',
  border: '1px solid #CBD5E1',
  backgroundColor: '#FFFFFF',
  color: '#334155',
  fontSize: '11.5px',
  fontWeight: 600,
  cursor: 'pointer',
  marginRight: '4px',
  marginBottom: '4px'
};

export const EvidenceWorkspacePanel: React.FC<EvidenceWorkspacePanelProps> = ({ projectId, onChanged, onUploaded }) => {
  const [dragOver, setDragOver] = useState(false);
  const [list, setList] = useState<EvidenceListResponse | null>(null);
  const [coverage, setCoverage] = useState<WorkspaceCoverageResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadMessages, setUploadMessages] = useState<Array<{ name: string; ok: boolean; text: string }>>([]);
  const [uploadCategory, setUploadCategory] = useState<EvidenceCategory | ''>('');
  const [pendingReason, setPendingReason] = useState<{ evidenceId: string; target: EvidenceReviewStatus } | null>(null);
  const [reasonText, setReasonText] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [l, c] = await Promise.all([evidenceClient.list(projectId), evidenceClient.coverage(projectId)]);
      setList(l);
      setCoverage(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const messages: Array<{ name: string; ok: boolean; text: string }> = [];
    setLoading(true);
    for (const file of Array.from(files)) {
      try {
        const item = await evidenceClient.upload(projectId, file, uploadCategory || undefined);
        messages.push({ name: file.name, ok: true, text: `Stored as ${item.evidenceId} (${item.detectedType}, ${formatBytes(item.sizeBytes)})` });
      } catch (e) {
        messages.push({ name: file.name, ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    }
    setUploadMessages(messages);
    await refresh();
    onChanged?.();
    if (messages.some((m) => m.ok)) await onUploaded?.();
  };

  const applyUpdate = async (item: EvidenceItem, patch: Parameters<typeof evidenceClient.update>[2]) => {
    setBusyId(item.evidenceId);
    setError(null);
    try {
      await evidenceClient.update(projectId, item.evidenceId, patch);
      await refresh();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const requestTransition = (item: EvidenceItem, target: EvidenceReviewStatus) => {
    if (REASON_REQUIRED.includes(target)) {
      setPendingReason({ evidenceId: item.evidenceId, target });
      setReasonText('');
      return;
    }
    void applyUpdate(item, { reviewStatus: target });
  };

  const reviewItemCount = coverage?.reviewItems.length ?? 0;
  const items = useMemo(() => list?.items ?? [], [list]);

  return (
    <section
      aria-labelledby="evidence-workspace-heading"
      onDragOver={(e) => { e.preventDefault(); if (!dragOver) setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); void handleFiles(e.dataTransfer.files); }}
      style={{ border: dragOver ? '2px dashed #0066FF' : '1px solid #E2E8F0', borderRadius: '10px', padding: '16px', backgroundColor: dragOver ? '#EFF6FF' : '#FFFFFF', marginBottom: '16px' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <h3 id="evidence-workspace-heading" style={{ margin: 0, fontSize: '15px', color: '#0F172A' }}>
            Customer evidence
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#64748B', maxWidth: '620px' }}>
            Drag files here or use Upload files. Files are stored unchanged and checksum-verified, then read locally
            to find fields, rules, statuses, actions and roles. Nothing is sent to external AI without your consent.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: '12px', color: '#334155' }}>
            Category{' '}
            <select
              value={uploadCategory}
              onChange={(e) => setUploadCategory(e.target.value as EvidenceCategory | '')}
              style={{ fontSize: '12px', padding: '5px', borderRadius: '5px', border: '1px solid #CBD5E1' }}
            >
              <option value="">Detect from file type</option>
              {EVIDENCE_CATEGORY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
          <label
            style={{
              padding: '7px 12px',
              borderRadius: '6px',
              backgroundColor: '#0066FF',
              color: '#FFFFFF',
              fontSize: '12.5px',
              fontWeight: 600,
              cursor: loading ? 'wait' : 'pointer'
            }}
          >
            Upload files
            <input
              type="file"
              multiple
              accept={ACCEPTED_FILE_TYPES}
              disabled={loading}
              onChange={(e) => {
                void handleFiles(e.target.files);
                e.target.value = '';
              }}
              style={{ display: 'none' }}
            />
          </label>
        </div>
      </div>

      {list && (
        <p style={{ fontSize: '11.5px', color: '#64748B', margin: '8px 0 0' }}>
          Accepted: PNG, JPEG, WEBP, PDF, DOCX, XLSX, CSV, TXT · up to {formatBytes(list.limits.maxFileBytes)} per file ·{' '}
          {list.summary.total} file(s), {formatBytes(list.summary.totalBytes)} stored
        </p>
      )}

      {uploadMessages.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }} aria-live="polite">
          {uploadMessages.map((m) => (
            <li key={m.name + m.text} style={{ fontSize: '12px', color: m.ok ? '#166534' : '#991B1B', marginBottom: '2px' }}>
              {m.ok ? '✓' : '✗'} <strong>{m.name}</strong>: {m.text}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <div role="alert" style={{ marginTop: '10px', padding: '8px 10px', borderRadius: '6px', backgroundColor: '#FEF2F2', color: '#991B1B', fontSize: '12px' }}>
          {error}
        </div>
      )}

      {coverage && (
        <div style={{ marginTop: '14px' }}>
          <div style={{ fontSize: '12.5px', fontWeight: 600, color: '#0F172A', marginBottom: '6px' }}>
            Requirement coverage: {coverage.completeAreaCount}/{coverage.totalAreaCount} areas confirmed
            {reviewItemCount > 0 ? ` · ${reviewItemCount} open review item(s)` : ''}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {coverage.areas.map((a) => (
              <span
                key={a.areaId}
                title={`${a.requirementCount} requirement(s), ${a.confirmedRequirementCount} confirmed, ${a.evidenceCount} evidence file(s)`}
                style={{
                  fontSize: '11px',
                  padding: '3px 8px',
                  borderRadius: '999px',
                  backgroundColor: AREA_STYLE[a.state].bg,
                  color: AREA_STYLE[a.state].fg
                }}
              >
                {a.label} · {a.state.replace(/_/g, ' ').toLowerCase()}
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ overflowX: 'auto', marginTop: '14px' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ backgroundColor: '#F8FAFC', textAlign: 'left' }}>
              <th style={cell}>File</th>
              <th style={cell}>Category</th>
              <th style={cell}>Review</th>
              <th style={cell}>Linked requirements</th>
              <th style={cell}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td style={{ ...cell, color: '#64748B' }} colSpan={5}>
                  {loading ? 'Loading…' : 'No evidence yet. Upload screenshots, specifications, field lists or sample data.'}
                </td>
              </tr>
            )}
            {items.map((item) => {
              const status = STATUS_STYLE[item.reviewStatus];
              const nextStates = EVIDENCE_REVIEW_TRANSITIONS[item.reviewStatus];
              const isBusy = busyId === item.evidenceId;
              const readOnly = item.reviewStatus === 'WITHDRAWN';
              return (
                <tr key={item.evidenceId}>
                  <td style={cell}>
                    <div style={{ fontWeight: 600, color: '#0F172A' }}>{item.originalFilename}</div>
                    <div style={{ color: '#64748B', fontSize: '11px' }}>
                      {item.detectedType} · {formatBytes(item.sizeBytes)} · {item.evidenceId}
                    </div>
                    {item.contentNotes.map((n) => (
                      <div key={n} style={{ color: '#92400E', fontSize: '11px' }}>{n}</div>
                    ))}
                  </td>
                  <td style={cell}>
                    <select
                      aria-label={`Category for ${item.originalFilename}`}
                      value={item.category}
                      disabled={readOnly || isBusy}
                      onChange={(e) => void applyUpdate(item, { category: e.target.value as EvidenceCategory })}
                      style={{ fontSize: '12px', padding: '4px', borderRadius: '5px', border: '1px solid #CBD5E1' }}
                    >
                      {EVIDENCE_CATEGORY_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </td>
                  <td style={cell}>
                    <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: status.bg, color: status.fg, fontSize: '11.5px', fontWeight: 600 }}>
                      {status.label}
                    </span>
                    {item.reviewReason && <div style={{ color: '#64748B', fontSize: '11px', marginTop: '4px' }}>{item.reviewReason}</div>}
                    {item.reviewedByName && <div style={{ color: '#94A3B8', fontSize: '10.5px' }}>by {item.reviewedByName}</div>}
                  </td>
                  <td style={cell}>
                    {item.linkedRequirementIds.length > 0 ? item.linkedRequirementIds.join(', ') : <span style={{ color: '#94A3B8' }}>Not linked</span>}
                  </td>
                  <td style={cell}>
                    <button type="button" style={smallButton} disabled={isBusy} onClick={() => void evidenceClient.download(projectId, item).catch((e) => setError(String(e?.message || e)))}>
                      Download
                    </button>
                    {nextStates.map((target) => (
                      <button key={target} type="button" style={smallButton} disabled={isBusy} onClick={() => requestTransition(item, target)}>
                        {ACTION_LABEL[target] || target}
                      </button>
                    ))}
                    {pendingReason?.evidenceId === item.evidenceId && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const target = pendingReason.target;
                          setPendingReason(null);
                          void applyUpdate(item, { reviewStatus: target, reason: reasonText.trim() });
                        }}
                        style={{ marginTop: '6px', display: 'flex', gap: '4px' }}
                      >
                        <input
                          autoFocus
                          aria-label="Reason"
                          placeholder={`Reason for ${ACTION_LABEL[pendingReason.target]?.toLowerCase()}`}
                          value={reasonText}
                          onChange={(e) => setReasonText(e.target.value)}
                          style={{ fontSize: '12px', padding: '4px 6px', borderRadius: '5px', border: '1px solid #CBD5E1', flex: 1 }}
                        />
                        <button type="submit" style={smallButton} disabled={reasonText.trim().length < 5}>Save</button>
                        <button type="button" style={smallButton} onClick={() => setPendingReason(null)}>Cancel</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export default EvidenceWorkspacePanel;
