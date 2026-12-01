import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EVIDENCE_REVIEW_TRANSITIONS,
  REASON_REQUIRED,
  evidenceClient
} from '../services/evidenceService';

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

describe('evidence client (Sprint 5)', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('uploads the raw file with encoded name, category and description headers', async () => {
    const fetchMock = mockFetch(201, { success: true, evidence: { evidenceId: 'EVD-1', originalFilename: 'Screen 1.png' } });
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'Screen 1 ä.png', { type: 'image/png' });
    const item = await evidenceClient.upload('GEN-1', file, 'SCREENSHOT', 'Vendor screen');
    expect(item.evidenceId).toBe('EVD-1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/generation/projects/GEN-1/evidence');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Evidence-Filename']).toBe(encodeURIComponent('Screen 1 ä.png'));
    expect(headers['X-Evidence-Category']).toBe('SCREENSHOT');
    expect(headers['X-Evidence-Description']).toBe('Vendor%20screen');
    expect(init.body).toBe(file);
  });

  it('surfaces the server explanation when an upload is rejected', async () => {
    mockFetch(415, { success: false, statusCode: 'UNSUPPORTED_MEDIA_TYPE', errorMessage: 'The file content is PNG, but the file name ends in ".pdf".' });
    const file = new File([new Uint8Array([1])], 'renamed.pdf');
    await expect(evidenceClient.upload('GEN-1', file)).rejects.toThrow(/content is PNG/);
  });

  it('sends review changes as JSON PATCH', async () => {
    const fetchMock = mockFetch(200, { success: true, evidence: { evidenceId: 'EVD-1', reviewStatus: 'REJECTED' } });
    await evidenceClient.update('GEN 1', 'EVD-1', { reviewStatus: 'REJECTED', reason: 'Wrong screen' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/generation/projects/GEN%201/evidence/EVD-1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ reviewStatus: 'REJECTED', reason: 'Wrong screen' });
  });

  it('mirrors the backend review lifecycle', () => {
    expect(EVIDENCE_REVIEW_TRANSITIONS.WITHDRAWN).toEqual([]);
    expect(EVIDENCE_REVIEW_TRANSITIONS.ACCEPTED).not.toContain('REJECTED');
    expect(REASON_REQUIRED).toEqual(['NEEDS_CLARIFICATION', 'REJECTED', 'WITHDRAWN']);
  });
});
