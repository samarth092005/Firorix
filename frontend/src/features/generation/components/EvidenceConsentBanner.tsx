import React, { useCallback, useEffect, useState } from 'react';
import {
  applicationClient,
  type AiConsentStatusResponse
} from '../services/applicationService';

interface EvidenceConsentBannerProps {
  projectId: string;
  onConsentChanged?: () => void;
}

const SCOPE_LABELS: Record<string, { title: string; detail: string }> = {
  VISION: {
    title: 'Screenshot layout analysis (Vision)',
    detail: 'Allows external AI to read fields, tables, and buttons from uploaded SAP GUI screenshots.'
  },
  OCR: {
    title: 'Scanned PDF text recognition (OCR)',
    detail: 'Allows external AI to recognize text in image-only PDF pages.'
  }
};

const DEFAULT_STATEMENT =
  'I authorize FioriX to send selected project screenshots/scanned files to the configured external AI provider solely to extract application requirements. Text documents stay local, and I can revoke this authorization at any time.';

export const EvidenceConsentBanner: React.FC<EvidenceConsentBannerProps> = ({ projectId, onConsentChanged }) => {
  const [state, setState] = useState<AiConsentStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showGrantForm, setShowGrantForm] = useState(false);

  const [selectedScopes, setSelectedScopes] = useState<string[]>(['VISION']);
  const [grantedOnBehalfOf, setGrantedOnBehalfOf] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await applicationClient.getConsent(projectId);
      setState(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load AI consent settings.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const consent = state?.consent;
  const providers = state?.providers;
  const externalEnabled = Boolean(providers?.externalProcessingEnabledByPlatform);
  const externalProviderId =
    providers?.vision?.locality === 'EXTERNAL'
      ? providers.vision.id
      : providers?.ocr?.locality === 'EXTERNAL'
        ? providers.ocr.id
        : 'gemini';

  const status = consent?.status || 'NOT_GRANTED';
  const isGranted = status === 'GRANTED';
  const isRevoked = status === 'REVOKED';

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!agreed) {
      setError('Please confirm the authorization statement before granting consent.');
      return;
    }
    if (selectedScopes.length === 0) {
      setError('Select at least one processing scope.');
      return;
    }
    if (grantedOnBehalfOf.trim().length < 2) {
      setError('Enter the organization or person authorizing external AI processing.');
      return;
    }
    setSubmitting(true);
    try {
      await applicationClient.setConsent(projectId, {
        decision: 'GRANT',
        providers: [externalProviderId],
        scopes: selectedScopes,
        statement: DEFAULT_STATEMENT,
        grantedOnBehalfOf: grantedOnBehalfOf.trim()
      });
      setShowGrantForm(false);
      setAgreed(false);
      await load();
      onConsentChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record AI consent.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await applicationClient.setConsent(projectId, {
        decision: 'REVOKE',
        reason: revokeReason.trim() || undefined
      });
      setRevokeReason('');
      await load();
      onConsentChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke AI consent.');
    } finally {
      setSubmitting(false);
    }
  };

  const badgeStyle: React.CSSProperties = isGranted
    ? { backgroundColor: '#DCFCE7', color: '#166534', border: '1px solid #86EFAC' }
    : isRevoked
      ? { backgroundColor: '#FEE2E2', color: '#991B1B', border: '1px solid #FCA5A5' }
      : { backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' };

  const statusLabel = isGranted
    ? 'Authorized'
    : isRevoked
      ? 'Revoked'
      : 'Not authorized (local only)';

  return (
    <div
      data-testid="evidence-consent-banner"
      style={{
        marginBottom: '14px',
        padding: '14px 16px',
        borderRadius: '10px',
        border: '1px solid #CBD5E1',
        backgroundColor: '#F8FAFC'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 360px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
            <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
              AI Processing Consent &amp; Data Privacy
            </span>
            <span
              data-testid="consent-status-badge"
              style={{ ...badgeStyle, fontSize: '11.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px' }}
            >
              {statusLabel}
            </span>
          </div>
          <p style={{ margin: '0 0 6px', fontSize: '12.5px', color: '#475569', lineHeight: 1.45 }}>
            <strong>Local extraction:</strong> Word, Excel, CSV, text, and searchable PDFs are always processed locally inside FioriX without external AI.{' '}
            <strong>External AI:</strong> Uploaded screenshots and scanned images are only sent to an external AI provider ({externalProviderId}) when explicitly authorized here.
          </p>
          {!externalEnabled && !loading && (
            <div style={{ fontSize: '12px', color: '#475569', backgroundColor: '#E2E8F0', padding: '6px 10px', borderRadius: '6px', display: 'inline-block' }}>
              External AI is currently disabled by platform configuration; all evidence runs locally.
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {!isGranted && externalEnabled && (
            <button
              type="button"
              data-testid="consent-open-grant-btn"
              disabled={submitting || loading}
              onClick={() => { setShowGrantForm((v) => !v); setError(null); }}
              style={{
                padding: '7px 12px',
                borderRadius: '6px',
                border: '1px solid #0066FF',
                backgroundColor: '#0066FF',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {showGrantForm ? 'Cancel' : 'Review & Authorize External AI'}
            </button>
          )}
          {isGranted && (
            <button
              type="button"
              data-testid="consent-revoke-btn"
              disabled={submitting}
              onClick={() => void handleRevoke()}
              style={{
                padding: '7px 12px',
                borderRadius: '6px',
                border: '1px solid #DC2626',
                backgroundColor: '#FFFFFF',
                color: '#DC2626',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {submitting ? 'Revoking…' : 'Revoke Consent'}
            </button>
          )}
        </div>
      </div>

      {isGranted && consent && (
        <div data-testid="consent-granted-details" style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #E2E8F0', fontSize: '12px', color: '#334155', display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
          <span><strong>Provider:</strong> {consent.providers.join(', ')}</span>
          <span><strong>Scope:</strong> {(consent.scopes || []).join(', ') || 'VISION'}</span>
          <span><strong>Authorized for:</strong> {consent.grantedOnBehalfOf}</span>
          <span><strong>Recorded by:</strong> {consent.recordedByName || consent.recordedBy}</span>
          {consent.recordedAt && <span><strong>At:</strong> {new Date(consent.recordedAt).toLocaleString()}</span>}
          {consent.policyVersion && <span><strong>Policy:</strong> v{consent.policyVersion}</span>}
        </div>
      )}

      {isRevoked && consent?.revokedAt && (
        <div data-testid="consent-revoked-details" style={{ marginTop: '8px', fontSize: '12px', color: '#991B1B' }}>
          Consent was revoked by {consent.revokedByName || consent.revokedBy} on {new Date(consent.revokedAt).toLocaleString()}. External AI processing is blocked; local extraction remains available.
        </div>
      )}

      {error && (
        <div role="alert" data-testid="consent-error" style={{ marginTop: '10px', padding: '8px 10px', borderRadius: '6px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '12.5px' }}>
          {error}
        </div>
      )}

      {showGrantForm && !isGranted && (
        <form onSubmit={(e) => void handleGrant(e)} data-testid="consent-grant-form" style={{ marginTop: '12px', padding: '12px', borderRadius: '8px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>
            Explicit External AI Authorization ({externalProviderId})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {(consent?.availableScopes || ['VISION', 'OCR']).map((scope) => {
              const info = SCOPE_LABELS[scope] || { title: scope, detail: '' };
              return (
                <label key={scope} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12.5px', color: '#1E293B', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={selectedScopes.includes(scope)}
                    onChange={() => toggleScope(scope)}
                  />
                  <span>
                    <strong>{info.title}</strong>
                    {info.detail ? <span style={{ display: 'block', fontSize: '11.5px', color: '#64748B' }}>{info.detail}</span> : null}
                  </span>
                </label>
              );
            })}
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', fontWeight: 600, color: '#334155' }}>
            Authorizing organization or representative
            <input
              type="text"
              value={grantedOnBehalfOf}
              onChange={(e) => setGrantedOnBehalfOf(e.target.value)}
              placeholder="e.g. Acme Manufacturing GmbH / Jane Doe"
              style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12.5px', fontWeight: 400 }}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#334155', cursor: 'pointer' }}>
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{DEFAULT_STATEMENT}</span>
          </label>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => setShowGrantForm(false)}
              style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="consent-confirm-grant-btn"
              disabled={submitting}
              style={{ padding: '6px 14px', borderRadius: '6px', border: '1px solid #0066FF', backgroundColor: '#0066FF', color: '#FFFFFF', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
            >
              {submitting ? 'Saving…' : 'Authorize External AI'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

export default EvidenceConsentBanner;
