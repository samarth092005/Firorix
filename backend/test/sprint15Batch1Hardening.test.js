import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { handleAssessmentRoutes } from '../src/routes/assessmentRoutes.js';
import { handleSystemRoutes } from '../src/routes/systemRoutes.js';
import { AssessmentStore } from '../src/services/assessmentStore.js';
import { USER_ROLES, ROLE_PERMISSIONS, AuthService } from '../src/services/authService.js';
import { normalizeUserRole } from '../src/middleware/authMiddleware.js';
import { sanitizeProtectedFields } from '../src/middleware/securityFieldSanitizer.js';
import { DeploymentOrchestrationService } from '../src/generation/deployment/deploymentOrchestrationService.js';
import { ExportManager } from '../src/generation/export/exportManager.js';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { XsuaaAuthenticationProvider } from '../src/infrastructure/security/xsuaaProvider.js';
import { HanaAdapter } from '../src/infrastructure/db/adapters/hanaAdapter.js';
import { createHanaPoolWrapper } from '../src/infrastructure/db/adapters/sqlDialectHelper.js';
import { DialectMigrationRunner } from '../src/infrastructure/db/migrator/dialectMigrationRunner.js';
import { DurableTokenRevocationStore } from '../src/infrastructure/security/durableTokenRevocationStore.js';
import { MemoryTokenRevocationStore } from '../src/infrastructure/security/tokenRevocationStore.js';

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, headers = {}) {
      this.statusCode = code;
      this.headers = headers;
    },
    end(chunk = '') {
      this.body += chunk;
    }
  };
  return res;
}

describe('Sprint 15 Batch 1 — Security, Tenant Isolation & DB Hardening', () => {
  it('S15-01: enforces RBAC on assessment mutations and system diagnostics, and preserves REQUESTER role', async () => {
    assert.equal(normalizeUserRole('REQUESTER'), USER_ROLES.REQUESTER);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s15-01-'));
    const store = new AssessmentStore({ useDatabase: false, storagePath: path.join(tmpDir, 'assessments.json') });
    const viewerUser = { id: 'USR-V1', role: USER_ROLES.VIEWER, tenantId: 'TENANT-A', scopes: ROLE_PERMISSIONS[USER_ROLES.VIEWER] };
    const authService = new AuthService();

    const makeReq = (method, pathname, bodyObj = {}) => {
      const payload = Buffer.from(JSON.stringify(bodyObj));
      const req = {
        method,
        url: pathname,
        headers: { 'content-type': 'application/json' },
        on(ev, cb) {
          if (ev === 'data') cb(payload);
          if (ev === 'end') cb();
          return this;
        },
        destroy() {}
      };
      return req;
    };

    const requirePermission = (user, res) => (perm) => {
      if (authService.hasPermission(user, perm)) return true;
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, statusCode: 'FORBIDDEN' }));
      return false;
    };

    const resPost = createMockRes();
    await handleAssessmentRoutes(
      makeReq('POST', '/api/v1/assessments', { tcode: 'ME21N' }),
      resPost,
      new URL('http://localhost/api/v1/assessments'),
      { assessmentStore: store, currentUser: viewerUser, requirePermission: requirePermission(viewerUser, resPost) }
    );
    assert.equal(resPost.statusCode, 403);

    const resSys = createMockRes();
    await handleSystemRoutes(
      makeReq('GET', '/api/v1/systems/S21/diagnostics/history'),
      resSys,
      new URL('http://localhost/api/v1/systems/S21/diagnostics/history'),
      { currentUser: viewerUser, requirePermission: requirePermission(viewerUser, resSys) }
    );
    assert.equal(resSys.statusCode, 403);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('S15-02: enforces Deployment SoD and rejects client-spoofed approverRole', async () => {
    const plan = { id: 'PLAN-1', projectId: 'PRJ-1', planHash: 'h1', artifactManifestHash: 'm1', createdBy: 'USR-MAKER' };
    const repo = {
      getDeploymentPlan: async () => plan,
      createApproval: async () => {},
      createDeploymentPlan: async () => {}
    };
    const svc = new DeploymentOrchestrationService({
      repository: repo,
      signatureService: { signPayload: async () => ({ signature: 'sig', signatureType: 'HMAC_SHA256', keyVersion: 'v1' }) },
      auditLogger: { logEvent: async () => {} }
    });

    await assert.rejects(
      () => svc.approveDeploymentPlan('PLAN-1', { approverRole: 'ADMIN' }, { id: 'USR-MAKER', role: 'LEAD_ARCHITECT', tenantId: 'T1' }),
      (err) => err.code === 'SEPARATION_OF_DUTIES_VIOLATION'
    );

    await assert.rejects(
      () => svc.approveDeploymentPlan('PLAN-1', { approverRole: 'CHIEF_ARCHITECT' }, { id: 'USR-OTHER', role: 'SAP_CONSULTANT', tenantId: 'T1' }),
      (err) => err.code === 'UNAUTHORIZED_APPROVER'
    );
  });

  it('S15-03: recursively strips nested protected/engine fields while preserving valid business payloads', () => {
    const clean = sanitizeProtectedFields({
      projectName: 'Vendor App',
      isEngineOperation: true,
      details: {
        note: 'Valid note',
        leadArchitectApproval: { approved: true }
      },
      requirementsSpec: {
        items: [{ title: 'Create Invoice', approvedBy: 'forged' }]
      }
    });

    assert.equal(clean.projectName, 'Vendor App');
    assert.equal('isEngineOperation' in clean, false);
    assert.equal(clean.details.note, 'Valid note');
    assert.equal('leadArchitectApproval' in clean.details, false);
    assert.equal(clean.requirementsSpec.items[0].title, 'Create Invoice');
    assert.equal('approvedBy' in clean.requirementsSpec.items[0], false);
  });

  it('S15-04: validates projectId traversal in ExportManager.getExportZip', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s15-04-'));
    const store = new GenerationProjectStore({ useDatabase: false, storageDir: tmpDir });
    const exporter = new ExportManager({ projectStore: store });
    await assert.rejects(
      () => exporter.getExportZip('../escape', 'test.zip', { id: 'USR-ADMIN', role: 'ADMIN' }),
      (err) => err.code === 'INVALID_PROJECT_ID'
    );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('S15-05: XSUAA scope suffix matching prevents .admin_viewer privilege escalation', () => {
    const xsuaa = new XsuaaAuthenticationProvider();
    const mapped = xsuaa.mapScopesToRole(['fiorify.admin_viewer']);
    assert.notEqual(mapped.role, USER_ROLES.ADMIN);
  });

  it('S15-06: HANA pool isolates concurrent tenant SESSION_CONTEXT and supports connection-level transactions', async () => {
    const events = [];
    let connSeq = 0;
    const fakePool = {
      getConnection(cb) {
        const id = ++connSeq;
        let autoCommit = true;
        const conn = {
          exec(sql, params, execCb) {
            events.push({ connId: id, sql, params, autoCommit });
            execCb(null, [{ connId: id }]);
          },
          setAutoCommit(val) {
            autoCommit = val;
            events.push({ connId: id, setAutoCommit: val });
          },
          commit(cCb) {
            events.push({ connId: id, commit: true });
            cCb(null);
          },
          rollback(rCb) {
            events.push({ connId: id, rollback: true });
            rCb(null);
          },
          disconnect(dCb) {
            events.push({ connId: id, disconnect: true });
            if (dCb) dCb(null);
          }
        };
        cb(null, conn);
      }
    };

    const adapter = new HanaAdapter({ pool: fakePool });
    const poolWrapper = createHanaPoolWrapper(adapter);

    await Promise.all([
      adapter.withTenantClient('TENANT-A', async (c) => {
        await new Promise((r) => setTimeout(r, 15));
        await c.query('SELECT $1 FROM DUMMY', ['A']);
      }),
      adapter.withTenantClient('TENANT-B', async (c) => {
        await c.query('SELECT $1 FROM DUMMY', ['B']);
      })
    ]);

    const tenantAConn = events.find((e) => e.params?.[0] === 'TENANT-A')?.connId;
    const tenantBConn = events.find((e) => e.params?.[0] === 'TENANT-B')?.connId;
    assert.ok(tenantAConn && tenantBConn && tenantAConn !== tenantBConn, 'Concurrent tenants must use separate pooled connections');

    const txClient = await poolWrapper.getClient();
    await txClient.query('BEGIN;');
    await txClient.query('SELECT $1 FROM DUMMY', ['TX']);
    await txClient.query('COMMIT;');
    await txClient.query('BEGIN;');
    await txClient.query('ROLLBACK;');
    txClient.release();

    assert.ok(events.some((e) => e.setAutoCommit === false));
    assert.ok(events.some((e) => e.commit === true));
    assert.ok(events.some((e) => e.rollback === true));
    assert.ok(events.some((e) => e.disconnect === true));
  });

  it('S15-06b: DialectMigrationRunner acquires and releases PostgreSQL advisory lock across concurrent calls', async () => {
    const queries = [];
    const mockAdapter = {
      getDialect: () => 'postgres',
      getClient: async () => ({
        query: async (sql) => {
          queries.push(sql);
          if (sql.includes('information_schema.tables')) return { rows: [{ '?column?': 1 }] };
          if (sql.includes('FROM schema_migrations')) return { rows: [] };
          return { rows: [] };
        },
        release: () => {}
      })
    };
    const emptyMigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-mig-lock-'));
    const runner = new DialectMigrationRunner({ adapter: mockAdapter, dialect: 'postgres', migrationsDir: emptyMigDir });
    await Promise.all([runner.migrateUp(), runner.migrateUp()]);
    fs.rmSync(emptyMigDir, { recursive: true, force: true });

    const locks = queries.filter((q) => q.includes('pg_advisory_lock(88421001)'));
    const unlocks = queries.filter((q) => q.includes('pg_advisory_unlock(88421001)'));
    assert.equal(locks.length, 2);
    assert.equal(unlocks.length, 2);
  });

  it('S15-05b: DurableTokenRevocationStore persists revocation across fresh instance (simulated restart)', async () => {
    const dbRows = new Map();
    const sharedAdapter = {
      getDialect: () => 'postgres',
      query: async (sql, params = []) => {
        if (sql.startsWith('INSERT INTO token_revocations')) {
          dbRows.set(params[0], { token_hash: params[0], expires_at: params[3] });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('FROM token_revocations')) {
          const hit = dbRows.get(params[0]);
          return { rows: hit ? [hit] : [], rowCount: hit ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
      }
    };

    const instanceA = new DurableTokenRevocationStore({ adapter: sharedAdapter, useDatabase: true, memoryStore: new MemoryTokenRevocationStore() });
    await instanceA.revoke('jwt-token-restart-test', { tenantId: 'T1', userId: 'U1' });

    const instanceB = new DurableTokenRevocationStore({ adapter: sharedAdapter, useDatabase: true, memoryStore: new MemoryTokenRevocationStore() });
    assert.equal(await instanceB.memoryStore.isRevoked('jwt-token-restart-test'), false); // Not in fresh L1 memory
    assert.equal(await instanceB.isRevoked('jwt-token-restart-test'), true); // Found in durable DB
  });
});
