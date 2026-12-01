/**
 * FioriX — Sprint 6C + 6D: CAP Remote Service, BTP Destination & OData Integration Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { DataModelService } from '../src/generation/datamodel/dataModelService.js';
import { CapBackendOrchestrator } from '../src/generation/cap/capBackendOrchestrator.js';

const require = createRequire(import.meta.url);
const backendNodeModules = path.resolve(path.dirname(require.resolve('@sap/cds/package.json')), '..', '..');

async function bootTempCap(artifacts) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s6cd-'));
  for (const art of artifacts) {
    if (!art.filePath || art.content === undefined) continue;
    const target = path.join(tmpDir, art.filePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, art.content, 'utf8');
  }
  const nmLink = path.join(tmpDir, 'node_modules');
  if (!fs.existsSync(nmLink)) {
    fs.symlinkSync(backendNodeModules, nmLink, 'junction');
  }
  const localReq = createRequire(path.join(tmpDir, 'package.json'));
  const { createCapApp } = localReq(path.join(tmpDir, 'server.js'));
  const { app } = await createCapApp({ rootDir: tmpDir });
  const server = app.listen(0);
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test('Sprint 6C + 6D — CAP Remote Service, BTP Destination & OData Integration', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s6cd-store-'));
  const store = new GenerationProjectStore(tmpDir);
  const dataModelService = new DataModelService({ projectStore: store });
  const orchestrator = new CapBackendOrchestrator({ projectStore: store });

  t.after(() => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  // Mock SAP Gateway OData V2 server with configurable response mode
  let mockMode = 'OK';
  let writeAttemptCount = 0;
  const mockSap = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writeAttemptCount++;
      res.writeHead(405);
      res.end();
      return;
    }
    if (mockMode === '401') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Unauthorized Basic secret123' } }));
      return;
    }
    if (mockMode === '403') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Forbidden: missing S_SERVICE' } }));
      return;
    }
    if (mockMode === '404') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Service not active' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      d: {
        results: [
          { SalesOrder: '0000001001', SalesOrderType: 'OR', SoldToParty: 'CUST-01', SalesOrganization: '1010', OrderDate: '2026-12-01', OverallSDProcessStatus: 'OPEN' }
        ]
      }
    }));
  });

  await new Promise((resolve) => mockSap.listen(0, '127.0.0.1', resolve));
  const sapPort = mockSap.address().port;
  t.after(() => new Promise((resolve) => mockSap.close(resolve)));

  await store.createProject({
    projectId: 'S6-VA05-REM',
    projectName: 'Remote VA05',
    sourceTransactionCode: 'VA05',
    targetArchitecture: 'CAP'
  });
  await store.updateProject('S6-VA05-REM', {
    requirementsSpec: {
      specVersion: 1,
      approval: { approved: true, specVersion: 1, approvedBy: 'architect', approvedAt: new Date().toISOString() },
      items: [
        { id: 'REQ-1', title: 'Read Sales Orders from S21', category: 'DATA_DISPLAY', priority: 'MUST_HAVE', status: 'APPROVED', evidenceClassification: 'VERIFIED' }
      ]
    }
  });
  const p = await store.getProject('S6-VA05-REM');
  p.transactionIntel = { isVerifiedSource: true, businessDomain: 'Sales', capabilities: { isReadOnly: true } };
  await store._atomicSaveProject(p);
  await dataModelService.deriveDomainModel('S6-VA05-REM');
  await dataModelService.generateCapCds('S6-VA05-REM');

  await t.test('1. Generates BTP Destination cds.requires (OData V2), mta.yaml, xs-app.json, and remoteConnector.js', async () => {
    const res = await orchestrator.generateCapBackend('S6-VA05-REM', {
      remoteService: {
        serviceName: 'API_SALES_ORDER_SRV',
        odataVersion: '2.0',
        destinationName: 'S21_FIORI',
        servicePath: '/sap/opu/odata/sap/API_SALES_ORDER_SRV',
        mockUrl: `http://127.0.0.1:${sapPort}/sap/opu/odata/sap/API_SALES_ORDER_SRV`,
        entityMap: { SalesOrder: 'A_SalesOrder' }
      }
    });

    assert.equal(res.success, true);
    const byPath = new Map(res.artifacts.map((a) => [a.filePath, a]));
    assert.ok(byPath.has('mta.yaml'));
    assert.ok(byPath.has('xs-app.json'));
    assert.ok(byPath.has('srv/lib/remoteConnector.js'));

    const pkg = JSON.parse(byPath.get('package.json').content);
    assert.equal(pkg.cds.requires.API_SALES_ORDER_SRV.kind, 'odata-v2');
    assert.equal(pkg.cds.requires.API_SALES_ORDER_SRV['[production]'].credentials.destination, 'S21_FIORI');
    assert.equal(pkg.cds.requires.API_SALES_ORDER_SRV['[production]'].credentials.url, undefined);

    const mta = byPath.get('mta.yaml').content;
    assert.ok(mta.includes('service: destination'));
    assert.ok(mta.includes('service: connectivity'));
    assert.ok(mta.includes('service: xsuaa'));
  });

  await t.test('2. Live CAP runtime delegates READ to mock SAP server, enforces read-only, and handles 401/403/404', async () => {
    const arts = (await orchestrator.getCapBackendArtifacts('S6-VA05-REM')).artifacts;
    const live = await bootTempCap(arts);
    try {
      // OK -> 200 with SAP data
      mockMode = 'OK';
      const okRes = await fetch(`${live.baseUrl}/odata/v4/sales-order/SalesOrder`);
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.value[0].SalesOrder, '0000001001');

      // Read-only guard -> 405 before reaching SAP
      const postRes = await fetch(`${live.baseUrl}/odata/v4/sales-order/SalesOrder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ SalesOrder: '999' })
      });
      assert.equal(postRes.status, 405);
      assert.equal(writeAttemptCount, 0, 'Read-only guard must prevent any write reaching SAP');

      // 401 -> sanitized auth failure
      mockMode = '401';
      const r401 = await fetch(`${live.baseUrl}/odata/v4/sales-order/SalesOrder`);
      assert.equal(r401.status, 401);
      const t401 = await r401.text();
      assert.ok(!t401.includes('secret123'));

      // 403 -> authorization blocked
      mockMode = '403';
      const r403 = await fetch(`${live.baseUrl}/odata/v4/sales-order/SalesOrder`);
      assert.equal(r403.status, 403);

      // 404 -> remote not found
      mockMode = '404';
      const r404 = await fetch(`${live.baseUrl}/odata/v4/sales-order/SalesOrder`);
      assert.equal(r404.status, 404);
    } finally {
      await live.close();
    }
  });
});
