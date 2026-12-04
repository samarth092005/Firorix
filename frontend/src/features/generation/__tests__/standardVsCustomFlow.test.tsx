import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { isCustomTransaction } from '../components/ApplicationLifecyclePanels';
import { StudioNavigation } from '../components/StudioNavigation';
import { WorkspaceShellView } from '../components/WorkspaceShellView';
import type { GenerationProject } from '../types';

const project = (tcode: string, extra: Record<string, unknown> = {}) =>
  ({ projectId: `GEN-${tcode}`, projectName: tcode, sourceTransactionCode: tcode, lifecycleStatus: 'DRAFT', ...extra } as unknown as GenerationProject);

describe('standard transactions keep the original Studio flow; custom Z/Y use the new flow', () => {
  it('classifies only Z*/Y* transactions as custom', () => {
    expect(isCustomTransaction(project('ZFI_VENDINV'))).toBe(true);
    expect(isCustomTransaction(project('yhr_leave'))).toBe(true);
    expect(isCustomTransaction(project('OV04'))).toBe(false);
    expect(isCustomTransaction(project('ME21N'))).toBe(false);
    expect(isCustomTransaction(project(''))).toBe(false);
  });

  it('does not show the Specification & Design sub-view for a standard transaction, even with a spec draft', () => {
    const html = renderToString(
      <StudioNavigation activeView="architecture" onSelectView={() => {}} hasActiveProject project={project('OV04', { applicationSpec: { versions: [{ status: 'DRAFT' }] } })} />
    );
    expect(html).not.toContain('Specification &amp; Design');
  });

  it('keeps Architecture & Gates clean without forcing the manual Specification & Design sub-tab', () => {
    const html = renderToString(<StudioNavigation activeView="architecture" onSelectView={() => {}} hasActiveProject project={project('ZFI_VENDINV')} />);
    expect(html).not.toContain('Specification &amp; Design');
  });

  it('renders while the project is still loading (project = null) without crashing', () => {
    for (const viewId of ['requirements', 'ui-generator', 'preview-validation', 'review-export'] as const) {
      expect(() => renderToString(<WorkspaceShellView viewId={viewId} project={null} onNavigateView={() => {}} />)).not.toThrow();
    }
  });
});
