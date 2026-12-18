import { describe, it, expect } from 'vitest';
// @ts-ignore - Vite raw import for static source assertions
import src from '../components/UnifiedDiscoveryWorkspace.tsx?raw';

describe('P0 Discovery UI Truthfulness (S5, S6)', () => {
  it('S5: does not fabricate SAPMF05A or FBAS defaults in UnifiedDiscoveryWorkspace', () => {
    expect(src).not.toContain('SAPMF05A');
    expect(src).not.toContain("package: 'FBAS'");
  });

  it('S6: matches existing assessments using systemId, client, and targetRelease alongside tcode', () => {
    expect(src).toContain('a.systemId === systemId');
    expect(src).toContain('a.client === client');
    expect(src).toContain('a.targetRelease === targetRelease');
  });
});
