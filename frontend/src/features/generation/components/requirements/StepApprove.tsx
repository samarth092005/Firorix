import React, { useMemo } from 'react';
import { CheckCircle2, FileText } from 'lucide-react';
import { GenerationProject, GenerationRequirement } from '../../types';
import { type EvidenceFinding } from '../../services/applicationService';
import { type EvidenceItem } from '../../services/evidenceService';
import { getRequirementCounts } from '../../services/requirementsJourney';
import { FLOORPLAN_OPTIONS, deriveUiFromEvidenceAndRequirements } from './StepUiDesign';

interface StepApproveProps {
  project: GenerationProject;
  requirements: GenerationRequirement[];
  files: EvidenceItem[];
  findings: EvidenceFinding[];
  isCustomZTcode: boolean;
  isApprovedAndCurrent: boolean;
  onEditRequirements: () => void;
}

export const StepApprove: React.FC<StepApproveProps> = ({
  project,
  requirements,
  files,
  findings,
  isCustomZTcode,
  isApprovedAndCurrent,
  onEditRequirements
}) => {
  const counts = useMemo(() => getRequirementCounts(requirements), [requirements]);
  const uiPrefs = (project.requirementsSpec?.uiPreferences || {}) as Record<string, any>;
  const floorplanMeta = FLOORPLAN_OPTIONS.find((f) => f.id === (uiPrefs.floorplan || 'LIST_REPORT_OBJECT_PAGE')) || FLOORPLAN_OPTIONS[0];
  const derived = useMemo(
    () => deriveUiFromEvidenceAndRequirements(requirements, findings, isCustomZTcode, project.dataModelSpec?.entities || []),
    [requirements, findings, isCustomZTcode, project.dataModelSpec]
  );
  const visibleColumns: string[] = Array.isArray(uiPrefs.visibleColumns) && uiPrefs.visibleColumns.length > 0
    ? uiPrefs.visibleColumns
    : derived.columns.slice(0, 6);

  const approvalMeta = (project.requirementsSpec as any)?.approval;

  const rulesCount = requirements.filter((r) => !r.isSuperseded && ['BUSINESS_RULE', 'VALIDATION', 'VALIDATION_RULE', 'DETERMINATION'].includes(r.category)).length;
  const fieldsCount = requirements.filter((r) => !r.isSuperseded && r.category === 'FIELD').length;
  const confirmedFieldsCount = requirements.filter((r) => !r.isSuperseded && r.category === 'FIELD' && (r.status === 'CONFIRMED' || r.status === 'APPROVED')).length;
  const actionsCount = requirements.filter((r) => !r.isSuperseded && r.category === 'ACTION').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
      {isCustomZTcode && confirmedFieldsCount === 0 && (
        <div
          className="req-v2-banner-warn"
          role="alert"
          data-testid="req-v2-zero-fields-warning"
        >
          <span>No Field requirements confirmed — confirm at least 1 Field requirement in Step 3 before approving.</span>
          <button
            type="button"
            className="req-v2-btn-secondary"
            onClick={onEditRequirements}
          >
            Go to Requirements
          </button>
        </div>
      )}
      {isApprovedAndCurrent && (
        <div
          data-testid="req-v2-approved-summary-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--req-space-3)',
            padding: 'var(--req-space-3) var(--req-space-4)',
            backgroundColor: 'var(--req-success-bg)',
            color: 'var(--req-success-fg)',
            borderRadius: 'var(--req-radius-input)',
            fontSize: 'var(--req-fs-body)',
            fontWeight: 'var(--req-fw-semibold)'
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <CheckCircle2 size={16} />
            <span>
              Approved{approvalMeta?.approvedByName ? ` by ${approvalMeta.approvedByName}` : ''}
              {approvalMeta?.approvedAt ? ` on ${new Date(approvalMeta.approvedAt).toLocaleDateString()}` : ''}
            </span>
          </span>
          <button
            type="button"
            className="req-v2-btn-secondary"
            data-testid="req-v2-edit-requirements-btn"
            onClick={onEditRequirements}
          >
            Edit requirements
          </button>
        </div>
      )}

      {/* Summary Grid */}
      <section className="req-v2-card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 'var(--req-space-4)' }}>
        <div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>Requirements</div>
          <div style={{ fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', marginTop: '4px' }}>
            {counts.confirmedOrApproved} of {counts.total} confirmed
          </div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', marginTop: '4px' }}>
            {fieldsCount} fields · {rulesCount} rules · {actionsCount} actions
          </div>
        </div>

        <div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>Screen design</div>
          <div style={{ fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', marginTop: '4px' }}>
            {floorplanMeta.label}
          </div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', marginTop: '4px' }}>
            {visibleColumns.length} visible column(s) · {derived.actions.length} action(s)
          </div>
        </div>

        <div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>Files used</div>
          <div style={{ fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <FileText size={16} color="#6B7280" />
            <span>{files.length} file(s)</span>
          </div>
          <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', marginTop: '4px' }}>
            {findings.filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED').length} accepted found items
          </div>
        </div>
      </section>

      {/* Mini Preview */}
      <section className="req-v2-card">
        <div style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)', marginBottom: 'var(--req-space-2)' }}>
          Screen summary: {uiPrefs.pageTitle || project.projectName} ({floorplanMeta.label})
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          {visibleColumns.map((col) => (
            <span key={col} className="req-v2-chip" style={{ backgroundColor: 'var(--req-bg-subtle)', color: 'var(--req-text-primary)' }}>
              {col}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
};
