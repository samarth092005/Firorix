import React, { useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, Plus, Trash2, ChevronRight, X } from 'lucide-react';
import {
  GenerationProject,
  GenerationRequirement,
  RequirementCategory,
  RequirementPriority
} from '../../types';
import { defaultFrontendGenerationProjectService } from '../../services/generationProjectService';
import { type EvidenceFinding } from '../../services/applicationService';
import { type EvidenceItem } from '../../services/evidenceService';
import { getRequirementCounts, getRequirementConflictFlags } from '../../services/requirementsJourney';
import { REQUIREMENT_STATES } from './requirementsDictionary';

interface StepRequirementsProps {
  project: GenerationProject;
  requirements: GenerationRequirement[];
  files: EvidenceItem[];
  findings: EvidenceFinding[];
  isCustomZTcode: boolean;
  onRefresh: () => Promise<void>;
  onOpenFilesDrawer: () => void;
  initialSelectedReqId?: string | null;
}

const TYPE_GROUPS: Array<{ label: string; categories: string[] }> = [
  { label: 'Business process', categories: ['BUSINESS', 'FUNCTIONAL', 'DATA_READ', 'DATA_CREATE', 'DATA_UPDATE', 'DATA_DELETE', 'ERROR_HANDLING', 'ACCEPTANCE_SCENARIO'] },
  { label: 'Fields', categories: ['FIELD'] },
  { label: 'Rules', categories: ['BUSINESS_RULE', 'VALIDATION', 'VALIDATION_RULE', 'DETERMINATION'] },
  { label: 'Actions', categories: ['ACTION'] },
  { label: 'Roles', categories: ['PERSONA', 'AUTHORIZATION'] },
  { label: 'Screens', categories: ['SCREEN', 'UI', 'UI_INTERACTION', 'TABLE'] },
  { label: 'Statuses', categories: ['STATUS_LIFECYCLE'] }
];

function getTypeGroupLabel(category: string): string {
  for (const g of TYPE_GROUPS) {
    if (g.categories.includes(category)) return g.label;
  }
  return 'Other';
}

export function isEvidenceBackedRequirement(req: GenerationRequirement, isCustomZTcode: boolean): boolean {
  if (!isCustomZTcode) return true;
  const srcIds = (req as any).sourceFindingIds as string[] | undefined;
  if (Array.isArray(srcIds) && srcIds.length > 0) return true;
  if (req.evidenceClassification === 'CUSTOMER_PROVIDED') return true;
  if (
    req.sourceType === 'MANUAL_INPUT' &&
    (req.evidenceClassification as string) !== 'AI_INFERRED' &&
    (req as any).source !== 'DOMAIN_ARCHETYPE'
  ) {
    return true;
  }
  return false;
}

export function formatRequirementPlainDescription(req: GenerationRequirement): string {
  const raw = (req.description || '').trim();
  const spec = (req as any).fieldSpec || (raw.startsWith('{') ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : null);
  if (spec && (spec.label || spec.name)) {
    const label = spec.label || spec.name;
    const len = spec.length ? `(${spec.length})` : spec.precision ? `(${spec.precision}${spec.scale ? `,${spec.scale}` : ''})` : '';
    const typePart = spec.type ? `${spec.type}${len}` : '';
    const reqPart = spec.mandatory === true || spec.required === true ? 'required' : '';
    return [label, typePart, reqPart].filter(Boolean).join(' · ');
  }
  return raw;
}

function formatRequirementSource(req: GenerationRequirement, files: EvidenceItem[], findings: EvidenceFinding[]): string {
  const srcIds = ((req as any).sourceFindingIds as string[] | undefined) || [];
  if (srcIds.length > 0) {
    const f = findings.find((x) => x.findingId === srcIds[0]);
    if (f) {
      const file = files.find((ev) => ev.evidenceId === f.evidenceId);
      const loc = f.location as Record<string, unknown> | undefined;
      const locPart = loc?.sheet
        ? `Sheet "${String(loc.sheet)}"`
        : loc?.table
          ? `Table ${String(loc.table)}`
          : loc?.paragraph
            ? `Paragraph ${String(loc.paragraph)}`
            : '';
      return `From: ${file?.originalFilename || 'uploaded file'}${locPart ? ` · ${locPart}` : ''}`;
    }
  }
  const refs = (req as any).relatedEvidenceReferences as Array<{ evidenceId?: string }> | undefined;
  if (refs?.length && refs[0].evidenceId) {
    const file = files.find((ev) => ev.evidenceId === refs[0].evidenceId);
    if (file) return `From: ${file.originalFilename}`;
  }
  if (req.sourceType === 'DISCOVERY_ASSESSMENT' && (req as any).verifiedFromSap === true) {
    return 'Verified SAP';
  }
  if (req.sourceType === 'MANUAL_INPUT') {
    return 'Added by you';
  }
  return 'Suggested';
}

function statusLabel(status: string): string {
  if (status === 'CONFIRMED') return REQUIREMENT_STATES.CONFIRMED;
  if (status === 'APPROVED') return REQUIREMENT_STATES.APPROVED;
  if (status === 'REJECTED') return REQUIREMENT_STATES.REJECTED;
  if (status === 'DEFERRED') return REQUIREMENT_STATES.DEFERRED;
  return REQUIREMENT_STATES.DRAFT;
}

export const StepRequirements: React.FC<StepRequirementsProps> = ({
  project,
  requirements,
  files,
  findings,
  isCustomZTcode,
  onRefresh,
  onOpenFilesDrawer,
  initialSelectedReqId
}) => {
  const activeReqs = useMemo(() => requirements.filter((r) => !r.isSuperseded), [requirements]);

  const evidenceBackedReqs = useMemo(
    () => activeReqs.filter((r) => isEvidenceBackedRequirement(r, isCustomZTcode)),
    [activeReqs, isCustomZTcode]
  );
  const suggestionReqs = useMemo(
    () => (isCustomZTcode ? activeReqs.filter((r) => !isEvidenceBackedRequirement(r, isCustomZTcode)) : []),
    [activeReqs, isCustomZTcode]
  );

  const acceptedFindings = useMemo(
    () => findings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED'),
    [findings]
  );

  const conflictFlags = useMemo(
    () =>
      getRequirementConflictFlags(evidenceBackedReqs, acceptedFindings, {
        isCustomZTcode,
        targetArchitecture: (project as any).targetArchitecture,
        isDraftEnabled: (project.architectureSpec as any)?.isDraftEnabled
      }),
    [evidenceBackedReqs, acceptedFindings, isCustomZTcode, project]
  );

  const counts = useMemo(() => getRequirementCounts(evidenceBackedReqs), [evidenceBackedReqs]);

  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedReqId || evidenceBackedReqs[0]?.requirementId || activeReqs[0]?.requirementId || null
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DRAFT' | 'CONFIRMED' | 'REJECTED' | 'FLAGGED'>('ALL');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [newCriterion, setNewCriterion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ruleDrawerOpen, setRuleDrawerOpen] = useState(false);

  // Rule drawer form state
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleField, setRuleField] = useState('');
  const [ruleOperator, setRuleOperator] = useState('MANDATORY');
  const [ruleValue, setRuleValue] = useState('');

  // Inline structured ruleSpec/actionSpec editor state (custom Z/Y only)
  const [inlineField, setInlineField] = useState('');
  const [inlineOp, setInlineOp] = useState('MANDATORY');
  const [inlineThreshold, setInlineThreshold] = useState('');
  const [inlineToStatus, setInlineToStatus] = useState('');

  const selectedReq = useMemo(
    () => activeReqs.find((r) => r.requirementId === selectedId) || evidenceBackedReqs[0] || null,
    [activeReqs, evidenceBackedReqs, selectedId]
  );

  React.useEffect(() => {
    const rs = (selectedReq as any)?.ruleSpec;
    const as = (selectedReq as any)?.actionSpec;
    setInlineField(rs?.field || '');
    setInlineOp(rs?.operator || 'MANDATORY');
    setInlineThreshold(rs?.threshold !== undefined && rs?.threshold !== null ? String(rs.threshold) : '');
    setInlineToStatus(as?.toStatus || '');
  }, [selectedReq]);

  const handleSaveInlineSpec = async () => {
    if (!selectedReq) return;
    setBusy(true);
    setError(null);
    try {
      const rootEntity = project.dataModelSpec?.entities?.[0]?.name || 'MainEntity';
      if (['VALIDATION', 'VALIDATION_RULE', 'BUSINESS_RULE', 'DETERMINATION'].includes(selectedReq.category)) {
        const rs = {
          ...((selectedReq as any).ruleSpec || {}),
          entity: (selectedReq as any).ruleSpec?.entity || rootEntity,
          field: inlineField.trim() || 'Status',
          operator: inlineOp,
          ...(inlineThreshold.trim() && ['GT', 'GE', 'LT', 'LE', 'MAX_LENGTH'].includes(inlineOp)
            ? { threshold: Number(inlineThreshold.trim()) }
            : {})
        };
        await defaultFrontendGenerationProjectService.updateRequirement(project.projectId, selectedReq.requirementId, {
          ruleSpec: rs
        } as any);
      } else if (selectedReq.category === 'ACTION') {
        const rawLabel = selectedReq.title.replace(/^Action:\s*/i, '').trim() || 'ExecuteAction';
        const camel = rawLabel.replace(/[^A-Za-z0-9]+(.)/g, (_, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '');
        const as = {
          ...((selectedReq as any).actionSpec || {}),
          name: (selectedReq as any).actionSpec?.name || (camel ? camel[0].toLowerCase() + camel.slice(1) : 'executeAction'),
          label: (selectedReq as any).actionSpec?.label || rawLabel,
          entity: (selectedReq as any).actionSpec?.entity || rootEntity,
          fromStatuses: (selectedReq as any).actionSpec?.fromStatuses || [],
          toStatus: inlineToStatus.trim() || null
        };
        await defaultFrontendGenerationProjectService.updateRequirement(project.projectId, selectedReq.requirementId, {
          actionSpec: as
        } as any);
      }
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Could not save structured spec.');
    } finally {
      setBusy(false);
    }
  };

  const filteredList = useMemo(() => {
    return evidenceBackedReqs.filter((r) => {
      if (statusFilter === 'DRAFT' && !['DRAFT', 'HUMAN_EDITED', 'NEEDS_CLARIFICATION'].includes(r.status)) return false;
      if (statusFilter === 'CONFIRMED' && r.status !== 'CONFIRMED' && r.status !== 'APPROVED') return false;
      if (statusFilter === 'REJECTED' && r.status !== 'REJECTED') return false;
      if (statusFilter === 'FLAGGED' && !conflictFlags.has(r.requirementId)) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const desc = formatRequirementPlainDescription(r).toLowerCase();
        if (!r.title.toLowerCase().includes(q) && !desc.includes(q)) return false;
      }
      return true;
    });
  }, [evidenceBackedReqs, statusFilter, conflictFlags, search]);

  const groupedList = useMemo(() => {
    const map = new Map<string, GenerationRequirement[]>();
    for (const r of filteredList) {
      const g = getTypeGroupLabel(r.category);
      const arr = map.get(g) || [];
      arr.push(r);
      map.set(g, arr);
    }
    return Array.from(map.entries());
  }, [filteredList]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const confirmableSelectedIds = useMemo(() => {
    return Array.from(selectedIds).filter((id) => {
      const r = evidenceBackedReqs.find((x) => x.requirementId === id);
      if (!r) return false;
      if (['CONFIRMED', 'APPROVED', 'REJECTED', 'DEFERRED'].includes(r.status)) return false;
      return Array.isArray(r.acceptanceCriteria) && r.acceptanceCriteria.length > 0;
    });
  }, [selectedIds, evidenceBackedReqs]);

  const handleConfirmSelected = async () => {
    if (confirmableSelectedIds.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const id of confirmableSelectedIds) {
        await defaultFrontendGenerationProjectService.confirmRequirement(project.projectId, id, 'CONFIRM', 'Confirmed in Step 3');
      }
      setSelectedIds(new Set());
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Could not confirm selected requirements.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectFlagged = async () => {
    const ids = Array.from(conflictFlags.keys());
    if (ids.length === 0) return;
    if (!window.confirm(`Reject ${ids.length} flagged requirement(s) that conflict or are not in your files?`)) return;
    setBusy(true);
    setError(null);
    try {
      for (const id of ids) {
        await defaultFrontendGenerationProjectService.confirmRequirement(
          project.projectId,
          id,
          'REJECT',
          conflictFlags.get(id) || 'Not in uploaded files'
        );
      }
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Failed to reject flagged items.');
    } finally {
      setBusy(false);
    }
  };

  const handleSingleAction = async (reqId: string, action: 'CONFIRM' | 'REJECT') => {
    let reason = 'Confirmed in Requirements review';
    if (action === 'REJECT') {
      const entered = window.prompt('Reason for rejecting this requirement (min 5 characters):', '');
      if (!entered || entered.trim().length < 5) return;
      reason = entered.trim();
    }
    setBusy(true);
    setError(null);
    try {
      await defaultFrontendGenerationProjectService.confirmRequirement(project.projectId, reqId, action, reason);
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCriterion = async () => {
    if (!selectedReq || !newCriterion.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const nextCriteria = [...(selectedReq.acceptanceCriteria || []), newCriterion.trim()];
      await defaultFrontendGenerationProjectService.updateRequirement(project.projectId, selectedReq.requirementId, {
        acceptanceCriteria: nextCriteria
      });
      setNewCriterion('');
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Could not add acceptance criterion.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveCriterion = async (idx: number) => {
    if (!selectedReq) return;
    const nextCriteria = (selectedReq.acceptanceCriteria || []).filter((_, i) => i !== idx);
    setBusy(true);
    setError(null);
    try {
      await defaultFrontendGenerationProjectService.updateRequirement(project.projectId, selectedReq.requirementId, {
        acceptanceCriteria: nextCriteria
      });
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Could not remove acceptance criterion.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdoptSuggestion = async (req: GenerationRequirement) => {
    setBusy(true);
    setError(null);
    try {
      await defaultFrontendGenerationProjectService.updateRequirement(project.projectId, req.requirementId, {
        evidenceClassification: 'CUSTOMER_PROVIDED'
      } as any);
      setSelectedId(req.requirementId);
      await onRefresh();
    } catch (e: any) {
      setError(e?.message || 'Could not adopt suggestion.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await defaultFrontendGenerationProjectService.createRequirement(project.projectId, {
        title: ruleTitle.trim(),
        description: `Validate ${ruleField.trim() || 'field'} (${ruleOperator}${ruleValue ? ` ${ruleValue}` : ''}).`,
        category: 'VALIDATION' as RequirementCategory,
        priority: 'MUST_HAVE' as RequirementPriority,
        status: 'DRAFT',
        acceptanceCriteria: [`Rule "${ruleTitle.trim()}" is enforced on save.`],
        ruleSpec: {
          ruleType: 'FIELD_VALIDATION',
          ruleName: ruleTitle.trim(),
          targetField: ruleField.trim() || 'Status',
          operator: ruleOperator,
          ...(ruleValue ? { value: ruleValue } : {}),
          severity: 'ERROR',
          outcome: 'BLOCK_SAVE',
          active: true
        }
      } as any);
      setRuleTitle('');
      setRuleField('');
      setRuleValue('');
      setRuleDrawerOpen(false);
      await onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Failed to add rule.');
    } finally {
      setBusy(false);
    }
  };

  const progressPct = counts.total > 0 ? Math.round((counts.confirmedOrApproved / counts.total) * 100) : 0;
  const attentionCount = counts.mustHaveUnconfirmed + counts.missingAcceptanceCriteria + conflictFlags.size;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
      {/* Top Progress Bar & Action Strip */}
      <div className="req-v2-card" style={{ padding: 'var(--req-space-4)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--req-space-3)' }}>
          <div style={{ flex: '1 1 260px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', marginBottom: '6px' }}>
              <span data-testid="req-v2-progress-label">{counts.confirmedOrApproved} of {counts.total} confirmed</span>
              <span style={{ color: 'var(--req-text-secondary)' }}>{progressPct}%</span>
            </div>
            <div style={{ height: '8px', backgroundColor: 'var(--req-bg-subtle)', borderRadius: 'var(--req-radius-chip)', overflow: 'hidden' }}>
              <div style={{ width: `${progressPct}%`, height: '100%', backgroundColor: 'var(--req-accent)' }} />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--req-space-2)', flexWrap: 'wrap' }}>
            {!isCustomZTcode && (
              <button type="button" className="req-v2-btn-secondary" onClick={onOpenFilesDrawer} style={{ fontSize: 'var(--req-fs-caption)' }}>
                Add files (optional)
              </button>
            )}
            <button
              type="button"
              className="req-v2-btn-secondary"
              data-testid="req-v2-add-rule-btn"
              onClick={() => setRuleDrawerOpen(true)}
              style={{ fontSize: 'var(--req-fs-caption)' }}
            >
              <Plus size={14} /> Add a rule
            </button>
            <button
              type="button"
              className="req-v2-btn-secondary"
              data-testid="req-v2-confirm-selected-btn"
              disabled={busy || confirmableSelectedIds.length === 0}
              title={
                selectedIds.size > 0 && confirmableSelectedIds.length === 0
                  ? 'Selected items must have acceptance criteria to be confirmed'
                  : 'Confirm selected requirements'
              }
              onClick={() => void handleConfirmSelected()}
              style={{ fontSize: 'var(--req-fs-caption)' }}
            >
              Confirm selected ({confirmableSelectedIds.length})
            </button>
          </div>
        </div>

        {/* Needs Attention Checklist */}
        {attentionCount > 0 && (
          <div
            data-testid="req-v2-needs-attention"
            style={{
              marginTop: 'var(--req-space-3)',
              padding: 'var(--req-space-2) var(--req-space-3)',
              backgroundColor: 'var(--req-warn-bg)',
              color: 'var(--req-warn-fg)',
              borderRadius: 'var(--req-radius-input)',
              fontSize: 'var(--req-fs-caption)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px'
            }}
          >
            <div style={{ fontWeight: 'var(--req-fw-semibold)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <AlertTriangle size={14} />
              <span>Needs attention ({attentionCount})</span>
            </div>
            {counts.mustHaveUnconfirmedIds.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                <span>Must-have unconfirmed:</span>
                {counts.mustHaveUnconfirmedIds.map((id) => {
                  const r = evidenceBackedReqs.find((x) => x.requirementId === id);
                  return (
                    <button
                      key={`mh-${id}`}
                      type="button"
                      onClick={() => setSelectedId(id)}
                      style={{ background: 'none', border: 'none', padding: 0, color: 'var(--req-accent)', fontWeight: 'var(--req-fw-semibold)', cursor: 'pointer', fontSize: 'var(--req-fs-caption)' }}
                    >
                      {r?.title || id} →
                    </button>
                  );
                })}
              </div>
            )}
            {counts.missingAcceptanceCriteriaIds.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                <span>Missing acceptance criteria:</span>
                {counts.missingAcceptanceCriteriaIds.map((id) => {
                  const r = evidenceBackedReqs.find((x) => x.requirementId === id);
                  return (
                    <button
                      key={`ac-${id}`}
                      type="button"
                      onClick={() => setSelectedId(id)}
                      style={{ background: 'none', border: 'none', padding: 0, color: 'var(--req-accent)', fontWeight: 'var(--req-fw-semibold)', cursor: 'pointer', fontSize: 'var(--req-fs-caption)' }}
                    >
                      {r?.title || id} →
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div role="alert" style={{ padding: 'var(--req-space-2) var(--req-space-3)', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-danger-bg)', color: 'var(--req-danger-fg)', fontSize: 'var(--req-fs-caption)' }}>
          {error}
        </div>
      )}

      {/* Two-column layout: Left list + Right self-scrolling detail */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 380px) 1fr', gap: 'var(--req-space-4)', alignItems: 'start' }}>
        <section className="req-v2-card" style={{ padding: 'var(--req-space-3)', maxHeight: '560px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--req-space-3)' }}>
          <input
            type="text"
            placeholder="Search requirements…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: '100%', padding: '6px 10px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-caption)' }}
          />

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {(['ALL', 'DRAFT', 'CONFIRMED', 'REJECTED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                className="req-v2-chip"
                onClick={() => setStatusFilter(st)}
                style={{
                  border: statusFilter === st ? '1px solid var(--req-accent)' : '1px solid var(--req-border)',
                  backgroundColor: statusFilter === st ? 'var(--req-accent-soft)' : 'var(--req-bg-card)',
                  color: statusFilter === st ? 'var(--req-accent)' : 'var(--req-text-secondary)',
                  cursor: 'pointer'
                }}
              >
                {st === 'ALL' ? 'All' : st === 'DRAFT' ? 'Draft' : st === 'CONFIRMED' ? 'Confirmed' : 'Rejected'}
              </button>
            ))}
            {conflictFlags.size > 0 && (
              <>
                <button
                  type="button"
                  data-testid="req-v2-flagged-chip"
                  className="req-v2-chip"
                  onClick={() => setStatusFilter((cur) => (cur === 'FLAGGED' ? 'ALL' : 'FLAGGED'))}
                  style={{
                    border: '1px solid #FCD34D',
                    backgroundColor: statusFilter === 'FLAGGED' ? '#FDE68A' : 'var(--req-warn-bg)',
                    color: 'var(--req-warn-fg)',
                    cursor: 'pointer'
                  }}
                >
                  Flagged ({conflictFlags.size})
                </button>
                <button
                  type="button"
                  data-testid="req-v2-reject-flagged-btn"
                  disabled={busy}
                  onClick={() => void handleRejectFlagged()}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--req-danger-fg)',
                    fontSize: 'var(--req-fs-caption)',
                    fontWeight: 'var(--req-fw-semibold)',
                    cursor: 'pointer'
                  }}
                >
                  Reject flagged
                </button>
              </>
            )}
          </div>

          {filteredList.length === 0 ? (
            <div style={{ padding: 'var(--req-space-4)', color: 'var(--req-text-secondary)', fontSize: 'var(--req-fs-caption)' }}>
              {evidenceBackedReqs.length === 0
                ? 'No requirements from your files yet. Accept items in Step 2 or add a rule.'
                : 'No requirements match this filter.'}
            </div>
          ) : (
            groupedList.map(([gLabel, items]) => (
              <div key={gLabel} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)', padding: '2px 4px' }}>
                  {gLabel} ({items.length})
                </div>
                {items.map((r) => {
                  const isSelected = selectedReq?.requirementId === r.requirementId;
                  const isConfirmed = r.status === 'CONFIRMED' || r.status === 'APPROVED';
                  const isFlagged = conflictFlags.has(r.requirementId);
                  return (
                    <div
                      key={r.requirementId}
                      data-testid={`req-v2-req-row-${r.requirementId}`}
                      onClick={() => setSelectedId(r.requirementId)}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px',
                        padding: 'var(--req-space-2)',
                        borderRadius: 'var(--req-radius-input)',
                        backgroundColor: isSelected ? 'var(--req-accent-soft)' : 'var(--req-bg-subtle)',
                        cursor: 'pointer'
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.title}`}
                        checked={selectedIds.has(r.requirementId)}
                        disabled={isConfirmed || r.status === 'REJECTED'}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelect(r.requirementId)}
                        style={{ marginTop: '3px' }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 'var(--req-fs-body)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {r.title}
                        </div>
                        <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {formatRequirementPlainDescription(r)}
                        </div>
                        <div style={{ display: 'flex', gap: '4px', marginTop: '4px', flexWrap: 'wrap' }}>
                          <span
                            className="req-v2-chip"
                            style={{
                              backgroundColor: isConfirmed ? 'var(--req-success-bg)' : r.status === 'REJECTED' ? 'var(--req-danger-bg)' : 'var(--req-bg-card)',
                              color: isConfirmed ? 'var(--req-success-fg)' : r.status === 'REJECTED' ? 'var(--req-danger-fg)' : 'var(--req-text-secondary)'
                            }}
                          >
                            {statusLabel(r.status)}
                          </span>
                          {isFlagged && (
                            <span className="req-v2-chip" title={conflictFlags.get(r.requirementId)} style={{ backgroundColor: 'var(--req-warn-bg)', color: 'var(--req-warn-fg)' }}>
                              Flagged
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))
          )}

          {/* Collapsed Suggestions — not in your evidence */}
          {suggestionReqs.length > 0 && (
            <div style={{ borderTop: '1px solid var(--req-border)', paddingTop: 'var(--req-space-2)' }}>
              <button
                type="button"
                data-testid="req-v2-suggestions-toggle"
                onClick={() => setShowSuggestions((v) => !v)}
                style={{ background: 'none', border: 'none', padding: '4px 0', display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)', cursor: 'pointer' }}
              >
                <ChevronRight size={14} style={{ transform: showSuggestions ? 'rotate(90deg)' : 'none' }} />
                <span>Suggestions — not in your evidence ({suggestionReqs.length})</span>
              </button>
              {showSuggestions && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px' }}>
                  {suggestionReqs.map((s) => (
                    <div
                      key={s.requirementId}
                      onClick={() => setSelectedId(s.requirementId)}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '6px 8px', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-bg-subtle)', cursor: 'pointer' }}
                    >
                      <span style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-primary)' }}>{s.title}</span>
                      <button
                        type="button"
                        className="req-v2-btn-secondary"
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleAdoptSuggestion(s);
                        }}
                        style={{ padding: '2px 8px', fontSize: 'var(--req-fs-caption)' }}
                      >
                        Adopt
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Column: Self-scrolling Detail Panel */}
        <section className="req-v2-card" style={{ maxHeight: '560px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
          {selectedReq ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--req-space-3)', flexWrap: 'wrap' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)' }}>
                    {selectedReq.title}
                  </h2>
                  <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', marginTop: '4px' }}>
                    {formatRequirementSource(selectedReq, files, findings)} · {selectedReq.priority.replace(/_/g, ' ')}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 'var(--req-space-2)' }}>
                  {selectedReq.status !== 'CONFIRMED' && selectedReq.status !== 'APPROVED' && (
                    <button
                      type="button"
                      className="req-v2-btn-secondary"
                      disabled={busy || (selectedReq.acceptanceCriteria || []).length === 0}
                      title={(selectedReq.acceptanceCriteria || []).length === 0 ? 'Add at least 1 acceptance criterion first' : 'Confirm'}
                      onClick={() => void handleSingleAction(selectedReq.requirementId, 'CONFIRM')}
                    >
                      <CheckCircle2 size={14} /> Confirm
                    </button>
                  )}
                  {selectedReq.status !== 'REJECTED' && (
                    <button
                      type="button"
                      className="req-v2-btn-secondary"
                      disabled={busy}
                      style={{ color: 'var(--req-danger-fg)' }}
                      onClick={() => void handleSingleAction(selectedReq.requirementId, 'REJECT')}
                    >
                      Reject
                    </button>
                  )}
                </div>
              </div>

              <div style={{ fontSize: 'var(--req-fs-body)', color: 'var(--req-text-primary)' }}>
                {formatRequirementPlainDescription(selectedReq)}
              </div>

              <div>
                <div style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)', marginBottom: '6px' }}>
                  Acceptance criteria
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {(selectedReq.acceptanceCriteria || []).map((c, idx) => (
                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-bg-subtle)', fontSize: 'var(--req-fs-caption)' }}>
                      <span>{c}</span>
                      <button type="button" aria-label="Remove criterion" onClick={() => void handleRemoveCriterion(idx)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--req-text-secondary)' }}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
                    <input
                      type="text"
                      placeholder="Add acceptance criterion…"
                      value={newCriterion}
                      onChange={(e) => setNewCriterion(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddCriterion();
                        }
                      }}
                      style={{ flex: 1, padding: '6px 10px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-caption)' }}
                    />
                    <button type="button" className="req-v2-btn-secondary" disabled={busy || !newCriterion.trim()} onClick={() => void handleAddCriterion()} style={{ fontSize: 'var(--req-fs-caption)' }}>
                      Add
                    </button>
                  </div>
                </div>
              </div>

              {isCustomZTcode && ['VALIDATION', 'VALIDATION_RULE', 'BUSINESS_RULE', 'DETERMINATION', 'ACTION'].includes(selectedReq.category) && (
                <div data-testid="req-v2-inline-spec-editor" style={{ padding: '10px 12px', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-bg-subtle)', border: '1px solid var(--req-border)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)' }}>
                    {selectedReq.category === 'ACTION' ? 'Action Outcome (actionSpec)' : 'Structured Rule (ruleSpec)'}
                  </div>
                  {selectedReq.category === 'ACTION' ? (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <input
                        type="text"
                        placeholder="Target status (e.g. APPROVED)"
                        value={inlineToStatus}
                        onChange={(e) => setInlineToStatus(e.target.value)}
                        style={{ flex: 1, minWidth: '140px', padding: '6px 8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-caption)' }}
                      />
                      <button type="button" className="req-v2-btn-secondary" disabled={busy} onClick={() => void handleSaveInlineSpec()} style={{ fontSize: 'var(--req-fs-caption)' }}>
                        Save outcome
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <input
                        type="text"
                        placeholder="Field (e.g. VendorCode)"
                        value={inlineField}
                        onChange={(e) => setInlineField(e.target.value)}
                        style={{ flex: 1, minWidth: '120px', padding: '6px 8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-caption)' }}
                      />
                      <select
                        value={inlineOp}
                        onChange={(e) => setInlineOp(e.target.value)}
                        style={{ padding: '6px 8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-caption)' }}
                      >
                        <option value="MANDATORY">MANDATORY</option>
                        <option value="GT">GT (&gt;)</option>
                        <option value="GE">GE (&ge;)</option>
                        <option value="LT">LT (&lt;)</option>
                        <option value="LE">LE (&le;)</option>
                        <option value="NOT_FUTURE">NOT_FUTURE</option>
                        <option value="MAX_LENGTH">MAX_LENGTH</option>
                      </select>
                      {['GT', 'GE', 'LT', 'LE', 'MAX_LENGTH'].includes(inlineOp) && (
                        <input
                          type="text"
                          placeholder="Threshold"
                          value={inlineThreshold}
                          onChange={(e) => setInlineThreshold(e.target.value)}
                          style={{ width: '80px', padding: '6px 8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-caption)' }}
                        />
                      )}
                      <button type="button" className="req-v2-btn-secondary" disabled={busy} onClick={() => void handleSaveInlineSpec()} style={{ fontSize: 'var(--req-fs-caption)' }}>
                        Save rule
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div style={{ color: 'var(--req-text-secondary)', fontSize: 'var(--req-fs-body)' }}>
              Select a requirement from the list to view or edit its details.
            </div>
          )}
        </section>
      </div>

      {/* Add a Rule Side Drawer */}
      {ruleDrawerOpen && (
        <div className="req-v2-drawer-backdrop" role="dialog" aria-modal="true" aria-label="Add a business rule" onClick={() => setRuleDrawerOpen(false)}>
          <div className="req-v2-drawer" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)' }}>Add a rule</h2>
              <button type="button" className="req-v2-btn-secondary" onClick={() => setRuleDrawerOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <form onSubmit={handleCreateRule} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-3)' }}>
              <input
                type="text"
                placeholder="Rule title (e.g. Annual spend must be positive)"
                value={ruleTitle}
                onChange={(e) => setRuleTitle(e.target.value)}
                required
                style={{ padding: '8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-body)' }}
              />
              <input
                type="text"
                placeholder="Target field (e.g. AnnualSpend)"
                value={ruleField}
                onChange={(e) => setRuleField(e.target.value)}
                style={{ padding: '8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-body)' }}
              />
              <select
                value={ruleOperator}
                onChange={(e) => setRuleOperator(e.target.value)}
                style={{ padding: '8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-body)', backgroundColor: 'var(--req-bg-card)' }}
              >
                <option value="MANDATORY">Mandatory</option>
                <option value="POSITIVE">Greater than 0</option>
                <option value="MAX_VALUE">Maximum value</option>
                <option value="EQUALS">Equals</option>
              </select>
              {['MAX_VALUE', 'EQUALS'].includes(ruleOperator) && (
                <input
                  type="text"
                  placeholder="Value"
                  value={ruleValue}
                  onChange={(e) => setRuleValue(e.target.value)}
                  style={{ padding: '8px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-body)' }}
                />
              )}
              <button type="submit" className="req-v2-btn-primary" disabled={busy || !ruleTitle.trim()}>
                Save rule
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
