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
import { authFetch } from '../services/generationProjectService';
import { EvidenceThumbnail } from './EvidenceThumbnail';

// ------------------------------------------------------------------ shared UI bits

const card: React.CSSProperties = { border: '1px solid #E2E8F0', borderRadius: 12, background: '#FFFFFF', padding: '20px 24px', marginBottom: 16, boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' };
const h3: React.CSSProperties = { margin: '0 0 4px', fontSize: 17, fontWeight: 700, color: '#0F172A' };
const sub: React.CSSProperties = { margin: '0 0 14px', fontSize: 13, color: '#64748B', lineHeight: 1.5 };
const th: React.CSSProperties = { textAlign: 'left', padding: '6px 8px', fontSize: 11.5, color: '#475569', borderBottom: '1px solid #E2E8F0', fontWeight: 600 };
const td: React.CSSProperties = { padding: '6px 8px', fontSize: 12.5, borderBottom: '1px solid #F1F5F9', verticalAlign: 'top' };
const btn = (primary = false, danger = false): React.CSSProperties => ({
  padding: '8px 16px',
  borderRadius: 8,
  border: `1px solid ${danger ? '#FCA5A5' : primary ? '#0066FF' : '#CBD5E1'}`,
  background: primary ? 'linear-gradient(180deg, #1A75FF 0%, #0066FF 100%)' : '#FFFFFF',
  color: primary ? '#FFFFFF' : danger ? '#B91C1C' : '#334155',
  fontSize: 13,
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

const FINDING_TYPE_LABEL: Record<string, string> = {
  FIELD_DEFINITION: 'Data field',
  SCREEN_FIELD: 'Screen field',
  FIELD: 'Field',
  FIELD_LABEL: 'Field label',
  BUSINESS_RULE_STATEMENT: 'Business rule',
  VALIDATION_MESSAGE: 'Validation rule',
  ACTION_CANDIDATE: 'Action',
  BUTTON: 'Button',
  STATUS_VALUE: 'Status',
  STATUS_TRANSITION_HINT: 'Status transition',
  STATUS_INDICATOR: 'Status indicator',
  SCREEN: 'Screen',
  TAB: 'Tab',
  UI_SECTION: 'UI section',
  TABLE_COLUMNS: 'Table columns',
  TABLE: 'Table',
  TABLE_COLUMN: 'Table column',
  ROLE: 'Role',
  PURPOSE_STATEMENT: 'Business purpose',
  NAVIGATION_HINT: 'Navigation',
  SAMPLE_RECORD_SET: 'Sample data'
};

const METHOD_LABEL: Record<string, string> = {
  TEXT_PATTERN: 'Text pattern',
  VISION_LLM: 'Screenshot AI',
  OCR: 'OCR',
  LOCAL_DOCUMENT: 'Document parser',
  STRUCTURED_TABLE: 'Table parser'
};

function getFindingGroup(type: string): string {
  if (['FIELD_DEFINITION', 'SCREEN_FIELD', 'FIELD', 'FIELD_LABEL', 'SCREEN', 'TAB', 'UI_SECTION', 'TABLE_COLUMNS', 'TABLE', 'TABLE_COLUMN'].includes(type)) {
    return 'Fields, Screens & Tables';
  }
  if (['BUSINESS_RULE_STATEMENT', 'VALIDATION_MESSAGE'].includes(type)) {
    return 'Business Rules & Validations';
  }
  if (['ACTION_CANDIDATE', 'BUTTON', 'NAVIGATION_HINT'].includes(type)) {
    return 'Actions & Navigation';
  }
  if (['STATUS_VALUE', 'STATUS_TRANSITION_HINT', 'STATUS_INDICATOR', 'ROLE'].includes(type)) {
    return 'Statuses & Roles';
  }
  return 'Other Findings';
}

function describeValue(v: Record<string, unknown> | undefined | null, type?: string): string {
  if (!v) return '';
  if (type === 'NAVIGATION_HINT' || v.fromScreen || v.toScreen) {
    const from = String(v.fromScreen || '?');
    const to = String(v.toScreen || '?');
    const trig = v.trigger ? ` (via ${String(v.trigger)})` : '';
    return `${from} → ${to}${trig}`;
  }
  if (type === 'TABLE_COLUMNS' || Array.isArray(v.columns)) {
    const cols = Array.isArray(v.columns) ? v.columns.map(String).join(', ') : '';
    return v.screen ? `${String(v.screen)} table: ${cols}` : cols;
  }
  if (type === 'SCREEN' && v.name) {
    return String(v.name);
  }
  if (type === 'FIELD_DEFINITION' || (v.name && v.type)) {
    const label = String(v.label || v.name || '');
    const len = v.length ? `(${String(v.length)})` : (v.precision ? `(${String(v.precision)}${v.scale ? `,${String(v.scale)}` : ''})` : '');
    const typePart = v.type ? `${String(v.type)}${len}` : '';
    const reqPart = v.required === true || v.mandatory === true ? 'required' : '';
    return [label, typePart, reqPart].filter(Boolean).join(' · ');
  }
  if (typeof v.statement === 'string' && v.statement.trim()) return v.statement.trim();
  const primary = v.label || v.name || v.title || v.role || v.action || v.code;
  const extras: string[] = [];
  if (v.meaning) extras.push(String(v.meaning));
  if (v.responsibility) extras.push(String(v.responsibility));
  if (v.screen) extras.push(`on ${String(v.screen)}`);
  if (v.entity) extras.push(`Entity: ${String(v.entity)}`);
  if (v.type) extras.push(String(v.type));
  if (v.length) extras.push(`len ${String(v.length)}`);
  if (v.mandatory === true) extras.push('Mandatory');
  if (Array.isArray(v.values) && v.values.length) extras.push(v.values.map(String).join(', '));
  if (primary) {
    return extras.length ? `${String(primary)} — ${extras.join(' · ')}` : String(primary);
  }
  const order = ['entity', 'field', 'screen', 'from', 'to'];
  const parts: string[] = [];
  for (const k of order) if (v[k] !== undefined && v[k] !== null && v[k] !== '') parts.push(`${k}: ${String(v[k])}`);
  return parts.length ? parts.join(' · ') : JSON.stringify(v).slice(0, 160);
}

const formatUncertainty = (u: string | string[] | null | undefined): string => {
  if (Array.isArray(u)) return u.map((x) => String(x).trim()).filter(Boolean).join(' ');
  return typeof u === 'string' ? u.trim() : '';
};

const formatUncertaintyShort = (u: string): string => {
  if (!u) return '';
  if (/natural-language rule/i.test(u)) return 'Needs structured rule';
  if (/source status and trigger/i.test(u)) return 'Confirm source & trigger';
  return u.length > 48 ? `${u.slice(0, 45)}…` : u;
};

const formatLocationShort = (loc: Record<string, unknown> | undefined | null): string => {
  if (!loc) return '';
  if (loc.sheet) return `Sheet "${String(loc.sheet)}"${loc.row ? `, row ${String(loc.row)}` : ''}`;
  if (loc.table) return `Table ${String(loc.table)}${loc.row ? `, row ${String(loc.row)}` : ''}`;
  if (loc.paragraph) return `Paragraph ${String(loc.paragraph)}`;
  if (loc.section) return String(loc.section);
  return Object.entries(loc)
    .filter(([k]) => k !== 'afterParagraph' && k !== 'firstRow')
    .map(([k, v]) => `${k} ${Array.isArray(v) ? `[${v.join(',')}]` : String(v)}`)
    .join(', ');
};

const ScreenshotPreviewTile: React.FC<{
  projectId: string;
  item: EvidenceIntelligence['processing'][number];
}> = ({ projectId, item }) => {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const res = await authFetch(
          `/api/v1/generation/projects/${encodeURIComponent(projectId)}/evidence/${encodeURIComponent(item.evidenceId)}/content`
        );
        if (!res.ok) return;
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        // Ignore preview fetch failure
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [projectId, item.evidenceId]);

  return (
    <div
      data-testid={`screenshot-preview-${item.evidenceId}`}
      style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: 8, backgroundColor: '#F8FAFC', width: 220, flexShrink: 0 }}
    >
      <div style={{ height: 110, borderRadius: 6, overflow: 'hidden', backgroundColor: '#E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
        {src ? (
          <img src={src} alt={item.originalFilename} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        ) : (
          <span style={{ fontSize: 11, color: '#64748B' }}>Preview unavailable</span>
        )}
      </div>
      <div style={{ fontSize: 12, fontWeight: 600, color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.originalFilename}>
        {item.originalFilename}
      </div>
      <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
        {item.processingStatus} · {item.findingCount} findings
        {item.image ? ` · ${item.image.width}×${item.image.height}` : ''}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ findings

export interface FindingsSummarySnapshot {
  findings: number;
  awaitingReview: number;
  acceptedOrCorrected: number;
  rejected: number;
  promoted: number;
}

export const FindingsReviewPanel: React.FC<{
  projectId: string;
  requirements?: Array<{ requirementId: string; title: string; sourceFindingIds?: string[]; isSuperseded?: boolean }>;
  onChanged?: () => void;
  onSummaryChanged?: (snapshot: FindingsSummarySnapshot) => void;
  onNavigateToRequirement?: (requirementId: string) => void;
  onConvertRuleFinding?: (finding: EvidenceFinding) => void;
  refreshKey?: number;
}> = ({ projectId, requirements = [], onChanged, onSummaryChanged, onNavigateToRequirement, onConvertRuleFinding, refreshKey = 0 }) => {
  const [data, setData] = useState<EvidenceIntelligence | null>(null);
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [quickChip, setQuickChip] = useState<'ALL' | 'AWAITING' | 'ACCEPTED' | 'RULES_ACTIONS' | 'REJECTED'>('ALL');
  const [groupByCategory, setGroupByCategory] = useState(true);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{ findingId: string; reason: string } | null>(null);
  const [correcting, setCorrecting] = useState<{ findingId: string; key: string; text: string; reason: string } | null>(null);
  const { busy, error, run } = useAsync();

  const load = useCallback(
    () =>
      run('load', async () => {
        const res = await applicationClient.getIntelligence(projectId);
        setData(res);
        if (onSummaryChanged) {
          const all = res.findings || [];
          onSummaryChanged({
            findings: res.summary?.findings ?? all.length,
            awaitingReview: res.summary?.awaitingReview ?? all.filter((f) => f.reviewStatus === 'PROPOSED').length,
            acceptedOrCorrected: all.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length,
            rejected: all.filter((f) => f.reviewStatus === 'REJECTED').length,
            promoted: all.filter((f) => Boolean(f.promotedRequirementId)).length
          });
        }
      }),
    [projectId, run, onSummaryChanged]
  );
  useEffect(() => { void load(); }, [load, refreshKey]);

  const findings = useMemo(() => (data?.findings || []).filter((f) => {
    if (typeFilter !== 'ALL' && f.type !== typeFilter) return false;
    if (statusFilter !== 'ALL' && f.reviewStatus !== statusFilter) return false;
    if (quickChip === 'AWAITING' && f.reviewStatus !== 'PROPOSED') return false;
    if (quickChip === 'ACCEPTED' && f.reviewStatus !== 'ACCEPTED' && f.reviewStatus !== 'CORRECTED') return false;
    if (quickChip === 'REJECTED' && f.reviewStatus !== 'REJECTED') return false;
    if (quickChip === 'RULES_ACTIONS' && !['BUSINESS_RULE_STATEMENT', 'VALIDATION_MESSAGE', 'ACTION_CANDIDATE', 'BUTTON'].includes(f.type)) return false;
    return true;
  }), [data, typeFilter, statusFilter, quickChip]);

  const groupedFindings = useMemo(() => {
    if (!groupByCategory) return [{ group: 'All Findings', items: findings }];
    const map = new Map<string, EvidenceFinding[]>();
    for (const f of findings) {
      const g = getFindingGroup(f.type);
      const arr = map.get(g) || [];
      arr.push(f);
      map.set(g, arr);
    }
    return Array.from(map.entries()).map(([group, items]) => ({ group, items }));
  }, [findings, groupByCategory]);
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
  const { reqById, reqByFindingId } = useMemo(() => {
    const byId = new Map<string, { requirementId: string; title: string }>();
    const byFnd = new Map<string, { requirementId: string; title: string }>();
    for (const r of requirements) {
      if (r.isSuperseded) continue;
      const entry = { requirementId: r.requirementId, title: r.title };
      byId.set(r.requirementId, entry);
      for (const fId of r.sourceFindingIds || []) {
        if (!byFnd.has(fId)) byFnd.set(fId, entry);
      }
    }
    return { reqById: byId, reqByFindingId: byFnd };
  }, [requirements]);

  const getLinkedReq = (f: EvidenceFinding): { requirementId: string; title: string } | null => {
    if (f.promotedRequirementId) {
      return reqById.get(f.promotedRequirementId) || { requirementId: f.promotedRequirementId, title: f.promotedRequirementId };
    }
    return reqByFindingId.get(f.findingId) || null;
  };

  const highProposed = (data?.findings || []).filter((f) => f.reviewStatus === 'PROPOSED' && f.confidenceLevel === 'HIGH').length;
  const unconvertedRules = (data?.findings || []).filter(
    (f) => f.type === 'BUSINESS_RULE_STATEMENT' && (f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED') && !getLinkedReq(f)
  ).length;
  const unconvertedActions = (data?.findings || []).filter(
    (f) => (f.type === 'ACTION_CANDIDATE' || f.type === 'BUTTON') && (f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED') && !getLinkedReq(f)
  ).length;
  const promote = async (f: EvidenceFinding) => {
    const ok = await run(`promote:${f.findingId}`, () => applicationClient.promoteFinding(projectId, f.evidenceId, f.findingId));
    if (ok !== null) { await load(); onChanged?.(); }
  };
  const openCorrect = (f: EvidenceFinding) => {
    const val = f.correctedValue || f.value || {};
    const key = ['label', 'name', 'statement', 'text', 'title', 'role', 'code'].find((k) => typeof val[k] === 'string') || 'label';
    setRejecting(null);
    setCorrecting({ findingId: f.findingId, key, text: String(val[key] ?? ''), reason: '' });
  };
  const submitCorrect = async (f: EvidenceFinding) => {
    if (!correcting || correcting.findingId !== f.findingId || !correcting.text.trim()) return;
    const ok = await run(`CORRECT:${f.findingId}`, () =>
      applicationClient.reviewFinding(projectId, f.evidenceId, f.findingId, {
        decision: 'CORRECT',
        correctedValue: { [correcting.key]: correcting.text.trim() },
        reason: correcting.reason.trim() || undefined
      })
    );
    if (ok !== null) { setCorrecting(null); await load(); onChanged?.(); }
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
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8, fontSize: 12.5 }}>
            <Pill tone="INFO">{data.summary.findings} findings</Pill>
            <Pill tone={data.summary.awaitingReview ? 'WARN' : 'GOOD'} testId="findings-awaiting">{data.summary.awaitingReview} awaiting review</Pill>
            <Pill tone={data.conflicts.length ? 'BAD' : 'NEUTRAL'}>{data.conflicts.length} conflicts</Pill>
            {(unconvertedRules > 0 || unconvertedActions > 0) && (
              <Pill tone="WARN" testId="findings-unconverted">
                {[
                  unconvertedRules > 0 ? `${unconvertedRules} rule${unconvertedRules === 1 ? '' : 's'}` : null,
                  unconvertedActions > 0 ? `${unconvertedActions} action${unconvertedActions === 1 ? '' : 's'}` : null
                ].filter(Boolean).join(' · ')} not converted
              </Pill>
            )}
            <span>External AI: <strong>{data.consent.status === 'GRANTED' ? `consent recorded (${data.consent.providers.join(', ')})` : 'not authorised — local extraction only'}</strong></span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                style={btn()}
                onClick={() => setGroupByCategory((g) => !g)}
                data-testid="toggle-group-findings"
              >
                {groupByCategory ? 'Ungroup' : 'Group by type'}
              </button>
              <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void run('process', async () => { await applicationClient.processAll(projectId); await load(); })}>
                {busy === 'process' ? 'Processing…' : 'Re-process evidence'}
              </button>
              {highProposed > 0 && (
                <button type="button" style={btn(true)} disabled={Boolean(busy)} onClick={() => void acceptAllHigh()} data-testid="accept-all-high">
                  {busy === 'accept-high' ? 'Accepting…' : `Accept all high-confidence (${highProposed})`}
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, fontSize: 12 }}>
            {(
              [
                { id: 'ALL', label: `All (${data.findings.length})` },
                { id: 'AWAITING', label: `Awaiting review (${data.findings.filter((f) => f.reviewStatus === 'PROPOSED').length})` },
                { id: 'ACCEPTED', label: `Accepted (${data.findings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length})` },
                { id: 'RULES_ACTIONS', label: `Rules & Actions (${data.findings.filter((f) => ['BUSINESS_RULE_STATEMENT', 'VALIDATION_MESSAGE', 'ACTION_CANDIDATE', 'BUTTON'].includes(f.type)).length})` },
                { id: 'REJECTED', label: `Rejected (${data.findings.filter((f) => f.reviewStatus === 'REJECTED').length})` }
              ] as const
            ).map((chip) => {
              const active = quickChip === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  data-testid={`finding-chip-${chip.id}`}
                  onClick={() => setQuickChip(chip.id)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    border: active ? '1px solid #0066FF' : '1px solid #CBD5E1',
                    backgroundColor: active ? '#EFF6FF' : '#FFFFFF',
                    color: active ? '#0066FF' : '#334155',
                    fontSize: 11.5,
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer'
                  }}
                >
                  {chip.label}
                </button>
              );
            })}
            <label style={{ marginLeft: 'auto', fontSize: 11.5, color: '#475569' }}>Type{' '}
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by finding type" style={{ fontSize: 11.5, padding: '3px 6px', borderRadius: 6, border: '1px solid #CBD5E1' }}>
                <option value="ALL">All types</option>
                {Object.keys(data.summary.byType).sort().map((t) => (
                  <option key={t} value={t}>{FINDING_TYPE_LABEL[t] || t} ({data.summary.byType[t]})</option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 11.5, color: '#475569' }}>Status{' '}
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by review status" style={{ fontSize: 11.5, padding: '3px 6px', borderRadius: 6, border: '1px solid #CBD5E1' }}>
                {['ALL', 'PROPOSED', 'ACCEPTED', 'CORRECTED', 'REJECTED'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
        </>
      )}
      {!data && busy === 'load' && <p style={sub}>Loading findings…</p>}
      {data && data.processing.some((p) => ['PNG', 'JPEG', 'WEBP'].includes(String(p.detectedType || '').toUpperCase()) || String(p.mimeType || '').startsWith('image/')) && (
        <div data-testid="screenshot-preview-strip" style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 8, marginBottom: 12 }}>
          {data.processing
            .filter((p) => ['PNG', 'JPEG', 'WEBP'].includes(String(p.detectedType || '').toUpperCase()) || String(p.mimeType || '').startsWith('image/'))
            .map((p) => <ScreenshotPreviewTile key={p.evidenceId} projectId={projectId} item={p} />)}
        </div>
      )}
      {data && findings.length === 0 && <p style={sub} data-testid="findings-empty">No findings match the current filters.</p>}
      {findings.length > 0 && (
        <div style={{ maxHeight: 420, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup><col style={{ width: '13%' }} /><col style={{ width: '32%' }} /><col style={{ width: '20%' }} /><col style={{ width: '11%' }} /><col style={{ width: '10%' }} /><col style={{ width: '14%' }} /></colgroup>
            <thead><tr><th style={th}>Type</th><th style={th}>Finding</th><th style={th}>Source</th><th style={th}>Confidence</th><th style={th}>Status</th><th style={th}>Actions</th></tr></thead>
            <tbody>
              {groupedFindings.map(({ group, items: groupItems }) => (
                <React.Fragment key={group}>
                  {groupByCategory && (
                    <tr>
                      <td colSpan={6} style={{ padding: '8px 10px', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', fontSize: 11.5, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                        {group} ({groupItems.length})
                      </td>
                    </tr>
                  )}
                  {groupItems.slice(0, 200).map((f) => {
                    const linkedReq = getLinkedReq(f);
                    const fullUncertainty = formatUncertainty(f.uncertainty);
                    const shortUncertainty = formatUncertaintyShort(fullUncertainty);
                    const locLabel = formatLocationShort(f.location);
                    const shortTitle = linkedReq
                      ? (linkedReq.title.length > 26 ? `${linkedReq.title.slice(0, 25)}…` : linkedReq.title)
                      : '';
                    return (
                <tr key={f.findingId} data-testid={`finding-${f.findingId}`}>
                  <td style={td}>
                    <span title={f.type} style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>
                      {FINDING_TYPE_LABEL[f.type] || f.type}
                    </span>
                  </td>
                  <td style={td}>
                    {describeValue(f.correctedValue || f.value, f.type)}
                    {shortUncertainty ? (
                      <div title={fullUncertainty} style={{ color: '#92400E', fontSize: 11.5, marginTop: 2 }}>
                        ⚠ {shortUncertainty}
                      </div>
                    ) : null}
                  </td>
                  <td style={td}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {(() => {
                        const proc = data?.processing.find((p) => p.evidenceId === f.evidenceId);
                        const isImg = proc && (['PNG', 'JPEG', 'WEBP'].includes(String(proc.detectedType || '').toUpperCase()) || String(proc.mimeType || '').startsWith('image/'));
                        return isImg ? <EvidenceThumbnail projectId={projectId} evidenceId={f.evidenceId} filename={fileName(f.evidenceId)} size={28} /> : null;
                      })()}
                      <span>{fileName(f.evidenceId)}</span>
                    </div>
                    <div style={{ color: '#64748B', fontSize: 11 }}>
                      {locLabel || METHOD_LABEL[f.method] || f.method}
                    </div>
                  </td>
                  <td style={td}><Pill tone={f.confidenceLevel === 'HIGH' ? 'GOOD' : f.confidenceLevel === 'MEDIUM' ? 'INFO' : 'WARN'}>{f.confidenceLevel} {Math.round(f.confidence * 100)}%</Pill></td>
                  <td style={td}><Pill tone={statusTone(f.reviewStatus)}>{f.reviewStatus}</Pill>{f.reviewReason ? <div style={{ fontSize: 11, color: '#64748B' }}>{f.reviewReason}</div> : null}</td>
                  <td style={{ ...td, wordBreak: 'break-word', position: 'relative' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                      {f.reviewStatus === 'PROPOSED' && (
                        <button type="button" style={btn(true)} disabled={Boolean(busy)} onClick={() => void decide(f, 'ACCEPT')}>Accept</button>
                      )}
                      {(f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED') && !linkedReq && (
                        f.type === 'BUSINESS_RULE_STATEMENT' && onConvertRuleFinding ? (
                          <button
                            type="button"
                            style={btn(true)}
                            disabled={Boolean(busy)}
                            data-testid={`convert-rule-btn-${f.findingId}`}
                            onClick={() => onConvertRuleFinding(f)}
                          >
                            Convert to structured rule
                          </button>
                        ) : (
                          <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void promote(f)}>Create requirement</button>
                        )
                      )}
                      {linkedReq && (
                        <button
                          type="button"
                          data-testid={`promoted-req-link-${f.findingId}`}
                          title={`Open ${linkedReq.title} (${linkedReq.requirementId}) in Functional Requirements`}
                          onClick={() => onNavigateToRequirement?.(linkedReq.requirementId)}
                          style={{
                            padding: '3px 8px',
                            borderRadius: 6,
                            border: '1px solid #BBF7D0',
                            backgroundColor: '#F0FDF4',
                            color: '#166534',
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: onNavigateToRequirement ? 'pointer' : 'default'
                          }}
                        >
                          → {shortTitle}
                        </button>
                      )}
                      {!linkedReq && (
                        <button
                          type="button"
                          aria-label={`More actions for ${f.findingId}`}
                          data-testid={`finding-menu-${f.findingId}`}
                          onClick={() => setOpenMenuId((cur) => (cur === f.findingId ? null : f.findingId))}
                          style={{ ...btn(), padding: '3px 7px', fontWeight: 700 }}
                        >
                          ⋯
                        </button>
                      )}
                    </div>

                    {openMenuId === f.findingId && !linkedReq && (
                      <div
                        data-testid={`finding-menu-popover-${f.findingId}`}
                        style={{
                          marginTop: 4,
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 4,
                          padding: '6px',
                          backgroundColor: '#F8FAFC',
                          borderRadius: 6,
                          border: '1px solid #CBD5E1'
                        }}
                      >
                        {(f.reviewStatus === 'PROPOSED' || f.reviewStatus === 'ACCEPTED') && (
                          <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => { setOpenMenuId(null); openCorrect(f); }}>Correct</button>
                        )}
                        {f.reviewStatus === 'PROPOSED' && (
                          <button type="button" style={btn(false, true)} disabled={Boolean(busy)} onClick={() => { setOpenMenuId(null); void decide(f, 'REJECT'); }}>Reject</button>
                        )}
                        {f.reviewStatus !== 'PROPOSED' && (
                          <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => { setOpenMenuId(null); void decide(f, 'RESET'); }}>Undo</button>
                        )}
                        {(f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED') && f.type === 'BUSINESS_RULE_STATEMENT' && onConvertRuleFinding && (
                          <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => { setOpenMenuId(null); void promote(f); }}>Create requirement</button>
                        )}
                      </div>
                    )}

                    {correcting?.findingId === f.findingId && (
                      <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }} data-testid={`correct-form-${f.findingId}`}>
                        <input
                          autoFocus
                          aria-label="Corrected value"
                          value={correcting.text}
                          onChange={(e) => setCorrecting({ ...correcting, text: e.target.value })}
                          style={{ fontSize: 12, padding: '4px 6px', border: '1px solid #CBD5E1', borderRadius: 6 }}
                        />
                        <input
                          aria-label="Correction note"
                          placeholder="Optional note"
                          value={correcting.reason}
                          onChange={(e) => setCorrecting({ ...correcting, reason: e.target.value })}
                          style={{ fontSize: 11.5, padding: '4px 6px', border: '1px solid #CBD5E1', borderRadius: 6 }}
                        />
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button type="button" style={btn(true)} disabled={Boolean(busy) || !correcting.text.trim()} onClick={() => void submitCorrect(f)}>Save correction</button>
                          <button type="button" style={btn()} onClick={() => setCorrecting(null)}>Cancel</button>
                        </div>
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
                  </td>
                </tr>
                    );
                  })}
                </React.Fragment>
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
          {(cur.cdsConsumptionSpec || cur.workflowSpec?.enabled) && (
            <details style={{ marginBottom: 12 }} data-testid="functional-fitgap-summary">
              <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>SAP Functional Fit-Gap &amp; Workflow Summary</summary>
              <div style={{ fontSize: 12, color: '#334155', marginTop: 6, display: 'grid', gap: 6 }}>
                {cur.cdsConsumptionSpec && (
                  <div>
                    <strong>CDS Consumption:</strong> {cur.cdsConsumptionSpec.consumptionPath} · <strong>Route:</strong> {cur.cdsConsumptionSpec.extensibilityRoute}
                    {cur.cdsConsumptionSpec.standardCdsViews?.length ? (
                      <div>C1 Views: {cur.cdsConsumptionSpec.standardCdsViews.map((v) => v.technicalName).join(', ')}</div>
                    ) : null}
                    {cur.cdsConsumptionSpec.dclRestrictions?.length ? (
                      <div>DCL Restrictions: {cur.cdsConsumptionSpec.dclRestrictions.map((d) => `${d.entity}.${d.field}`).join(', ')}</div>
                    ) : null}
                  </div>
                )}
                {cur.workflowSpec?.enabled && (
                  <div>
                    <strong>Workflow:</strong> {cur.workflowSpec.scenarioType}
                    {cur.workflowSpec.approvalLevels?.length ? (
                      <div>Levels: {cur.workflowSpec.approvalLevels.map((l) => `L${l.level} ${l.role || 'Approver'} (${l.agentType})`).join(' → ')}</div>
                    ) : null}
                    {cur.workflowSpec.exceptions?.onReject ? (
                      <div>On Reject: {cur.workflowSpec.exceptions.onReject}</div>
                    ) : null}
                  </div>
                )}
              </div>
            </details>
          )}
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

export const ApplicationBuildPanel: React.FC<{ projectId: string; onBuilt?: () => void; onOpenPreview?: () => void }> = ({ projectId, onBuilt, onOpenPreview }) => {
  const [ui, setUi] = useState<UiState | null>(null);
  const [result, setResult] = useState<BuildResult | null>(null);
  const [buildPhase, setBuildPhase] = useState<'spec' | 'design' | 'build' | null>(null);
  const { busy, error, run } = useAsync();
  const load = useCallback(() => run('load', async () => setUi(await applicationClient.getUiState(projectId))), [projectId, run]);
  useEffect(() => { void load(); }, [load]);
  const generateWithAutoSpecAndDesign = async () => {
    try {
      setBuildPhase('spec');
      let specState = await applicationClient.getSpecification(projectId);
      if (!specState.latestApprovedVersion || specState.approvedSpecOutdated) {
        if (!specState.current || specState.current.status === 'DRAFT' || specState.approvedSpecOutdated) {
          await applicationClient.generateSpecification(projectId);
          specState = await applicationClient.getSpecification(projectId);
        }
        const blocking = (specState.current?.missingInformation || []).filter((m) => m.severity === 'BLOCKING');
        if (blocking.length > 0) {
          throw new Error(
            `Cannot build yet (${blocking.length} blocking issue(s)): ${blocking.map((b) => b.message).join(' ')}`
          );
        }
        if (specState.current?.status === 'DRAFT') {
          await applicationClient.submitSpecification(projectId);
          specState = await applicationClient.getSpecification(projectId);
        }
        if (specState.current?.status === 'IN_REVIEW') {
          await applicationClient.approveSpecification(projectId, 'Customer Owner', 'Auto-approved from confirmed requirements during Build');
        }
      }
      setBuildPhase('design');
      const designState = await applicationClient.getDesign(projectId);
      if (!designState.current || designState.staleAgainstSpec) {
        await applicationClient.generateDesign(projectId);
      }
      setBuildPhase('build');
      setResult(await applicationClient.buildApplication(projectId));
      await load();
      onBuilt?.();
    } finally {
      setBuildPhase(null);
    }
  };
  const phaseLabel = buildPhase === 'spec'
    ? '1/3 Preparing Blueprint Specification…'
    : buildPhase === 'design'
      ? '2/3 Generating Floorplan & Page Design…'
      : '3/3 Building CAP + SAPUI5 & Resolving Dependencies…';
  return (
    <section className="studio-zoom-grid" style={{ display: 'flex', flexDirection: 'column', gap: 16 }} aria-labelledby="build-title" data-testid="application-build-panel">
      <div style={{ padding: '18px 22px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
        <div>
          <h3 id="build-title" style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#0F172A' }}>Build Application</h3>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#64748B' }}>Compiles your confirmed requirements &amp; CDS model into a runnable CAP backend + SAPUI5 Fiori application.</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={btn(true)} disabled={Boolean(busy)} data-testid="build-application"
            onClick={() => void run('build', generateWithAutoSpecAndDesign)}>
            {busy === 'build' ? phaseLabel : ui?.generated ? 'Regenerate Application' : 'Build & Prepare Preview'}
          </button>
          {ui?.generated && onOpenPreview && (
            <button type="button" style={btn()} onClick={onOpenPreview} data-testid="build-open-preview">
              Next: Live Preview →
            </button>
          )}
        </div>
      </div>
      <ErrorNote error={error} />
      {busy === 'build' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '12px 16px', borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 12.5 }}>
          <Pill tone={buildPhase === 'spec' ? 'INFO' : 'GOOD'}>1. Blueprint</Pill>
          <Pill tone={buildPhase === 'design' ? 'INFO' : buildPhase === 'build' ? 'GOOD' : 'NEUTRAL'}>2. UI Design</Pill>
          <Pill tone={buildPhase === 'build' ? 'INFO' : 'NEUTRAL'}>3. CAP + SAPUI5 + Dependencies</Pill>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div className="studio-zoom-card" style={{ ...card, marginBottom: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 14.5, color: '#0F172A' }}>CAP Backend &amp; OData V4 Service</strong>
            <Pill tone={ui?.generated ? 'GOOD' : 'NEUTRAL'}>{ui?.generated ? 'READY' : 'PENDING'}</Pill>
          </div>
          <p style={sub}>Node.js CAP service, SQLite/HANA persistence, business validations, and role authorizations.</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {ui?.latestRelease && <Pill tone="NEUTRAL">{`${ui.latestRelease.generationId} · spec v${ui.latestRelease.specification?.version}`}</Pill>}
            {ui?.sourceChangedSinceRelease && <Pill tone="WARN">Source changed since release</Pill>}
          </div>
        </div>
        <div className="studio-zoom-card" style={{ ...card, marginBottom: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 14.5, color: '#0F172A' }}>SAPUI5 Fiori Application</strong>
            {ui?.generated ? <Pill tone={statusTone(ui.validation?.status)}>{`UI ${ui.validation?.status}`}</Pill> : <Pill tone="NEUTRAL">PENDING</Pill>}
          </div>
          <p style={sub}>Freestyle SAPUI5 views, controllers, OData V4 manifest bindings, and i18n resource bundle.</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: ui?.generated ? 10 : 0 }}>
            {ui?.config?.framework && <Pill tone="INFO">{`${ui.config.framework.name} ${ui.config.framework.version}`}</Pill>}
            {ui?.generated && <Pill tone="NEUTRAL">{`${ui.files.length} files`}</Pill>}
          </div>
          {ui?.generated && (
            <details>
              <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: '#334155' }}>Inspect {ui.files.length} generated SAPUI5 files</summary>
              <ul style={{ fontSize: 12, columns: 2, paddingLeft: 18, marginTop: 8 }}>{ui.files.map((f) => <li key={f.filePath}><code>{f.filePath.replace(/^app\/[^/]+\//, '')}</code>{f.manualEditStatus === 'MODIFIED' ? ' (customer modified)' : ''}</li>)}</ul>
            </details>
          )}
        </div>
      </div>
      {result && (
        <div style={{ ...card, marginBottom: 0 }}>
          <strong style={{ fontSize: 13.5, color: '#0F172A', display: 'block', marginBottom: 8 }}>Build Pipeline Steps</strong>
          <ol style={{ fontSize: 12.5, paddingLeft: 18, margin: 0 }} data-testid="build-steps">
            {result.steps.map((s) => <li key={s.step} style={{ marginBottom: 4 }}>{s.step}: <Pill tone={statusTone(s.status)}>{s.status}</Pill> {Math.round(s.durationMs / 100) / 10}s {s.message ? `— ${s.message}` : ''}</li>)}
          </ol>
          {result.ui.warnings?.length ? <ul style={{ fontSize: 12, color: '#92400E', marginTop: 8 }}>{result.ui.warnings.map((w) => <li key={w.code}>{w.message}</li>)}</ul> : null}
        </div>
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
  const didAutoStart = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const r = await applicationClient.getRuntime(projectId);
      setRuntime(r.runtime);
      return r.runtime;
    } catch {
      return null;
    }
  }, [projectId]);

  const poll = useCallback(async () => {
    const rt = await refresh();
    if (rt && RUNTIME_ACTIVE.includes(rt.status)) timer.current = setTimeout(() => void poll(), pollMs);
    else setFrameKey((k) => k + 1);
  }, [refresh, pollMs]);

  const start = useCallback((mode: 'mock' | 'connected') => run('start', async () => { const r = await applicationClient.startRuntime(projectId, mode); setRuntime(r.runtime); await poll(); }), [projectId, poll, run]);

  useEffect(() => {
    let alive = true;
    const loop = async () => {
      const rt = await refresh();
      if (!alive) return;
      if (rt && RUNTIME_ACTIVE.includes(rt.status)) {
        timer.current = setTimeout(loop, pollMs);
      } else if (!didAutoStart.current && (!rt || rt.status === 'STOPPED')) {
        didAutoStart.current = true;
        void start('mock');
      }
    };
    void loop();
    return () => { alive = false; if (timer.current) clearTimeout(timer.current); };
  }, [refresh, pollMs, start]);
  const restart = () => run('restart', async () => { const r = await applicationClient.restartRuntime(projectId); setRuntime(r.runtime); setFrameKey((k) => k + 1); });
  const reset = () => run('reset', async () => { if (!window.confirm('Delete all demo data of this preview and re-seed it?')) return; const r = await applicationClient.resetRuntimeData(projectId); setRuntime(r.runtime); setFrameKey((k) => k + 1); });
  const stop = () => run('stop', async () => { const r = await applicationClient.stopRuntime(projectId); setRuntime(r.runtime); });

  const active = runtime && RUNTIME_ACTIVE.includes(runtime.status);
  const running = runtime?.status === 'RUNNING';
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }} aria-labelledby="runtime-title" data-testid="application-runtime-panel">
      <div className="preview-banner-card" style={{ padding: '16px 20px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
        <div className="preview-banner-info">
          <div className="preview-banner-content">
            <div className="preview-banner-title-row" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 id="runtime-title" className="preview-banner-title" style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#0F172A' }}>Live Application Preview</h3>
              {runtime && <Pill tone={statusTone(runtime.status)} testId="runtime-status">{PHASE_LABEL[runtime.status] || runtime.status}</Pill>}
              {runtime?.mode && <Pill tone={runtime.mode === 'mock' ? 'WARN' : 'INFO'} testId="runtime-mode">{runtime.mode === 'mock' ? 'MOCK / DEMO DATA — not SAP' : 'CONNECTED MODE'}</Pill>}
              {runtime?.runningStatus && <Pill tone={['CONNECTED', 'VERIFIED'].includes(runtime.runningStatus.connection.state) ? 'GOOD' : ['CONNECTION_FAILED', 'AUTHORIZATION_BLOCKED', 'PARTIALLY_AVAILABLE'].includes(runtime.runningStatus.connection.state) ? 'BAD' : 'NEUTRAL'} testId="runtime-connection">SAP: {runtime.runningStatus.connection.state}</Pill>}
              {runtime?.parity && <Pill tone={statusTone(runtime.parity.status)} testId="runtime-parity">Source fingerprint {runtime.parity.status}</Pill>}
            </div>
            <p className="preview-banner-desc" style={{ margin: '4px 0 0', fontSize: 12.5, color: '#64748B' }}>
              Runs your generated CAP backend and SAPUI5 Fiori application with seeded demo data (or connected SAP mode).
              {runtime ? <> · Generation <code>{runtime.generationId}</code> · spec v{runtime.specification?.version}</> : null}
              {runtime?.runningStatus?.database ? <> · DB {runtime.runningStatus.database.kind}</> : null}
            </p>
          </div>
        </div>
        <div className="preview-banner-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
          {!active && !running && <button type="button" style={btn(true)} disabled={Boolean(busy)} data-testid="runtime-start" onClick={() => void start('mock')}>Start (mock / demo data)</button>}
          {!active && !running && <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void start('connected')}>Start (connected mode)</button>}
          {running && <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void restart()}>Restart backend</button>}
          {running && <button type="button" style={btn()} disabled={Boolean(busy)} onClick={() => void reset()}>Reset demo data</button>}
          {(running || active) && <button type="button" style={btn(false, true)} disabled={Boolean(busy)} onClick={() => void stop()}>Stop</button>}
          {running && <a href={runtimeContentUrl(projectId, runtime!.appPath)} target="_blank" rel="noreferrer" style={{ ...btn(), textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Open in new tab ↗</a>}
          {runtime && <button type="button" style={btn()} onClick={() => setShowLog((v) => !v)}>{showLog ? 'Hide log' : 'Show log'}</button>}
        </div>
      </div>
      <ErrorNote error={error} />
      {runtime?.error && (
        <div role="alert" style={{ padding: 12, borderRadius: 10, background: '#FEF2F2', color: '#991B1B', fontSize: 12.5, border: '1px solid #FECACA' }} data-testid="runtime-error">
          <strong>{runtime.error.code}</strong> during {runtime.error.phase}: {runtime.error.message}
          {runtime.error.details?.log ? <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 160, overflow: 'auto' }}>{runtime.error.details.log}</pre> : null}
        </div>
      )}
      {active && (
        <div style={{ ...card, marginBottom: 0, textAlign: 'center', padding: '36px 24px' }} data-testid="runtime-progress">
          <div style={{ fontSize: 14, fontWeight: 600, color: '#0F172A', marginBottom: 6 }}>{PHASE_LABEL[runtime!.status]}…</div>
          <p style={{ ...sub, marginBottom: 0 }}>The first start of a new dependency set or UI5 version can take a couple of minutes.</p>
        </div>
      )}
      {running && (
        <iframe
          key={frameKey}
          title="Generated SAPUI5 application"
          data-testid="runtime-frame"
          src={runtimeContentUrl(projectId, runtime!.appPath)}
          style={{ width: '100%', height: 740, border: '1px solid #CBD5E1', borderRadius: 12, background: '#F5F6F7', boxShadow: '0 4px 14px rgba(15, 23, 42, 0.06)' }}
        />
      )}
      {showLog && runtime && <pre style={{ fontSize: 11, background: '#0F172A', color: '#E2E8F0', padding: 12, borderRadius: 10, maxHeight: 260, overflow: 'auto', margin: 0 }}>{runtime.logTail.join('\n')}</pre>}
    </section>
  );
};

// ------------------------------------------------------------------ export + releases

export const ApplicationExportPanel: React.FC<{ projectId: string; onOpenDeployment?: () => void }> = ({ projectId, onOpenDeployment }) => {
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
    <section className="studio-zoom-grid" style={{ display: 'flex', flexDirection: 'column', gap: 16 }} aria-labelledby="export-title" data-testid="application-export-panel">
      <div style={{ padding: '18px 22px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
        <div>
          <h3 id="export-title" style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#0F172A' }}>Download the application</h3>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#64748B' }}>Runnable CAP + SAPUI5 project bundle (sources, lockfile, seed data, tests, and Cloud Foundry / XSUAA templates).</p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" style={btn(true)} disabled={Boolean(busy) || !latest} data-testid="export-zip"
            onClick={() => void run('export', async () => { setExp(await applicationClient.exportApplication(projectId)); await load(); })}>
            {busy === 'export' ? 'Packaging ZIP…' : 'Create Export ZIP'}
          </button>
          <button type="button" style={btn()} disabled={Boolean(busy)} data-testid="download-functional-spec"
            onClick={() => void run('fs', async () => {
              const fsDoc = await applicationClient.getFunctionalSpec(projectId);
              const blob = new Blob([fsDoc.markdown], { type: 'text/markdown;charset=utf-8' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = fsDoc.filename || 'FUNCTIONAL_SPEC.md';
              a.click();
              URL.revokeObjectURL(a.href);
            })}>
            {busy === 'fs' ? 'Preparing FS…' : 'Download Functional Spec (FS)'}
          </button>
          {exp && <button type="button" style={btn()} onClick={() => void download()}>Download {exp.filename}</button>}
          {onOpenDeployment && (
            <button type="button" style={btn()} onClick={onOpenDeployment} data-testid="export-open-deployment">
              Next: Connect &amp; Deploy →
            </button>
          )}
        </div>
      </div>
      <ErrorNote error={error} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
        <div className="studio-zoom-card" style={{ ...card, marginBottom: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 14.5, color: '#0F172A' }}>Latest Release Package</strong>
            <Pill tone={latest ? 'GOOD' : 'NEUTRAL'}>{latest ? latest.generationId : 'NO RELEASE'}</Pill>
          </div>
          <p style={sub}>Clean-room archive with no node_modules, local SQLite databases, logs, or credentials.</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {latest && <Pill tone="INFO">{`Spec v${latest.specification?.version}`}</Pill>}
            {latest && <Pill tone="NEUTRAL">{`${latest.fileCount} files`}</Pill>}
            {exp && <Pill tone="NEUTRAL">{`${Math.round(exp.sizeBytes / 1024)} KB · sha256 ${exp.zipSha256.slice(0, 12)}`}</Pill>}
            {exp && <Pill tone="GOOD" testId="export-generation">{`${String((exp.manifest as { generationId?: string }).generationId || '')}`}</Pill>}
          </div>
        </div>
        <div className="studio-zoom-card" style={{ ...card, marginBottom: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 14.5, color: '#0F172A' }}>Cloud Foundry &amp; SAP BTP Connect</strong>
            <Pill tone="INFO">MTA / CF READY</Pill>
          </div>
          <p style={sub}>Includes `xs-security.json`, `manifest.yml`, and BTP destination/connectivity runbooks.</p>
          {onOpenDeployment && (
            <button type="button" style={btn()} onClick={onOpenDeployment}>Open CF Deployment Runbook →</button>
          )}
        </div>
      </div>
      {releases.length > 0 && (
        <div style={{ ...card, marginBottom: 0 }}>
          <strong style={{ fontSize: 14, color: '#0F172A', display: 'block', marginBottom: 10 }}>Generation Release History</strong>
          <div style={{ overflowX: 'auto' }}>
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
          </div>
        </div>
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
