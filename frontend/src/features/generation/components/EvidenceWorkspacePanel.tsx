import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import { applicationClient, type EvidenceFinding, type EvidenceIntelligence } from '../services/applicationService';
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
        const item = await evidenceClient.upload(projectId, file, 'SCREENSHOT');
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
  const items = useMemo(() => (list?.items ?? []).filter((i) => i.reviewStatus !== 'WITHDRAWN'), [list]);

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
      style={{ marginBottom: '8px' }}
    >
      <label
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          padding: '22px 20px',
          borderRadius: '10px',
          border: dragOver ? '2px dashed #0066FF' : '2px dashed #CBD5E1',
          backgroundColor: dragOver ? '#EFF6FF' : '#F8FAFC',
          cursor: loading ? 'wait' : 'pointer',
          transition: 'all 0.15s ease'
        }}
      >
        <input
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          disabled={loading}
          onChange={(e) => {
            void handleFiles(e.target.files);
            e.target.value = '';
          }}
          style={{ display: 'none' }}
        />
        <div
          aria-hidden="true"
          style={{
            width: 40,
            height: 40,
            borderRadius: '10px',
            backgroundColor: '#EFF6FF',
            color: '#0066FF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '18px',
            fontWeight: 700,
            marginBottom: '8px'
          }}
        >
          ↑
        </div>
        <h3 id="evidence-workspace-heading" style={{ margin: 0, fontSize: '14.5px', fontWeight: 700, color: '#0F172A' }}>
          {loading ? 'Scanning screenshots…' : 'Click to upload or drag SAP GUI screenshots here'}
        </h3>
        <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#64748B', maxWidth: '520px' }}>
          PNG, JPEG, WEBP · Automatically extracts fields, table columns, actions, and statuses
        </p>
        {items.length > 0 && (
          <p style={{ fontSize: '11.5px', color: '#0066FF', fontWeight: 600, margin: '8px 0 0' }}>
            {items.length} screenshot{items.length === 1 ? '' : 's'} uploaded ({formatBytes(items.reduce((sum, i) => sum + (i.sizeBytes || 0), 0))}) · Click anywhere here to add more
          </p>
        )}
      </label>

      {intel && intel.findings && intel.findings.length > 0 && (() => {
        const activeFindings = intel.findings.filter((f) => f.reviewStatus !== 'REJECTED');
        const screenFinding = activeFindings.find((f) => f.type === 'SCREEN');
        const dedupeByLabel = (arr: EvidenceFinding[]) => {
          const seen = new Set<string>();
          return arr.filter((f) => {
            const lbl = String(f.value?.label || f.value?.name || f.value?.code || f.text || '').trim().toLowerCase();
            if (!lbl || seen.has(lbl)) return false;
            seen.add(lbl);
            return true;
          });
        };
        const fields = dedupeByLabel(activeFindings.filter((f) => f.type === 'FIELD_DEFINITION' || f.type === 'SCREEN_FIELD'));
        const rawCols = activeFindings.filter((f) => f.type === 'TABLE_COLUMN' || f.type === 'TABLE_COLUMNS');
        const expandedColEntries: Array<{ key: string; label: string; finding: EvidenceFinding }> = [];
        const seenCols = new Set<string>();
        for (const f of rawCols) {
          const colList = Array.isArray(f.value?.columns)
            ? f.value.columns
            : [String(f.value?.label || f.value?.name || f.text || '')];
          for (const rawC of colList) {
            const c = String(rawC || '').trim();
            if (!c || seenCols.has(c.toLowerCase())) continue;
            seenCols.add(c.toLowerCase());
            expandedColEntries.push({ key: `${f.findingId}-${c}`, label: c, finding: f });
          }
        }
        const btns = dedupeByLabel(activeFindings.filter((f) => f.type === 'BUTTON' || f.type === 'ACTION_CANDIDATE'));
        const statuses = dedupeByLabel(activeFindings.filter((f) => f.type === 'STATUS_VALUE'));
        const chipLabel = (f: EvidenceFinding) => {
          const base = String(f.value?.label || f.value?.name || f.value?.code || f.text || '').trim();
          const t = String(f.value?.type || '').trim();
          const tags: string[] = [];
          if (t && t !== 'Unknown' && t !== 'String' && (f.type === 'FIELD_DEFINITION' || f.type === 'SCREEN_FIELD')) {
            tags.push(t);
          }
          if (f.value?.readonly || f.value?.controlType === 'display') tags.push('read-only');
          if (Array.isArray(f.value?.options) && f.value.options.length > 0) tags.push(`${f.value.options.length} options`);
          return tags.length > 0 ? `${base} · ${tags.join(', ')}` : base;
        };
        const groups = [
          { title: 'Detected Fields', items: fields.map((f) => ({ key: f.findingId, label: chipLabel(f) || f.type, finding: f })), bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE' },
          { title: 'Table Columns', items: expandedColEntries, bg: '#F0FDF4', color: '#166534', border: '#BBF7D0' },
          { title: 'Actions / Buttons', items: btns.map((f) => ({ key: f.findingId, label: chipLabel(f) || f.type, finding: f })), bg: '#F5F3FF', color: '#6D28D9', border: '#DDD6FE' },
          { title: 'Statuses', items: statuses.map((f) => ({ key: f.findingId, label: chipLabel(f) || f.type, finding: f })), bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' }
        ].filter((g) => g.items.length > 0);
        if (groups.length === 0 && !screenFinding) return null;
        return (
          <div data-testid="screenshot-extraction-summary" style={{ marginTop: '12px', padding: '12px 14px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: groups.length > 0 ? '10px' : 0 }}>
              <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>
                What we found from your screenshot{items.length === 1 ? '' : 's'}
              </span>
              {screenFinding && (
                <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#475569', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', padding: '2px 8px', borderRadius: '999px' }}>
                  Screen: {String(screenFinding.value?.name || screenFinding.text || '').trim()}
                </span>
              )}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
              {groups.map((g) => (
                <div key={g.title} style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    {g.title} ({g.items.length})
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                    {g.items.slice(0, 12).map((entry) => (
                      <span key={entry.key} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 600, padding: '2px 8px', borderRadius: '999px', backgroundColor: g.bg, color: g.color, border: `1px solid ${g.border}` }}>
                        <span>{entry.label}</span>
                        <button
                          type="button"
                          title="Ignore item"
                          onClick={async () => {
                            try {
                              await applicationClient.reviewFinding(projectId, entry.finding.evidenceId, entry.finding.findingId, { decision: 'REJECT', reason: 'Removed by user from preview' });
                              await refresh();
                              onChanged?.();
                            } catch {}
                          }}
                          style={{ background: 'none', border: 'none', padding: 0, marginLeft: '2px', color: 'inherit', opacity: 0.7, cursor: 'pointer', fontSize: '11px', lineHeight: 1 }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    {g.items.length > 12 && <span style={{ fontSize: '11px', color: '#64748B' }}>+{g.items.length - 12} more</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {(items.length > 0 || uploadMessages.length > 0) && (
        <div
          data-testid="evidence-processing-log"
          aria-live="polite"
          style={{ marginTop: '12px', padding: '12px', borderRadius: '8px', backgroundColor: '#F8FAFC' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
              Screenshot Scan Log
            </div>
            <div data-testid="activity-log-summary" style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>
              {activitySummary.files} screenshot{activitySummary.files === 1 ? '' : 's'} · {activitySummary.findings} items detected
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
              const isScanning = ['NOT_PROCESSED', 'PENDING', 'PROCESSING', 'QUEUED', 'RUNNING'].includes(procStatus);
              const isZeroFindings = !isFailed && !isScanning && findingCount === 0;
              const rowBg = isFailed ? '#FEF2F2' : isScanning ? '#EFF6FF' : isZeroFindings ? '#FFFBEB' : '#FFFFFF';
              const rowBorder = isFailed ? '#FECACA' : isScanning ? '#BFDBFE' : isZeroFindings ? '#FDE68A' : '#E2E8F0';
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
                    <div style={{ width: 34, height: 34, borderRadius: 7, backgroundColor: isImage ? '#EFF6FF' : '#E2E8F0', color: isImage ? '#1D4ED8' : '#334155', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, flexShrink: 0 }}>
                      {item.detectedType || 'IMG'}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, color: '#0F172A', wordBreak: 'break-word' }}>
                        {item.originalFilename} <span style={{ fontWeight: 400, color: '#64748B' }}>· {formatBytes(item.sizeBytes)}</span>
                      </div>
                      {isFailed || isScanning || isZeroFindings ? (
                        <div style={{ color: isFailed ? '#991B1B' : isScanning ? '#1D4ED8' : '#92400E', fontSize: '11.5px', marginTop: '2px' }}>
                          {isFailed
                            ? 'Scan failed — click Retry'
                            : isScanning
                              ? 'Scanning screenshot for fields, tables & actions…'
                              : 'Uploaded — no readable labels detected'}
                        </div>
                      ) : (
                        <div style={{ color: '#166534', fontSize: '11.5px', marginTop: '2px' }}>
                          ✓ Scanned · {findingCount} items{typeSummary ? ` (${typeSummary})` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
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
                    <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: isFailed ? '#FEE2E2' : '#DCFCE7', color: isFailed ? '#991B1B' : '#166534', fontSize: '11px', fontWeight: 600 }}>
                      {isFailed ? 'Retry needed' : 'Ready'}
                    </span>
                    {item.reviewStatus !== 'WITHDRAWN' && (
                      <button
                        type="button"
                        title="Remove screenshot"
                        disabled={busyId === item.evidenceId}
                        onClick={() => void applyUpdate(item, { reviewStatus: 'WITHDRAWN', reason: 'Removed by user' })}
                        style={{
                          background: 'none',
                          border: '1px solid #E2E8F0',
                          borderRadius: '6px',
                          padding: '2px 7px',
                          fontSize: '11px',
                          color: '#64748B',
                          cursor: 'pointer'
                        }}
                      >
                        ✕
                      </button>
                    )}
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
    </section>
  );
};

export default EvidenceWorkspacePanel;
