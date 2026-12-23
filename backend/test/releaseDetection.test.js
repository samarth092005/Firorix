import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveSystemReleaseFromContext,
  SapArtifactCompatibilityEngine,
} from '../src/generation/validation/sapArtifactCompatibilityEngine.js';

test('Task 1.3: returns RELEASE_UNKNOWN when CVERS/release metadata is missing (never assumes S/4HANA 2023)', () => {
  const res = resolveSystemReleaseFromContext({}, {});
  assert.equal(res.status, 'RELEASE_UNKNOWN');
  assert.equal(res.targetRelease, 'RELEASE_UNKNOWN');

  const engine = new SapArtifactCompatibilityEngine();
  const report = engine.evaluateProjectCompatibility({
    projectId: 'PRJ_NO_CVERS',
    artifactRegistry: {
      artifacts: {
        A1: { artifactType: 'RAP_SERVICE_DEFINITION', objectName: 'ZUI_TEST', content: 'define service ZUI_TEST {}' },
      },
    },
  }, {});
  assert.equal(report.releaseStatus, 'RELEASE_UNKNOWN');
  assert.equal(report.targetRelease, 'RELEASE_UNKNOWN');
  assert.ok(
    (report.findings || []).some((f) => f.code === 'RELEASE_UNKNOWN'),
    'Expected RELEASE_UNKNOWN finding when CVERS is absent'
  );
});

test('Task 1.3: infers S/4HANA release dynamically from CVERS S4CORE (2020 vs 2023)', () => {
  const r2020 = resolveSystemReleaseFromContext({ cvers: { S4CORE: '105', SAP_BASIS: '755' } });
  assert.equal(r2020.status, 'RELEASE_DETECTED');
  assert.equal(r2020.targetRelease, 'SAP S/4HANA 2020');

  const r2023 = resolveSystemReleaseFromContext({ cvers: { S4CORE: '108', SAP_BASIS: '758' } });
  assert.equal(r2023.status, 'RELEASE_DETECTED');
  assert.equal(r2023.targetRelease, 'SAP S/4HANA 2023');
});
