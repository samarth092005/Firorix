import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProviderPermission, PROVIDER_LOCALITY } from '../src/generation/evidence/providers.js';
import {
  AiArchitectService,
  buildBlueprintCacheKey,
  hasExternalAiConsent
} from '../src/services/ai/aiArchitectService.js';

const mockExternalProvider = {
  id: 'gemini',
  locality: PROVIDER_LOCALITY.EXTERNAL,
  isAvailable: () => true
};

test('evaluateProviderPermission denies external AI by default when consent is missing or NOT_GRANTED (#28)', () => {
  const env = { FIORIX_EXTERNAL_AI_ENABLED: 'true' };

  const missing = evaluateProviderPermission(mockExternalProvider, null, env, 'VISION');
  assert.equal(missing.allowed, false);
  assert.equal(missing.reason, 'CUSTOMER_CONSENT_NOT_RECORDED');

  const notGranted = evaluateProviderPermission(mockExternalProvider, { status: 'NOT_GRANTED' }, env, 'VISION');
  assert.equal(notGranted.allowed, false);
  assert.equal(notGranted.reason, 'CUSTOMER_CONSENT_NOT_RECORDED');

  const revoked = evaluateProviderPermission(mockExternalProvider, { status: 'REVOKED' }, env, 'VISION');
  assert.equal(revoked.allowed, false);
  assert.equal(revoked.reason, 'CUSTOMER_CONSENT_REVOKED');

  const granted = evaluateProviderPermission(
    mockExternalProvider,
    { status: 'GRANTED', providers: ['gemini'], scopes: ['VISION'] },
    env,
    'VISION'
  );
  assert.equal(granted.allowed, true);
});

test('hasExternalAiConsent and synthesizeCustomTCodeBlueprint block calls without explicit consent (#29)', async () => {
  assert.equal(hasExternalAiConsent(null, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }), false);
  assert.equal(hasExternalAiConsent({ status: 'NOT_GRANTED' }, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }), false);
  assert.equal(hasExternalAiConsent({ status: 'GRANTED' }, { FIORIX_EXTERNAL_AI_ENABLED: 'false' }), false);
  assert.equal(
    hasExternalAiConsent(
      { status: 'GRANTED', expiresAt: '2020-01-01T00:00:00Z' },
      { FIORIX_EXTERNAL_AI_ENABLED: 'true' }
    ),
    false
  );
  assert.equal(hasExternalAiConsent({ status: 'GRANTED' }, { FIORIX_EXTERNAL_AI_ENABLED: 'true' }), true);

  const svc = new AiArchitectService();
  let calledFetch = false;
  svc._callGeminiJson = async () => {
    calledFetch = true;
    return null;
  };
  const res = await svc.synthesizeCustomTCodeBlueprint({
    tcode: 'ZMM_TEST',
    apiKey: 'fake-key-for-test',
    consent: null
  });
  assert.equal(res, null);
  assert.equal(calledFetch, false);
});

test('buildBlueprintCacheKey hashes the full screenshot buffer instead of first 128 chars (#9)', () => {
  const sharedPrefix = 'A'.repeat(200);
  const k1 = buildBlueprintCacheKey({ tcode: 'ZMM_ADJ', screenshotBase64: `${sharedPrefix}IMG_ONE` });
  const k2 = buildBlueprintCacheKey({ tcode: 'ZMM_ADJ', screenshotBase64: `${sharedPrefix}IMG_TWO` });
  assert.notEqual(k1, k2);
});
