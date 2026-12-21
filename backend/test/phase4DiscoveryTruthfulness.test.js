import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FioriMatchingEngine } from '../src/engine/fioriMatchingEngine.js';
import { normalizeAssessmentRecord } from '../src/services/assessmentStore.js';

describe('Phase 4: Flow A & Flow B Discovery Truthfulness', () => {
  it('A7: CANONICAL_SUCCESSORS no longer maps F3389 to MIGO', () => {
    const src = readFileSync(new URL('../src/engine/fioriMatchingEngine.js', import.meta.url), 'utf8');
    assert.ok(!/'F3389'\s*:\s*\['MIGO'\]/.test(src), 'F3389 must not map to MIGO');
  });

  it('A4: _buildNoMatchResult returns assessmentHandoff for standard t-codes (not null)', () => {
    const engine = new FioriMatchingEngine();
    const res = engine._buildNoMatchResult({
      tcode: 'ZZSTD_TEST',
      transaction: { classification: 'STANDARD', systemId: 'S21-200', client: '200' },
      targetRelease: 'S/4HANA 2023',
      isComplete: false,
      isBlocked: false,
      catalogueUnavailable: false,
      catalogueStatus: 'INCOMPLETE',
    });
    assert.ok(res.assessmentHandoff, 'Expected non-null assessmentHandoff for standard t-code');
    assert.equal(res.assessmentHandoff.requirement.tcode, 'ZZSTD_TEST');
  });

  it('S5: assessmentStore does not fabricate Z_<tcode> program or Z_CUSTOM package', () => {
    const rec = normalizeAssessmentRecord({ tcode: 'ZMM_NEW_TEST' });
    assert.notEqual(rec.programName, 'Z_ZMM_NEW_TEST');
    assert.notEqual(rec.packageName, 'Z_CUSTOM');
    assert.equal(rec.programName, 'Pending DDIC Read');
    assert.equal(rec.packageName, 'Pending DDIC Read');
  });
});
