import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { applicationClient, runtimeContentUrl, RUNTIME_ACTIVE } from '../services/applicationService';
import {
  ApplicationBuildPanel,
  ApplicationExportPanel,
  ApplicationRuntimePanel,
  DesignReviewPanel,
  FindingsReviewPanel,
  SpecificationReviewPanel,
  isSpecDrivenProject
} from '../components/ApplicationLifecyclePanels';

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}
const call = (fn: ReturnType<typeof vi.fn>, i = 0) => fn.mock.calls[i] as unknown as [string, RequestInit | undefined];

describe('application lifecycle client (Sprints 6–14)', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it('reviews findings through the governed evidence endpoint', async () => {
    const f = mockFetch(200, { success: true });
    await applicationClient.reviewFinding('GEN-1', 'EVD 1', 'FND-1', { decision: 'REJECT', reason: 'Table fragment' });
    const [url, init] = call(f);
    expect(url).toBe('/api/v1/generation/projects/GEN-1/evidence/EVD%201/findings/FND-1');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toEqual({ decision: 'REJECT', reason: 'Table fragment' });
  });

  it('approves the specification on behalf of the customer (no client-side approval)', async () => {
    const f = mockFetch(200, { success: true });
    await applicationClient.approveSpecification('GEN-1', 'Demo Customer AG', 'ok');
    const [url, init] = call(f);
    expect(url).toBe('/api/v1/generation/projects/GEN-1/application-spec/approve');
    expect(JSON.parse(String(init?.body))).toEqual({ approvedOnBehalfOf: 'Demo Customer AG', comment: 'ok' });
  });

  it('surfaces separation-of-duties refusals from the server', async () => {
    mockFetch(403, { success: false, statusCode: 'SEPARATION_OF_DUTIES_VIOLATION', errorMessage: 'The approver must differ from the author.' });
    await expect(applicationClient.approveSpecification('GEN-1', 'X')).rejects.toThrow(/approver must differ/);
  });

  it('builds the application and starts the runtime in the requested mode', async () => {
    const f = mockFetch(202, { success: true, runtime: { status: 'PREPARING' } });
    await applicationClient.buildApplication('GEN-1');
    await applicationClient.startRuntime('GEN-1', 'connected');
    expect(call(f, 0)[0]).toBe('/api/v1/generation/projects/GEN-1/application-build');
    expect(call(f, 1)[0]).toBe('/api/v1/generation/projects/GEN-1/application-runtime/start');
    expect(JSON.parse(String(call(f, 1)[1]?.body))).toEqual({ mode: 'connected' });
  });

  it('builds the same-origin runtime URL for the generated app', () => {
    expect(runtimeContentUrl('GEN-1', '/app/zfi-vendinv/index.html')).toBe('/api/v1/generation/projects/GEN-1/application-runtime/content/app/zfi-vendinv/index.html');
    expect(RUNTIME_ACTIVE).toContain('BUILDING_UI');
    expect(RUNTIME_ACTIVE).not.toContain('RUNNING');
  });

  it('compares releases and exports through the existing export endpoint', async () => {
    const f = mockFetch(200, { success: true, added: [], removed: [], modified: ['a'], unchangedCount: 3 });
    const cmp = await applicationClient.compareReleases('GEN-1', 'GEN-001-a', 'GEN-002-b');
    expect(cmp.modified).toEqual(['a']);
    expect(call(f)[0]).toBe('/api/v1/generation/projects/GEN-1/application-releases/compare?from=GEN-001-a&to=GEN-002-b');
    await applicationClient.exportApplication('GEN-1');
    expect(call(f, 1)[0]).toBe('/api/v1/generation/projects/GEN-1/export');
  });
});

describe('application lifecycle panels', () => {
  it('render their review sections with accessible headings', () => {
    for (const [El, text] of [
      [FindingsReviewPanel, 'Evidence findings review'],
      [SpecificationReviewPanel, 'Application specification'],
      [DesignReviewPanel, 'Application design'],
      [ApplicationBuildPanel, 'Generate the application'],
      [ApplicationRuntimePanel, 'Run the generated application'],
      [ApplicationExportPanel, 'Download the application']
    ] as const) {
      const html = renderToString(<El projectId="GEN-1" />);
      expect(html).toContain(text);
      expect(html).toMatch(/aria-labelledby="[a-z-]+title"/);
    }
  });

  it('identifies spec-driven projects', () => {
    expect(isSpecDrivenProject({ applicationSpec: { versions: [{}] } })).toBe(true);
    expect(isSpecDrivenProject({ applicationSpec: { current: { status: 'DRAFT' }, versions: [] } })).toBe(true);
    expect(isSpecDrivenProject({ requirementsSpec: {} })).toBe(false);
    expect(isSpecDrivenProject(null)).toBe(false);
  });
});
