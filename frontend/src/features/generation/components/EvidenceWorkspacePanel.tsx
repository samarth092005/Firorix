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
import { applicationClient, type EvidenceIntelligence } from '../services/applicationService';
import { EvidenceThumbnail } from './EvidenceThumbnail';

interface EvidenceWorkspacePanelProps {
  projectId: string;
  refreshKey?: number;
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

const FINDING_TYPE_SHORT_LABEL: Record<string, string> = {
  FIELD_DEFINITION: 'fields',
  SCREEN_FIELD: 'screen fields',
  FIELD: 'fields',
  FIELD_LABEL: 'field labels',
  BUSINESS_RULE_STATEMENT: 'business rules',
  VALIDATION_MESSAGE: 'validation rules',
  ACTION_CANDIDATE: 'actions',
  BUTTON: 'buttons',
  STATUS_VALUE: 'statuses',
  STATUS_TRANSITION_HINT: 'status transitions',
  STATUS_INDICATOR: 'status indicators',
  SCREEN: 'screens',
  TAB: 'tabs',
  UI_SECTION: 'UI sections',
  TABLE_COLUMNS: 'table columns',
  TABLE: 'tables',
  TABLE_COLUMN: 'table columns',
  ROLE: 'roles',
  PURPOSE_STATEMENT: 'purpose',
  NAVIGATION_HINT: 'navigation',
  SAMPLE_RECORD_SET: 'sample data'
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

export const EvidenceWorkspacePanel: React.FC<EvidenceWorkspacePanelProps> = ({ projectId, refreshKey = 0, onChanged, onUploaded }) => {
  const [dragOver, setDragOver] = useState(false);
  const [list, setList] = useState<EvidenceListResponse | null>(null);
  const [coverage, setCoverage] = useState<WorkspaceCoverageResponse | null>(null);
  const [intel, setIntel] = useState<EvidenceIntelligence | null>(null);
  const [loading, setLoading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadMessages, setUploadMessages] = useState<Array<{ id: string; name: string; stage: 'UPLOADING' | 'UPLOADED' | 'EXTRACTED' | 'FAILED'; text: string }>>([]);
  const [uploadCategory, setUploadCategory] = useState<EvidenceCategory | ''>('');
  const [pendingReason, setPendingReason] = useState<{ evidenceId: string; target: EvidenceReviewStatus } | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [showFilesAndCoverage, setShowFilesAndCoverage] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [l, c, i] = await Promise.all([
        evidenceClient.list(projectId),
        evidenceClient.coverage(projectId),
        applicationClient.getIntelligence(projectId).catch(() => null)
      ]);
      setList(l);
      setCoverage(c);
      setIntel(i);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const selected = Array.from(files);
    const initialLogs = selected.map((f, idx) => ({
      id: `${Date.now()}-${idx}-${f.name}`,
      name: f.name,
      stage: 'UPLOADING' as const,
      text: 'Uploading...'
    }));
    setUploadMessages(initialLogs);
    setLoading(true);
    let anyUploaded = false;
    const uploadedIds = new Set<string>();

    for (let idx = 0; idx < selected.length; idx++) {
      const file = selected[idx];
      const entryId = initialLogs[idx].id;
      try {
        const item = await evidenceClient.upload(projectId, file, uploadCategory || undefined);
        anyUploaded = true;
        uploadedIds.add(entryId);
        setUploadMessages((prev) =>
          prev.map((m) =>
            m.id === entryId
              ? { ...m, stage: 'UPLOADED', text: `Uploaded (${item.evidenceId}, ${item.detectedType}, ${formatBytes(item.sizeBytes)})` }
              : m
          )
        );
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setUploadMessages((prev) =>
          prev.map((m) => (m.id === entryId ? { ...m, stage: 'FAILED', text: msg } : m))
        );
      }
    }

    await refresh();
    onChanged?.();
    if (anyUploaded) {
      try {
        await onUploaded?.();
        setUploadMessages((prev) =>
          prev.map((m) =>
            uploadedIds.has(m.id) && m.stage === 'UPLOADED'
              ? { ...m, stage: 'EXTRACTED', text: m.text.replace(/^Uploaded/, 'Extracted') }
              : m
          )
        );
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setUploadMessages((prev) =>
          prev.map((m) => (uploadedIds.has(m.id) ? { ...m, stage: 'FAILED', text: msg } : m))
        );
      }
      await refresh();
    }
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

  const processingByEvidence = useMemo(() => {
    const map = new Map<string, EvidenceIntelligence['processing'][number]>();
    for (const p of intel?.processing || []) map.set(p.evidenceId, p);
    return map;
  }, [intel]);

  const findingsByEvidence = useMemo(() => {
    const map = new Map<string, EvidenceIntelligence['findings']>();
    for (const f of intel?.findings || []) {
      const arr = map.get(f.evidenceId) || [];
      arr.push(f);
      map.set(f.evidenceId, arr);
    }
    return map;
  }, [intel]);

  const activitySummary = useMemo(() => {
    const allFindings = intel?.findings || [];
    const accepted = allFindings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length;
    const pending = allFindings.filter((f) => f.reviewStatus === 'PROPOSED').length;
    return { files: items.length, findings: allFindings.length, accepted, pending };
  }, [items, intel]);

  const retryProcess = async (evidenceId: string) => {
    setRetryingId(evidenceId);
    setError(null);
    try {
      await applicationClient.processEvidence(projectId, evidenceId);
      await refresh();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetryingId(null);
    }
  };

  const getZeroFindingReason = (item: EvidenceItem, proc?: EvidenceIntelligence['processing'][number]) => {
    const isImage = ['PNG', 'JPEG', 'WEBP'].includes(String(item.detectedType || '').toUpperCase()) || String(item.mimeType || '').startsWith('image/');
    const warnings = proc?.warnings || [];
    const extDisabled = warnings.some((w) => w.includes('EXTERNAL_PROCESSING_DISABLED_BY_PLATFORM'))
      || (intel?.providers && (intel.providers as any).externalProcessingEnabledByPlatform === false);
    const consentMissing = warnings.some((w) => w.includes('CUSTOMER_CONSENT_NOT_RECORDED') || w.includes('CUSTOMER_CONSENT_REVOKED'));
    if (isImage && extDisabled) {
      return 'Screenshot stored · no fields extracted — image reading needs External AI (disabled by platform)';
    }
    if (isImage && consentMissing) {
      return 'Screenshot stored · no fields extracted — image reading needs External AI consent';
    }
    if (warnings.length > 0) return warnings[0];
    if (proc?.processingStatus === 'FAILED') return 'Extraction failed — click Retry to re-run.';
    return 'No structured findings were extracted from this file.';
  };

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

      {(items.length > 0 || uploadMessages.length > 0) && (
        <div
          data-testid="evidence-processing-log"
          aria-live="polite"
          style={{ marginTop: '12px', padding: '12px', borderRadius: '8px', backgroundColor: '#F8FAFC' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Activity Log
            </div>
            <div data-testid="activity-log-summary" style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>
              {activitySummary.files} file{activitySummary.files === 1 ? '' : 's'} · {activitySummary.findings} findings · {activitySummary.accepted} accepted · {activitySummary.pending} pending
            </div>
          </div>

          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {/* Live in-progress / failed upload entries */}
            {uploadMessages
              .filter((m) => m.stage === 'UPLOADING' || m.stage === 'FAILED')
              .map((m) => (
                <li
                  key={m.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: m.stage === 'FAILED' ? '#FEF2F2' : '#EFF6FF',
                    border: `1px solid ${m.stage === 'FAILED' ? '#FECACA' : '#BFDBFE'}`,
                    fontSize: '12px',
                    color: '#1E293B',
                    flexWrap: 'wrap'
                  }}
                >
                  <span style={{ backgroundColor: m.stage === 'FAILED' ? '#FEE2E2' : '#DBEAFE', color: m.stage === 'FAILED' ? '#991B1B' : '#1D4ED8', fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px' }}>
                    {m.stage === 'UPLOADING' ? 'Uploading...' : 'Failed'}
                  </span>
                  <strong>{m.name}</strong>
                  <span style={{ color: m.stage === 'FAILED' ? '#991B1B' : '#475569' }}>{m.text}</span>
                </li>
              ))}

            {/* Persisted activity rows from evidence list + intelligence */}
            {items.map((item) => {
              const proc = processingByEvidence.get(item.evidenceId);
              const fileFindings = findingsByEvidence.get(item.evidenceId) || [];
              const findingCount = intel ? fileFindings.length : (proc?.findingCount ?? 0);
              const procStatus = proc?.processingStatus || item.processingStatus || 'NOT_PROCESSED';
              const isImage = ['PNG', 'JPEG', 'WEBP'].includes(String(item.detectedType || '').toUpperCase()) || String(item.mimeType || '').startsWith('image/');
              const isFailed = procStatus === 'FAILED';
              const isZeroFindings = !isFailed && findingCount === 0;
              const rowBg = isFailed ? '#FEF2F2' : isZeroFindings ? '#FFFBEB' : '#FFFFFF';
              const rowBorder = isFailed ? '#FECACA' : isZeroFindings ? '#FDE68A' : '#E2E8F0';
              const status = STATUS_STYLE[item.reviewStatus];

              const byType = new Map<string, number>();
              for (const f of fileFindings) byType.set(f.type, (byType.get(f.type) || 0) + 1);
              const typeSummary = [...byType.entries()]
                .map(([t, c]) => `${c} ${FINDING_TYPE_SHORT_LABEL[t] || t.toLowerCase().replace(/_/g, ' ')}`)
                .join(', ');

              const fileAccepted = fileFindings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length;
              const filePending = fileFindings.filter((f) => f.reviewStatus === 'PROPOSED').length;
              const allAcceptedHint = item.reviewStatus !== 'ACCEPTED' && item.reviewStatus !== 'WITHDRAWN' && fileFindings.length > 0 && filePending === 0 && fileAccepted > 0;

              return (
                <li
                  key={item.evidenceId}
                  data-testid={`activity-row-${item.evidenceId}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: rowBg,
                    border: `1px solid ${rowBorder}`,
                    fontSize: '12px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 320px', minWidth: 0 }}>
                    {isImage ? (
                      <EvidenceThumbnail projectId={projectId} evidenceId={item.evidenceId} filename={item.originalFilename} size={36} />
                    ) : (
                      <div style={{ width: 36, height: 36, borderRadius: 6, backgroundColor: '#E2E8F0', color: '#334155', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, flexShrink: 0 }}>
                        {item.detectedType || 'DOC'}
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, color: '#0F172A', wordBreak: 'break-word' }}>
                        {item.originalFilename} <span style={{ fontWeight: 400, color: '#64748B' }}>· {formatBytes(item.sizeBytes)}</span>
                      </div>
                      {isFailed || isZeroFindings ? (
                        <div style={{ color: isFailed ? '#991B1B' : '#92400E', fontSize: '11.5px', marginTop: '2px' }}>
                          ✓ Uploaded → ⚠ {getZeroFindingReason(item, proc)}
                        </div>
                      ) : (
                        <div style={{ color: '#166534', fontSize: '11.5px', marginTop: '2px' }}>
                          ✓ Uploaded → ✓ Extracted · {findingCount} findings{typeSummary ? ` (${typeSummary})` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
                    {allAcceptedHint && (
                      <>
                        <span style={{ fontSize: '11px', color: '#166534', fontWeight: 600 }}>
                          All {fileAccepted} findings accepted
                        </span>
                        <button
                          type="button"
                          data-testid={`activity-mark-accepted-${item.evidenceId}`}
                          disabled={busyId === item.evidenceId}
                          onClick={() => void applyUpdate(item, { reviewStatus: 'ACCEPTED' })}
                          style={{ ...smallButton, marginRight: 0, marginBottom: 0, borderColor: '#86EFAC', backgroundColor: '#F0FDF4', color: '#166534' }}
                        >
                          Mark file accepted
                        </button>
                      </>
                    )}
                    {(isFailed || isZeroFindings) && (
                      <button
                        type="button"
                        data-testid={`retry-process-${item.evidenceId}`}
                        disabled={retryingId === item.evidenceId}
                        onClick={() => void retryProcess(item.evidenceId)}
                        style={{ ...smallButton, marginRight: 0, marginBottom: 0, borderColor: isFailed ? '#FCA5A5' : '#FCD34D', color: isFailed ? '#991B1B' : '#92400E' }}
                      >
                        {retryingId === item.evidenceId ? 'Retrying…' : 'Retry'}
                      </button>
                    )}
                    <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: status.bg, color: status.fg, fontSize: '11px', fontWeight: 600 }}>
                      {status.label}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {error && (
        <div role="alert" style={{ marginTop: '10px', padding: '8px 10px', borderRadius: '6px', backgroundColor: '#FEF2F2', color: '#991B1B', fontSize: '12px' }}>
          {error}
        </div>
      )}

      <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid #E2E8F0' }}>
        <button
          type="button"
          data-testid="files-coverage-toggle"
          onClick={() => setShowFilesAndCoverage((v) => !v)}
          aria-expanded={showFilesAndCoverage}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            background: 'none',
            border: 'none',
            padding: '4px 0',
            fontSize: '12.5px',
            fontWeight: 600,
            color: '#334155',
            cursor: 'pointer'
          }}
        >
          <span>{showFilesAndCoverage ? '▾' : '▸'}</span>
          <span>
            Files &amp; coverage ({items.length} file{items.length === 1 ? '' : 's'}
            {coverage ? ` · ${coverage.completeAreaCount}/${coverage.totalAreaCount} areas confirmed` : ''}
            {reviewItemCount > 0 ? ` · ${reviewItemCount} open review` : ''})
          </span>
        </button>
      </div>

      {showFilesAndCoverage && coverage && (
        <div style={{ marginTop: '10px' }}>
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

      {showFilesAndCoverage && (
      <div style={{ overflowX: 'auto', marginTop: '12px' }}>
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
                    {(() => {
                      const fileFindings = findingsByEvidence.get(item.evidenceId) || [];
                      const fileAccepted = fileFindings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length;
                      const filePending = fileFindings.filter((f) => f.reviewStatus === 'PROPOSED').length;
                      const allAcceptedHint = item.reviewStatus !== 'ACCEPTED' && item.reviewStatus !== 'WITHDRAWN' && fileFindings.length > 0 && filePending === 0 && fileAccepted > 0;
                      return (
                        <>
                          <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: status.bg, color: status.fg, fontSize: '11.5px', fontWeight: 600 }}>
                            {status.label}
                          </span>
                          {allAcceptedHint && (
                            <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '11px', color: '#166534', fontWeight: 600 }}>All {fileAccepted} findings accepted</span>
                              <button
                                type="button"
                                data-testid={`mark-file-accepted-${item.evidenceId}`}
                                disabled={isBusy}
                                onClick={() => void applyUpdate(item, { reviewStatus: 'ACCEPTED' })}
                                style={{ ...smallButton, marginRight: 0, marginBottom: 0, borderColor: '#86EFAC', backgroundColor: '#F0FDF4', color: '#166534' }}
                              >
                                Mark file accepted
                              </button>
                            </div>
                          )}
                          {item.reviewReason && <div style={{ color: '#64748B', fontSize: '11px', marginTop: '4px' }}>{item.reviewReason}</div>}
                          {item.reviewedByName && <div style={{ color: '#94A3B8', fontSize: '10.5px' }}>by {item.reviewedByName}</div>}
                        </>
                      );
                    })()}
                  </td>
                  <td style={cell}>
                    {item.linkedRequirementIds.length > 0
                      ? item.linkedRequirementIds.join(', ')
                      : (() => {
                          const proc = processingByEvidence.get(item.evidenceId);
                          const isImage = ['PNG', 'JPEG', 'WEBP'].includes(String(item.detectedType || '').toUpperCase()) || String(item.mimeType || '').startsWith('image/');
                          const findingCount = proc?.findingCount ?? (findingsByEvidence.get(item.evidenceId) || []).length;
                          if (isImage && findingCount === 0) {
                            return <span style={{ color: '#92400E', fontSize: '11.5px' }}>{getZeroFindingReason(item, proc)}</span>;
                          }
                          return <span style={{ color: '#94A3B8' }}>Not linked</span>;
                        })()}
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
      )}
    </section>
  );
};

export default EvidenceWorkspacePanel;
