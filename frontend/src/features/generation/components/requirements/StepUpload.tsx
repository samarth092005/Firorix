import React, { useEffect, useState } from 'react';
import { UploadCloud, FileText, Image as ImageIcon, Lock, MoreHorizontal, RotateCw, X } from 'lucide-react';
import {
  ACCEPTED_FILE_TYPES,
  EVIDENCE_CATEGORY_OPTIONS,
  evidenceClient,
  type EvidenceCategory,
  type EvidenceItem
} from '../../services/evidenceService';
import { applicationClient, type AiConsentStatusResponse, type EvidenceFinding, type EvidenceIntelligence } from '../../services/applicationService';
import { EvidenceThumbnail } from '../EvidenceThumbnail';

interface StepUploadProps {
  projectId: string;
  files: EvidenceItem[];
  findings: EvidenceFinding[];
  processing: EvidenceIntelligence['processing'];
  onRefresh: () => Promise<void>;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const StepUpload: React.FC<StepUploadProps> = ({
  projectId,
  files,
  findings,
  processing,
  onRefresh
}) => {
  const [dragOver, setDragOver] = useState(false);
  const [category, setCategory] = useState<EvidenceCategory | ''>('');
  const [uploadingNames, setUploadingNames] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState<AiConsentStatusResponse | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [grantedBy, setGrantedBy] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [submittingConsent, setSubmittingConsent] = useState(false);

  useEffect(() => {
    applicationClient.getConsent(projectId).then(setConsent).catch(() => {});
  }, [projectId]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const selected = Array.from(fileList);
    setError(null);
    setUploadingNames(selected.map((f) => f.name));
    let uploadedAny = false;

    for (const file of selected) {
      try {
        await evidenceClient.upload(projectId, file, category || undefined);
        uploadedAny = true;
      } catch (e: any) {
        setError(e?.message || `Failed to upload ${file.name}`);
      }
    }
    setUploadingNames([]);
    if (uploadedAny) {
      setReading(true);
      try {
        await applicationClient.processAll(projectId);
      } catch (e: any) {
        setError(e?.message || 'Reading uploaded files failed.');
      } finally {
        setReading(false);
        await onRefresh();
      }
    } else {
      await onRefresh();
    }
  };

  const handleRetry = async (evidenceId: string) => {
    setRetryingId(evidenceId);
    setError(null);
    try {
      await applicationClient.processEvidence(projectId, evidenceId);
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Retry failed.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleRemove = async (item: EvidenceItem) => {
    setMenuId(null);
    setError(null);
    try {
      await evidenceClient.update(projectId, item.evidenceId, {
        reviewStatus: 'WITHDRAWN',
        reason: 'Removed by user from Upload step'
      });
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Could not remove file.');
    }
  };

  const externalEnabled = Boolean(consent?.providers?.externalProcessingEnabledByPlatform);
  const consentGranted = consent?.consent?.status === 'GRANTED';
  const visionLabel = !externalEnabled
    ? 'AI Vision: off'
    : consentGranted
      ? 'AI Vision: on'
      : 'AI Vision: off';

  const handleGrantConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agreed || grantedBy.trim().length < 2) return;
    setSubmittingConsent(true);
    try {
      await applicationClient.setConsent(projectId, {
        decision: 'GRANT',
        providers: [consent?.providers?.vision?.id || 'gemini'],
        scopes: ['VISION'],
        statement: 'Authorize external AI Vision for uploaded screenshots.',
        grantedOnBehalfOf: grantedBy.trim()
      });
      const updated = await applicationClient.getConsent(projectId);
      setConsent(updated);
      setConsentOpen(false);
    } catch (err: any) {
      setError(err?.message || 'Failed to update AI settings.');
    } finally {
      setSubmittingConsent(false);
    }
  };

  const hasFiles = files.length > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
      {/* Hero dropzone when empty; slim "+ Add more files" bar once files exist */}
      {!hasFiles ? (
        <div
          data-testid="req-v2-dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFiles(e.dataTransfer.files);
          }}
          style={{
            border: `2px dashed ${dragOver ? 'var(--req-accent)' : 'var(--req-border)'}`,
            borderRadius: 'var(--req-radius-card)',
            backgroundColor: dragOver ? 'var(--req-accent-soft)' : 'var(--req-bg-card)',
            padding: 'var(--req-space-8) var(--req-space-6)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 'var(--req-space-3)'
          }}
        >
          <UploadCloud size={32} color="#0066FF" />
          <div style={{ fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)' }}>
            Drop SAP GUI / Fiori screenshots or documents here
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-3)', flexWrap: 'wrap', justifyContent: 'center' }}>
            <label className="req-v2-btn-secondary" style={{ cursor: 'pointer' }} data-testid="req-v2-browse-btn">
              <span>or Browse files</span>
              <input
                type="file"
                multiple
                accept={ACCEPTED_FILE_TYPES}
                onChange={(e) => {
                  void handleFiles(e.target.files);
                  e.target.value = '';
                }}
                style={{ display: 'none' }}
              />
            </label>
            <label style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span>Category:</span>
              <select
                aria-label="File category"
                value={category}
                onChange={(e) => setCategory(e.target.value as EvidenceCategory | '')}
                style={{
                  fontSize: 'var(--req-fs-caption)',
                  padding: '4px 8px',
                  borderRadius: 'var(--req-radius-input)',
                  border: '1px solid var(--req-border)',
                  backgroundColor: 'var(--req-bg-card)',
                  color: 'var(--req-text-primary)'
                }}
              >
                <option value="">Auto</option>
                {EVIDENCE_CATEGORY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
            PNG, JPEG, WEBP, PDF, DOCX, XLSX, CSV, TXT · up to 25 MB per file
          </div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', marginTop: 'var(--req-space-2)' }}>
            Start by uploading a screenshot of your SAP screen
          </div>
        </div>
      ) : (
        <div
          data-testid="req-v2-add-more-bar"
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFiles(e.dataTransfer.files);
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--req-space-3)',
            flexWrap: 'wrap',
            padding: 'var(--req-space-3) var(--req-space-4)',
            border: `1px dashed ${dragOver ? 'var(--req-accent)' : 'var(--req-border)'}`,
            borderRadius: 'var(--req-radius-card)',
            backgroundColor: dragOver ? 'var(--req-accent-soft)' : 'var(--req-bg-card)'
          }}
        >
          <span style={{ fontSize: 'var(--req-fs-body)', color: 'var(--req-text-secondary)' }}>
            Drop more files here or add another screenshot or document
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-2)' }}>
            <select
              aria-label="File category"
              value={category}
              onChange={(e) => setCategory(e.target.value as EvidenceCategory | '')}
              style={{
                fontSize: 'var(--req-fs-caption)',
                padding: '6px 8px',
                borderRadius: 'var(--req-radius-input)',
                border: '1px solid var(--req-border)',
                backgroundColor: 'var(--req-bg-card)',
                color: 'var(--req-text-primary)'
              }}
            >
              <option value="">Category: Auto</option>
              {EVIDENCE_CATEGORY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <label className="req-v2-btn-secondary" style={{ cursor: 'pointer' }} data-testid="req-v2-add-more-btn">
              <span>+ Add more files</span>
              <input
                type="file"
                multiple
                accept={ACCEPTED_FILE_TYPES}
                onChange={(e) => {
                  void handleFiles(e.target.files);
                  e.target.value = '';
                }}
                style={{ display: 'none' }}
              />
            </label>
          </div>
        </div>
      )}

      {/* One-line privacy strip */}
      <div
        data-testid="req-v2-privacy-strip"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--req-space-2)',
          fontSize: 'var(--req-fs-caption)',
          color: 'var(--req-text-secondary)'
        }}
      >
        <Lock size={13} />
        <span>Processed locally · {visionLabel}</span>
        <button
          type="button"
          onClick={() => setConsentOpen(true)}
          style={{
            background: 'none',
            border: 'none',
            padding: 0,
            color: 'var(--req-accent)',
            fontSize: 'var(--req-fs-caption)',
            fontWeight: 'var(--req-fw-semibold)',
            cursor: 'pointer'
          }}
        >
          Details
        </button>
      </div>

      {error && (
        <div role="alert" style={{ padding: 'var(--req-space-2) var(--req-space-3)', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-danger-bg)', color: 'var(--req-danger-fg)', fontSize: 'var(--req-fs-caption)' }}>
          {error}
        </div>
      )}

      {/* Slim file rows (when files exist or uploading) */}
      {(hasFiles || uploadingNames.length > 0) && (
        <div className="req-v2-card" style={{ padding: '0' }} data-testid="req-v2-file-list">
          {uploadingNames.map((name) => (
            <div
              key={name}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 'var(--req-space-3) var(--req-space-4)',
                borderBottom: '1px solid var(--req-border)'
              }}
            >
              <span style={{ fontSize: 'var(--req-fs-body)', fontWeight: 'var(--req-fw-semibold)' }}>{name}</span>
              <span className="req-v2-chip" style={{ backgroundColor: 'var(--req-accent-soft)', color: 'var(--req-accent)' }}>
                Uploading
              </span>
            </div>
          ))}

          {files.map((item, idx) => {
            const proc = processing.find((p) => p.evidenceId === item.evidenceId);
            const fileFindings = findings.filter((f) => f.evidenceId === item.evidenceId);
            const isImg = ['PNG', 'JPEG', 'WEBP'].includes(String(item.detectedType || '').toUpperCase()) || String(item.mimeType || '').startsWith('image/');
            const procStatus = proc?.processingStatus || item.processingStatus || '';
            const isFailed = procStatus === 'FAILED' || reading && retryingId === item.evidenceId;
            const needsAttention = isFailed || (fileFindings.length === 0 && procStatus !== 'EXTRACTED');
            const statusText = reading
              ? 'Reading'
              : isFailed
                ? 'Needs attention'
                : fileFindings.length > 0
                  ? `Done · ${fileFindings.length} items found`
                  : 'Needs attention';
            const chipBg = reading
              ? 'var(--req-accent-soft)'
              : needsAttention
                ? 'var(--req-warn-bg)'
                : 'var(--req-success-bg)';
            const chipFg = reading
              ? 'var(--req-accent)'
              : needsAttention
                ? 'var(--req-warn-fg)'
                : 'var(--req-success-fg)';

            return (
              <div
                key={item.evidenceId}
                data-testid={`req-v2-file-row-${item.evidenceId}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--req-space-3)',
                  padding: 'var(--req-space-3) var(--req-space-4)',
                  borderBottom: idx < files.length - 1 ? '1px solid var(--req-border)' : 'none',
                  position: 'relative'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-3)', minWidth: 0 }}>
                  {isImg ? (
                    <EvidenceThumbnail projectId={projectId} evidenceId={item.evidenceId} filename={item.originalFilename} size={36} />
                  ) : (
                    <div style={{ width: 36, height: 36, borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-bg-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <FileText size={16} color="#6B7280" />
                    </div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 'var(--req-fs-body)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.originalFilename}
                    </div>
                    <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
                      {formatSize(item.sizeBytes)}
                      {proc?.methods?.includes('LOCAL_OCR') ? ' · Local OCR' : ''}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-2)', flexShrink: 0 }}>
                  <span className="req-v2-chip" style={{ backgroundColor: chipBg, color: chipFg }}>
                    {statusText}
                  </span>
                  {needsAttention && (
                    <button
                      type="button"
                      className="req-v2-btn-secondary"
                      data-testid={`req-v2-retry-${item.evidenceId}`}
                      disabled={retryingId === item.evidenceId}
                      onClick={() => void handleRetry(item.evidenceId)}
                      style={{ padding: '4px 10px', fontSize: 'var(--req-fs-caption)' }}
                    >
                      <RotateCw size={12} />
                      <span>{retryingId === item.evidenceId ? 'Reading…' : 'Retry'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="req-v2-btn-secondary"
                    aria-label={`More actions for ${item.originalFilename}`}
                    onClick={() => setMenuId((cur) => (cur === item.evidenceId ? null : item.evidenceId))}
                    style={{ padding: '4px 8px' }}
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </div>

                {menuId === item.evidenceId && (
                  <div
                    style={{
                      position: 'absolute',
                      right: '16px',
                      top: '48px',
                      zIndex: 20,
                      backgroundColor: 'var(--req-bg-card)',
                      border: '1px solid var(--req-border)',
                      borderRadius: 'var(--req-radius-input)',
                      padding: '4px'
                    }}
                  >
                    <button
                      type="button"
                      className="req-v2-btn-secondary"
                      style={{ border: 'none', color: 'var(--req-danger-fg)', fontSize: 'var(--req-fs-caption)' }}
                      onClick={() => void handleRemove(item)}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Consent Details Drawer */}
      {consentOpen && (
        <div className="req-v2-drawer-backdrop" role="dialog" aria-modal="true" aria-label="Privacy & AI settings" onClick={() => setConsentOpen(false)}>
          <div className="req-v2-drawer" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0, fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)' }}>
                Privacy &amp; reading settings
              </h2>
              <button type="button" className="req-v2-btn-secondary" onClick={() => setConsentOpen(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 'var(--req-fs-body)', color: 'var(--req-text-secondary)' }}>
              Documents (.docx, .xlsx, .pdf) and screenshots (.png, .jpg, .webp) are read locally on the server using offline OCR.
            </p>
            <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-primary)', padding: 'var(--req-space-3)', backgroundColor: 'var(--req-bg-subtle)', borderRadius: 'var(--req-radius-input)' }}>
              External AI Vision: <strong>{!externalEnabled ? 'Disabled by platform' : consentGranted ? 'Authorized' : 'Not authorized'}</strong>
            </div>
            {externalEnabled && !consentGranted && (
              <form onSubmit={handleGrantConsent} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-3)' }}>
                <input
                  type="text"
                  placeholder="Authorized by (name or team)"
                  value={grantedBy}
                  onChange={(e) => setGrantedBy(e.target.value)}
                  style={{ padding: '8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-body)' }}
                />
                <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: 'var(--req-fs-caption)' }}>
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                  <span>Allow external AI Vision for screenshots</span>
                </label>
                <button type="submit" className="req-v2-btn-primary" disabled={submittingConsent || !agreed || grantedBy.trim().length < 2}>
                  {submittingConsent ? 'Saving…' : 'Enable AI Vision'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
