import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TransactionDiscoveryEngine } from '../src/engine/transactionDiscoveryEngine.js';
import { SapTransactionDiscoveryAdapter } from '../src/adapters/sapTransactionDiscoveryAdapter.js';
import { TransactionRegistryProvider, TRANSACTION_EXISTENCE_STATES } from '../src/services/transactionDiscoveryProviders.js';
import { OfficialFioriCatalogueAdapter } from '../src/adapters/officialFioriCatalogueAdapter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

describe('P0 Truthful Discovery & Catalogue Fixes (S1, S3, S8, A1)', () => {
  it('S1: offline discovery returns existence UNKNOWN (never NON_EXISTENT/NOT_FOUND) for unindexed standard codes', async () => {
    const engine = new TransactionDiscoveryEngine({ useLiveSap: false });
    for (const code of ['SM37', 'ME2L', 'KSB1', 'ABCD123']) {
      const res = await engine.discover({ tcode: code, useLiveSap: false });
      assert.equal(res.exists, null, `${code} must have exists: null offline`);
      assert.equal(res.existence, 'UNKNOWN', `${code} must have existence: UNKNOWN`);
      assert.equal(res.verificationStatus, 'UNKNOWN', `${code} must have verificationStatus: UNKNOWN`);
      assert.notEqual(res.classification, 'CUSTOM', `${code} must not be classified as CUSTOM`);
      assert.notEqual(res.classification, 'NON_EXISTENT', `${code} must not be classified as NON_EXISTENT offline`);
      assert.equal(res.programName, null, `${code} must not fabricate programName`);
      assert.equal(res.packageName, null, `${code} must not fabricate packageName`);
      assert.ok(Array.isArray(res.warnings) && res.warnings.length > 0, `${code} must include a warning`);
    }
  });

  it('S3: searchAdtTransaction returns sourceError (never explicitlyNotFound) on HTTP 500 without throwing', async () => {
    const fakeBtpAdapter = {
      executeRequest: async () => ({
        success: false,
        httpStatus: 500,
        errorMessage: 'Internal Server Error'
      })
    };
    const adapter = new SapTransactionDiscoveryAdapter({ btpAdapter: fakeBtpAdapter });
    const adtTx = await adapter.searchAdtTransaction('MMBE');

    assert.equal(adtTx.found, false);
    assert.equal(adtTx.sourceError, true);
    assert.notEqual(adtTx.explicitlyNotFound, true);

    const provider = new TransactionRegistryProvider();
    const existence = await provider.checkExistence('MMBE', {
      isLiveMode: true,
      adtProbe: { accessible: true, httpStatus: 200, status: 'ACCESSIBLE' },
      adtTx
    });
    assert.equal(existence.state, TRANSACTION_EXISTENCE_STATES.BACKEND_UNAVAILABLE);
    assert.equal(existence.exists, null);
    assert.equal(existence.sourceError, true);
  });

  it('A1: OfficialFioriCatalogueAdapter.searchApps matches SAP GUI entries by appId (MMBE, F-58, FF_3)', async () => {
    const adapter = new OfficialFioriCatalogueAdapter({
      cachePath: path.join(REPO_ROOT, 'backend', 'data', 'fiori_app_catalog_cache.json')
    });
    adapter.memoryCache.clear();
    adapter.memoryCache.set('MMBE', {
      appId: 'MMBE',
      appName: 'Display Stock Overview',
      appType: 'SAP GUI',
      uiTechnology: 'SAP GUI for HTML',
      leadingTransactionCodes: [],
      relatedTCodes: []
    });
    adapter.memoryCache.set('F-58', {
      appId: 'F-58',
      appName: 'Post Supplier Outgoing Payments - With Print',
      appType: 'SAP GUI',
      uiTechnology: 'SAP GUI for HTML',
      leadingTransactionCodes: [],
      relatedTCodes: []
    });
    adapter.memoryCache.set('FF_3', {
      appId: 'FF_3',
      appName: 'Analyze Outgoing Checks - By Bank Account',
      appType: 'SAP GUI',
      uiTechnology: 'SAP GUI for HTML',
      leadingTransactionCodes: [],
      relatedTCodes: []
    });
    adapter.queryLibrary = async () => ({ success: false, results: [] });
    adapter.persistDiskCache = () => {};

    for (const tc of ['MMBE', 'F-58', 'FF_3']) {
      const res = await adapter.searchApps({ tcode: tc });
      assert.ok(res.apps.some((a) => a.appId === tc), `searchApps({ tcode: '${tc}' }) must return ${tc}`);
    }
  });

  it('S8: transactionDiscoveryService does not inject hardcoded customSample or invent _SRV / C_*_CDS', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'backend', 'src', 'services', 'transactionDiscoveryService.js'),
      'utf8'
    );
    assert.equal(src.includes('const customSample ='), false);
    assert.equal(src.includes('`${kw}_SRV`'), false);
    assert.equal(src.includes('`C_${tx.tcode'), false);
  });
});
