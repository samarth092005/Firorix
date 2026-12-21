import React, { useMemo, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import {
  FioriFloorplanType,
  GenerationProject,
  GenerationRequirement,
  RequirementsUiPreferences
} from '../../types';
import { defaultFrontendGenerationProjectService } from '../../services/generationProjectService';
import { type EvidenceFinding } from '../../services/applicationService';

export const FLOORPLAN_OPTIONS: Array<{
  id: FioriFloorplanType;
  label: string;
  description: string;
  recommended?: boolean;
}> = [
  {
    id: 'LIST_REPORT_OBJECT_PAGE',
    label: 'List Report & Object Page',
    description: 'Filterable table with a detail page for editing records and child sections.',
    recommended: true
  },
  {
    id: 'WORKLIST',
    label: 'Approval Worklist',
    description: 'Action-focused queue for reviewing and approving pending items.'
  },
  {
    id: 'FORM_ENTRY_OBJECT_PAGE',
    label: 'Form Entry Page',
    description: 'Opens directly in create mode for fast single-record entry.'
  },
  {
    id: 'ANALYTICAL_LIST_PAGE',
    label: 'KPI / Analytical Report',
    description: 'Visual charts and KPIs paired with a drill-down table.'
  },
  {
    id: 'OVERVIEW_PAGE',
    label: 'Overview Cockpit',
    description: 'Card-based summary dashboard linking to key views.'
  },
  {
    id: 'FREESTYLE_WIZARD',
    label: 'Guided Wizard',
    description: 'Step-by-step form flow for structured multi-step entry.'
  }
];

export function deriveUiFromEvidenceAndRequirements(
  requirements: GenerationRequirement[],
  findings: EvidenceFinding[],
  isCustomZTcode: boolean,
  fallbackEntities: Array<{ name?: string; fields?: Array<{ name: string; label?: string }> }> = []
): { columns: string[]; actions: string[]; sections: string[] } {
  const colSet = new Set<string>();
  const actSet = new Set<string>();
  const secSet = new Set<string>();

  const activeConfirmed = requirements.filter(
    (r) => !r.isSuperseded && (r.status === 'CONFIRMED' || r.status === 'APPROVED')
  );
  const usableFindings = findings.filter((f) => f.reviewStatus !== 'REJECTED');

  for (const r of activeConfirmed) {
    const fSpec = (r as any).fieldSpec;
    if (fSpec && (fSpec.label || fSpec.name)) {
      colSet.add(String(fSpec.label || fSpec.name));
      if (fSpec.entity) secSet.add(String(fSpec.entity));
    }
    const aSpec = (r as any).actionSpec;
    if (r.category === 'ACTION' || aSpec) {
      const lbl = aSpec?.label || r.title.replace(/^Action:\s*/i, '').replace(/\s+on\s+.*$/i, '').trim();
      if (lbl) actSet.add(lbl);
    }
  }

  for (const f of usableFindings) {
    const v = (f.correctedValue || f.value || {}) as Record<string, any>;
    if (f.type === 'FIELD_DEFINITION') {
      const lbl = v.label || v.name;
      if (lbl) colSet.add(String(lbl));
      if (v.entity) secSet.add(String(v.entity));
    } else if (f.type === 'TABLE_COLUMNS' && Array.isArray(v.columns)) {
      for (const c of v.columns) if (c) colSet.add(String(c));
      if (v.screen) secSet.add(String(v.screen));
    } else if (f.type === 'ACTION_CANDIDATE' || f.type === 'BUTTON') {
      const lbl = v.label || v.actionName || v.name;
      if (lbl) actSet.add(String(lbl));
    } else if (['SCREEN', 'UI_SECTION', 'TAB'].includes(f.type) && v.name) {
      secSet.add(String(v.name));
    }
  }

  if (colSet.size === 0) {
    for (const ent of fallbackEntities) {
      if (ent.name) secSet.add(ent.name);
      for (const fld of ent.fields || []) {
        colSet.add(fld.label || fld.name);
      }
    }
  }

  return {
    columns: Array.from(colSet),
    actions: Array.from(actSet),
    sections: Array.from(secSet)
  };
}

interface StepUiDesignProps {
  project: GenerationProject;
  requirements: GenerationRequirement[];
  findings: EvidenceFinding[];
  isCustomZTcode: boolean;
  onProjectUpdated: (updated: GenerationProject) => void;
}

export const StepUiDesign: React.FC<StepUiDesignProps> = ({
  project,
  requirements,
  findings,
  isCustomZTcode,
  onProjectUpdated
}) => {
  const uiPrefs = project.requirementsSpec?.uiPreferences || {};
  const derived = useMemo(
    () =>
      deriveUiFromEvidenceAndRequirements(
        requirements,
        findings,
        isCustomZTcode,
        project.dataModelSpec?.entities || []
      ),
    [requirements, findings, isCustomZTcode, project.dataModelSpec]
  );

  const [floorplan, setFloorplan] = useState<FioriFloorplanType>(
    uiPrefs.floorplan || 'LIST_REPORT_OBJECT_PAGE'
  );
  const [pageTitle, setPageTitle] = useState<string>(
    (uiPrefs as any).pageTitle || project.projectName || 'Application'
  );
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => {
    const saved = (uiPrefs as any).visibleColumns as string[] | undefined;
    if (Array.isArray(saved) && saved.length > 0) return saved;
    const businessCols = derived.columns.filter((c) => !/(uuid|guid|^doctype$)/i.test(c));
    return (businessCols.length > 0 ? businessCols : derived.columns).slice(0, 6);
  });
  const [customColumnInput, setCustomColumnInput] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const persistPrefs = async (patch: Partial<RequirementsUiPreferences> & Record<string, any>) => {
    setSaving(true);
    setError(null);
    try {
      const nextPrefs: RequirementsUiPreferences & Record<string, any> = {
        ...(project.requirementsSpec?.uiPreferences || {}),
        floorplan,
        pageTitle,
        visibleColumns,
        ...patch
      };
      const updated = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
        requirementsSpec: {
          ...project.requirementsSpec,
          uiPreferences: nextPrefs
        }
      });
      onProjectUpdated(updated);
    } catch (e: any) {
      setError(e?.message || 'Could not save screen design.');
    } finally {
      setSaving(false);
    }
  };

  const toggleColumn = (col: string) => {
    const next = visibleColumns.includes(col)
      ? visibleColumns.filter((c) => c !== col)
      : [...visibleColumns, col];
    setVisibleColumns(next);
    void persistPrefs({ visibleColumns: next });
  };

  const handleAddCustomColumn = () => {
    const col = customColumnInput.trim();
    if (!col) return;
    if (!visibleColumns.includes(col)) {
      const next = [...visibleColumns, col];
      setVisibleColumns(next);
      void persistPrefs({ visibleColumns: next });
    }
    setCustomColumnInput('');
  };

  const allColumnOptions = Array.from(new Set([...derived.columns, ...visibleColumns]));

  const selectedFloorplanMeta = FLOORPLAN_OPTIONS.find((f) => f.id === floorplan) || FLOORPLAN_OPTIONS[0];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
      {error && (
        <div role="alert" style={{ padding: 'var(--req-space-2) var(--req-space-3)', borderRadius: 'var(--req-radius-input)', backgroundColor: 'var(--req-danger-bg)', color: 'var(--req-danger-fg)', fontSize: 'var(--req-fs-caption)' }}>
          {error}
        </div>
      )}

      {/* Floorplan Picker */}
      <section className="req-v2-card">
        <h2 style={{ margin: '0 0 var(--req-space-3)', fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)' }}>
          Screen layout
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 'var(--req-space-3)' }}>
          {FLOORPLAN_OPTIONS.map((opt) => {
            const active = floorplan === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`req-v2-floorplan-${opt.id}`}
                onClick={() => {
                  setFloorplan(opt.id);
                  void persistPrefs({ floorplan: opt.id });
                }}
                style={{
                  textAlign: 'left',
                  padding: 'var(--req-space-3)',
                  borderRadius: 'var(--req-radius-card)',
                  border: active ? '2px solid var(--req-accent)' : '1px solid var(--req-border)',
                  backgroundColor: active ? 'var(--req-accent-soft)' : 'var(--req-bg-card)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: 'var(--req-fs-body)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)' }}>
                    {opt.label}
                  </span>
                  {opt.recommended && (
                    <span className="req-v2-chip" style={{ backgroundColor: 'var(--req-success-bg)', color: 'var(--req-success-fg)' }}>
                      Recommended
                    </span>
                  )}
                </div>
                <span style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
                  {opt.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Columns, Actions & Live Preview */}
      <section className="req-v2-card" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--req-space-4)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--req-space-3)' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 260px' }}>
            <span style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)' }}>
              App page title
            </span>
            <input
              type="text"
              value={pageTitle}
              onChange={(e) => setPageTitle(e.target.value)}
              onBlur={() => void persistPrefs({ pageTitle })}
              style={{ padding: '8px 10px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-body)' }}
            />
          </label>
          <span style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
            {saving ? 'Saving…' : `${selectedFloorplanMeta.label} · ${visibleColumns.length} column(s)`}
          </span>
        </div>

        {/* Columns from accepted files / confirmed requirements + custom columns */}
        <div>
          <div style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)', marginBottom: '6px' }}>
            Visible columns (from your requirements, screenshots &amp; custom fields)
          </div>
          {allColumnOptions.length === 0 ? (
            <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)', marginBottom: '8px' }}>
              No fields found yet. Add a custom column below or upload screenshots in Step 1.
            </div>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
              {allColumnOptions.map((col) => {
                const active = visibleColumns.includes(col);
                return (
                  <button
                    key={col}
                    type="button"
                    data-testid={`req-v2-col-${col}`}
                    onClick={() => toggleColumn(col)}
                    className="req-v2-chip"
                    style={{
                      border: active ? '1px solid var(--req-accent)' : '1px solid var(--req-border)',
                      backgroundColor: active ? 'var(--req-accent-soft)' : 'var(--req-bg-card)',
                      color: active ? 'var(--req-accent)' : 'var(--req-text-secondary)',
                      cursor: 'pointer',
                      gap: '4px'
                    }}
                  >
                    {active && <Check size={12} />}
                    <span>{col}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', maxWidth: '380px' }}>
            <input
              type="text"
              value={customColumnInput}
              onChange={(e) => setCustomColumnInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCustomColumn();
                }
              }}
              placeholder="Add custom column (e.g. Employee ID)"
              style={{ flex: 1, padding: '6px 10px', borderRadius: 'var(--req-radius-input)', border: '1px solid var(--req-border)', fontSize: 'var(--req-fs-caption)' }}
            />
            <button
              type="button"
              onClick={handleAddCustomColumn}
              disabled={!customColumnInput.trim()}
              className="req-v2-chip"
              style={{ border: '1px solid var(--req-border)', backgroundColor: 'var(--req-bg-card)', cursor: 'pointer' }}
            >
              + Add Column
            </button>
          </div>
        </div>

        {/* Live Preview */}
        <div
          data-testid="req-v2-ui-preview"
          style={{
            padding: 'var(--req-space-4)',
            backgroundColor: 'var(--req-bg-subtle)',
            borderRadius: 'var(--req-radius-input)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--req-space-3)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <div style={{ fontSize: 'var(--req-fs-section)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)' }}>
                {pageTitle}
              </div>
              <div style={{ fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
                {selectedFloorplanMeta.label}
                {derived.sections.length > 0 ? ` · Sections: ${derived.sections.join(', ')}` : ''}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {derived.actions.map((act) => (
                <span key={act} className="req-v2-chip" style={{ backgroundColor: 'var(--req-accent-soft)', color: 'var(--req-accent)' }}>
                  {act}
                </span>
              ))}
            </div>
          </div>

          <div style={{ overflowX: 'auto', backgroundColor: 'var(--req-bg-card)', borderRadius: 'var(--req-radius-input)', padding: 'var(--req-space-2)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--req-fs-caption)' }}>
              <thead>
                <tr>
                  {(visibleColumns.length > 0 ? visibleColumns : ['Select at least 1 column']).map((c) => (
                    <th key={c} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--req-border)', color: 'var(--req-text-secondary)' }}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {(visibleColumns.length > 0 ? visibleColumns : ['—']).map((c) => (
                    <td key={c} style={{ padding: '6px 8px', color: 'var(--req-text-disabled)' }}>
                      Sample {c}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          {/* Object Page Preview */}
          <div style={{ backgroundColor: 'var(--req-bg-card)', borderRadius: 'var(--req-radius-input)', padding: 'var(--req-space-3)', border: '1px solid var(--req-border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
              <span style={{ fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-primary)' }}>
                Object Page Preview
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {(derived.actions.length > 0 ? derived.actions : ['Edit', 'Save']).map((act) => (
                  <span key={`op-${act}`} style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '4px', backgroundColor: 'var(--req-accent-soft)', color: 'var(--req-accent)', fontWeight: 600 }}>
                    {act}
                  </span>
                ))}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '8px' }}>
              {(derived.sections.length > 0 ? derived.sections : ['General Information', 'Line Items / Details']).map((sec) => (
                <div key={sec} style={{ padding: '8px 10px', borderRadius: '4px', backgroundColor: 'var(--req-bg-subtle)', border: '1px dashed var(--req-border)', fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
                  <strong>{sec}</strong>
                  <div style={{ marginTop: '4px', fontSize: '11px' }}>
                    {visibleColumns.slice(0, 3).join(' · ') || 'Header & form fields'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* AppBlueprint v2 Quick Settings: Currency & Summary */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            padding: '10px 14px',
            backgroundColor: 'var(--req-bg-subtle)',
            border: '1px solid var(--req-border)',
            borderRadius: 'var(--req-radius-input)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-primary)' }}>
            <strong>AppBlueprint v2</strong>
            <span style={{ color: 'var(--req-text-secondary)' }}>
              · Floorplan: {selectedFloorplanMeta.label} · SAPUI5 1.120.0 · OData V4
            </span>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
            <span>Default Currency:</span>
            <select
              value={uiPrefs.defaultCurrency || 'INR'}
              onChange={(e) => persistPrefs({ defaultCurrency: e.target.value as 'INR' | 'USD' | 'EUR' })}
              style={{
                padding: '4px 8px',
                borderRadius: '4px',
                border: '1px solid var(--req-border)',
                backgroundColor: 'var(--req-bg-card)',
                color: 'var(--req-text-primary)',
                fontSize: 'var(--req-fs-caption)',
                fontWeight: 600
              }}
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
            </select>
          </label>
        </div>

        {/* Advanced layout options (collapsed) */}
        <div>
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            style={{ background: 'none', border: 'none', padding: 0, display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: 'var(--req-fs-caption)', fontWeight: 'var(--req-fw-semibold)', color: 'var(--req-text-secondary)', cursor: 'pointer' }}
          >
            <ChevronRight size={14} style={{ transform: advancedOpen ? 'rotate(90deg)' : 'none' }} />
            <span>Advanced layout options</span>
          </button>
          {advancedOpen && (
            <div style={{ marginTop: 'var(--req-space-2)', padding: 'var(--req-space-3)', backgroundColor: 'var(--req-bg-subtle)', borderRadius: 'var(--req-radius-input)', fontSize: 'var(--req-fs-caption)', color: 'var(--req-text-secondary)' }}>
              Sections detected from your files: {derived.sections.length > 0 ? derived.sections.join(', ') : 'Main header & details'}.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
