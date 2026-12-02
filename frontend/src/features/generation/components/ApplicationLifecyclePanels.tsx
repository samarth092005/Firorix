/**
 * FioriX — application lifecycle review screens (Sprints 6–14).
 *
 *   FindingsReviewPanel        review evidence intelligence findings (accept / reject / correct / promote)
 *   SpecificationReviewPanel   generate, submit, approve (on behalf of the customer) or reject the
 *                              application specification; version history and comparison
 *   DesignReviewPanel          generate and review the application design (floorplans, pages, actions,
 *                              deferrals, decisions) and its freshness against the approved spec
 *   ApplicationBuildPanel      generate CDS → CAP → SAPUI5 from the approved design; validation and files
 *   ApplicationRuntimePanel    run the ACTUAL generated application (CAP + SAPUI5) and show it in place
 *   ApplicationExportPanel     CAP-native ZIP of the same release; generation releases and change sets
 *
 * All actions call the governed backend endpoints; no approval or status is decided in the browser.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RUNTIME_ACTIVE,
  applicationClient,
  runtimeContentUrl,
  type ApplicationDesignState,
  type ApplicationSpecState,
  type BuildResult,
  type EvidenceFinding,
  type EvidenceIntelligence,
  type ReleaseSummary,
  type RuntimeView,
  type UiState
} from '../services/applicationService';

// ------------------------------------------------------------------ shared UI bits

const card: React.CSSProperties = { border: '1px solid #E2E8F0', borderRadius: 10, background: '#FFFFFF', padding: 16, marginBottom: 16 };
const h3: React.CSSProperties = { margin: '0 0 4px', fontSize: 15, fontWeight: 700, color: '#0F172A' };
const sub: React.CSSProperties = { margin: '0 0 12px', fontSize: 12.5, color: '#475569' };
const th: React.CSSProperties = { textAlign: 'left', padding: '6px 8px', fontSize: 11.5, color: '#475569', borderBottom: '1px solid #E2E8F0', fontWeight: 600 };
const td: React.CSSProperties = { padding: '6px 8px', fontSize: 12.5, borderBottom: '1px solid #F1F5F9', verticalAlign: 'top' };
const btn = (primary = false, danger = false): React.CSSProperties => ({
  padding: '6px 12px',
  borderRadius: 6,
  border: `1px solid ${danger ? '#FCA5A5' : primary ? '#0A6ED1' : '#CBD5E1'}`,
  background: primary ? '#0A6ED1' : '#FFFFFF',
  color: primary ? '#FFFFFF' : danger ? '#B91C1C' : '#334155',
  fontSize: 12.5,
  fontWeight: 600,
  cursor: 'pointer'
});

const PILL: Record<string, { bg: string; fg: string }> = {
  GOOD: { bg: '#DCFCE7', fg: '#166534' },
  INFO: { bg: '#E0F2FE', fg: '#075985' },
  WARN: { bg: '#FEF3C7', fg: '#92400E' },
  BAD: { bg: '#FEE2E2', fg: '#991B1B' },
  NEUTRAL: { bg: '#F1F5F9', fg: '#475569' }
};

export function Pill({ tone = 'NEUTRAL', children, testId }: { tone?: keyof typeof PILL; children: React.ReactNode; testId?: string }) {
  const s = PILL[tone];
  return (
    <span data-testid={testId} style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, background: s.bg, color: s.fg, fontSize: 11.5, fontWeight: 700 }}>
      {children}
    </span>
  );
}

function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div role="alert" style={{ margin: '8px 0', padding: '8px 10px', borderRadius: 6, background: '#FEF2F2', color: '#991B1B', fontSize: 12.5, border: '1px solid #FECACA' }}>
      {error}
    </div>
  );
}

function useAsync() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(label: string, fn: () => Promise<T>): Promise<T | null> => {
    setBusy(label);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, error, setError, run };
}

const statusTone = (s?: string | null): keyof typeof PILL => {
  const v = String(s || '').toUpperCase();
  if (['APPROVED', 'ACCEPTED', 'VALID', 'RUNNING', 'VERIFIED', 'DONE', 'CORRECTED'].includes(v)) return 'GOOD';
  if (['IN_REVIEW', 'SUBMITTED', 'PROPOSED', 'PREPARING', 'INSTALLING_DEPENDENCIES', 'BUILDING_UI', 'STARTING', 'DRAFT'].includes(v)) return 'INFO';
  if (['REJECTED', 'FAILED', 'CRASHED', 'INVALID', 'MISMATCH'].includes(v)) return 'BAD';
  if (['SUPERSEDED', 'STOPPED'].includes(v)) return 'NEUTRAL';
  return 'WARN';
};

function describeValue(v: Record<string, unknown> | undefined | null): string {
  if (!v) return '';
  const order = ['statement', 'entity', 'name', 'field', 'label', 'type', 'length', 'mandatory', 'role', 'action', 'screen', 'from', 'to', 'code', 'values'];
  const parts: string[] = [];
  for (const k of order) if (v[k] !== undefined && v[k] !== null && v[k] !== '') parts.push(`${k}: ${Array.isArray(v[k]) ? (v[k] as unknown[]).join(', ') : String(v[k])}`);
  return parts.length ? parts.join(' · ') : JSON.stringify(v).slice(0, 160);
}

// ------------------------------------------------------------------ findings

export const FindingsReviewPanel: React.FC<{ projectId: string; onChanged?: () => void; refreshKey?: number }> = ({ projectId, onChanged, refreshKey = 0 }) => {
  const [data, setData] = useState<EvidenceIntelligence | null>(null);
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [rejecting, setRejecting] = useState<{ findingId: string; reason: string } | null>(null);
  const { busy, error, run } = useAsync();

  const load = useCallback(() => run('load', async () => setData(await applicationClient.getIntelligence(projectId))), [projectId, run]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const findings = useMemo(() => (data?.findings || []).filter((f) => (typeFilter === 'ALL' || f.type === typeFilter) && (statusFilter === 'ALL' || f.reviewStatus === statusFilter)), [data, typeFilter, statusFilter]);
  const fileName = (evidenceId: string) => data?.processing.find((p) => p.evidenceId === evidenceId)?.originalFilename || evidenceId;

  const decide = async (f: EvidenceFinding, decision: 'ACCEPT' | 'REJECT' | 'RESET') => {
    let reason: string | undefined;
    if (decision === 'REJECT') {
      if (!rejecting || rejecting.findingId !== f.findingId) { setRejecting({ findingId: f.findingId, reason: '' }); return; }
      reason = rejecting.reason.trim();
      if (reason.length < 5) return;
    }
    const ok = await run(`${decision}:${f.findingId}`, () => applicationClient.reviewFinding(projectId, f.evidenceId, f.findingId, { decision, reason }));
    if (ok !== null) { setRejecting(null); await load(); onChanged?.(); }
  };
  const acceptAllHigh = async () => {
    const targets = (data?.findings || []).filter((f) => f.reviewStatus === 'PROPOSED' && f.confidenceLevel === 'HIGH');
    if (!targets.length) return;
    const ok = await run('accept-high', async () => { for (const f of targets) await applicationClient.reviewFinding(projectId, f.evidenceId, f.findingId, { decision: 'ACCEPT' }); return true; });
    if (ok !== null) { await load(); onChanged?.(); }
  };
  const highProposed = (data?.findings || []).filter((f) => f.reviewStatus === 'PROPOSED' && f.confidenceLevel === 'HIGH').length;
  const promote = async (f: EvidenceFinding) => {
    const ok = await run(`promote:${f.findingId}`, () => applicationClient.promoteFinding(projectId, f.evidenceId, f.findingId));
    if (ok !== null) { await load(); onChanged?.(); }
  };

  return (
    <section style={card} aria-labelledby="findings-title" data-testid="findings-review-panel">
      <h3 id="findings-title" style={h3}>Evidence findings review</h3>
      <p style={sub}>
        Structured findings extracted from the uploaded evidence. Each carries its source location, confidence and uncertainty.
        Accept what is correct, reject what is not; accepted findings can become draft requirements.
      </p>
      <ErrorNote error={error} />
      {data && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, fontSize: 12.5 }}>
          <Pill tone="INFO">{data.summary.findings} findings</Pill>
          <Pill tone={data.summary.awaitingReview ? 'WARN' : 'GOOD'} testId="findings-awaiting">{data.summary.awaitingReview} awaiting review</Pill>
          <Pill tone={data.conflicts.length ? 'BAD' : 'NEUTRAL'}>{data.conflicts.length} conflicts</Pill>
          <span>External AI: <strong>{data.consent.status === 'GRANTED' ? `consent recorded (${data.consent.providers.join(', ')})` : 'not authorised — local extraction only'}</strong></span>
          <label style={{ marginLeft: 'auto' }}>Type{' '}
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by finding type">
              <option value="ALL">All</option>
              {Object.keys(data.summary.byType).sort().map((t) => <option key={t} value={t}>{t} ({data.summary.byType[t]})</option>)}
            </select>
          </label>
          <label>Status{' '}
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by review status">
              {['ALL', 'PROPOSED', 'ACCEPTED', 'CORRECTED', 'REJECTED'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void run('process', async () => { await applicationClient.processAll(projectId); await load(); })}>
            {busy === 'process' ? 'Processing…' : 'Re-process evidence'}
          </button>
          {highProposed > 0 && (
            <button type="button" style={btn(true)} disabled={Boolean(busy)} onClick={() => void acceptAllHigh()} data-testid="accept-all-high">
              {busy === 'accept-high' ? 'Accepting…' : `Accept all high-confidence (${highProposed})`}
            </button>
          )}
        </div>
      )}
      {!data && busy === 'load' && <p style={sub}>Loading findings…</p>}
      {data && findings.length === 0 && <p style={sub} data-testid="findings-empty">No findings match the current filters.</p>}
      {findings.length > 0 && (
        <div style={{ maxHeight: 420, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup><col style={{ width: '13%' }} /><col style={{ width: '32%' }} /><col style={{ width: '20%' }} /><col style={{ width: '11%' }} /><col style={{ width: '10%' }} /><col style={{ width: '14%' }} /></colgroup>
            <thead><tr><th style={th}>Type</th><th style={th}>Finding</th><th style={th}>Source</th><th style={th}>Confidence</th><th style={th}>Status</th><th style={th}>Actions</th></tr></thead>
            <tbody>
              {findings.slice(0, 200).map((f) => (
                <tr key={f.findingId} data-testid={`finding-${f.findingId}`}>
                  <td style={td}><code style={{ fontSize: 11 }}>{f.type}</code></td>
                  <td style={td}>{describeValue(f.correctedValue || f.value)}{typeof f.uncertainty === 'string' && f.uncertainty.trim() ? <div style={{ color: '#92400E', fontSize: 11.5 }}>Uncertain: {f.uncertainty.trim()}</div> : null}</td>
                  <td style={td}>{fileName(f.evidenceId)}<div style={{ color: '#64748B', fontSize: 11 }}>{f.method}{f.location ? ` · ${Object.entries(f.location).map(([k, v]) => `${k} ${String(v)}`).join(', ')}` : ''}</div></td>
                  <td style={td}><Pill tone={f.confidenceLevel === 'HIGH' ? 'GOOD' : f.confidenceLevel === 'MEDIUM' ? 'INFO' : 'WARN'}>{f.confidenceLevel} {Math.round(f.confidence * 100)}%</Pill></td>
                  <td style={td}><Pill tone={statusTone(f.reviewStatus)}>{f.reviewStatus}</Pill>{f.reviewReason ? <div style={{ fontSize: 11, color: '#64748B' }}>{f.reviewReason}</div> : null}</td>
                  <td style={{ ...td, wordBreak: 'break-word' }}>
                    {f.reviewStatus === 'PROPOSED' && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        <button type="button" style={btn(true)} disabled={Boolean(busy)} onClick={() => void decide(f, 'ACCEPT')}>Accept</button>
                        <button type="button" style={btn(false, true)} disabled={Boolean(busy)} onClick={() => void decide(f, 'REJECT')}>Reject</button>
                      </div>
                    )}
                    {rejecting?.findingId === f.findingId && (
                      <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <input autoFocus aria-label="Rejection reason" placeholder="Why is this wrong? (min. 5 characters)" value={rejecting.reason}
                          onChange={(e) => setRejecting({ findingId: f.findingId, reason: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void decide(f, 'REJECT'); if (e.key === 'Escape') setRejecting(null); }}
                          style={{ fontSize: 12, padding: '4px 6px', border: '1px solid #CBD5E1', borderRadius: 6 }} />
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button type="button" style={btn(false, true)} disabled={Boolean(busy) || rejecting.reason.trim().length < 5} onClick={() => void decide(f, 'REJECT')}>Confirm reject</button>
                          <button type="button" style={btn()} onClick={() => setRejecting(null)}>Cancel</button>
                        </div>
                      </div>
                    )}
                    {f.reviewStatus !== 'PROPOSED' && <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void decide(f, 'RESET')}>Undo</button>}{' '}
                    {(f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED') && !f.promotedRequirementId && (
                      <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void promote(f)}>Create requirement</button>
                    )}
                    {f.promotedRequirementId && <span style={{ fontSize: 11, color: '#166534' }}>→ {f.promotedRequirementId}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

// ------------------------------------------------------------------ specification

export const SpecificationReviewPanel: React.FC<{ projectId: string; onChanged?: () => void }> = ({ projectId, onChanged }) => {
  const [state, setState] = useState<ApplicationSpecState | null>(null);
  const [onBehalfOf, setOnBehalfOf] = useState('');
  const [comment, setComment] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [compare, setCompare] = useState<Record<string, unknown> | null>(null);
  const { busy, error, run } = useAsync();

  const load = useCallback(() => run('load', async () => setState(await applicationClient.getSpecification(projectId))), [projectId, run]);
  useEffect(() => { void load(); }, [load]);
  const act = async (label: string, fn: () => Promise<unknown>) => {
    const ok = await run(label, fn);
    if (ok !== null) { await load(); onChanged?.(); }
  };

  const cur = state?.current;
  const blocking = (cur?.missingInformation || []).filter((m) => m.severity === 'BLOCKING');
  const warnings = (cur?.missingInformation || []).filter((m) => m.severity !== 'BLOCKING');
  const approved = (state?.versions || []).filter((v) => v.status === 'APPROVED' || v.status === 'SUPERSEDED');

  return (
    <section style={card} aria-labelledby="spec-title" data-testid="spec-review-panel">
      <h3 id="spec-title" style={h3}>Application specification</h3>
      <p style={sub}>The single source for generation. Business behaviour comes only from confirmed requirements and accepted evidence. Approval is recorded by a different person than the author, on behalf of the customer, and approved versions are immutable.</p>
      <ErrorNote error={error} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {cur ? <Pill tone={statusTone(cur.status)} testId="spec-status">{`Current draft v${cur.version}: ${cur.status}`}</Pill> : <Pill>No specification yet</Pill>}
        {state?.latestApprovedVersion ? <Pill tone="GOOD" testId="spec-approved-version">Approved v{state.latestApprovedVersion}</Pill> : null}
        {state?.approvedSpecOutdated ? <Pill tone="WARN">{state.approvedSpecOutdated.reason}</Pill> : null}
        <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void act('generate', () => applicationClient.generateSpecification(projectId))}>{busy === 'generate' ? 'Generating…' : 'Generate new draft from requirements'}</button>
        {cur?.status === 'DRAFT' && (
          <button type="button" style={btn(true)} disabled={Boolean(busy) || blocking.length > 0} title={blocking.length ? 'Resolve blocking issues first' : undefined}
            onClick={() => void act('submit', () => applicationClient.submitSpecification(projectId))}>Submit for approval</button>
        )}
      </div>
      {cur && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginBottom: 12 }}>
            {[
              ['Entities', cur.entities?.length || 0],
              ['Validations', cur.validations?.length || 0],
              ['Actions', cur.actions?.length || 0],
              ['Roles', cur.roles?.length || 0],
              ['Completeness', `${Math.round((cur.completeness?.score || 0) * 100)}%`],
              ['Blocking issues', blocking.length]
            ].map(([k, v]) => (
              <div key={String(k)} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: 8 }}>
                <div style={{ fontSize: 11, color: '#64748B' }}>{k}</div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{v}</div>
              </div>
            ))}
          </div>
          {(blocking.length > 0 || warnings.length > 0) && (
            <ul style={{ margin: '0 0 12px', paddingLeft: 18, fontSize: 12.5 }}>
              {blocking.map((m, i) => <li key={`b${i}`} style={{ color: '#991B1B' }}><strong>Blocking:</strong> {m.message}</li>)}
              {warnings.slice(0, 8).map((m, i) => <li key={`w${i}`} style={{ color: '#92400E' }}>{m.message}</li>)}
            </ul>
          )}
          <details style={{ marginBottom: 12 }}>
            <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>Entities, validations and actions</summary>
            {(cur.entities || []).map((e) => (
              <div key={e.name} style={{ margin: '8px 0' }}>
                <strong style={{ fontSize: 12.5 }}>{e.label || e.name}</strong>
                <div style={{ fontSize: 12, color: '#475569' }}>{e.fields.map((f) => `${f.label || f.name}${f.mandatory ? '*' : ''} (${f.type})`).join(' · ')}</div>
              </div>
            ))}
            <ul style={{ fontSize: 12, paddingLeft: 18 }}>
              {(cur.validations || []).filter((v) => v.operator !== 'MANDATORY').map((v) => <li key={v.ruleId}>{v.message || `${v.entity}.${v.field} ${v.operator}`}</li>)}
              {(cur.actions || []).map((a) => <li key={a.name}>Action <strong>{a.label || a.name}</strong>: {(a.fromStatuses || []).join('/')} → {a.toStatus} · roles {(a.roles || []).join(', ')}</li>)}
            </ul>
          </details>
        </>
      )}
      {cur?.status === 'IN_REVIEW' && (
        <div style={{ border: '1px solid #BAE6FD', background: '#F0F9FF', borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <strong style={{ fontSize: 13 }}>Approval decision</strong>
          <p style={{ ...sub, margin: '4px 0 8px' }}>The approver must differ from the person who generated and submitted this version.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input aria-label="Approved on behalf of (customer)" placeholder="Approved on behalf of (customer)" value={onBehalfOf} onChange={(e) => setOnBehalfOf(e.target.value)} style={{ flex: '1 1 220px', padding: 6 }} />
            <input aria-label="Approval comment" placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} style={{ flex: '2 1 260px', padding: 6 }} />
            <button type="button" style={btn(true)} disabled={Boolean(busy) || !onBehalfOf.trim()} onClick={() => void act('approve', () => applicationClient.approveSpecification(projectId, onBehalfOf.trim(), comment.trim() || undefined))}>Approve</button>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <input aria-label="Rejection reason" placeholder="Rejection reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} style={{ flex: 1, padding: 6 }} />
            <button type="button" style={btn(false, true)} disabled={Boolean(busy) || rejectReason.trim().length < 5} onClick={() => void act('reject', () => applicationClient.rejectSpecification(projectId, rejectReason.trim()))}>Reject</button>
          </div>
        </div>
      )}
      {(state?.versions || []).length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 8 }}>
          <thead><tr><th style={th}>Version</th><th style={th}>Status</th><th style={th}>Hash</th><th style={th}>Approved</th></tr></thead>
          <tbody>
            {state!.versions.map((v) => (
              <tr key={v.version}><td style={td}>v{v.version}</td><td style={td}><Pill tone={statusTone(v.status)}>{v.status}</Pill></td><td style={td}><code>{v.contentHash.slice(0, 12)}</code></td><td style={td}>{v.approvedAt ? new Date(v.approvedAt).toLocaleString() : '—'}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {approved.length >= 2 && (
        <button type="button" style={btn()} onClick={() => void run('compare', async () => setCompare(await applicationClient.compareSpecifications(projectId, approved[approved.length - 2].version, approved[approved.length - 1].version)))}>
          Compare last two approved versions
        </button>
      )}
      {compare && <pre style={{ fontSize: 11, background: '#F8FAFC', padding: 8, maxHeight: 220, overflow: 'auto' }}>{JSON.stringify(compare, null, 2)}</pre>}
    </section>
  );
};

// ------------------------------------------------------------------ design

export const DesignReviewPanel: React.FC<{ projectId: string; onChanged?: () => void }> = ({ projectId, onChanged }) => {
  const [state, setState] = useState<ApplicationDesignState | null>(null);
  const { busy, error, run } = useAsync();
  const load = useCallback(() => run('load', async () => setState(await applicationClient.getDesign(projectId))), [projectId, run]);
  useEffect(() => { void load(); }, [load]);
  const d = state?.current?.design;
  return (
    <section style={card} aria-labelledby="design-title" data-testid="design-review-panel">
      <h3 id="design-title" style={h3}>Application design</h3>
      <p style={sub}>Floorplans, pages, fields and actions derived from the approved specification. Anything that could not be realised is listed as deferred, never invented.</p>
      <ErrorNote error={error} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        {state?.current ? <Pill tone="GOOD" testId="design-version">Design v{state.current.version} · from spec v{state.current.sourceSpec.version}</Pill> : <Pill>No design yet</Pill>}
        {state?.staleAgainstSpec ? <Pill tone="WARN" testId="design-stale">{state.staleAgainstSpec}</Pill> : null}
        <button type="button" style={btn(!state?.current || Boolean(state?.staleAgainstSpec))} disabled={Boolean(busy)}
          onClick={() => void run('generate', async () => { await applicationClient.generateDesign(projectId); await load(); onChanged?.(); })}>
          {busy === 'generate' ? 'Generating…' : state?.current ? 'Regenerate design' : 'Generate design from approved specification'}
        </button>
      </div>
      {d && (
        <>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 12 }}>
            <thead><tr><th style={th}>Page</th><th style={th}>Type</th><th style={th}>Content</th><th style={th}>Actions</th></tr></thead>
            <tbody>
              {d.pages.map((p) => (
                <tr key={p.pageId}>
                  <td style={td}><strong>{p.pageId}</strong><div style={{ fontSize: 11, color: '#64748B' }}>{p.entity}</div></td>
                  <td style={td}>{p.type}</td>
                  <td style={td}>
                    {p.columns ? <div>Columns: {p.columns.join(', ')}</div> : null}
                    {p.filterFields ? <div>Filters: {p.filterFields.join(', ')}</div> : null}
                    {(p.sections || []).map((s) => <div key={s.id}>Section {s.title}: {s.fields ? s.fields.join(', ') : `table of ${s.table?.entity}`}</div>)}
                  </td>
                  <td style={td}>{(p.actions || []).map((a) => <div key={a.name}>{a.label || a.name}{a.roles?.length ? ` (${a.roles.join(', ')})` : ''}{a.enabledInStatuses?.length ? ` in ${a.enabledInStatuses.join('/')}` : ''}</div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <strong style={{ fontSize: 12.5 }}>Floorplans</strong>
              {d.floorplans.map((f) => <div key={f.entity} style={{ fontSize: 12 }}>{f.entity}: {f.floorplan}<ul style={{ margin: '2px 0', paddingLeft: 16 }}>{f.rationale.map((r) => <li key={r}>{r}</li>)}</ul></div>)}
              <strong style={{ fontSize: 12.5 }}>Deferred</strong>
              {d.deferred.length ? <ul style={{ fontSize: 12, paddingLeft: 16 }}>{d.deferred.map((x) => <li key={x.item}>{x.item}: {x.reason}</li>)}</ul> : <div style={{ fontSize: 12 }}>Nothing deferred.</div>}
            </div>
            <div>
              <strong style={{ fontSize: 12.5 }}>Design decisions</strong>
              <ul style={{ fontSize: 12, paddingLeft: 16 }}>{d.decisions.map((x) => <li key={x.id}><strong>{x.decision}</strong> — {x.rationale} <em>({x.provenance})</em></li>)}</ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
};

// ------------------------------------------------------------------ build

export const ApplicationBuildPanel: React.FC<{ projectId: string; onBuilt?: () => void }> = ({ projectId, onBuilt }) => {
  const [ui, setUi] = useState<UiState | null>(null);
  const [result, setResult] = useState<BuildResult | null>(null);
  const { busy, error, run } = useAsync();
  const load = useCallback(() => run('load', async () => setUi(await applicationClient.getUiState(projectId))), [projectId, run]);
  useEffect(() => { void load(); }, [load]);
  return (
    <section style={card} aria-labelledby="build-title" data-testid="application-build-panel">
      <h3 id="build-title" style={h3}>Generate the application</h3>
      <p style={sub}>Design → CDS model → CAP backend (business rules, roles, persistence) → SAPUI5 application, all from the approved specification. Customer edits to generated files are preserved and reported.</p>
      <ErrorNote error={error} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <button type="button" style={btn(true)} disabled={Boolean(busy)} data-testid="build-application"
          onClick={() => void run('build', async () => { setResult(await applicationClient.buildApplication(projectId)); await load(); onBuilt?.(); })}>
          {busy === 'build' ? 'Generating… (first run resolves npm dependencies)' : ui?.generated ? 'Regenerate application' : 'Generate application'}
        </button>
        {ui?.generated && <Pill tone={statusTone(ui.validation?.status)}>{`UI validation ${ui.validation?.status}`}</Pill>}
        {ui?.config?.framework && <Pill tone="INFO">{`${ui.config.framework.name} ${ui.config.framework.version}`}</Pill>}
        {ui?.latestRelease && <Pill tone="NEUTRAL">{`${ui.latestRelease.generationId} · spec v${ui.latestRelease.specification?.version}`}</Pill>}
        {ui?.sourceChangedSinceRelease && <Pill tone="WARN">Source changed since the last release</Pill>}
      </div>
      {result && (
        <ol style={{ fontSize: 12.5, paddingLeft: 18 }} data-testid="build-steps">
          {result.steps.map((s) => <li key={s.step}>{s.step}: <Pill tone={statusTone(s.status)}>{s.status}</Pill> {Math.round(s.durationMs / 100) / 10}s {s.message ? `— ${s.message}` : ''}</li>)}
        </ol>
      )}
      {result?.ui.warnings?.length ? <ul style={{ fontSize: 12, color: '#92400E' }}>{result.ui.warnings.map((w) => <li key={w.code}>{w.message}</li>)}</ul> : null}
      {ui?.generated && (
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>{ui.files.length} generated SAPUI5 files</summary>
          <ul style={{ fontSize: 12, columns: 2, paddingLeft: 18 }}>{ui.files.map((f) => <li key={f.filePath}><code>{f.filePath.replace(/^app\/[^/]+\//, '')}</code>{f.manualEditStatus === 'MODIFIED' ? ' (customer modified)' : ''}</li>)}</ul>
        </details>
      )}
    </section>
  );
};

// ------------------------------------------------------------------ runtime

const PHASE_LABEL: Record<string, string> = {
  PREPARING: 'Preparing the generation workspace',
  INSTALLING_DEPENDENCIES: 'Installing dependencies from the generated lockfile',
  BUILDING_UI: 'Building the SAPUI5 application',
  STARTING: 'Starting the CAP backend',
  RUNNING: 'Running',
  STOPPED: 'Stopped',
  FAILED: 'Failed',
  CRASHED: 'Crashed'
};

export const ApplicationRuntimePanel: React.FC<{ projectId: string; pollMs?: number }> = ({ projectId, pollMs = 1500 }) => {
  const [runtime, setRuntime] = useState<RuntimeView | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  const { busy, error, run } = useAsync();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await applicationClient.getRuntime(projectId);
      setRuntime(r.runtime);
      return r.runtime;
    } catch {
      return null;
    }
  }, [projectId]);

  useEffect(() => {
    let alive = true;
    const loop = async () => {
      const rt = await refresh();
      if (alive && rt && RUNTIME_ACTIVE.includes(rt.status)) timer.current = setTimeout(loop, pollMs);
    };
    void loop();
    return () => { alive = false; if (timer.current) clearTimeout(timer.current); };
  }, [refresh, pollMs]);

  const poll = useCallback(async () => {
    const rt = await refresh();
    if (rt && RUNTIME_ACTIVE.includes(rt.status)) timer.current = setTimeout(() => void poll(), pollMs);
    else setFrameKey((k) => k + 1);
  }, [refresh, pollMs]);

  const start = (mode: 'mock' | 'connected') => run('start', async () => { const r = await applicationClient.startRuntime(projectId, mode); setRuntime(r.runtime); await poll(); });
  const restart = () => run('restart', async () => { const r = await applicationClient.restartRuntime(projectId); setRuntime(r.runtime); setFrameKey((k) => k + 1); });
  const reset = () => run('reset', async () => { if (!window.confirm('Delete all demo data of this preview and re-seed it?')) return; const r = await applicationClient.resetRuntimeData(projectId); setRuntime(r.runtime); setFrameKey((k) => k + 1); });
  const stop = () => run('stop', async () => { const r = await applicationClient.stopRuntime(projectId); setRuntime(r.runtime); });

  const active = runtime && RUNTIME_ACTIVE.includes(runtime.status);
  const running = runtime?.status === 'RUNNING';
  return (
    <section style={card} aria-labelledby="runtime-title" data-testid="application-runtime-panel">
      <h3 id="runtime-title" style={h3}>Run the generated application</h3>
      <p style={sub}>Starts the actual generated CAP backend and SAPUI5 application from the current generation release — the same files that the ZIP export contains — with its own database.</p>
      <ErrorNote error={error} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        {!active && !running && <button type="button" style={btn(true)} disabled={Boolean(busy)} data-testid="runtime-start" onClick={() => void start('mock')}>Start (mock / demo data)</button>}
        {!active && !running && <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void start('connected')}>Start (connected mode)</button>}
        {running && <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void restart()}>Restart backend</button>}
        {running && <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void reset()}>Reset demo data</button>}
        {(running || active) && <button type="button" style={btn(false, true)} disabled={Boolean(busy)} onClick={() => void stop()}>Stop</button>}
        {running && <a href={runtimeContentUrl(projectId, runtime!.appPath)} target="_blank" rel="noreferrer" style={{ fontSize: 12.5 }}>Open in new tab</a>}
        {runtime && <Pill tone={statusTone(runtime.status)} testId="runtime-status">{PHASE_LABEL[runtime.status] || runtime.status}</Pill>}
        {runtime?.mode && <Pill tone={runtime.mode === 'mock' ? 'WARN' : 'INFO'} testId="runtime-mode">{runtime.mode === 'mock' ? 'MOCK / DEMO DATA — not SAP' : 'CONNECTED MODE'}</Pill>}
        {runtime?.runningStatus && <Pill tone={['CONNECTED', 'VERIFIED'].includes(runtime.runningStatus.connection.state) ? 'GOOD' : ['CONNECTION_FAILED', 'AUTHORIZATION_BLOCKED', 'PARTIALLY_AVAILABLE'].includes(runtime.runningStatus.connection.state) ? 'BAD' : 'NEUTRAL'} testId="runtime-connection">SAP: {runtime.runningStatus.connection.state}</Pill>}
        {runtime?.parity && <Pill tone={statusTone(runtime.parity.status)} testId="runtime-parity">Source fingerprint {runtime.parity.status}</Pill>}
      </div>
      {runtime && (
        <div style={{ fontSize: 12, color: '#475569', marginBottom: 8 }}>
          Generation <code>{runtime.generationId}</code> · spec v{runtime.specification?.version} · fingerprint <code>{runtime.sourceFingerprint.slice(0, 16)}</code>
          {runtime.runningStatus?.database ? <> · database {runtime.runningStatus.database.kind}{runtime.runningStatus.database.seededOnThisStart ? ' (seeded on this start)' : ' (persisted data)'}</> : null}
          {runtime.restarts ? <> · restarts {runtime.restarts}</> : null}
        </div>
      )}
      {runtime?.error && (
        <div role="alert" style={{ padding: 10, borderRadius: 6, background: '#FEF2F2', color: '#991B1B', fontSize: 12.5, marginBottom: 8 }} data-testid="runtime-error">
          <strong>{runtime.error.code}</strong> during {runtime.error.phase}: {runtime.error.message}
          {runtime.error.details?.log ? <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 160, overflow: 'auto' }}>{runtime.error.details.log}</pre> : null}
        </div>
      )}
      {active && <p style={sub} data-testid="runtime-progress">{PHASE_LABEL[runtime!.status]}… the first start of a new dependency set or UI version can take a few minutes.</p>}
      {running && (
        <iframe
          key={frameKey}
          title="Generated SAPUI5 application"
          data-testid="runtime-frame"
          src={runtimeContentUrl(projectId, runtime!.appPath)}
          style={{ width: '100%', height: 720, border: '1px solid #CBD5E1', borderRadius: 8, background: '#F5F6F7' }}
        />
      )}
      {runtime && (
        <button type="button" style={{ ...btn(), marginTop: 8 }} onClick={() => setShowLog((v) => !v)}>{showLog ? 'Hide runtime log' : 'Show runtime log'}</button>
      )}
      {showLog && runtime && <pre style={{ fontSize: 11, background: '#0F172A', color: '#E2E8F0', padding: 10, borderRadius: 6, maxHeight: 260, overflow: 'auto' }}>{runtime.logTail.join('\n')}</pre>}
    </section>
  );
};

// ------------------------------------------------------------------ export + releases

export const ApplicationExportPanel: React.FC<{ projectId: string }> = ({ projectId }) => {
  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [exp, setExp] = useState<{ filename: string; sizeBytes: number; zipSha256: string; downloadUrl: string; manifest: Record<string, unknown> } | null>(null);
  const { busy, error, run } = useAsync();
  const load = useCallback(() => run('load', async () => setReleases((await applicationClient.listReleases(projectId)).releases)), [projectId, run]);
  useEffect(() => { void load(); }, [load]);
  const latest = releases[releases.length - 1];
  const download = async () => {
    if (!exp) return;
    const { authFetch } = await import('../services/generationProjectService');
    const res = await authFetch(exp.downloadUrl);
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = exp.filename;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <section style={card} aria-labelledby="export-title" data-testid="application-export-panel">
      <h3 id="export-title" style={h3}>Download the application</h3>
      <p style={sub}>A runnable CAP + SAPUI5 project of the current generation release: sources, lockfile, seed data, tests, deployment and security templates. No node_modules, databases, logs or credentials.</p>
      <ErrorNote error={error} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        <button type="button" style={btn(true)} disabled={Boolean(busy) || !latest} data-testid="export-zip"
          onClick={() => void run('export', async () => { setExp(await applicationClient.exportApplication(projectId)); await load(); })}>
          {busy === 'export' ? 'Packaging…' : 'Create ZIP'}
        </button>
        {exp && <button type="button" style={btn()} onClick={() => void download()}>Download {exp.filename}</button>}
        {exp && <Pill tone="NEUTRAL">{`${Math.round(exp.sizeBytes / 1024)} KB · sha256 ${exp.zipSha256.slice(0, 12)}`}</Pill>}
        {exp && <Pill tone="GOOD" testId="export-generation">{`${String((exp.manifest as { generationId?: string }).generationId || '')}`}</Pill>}
      </div>
      {releases.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Generation</th><th style={th}>Spec</th><th style={th}>Files</th><th style={th}>Changes</th><th style={th}>Customer-modified</th><th style={th}>Created</th></tr></thead>
          <tbody>
            {[...releases].reverse().map((r) => (
              <tr key={r.generationId}>
                <td style={td}><code>{r.generationId}</code><div style={{ fontSize: 11, color: '#64748B' }}>{r.reason}</div></td>
                <td style={td}>v{r.specification?.version}</td>
                <td style={td}>{r.fileCount}</td>
                <td style={td}>+{r.changes.added.length} / ~{r.changes.modified.length} / −{r.changes.removed.length}{r.changes.modified.length ? <div style={{ fontSize: 11 }}>{r.changes.modified.slice(0, 4).join(', ')}{r.changes.modified.length > 4 ? '…' : ''}</div> : null}</td>
                <td style={td}>{r.customerModifiedFiles.length ? r.customerModifiedFiles.join(', ') : '—'}</td>
                <td style={td}>{new Date(r.createdAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
};

/** Stage view combining specification approval and design review. */
export const SpecificationDesignView: React.FC<{ projectId: string; onChanged?: () => void }> = ({ projectId, onChanged }) => (
  <div style={{ padding: 4 }}>
    <SpecificationReviewPanel projectId={projectId} onChanged={onChanged} />
    <DesignReviewPanel projectId={projectId} onChanged={onChanged} />
  </div>
);

/** True when the project follows the spec-driven pipeline (Sprints 6–14). */
/** Custom (Z- / Y-) transactions use the evidence + specification + generated-application flow.
 *  Standard SAP transactions keep the original Studio flow unchanged. */
export function isCustomTransaction(project: unknown): boolean {
  const p = project as { sourceTransactionCode?: string } | null;
  return /^[ZY]/i.test(String(p?.sourceTransactionCode || '').trim());
}

export function isSpecDrivenProject(project: unknown): boolean {
  const p = project as { applicationSpec?: { versions?: unknown[]; current?: unknown } } | null;
  return Boolean(p?.applicationSpec && (p.applicationSpec.current || (p.applicationSpec.versions || []).length));
}
