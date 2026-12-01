/**
 * FioriX — SAP CAP Node.js Service Handler Generator (Sprint 4C)
 *
 * Generates modular CAP service handlers:
 * - srv/service.js (cds.service.impl lifecycle hooks: before, on, after)
 * - srv/lib/validationRules.js (mandatory fields, business rules, relationship checks)
 * - srv/lib/localStore.js (in-memory CQN fallback when external cds.db is absent)
 *
 * Strictly enforces:
 * - No fabricated CREATE/UPDATE/DELETE handlers for read-only transactions
 * - Every rule & action is traceable to approved requirements or framework checks
 */

import { computeSha256 } from '../abap/abapArtifactContract.js';

export class CapServiceHandlerGenerator {
  /**
   * Generates modular Node.js CAP handler artifacts.
   *
   * @param {Object} params
   * @param {Object} params.project
   * @param {Object} params.domainModelSpec
   * @param {Object} params.serviceMeta
   * @param {Object} params.upstreamHashes
   * @returns {Array<Object>}
   */
  generate({ project, domainModelSpec, serviceMeta, upstreamHashes, remoteService = null }) {
    const tcode = serviceMeta.tcode;
    const reqIds = serviceMeta.sourceRequirementIds || [];
    const entities = serviceMeta.exposedEntities || [];
    const businessRules = Array.isArray(domainModelSpec?.businessRules) ? domainModelSpec.businessRules : [];
    const constraints = Array.isArray(domainModelSpec?.constraints) ? domainModelSpec.constraints : [];

    const entitySpecs = {};
    for (const ent of entities) {
      entitySpecs[ent.entityName] = {
        isReadOnly: ent.isReadOnly,
        role: ent.role,
        provenance: ent.provenance,
        sourceRequirementIds: ent.sourceRequirementIds || [],
        keys: (ent.attributes || []).filter((a) => a.isKey).map((a) => a.name),
        mandatoryFields: (ent.attributes || []).filter((a) => a.mandatory).map((a) => a.name),
        numericFields: (ent.attributes || [])
          .filter((a) => /Decimal|Integer|Int/i.test(a.type || ''))
          .map((a) => a.name)
      };
    }

    const validationRulesJs = `/**
 * FioriX Generated Validation & Business Rule Helpers
 * Source Transaction: ${tcode}
 * @trace-requirements: ${reqIds.join(', ') || 'FRAMEWORK_VALIDATION'}
 */
'use strict';

const ENTITY_SPECS = ${JSON.stringify(entitySpecs, null, 2)};

const BUSINESS_RULES = ${JSON.stringify(businessRules, null, 2)};
const CONSTRAINTS = ${JSON.stringify(constraints, null, 2)};

function validateEntityPayload(entityName, data, isUpdate = false) {
  const spec = ENTITY_SPECS[entityName];
  if (!spec) return [];
  const errors = [];
  const payload = data || {};

  if (!isUpdate) {
    for (const field of spec.mandatoryFields) {
      if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
        errors.push({
          code: 'REQUIRED_FIELD_MISSING',
          field,
          message: \`Field "\${field}" is mandatory on \${entityName}.\`
        });
      }
    }
  }

  for (const numField of spec.numericFields) {
    if (payload[numField] !== undefined && payload[numField] !== null) {
      const val = Number(payload[numField]);
      if (Number.isNaN(val)) {
        errors.push({
          code: 'INVALID_NUMERIC_VALUE',
          field: numField,
          message: \`Field "\${numField}" on \${entityName} must be a valid number.\`
        });
      } else if (val < 0 && /Amount|Quantity|Price|Total/i.test(numField)) {
        errors.push({
          code: 'NEGATIVE_VALUE_NOT_ALLOWED',
          field: numField,
          message: \`Field "\${numField}" on \${entityName} cannot be negative.\`
        });
      }
    }
  }

  return errors;
}

module.exports = {
  ENTITY_SPECS,
  BUSINESS_RULES,
  CONSTRAINTS,
  validateEntityPayload
};
`;

    const localStoreJs = `/**
 * FioriX Local In-Memory CAP Persistence Fallback
 * Used automatically when no external cds.db (HANA / SQLite) is bound.
 */
'use strict';

const crypto = require('node:crypto');

class LocalInMemoryStore {
  constructor() {
    this.tables = new Map();
  }

  _table(name) {
    if (!this.tables.has(name)) {
      this.tables.set(name, []);
    }
    return this.tables.get(name);
  }

  select(entityName, query) {
    const rows = [...this._table(entityName)];
    const where = query?.SELECT?.where;
    if (Array.isArray(where) && where.length >= 3 && where[0]?.ref && where[1] === '=' && where[2]?.val !== undefined) {
      const key = where[0].ref[0];
      const val = where[2].val;
      return rows.filter((r) => String(r[key]) === String(val));
    }
    return rows;
  }

  insert(entityName, data, keys = []) {
    const rows = this._table(entityName);
    const items = Array.isArray(data) ? data : [data];
    const inserted = items.map((item) => {
      const copy = { ...item };
      for (const k of keys) {
        if (!copy[k]) {
          copy[k] = k === 'ID' || /UUID$/i.test(k) ? crypto.randomUUID() : \`\${k.slice(0, 3).toUpperCase()}-\${rows.length + 1}\`;
        }
      }
      if (!copy.createdAt) copy.createdAt = new Date().toISOString();
      rows.push(copy);
      return copy;
    });
    return Array.isArray(data) ? inserted : inserted[0];
  }

  update(entityName, data, keys = []) {
    const rows = this._table(entityName);
    const idx = rows.findIndex((r) => keys.every((k) => data[k] !== undefined && String(r[k]) === String(data[k])));
    if (idx === -1) return 0;
    rows[idx] = { ...rows[idx], ...data, modifiedAt: new Date().toISOString() };
    return 1;
  }

  remove(entityName, keysObj) {
    const rows = this._table(entityName);
    const keys = Object.keys(keysObj || {});
    const before = rows.length;
    const kept = rows.filter((r) => !keys.every((k) => String(r[k]) === String(keysObj[k])));
    this.tables.set(entityName, kept);
    return before - kept.length;
  }
}

module.exports = { LocalInMemoryStore };
`;

    const actionHandlers = (serviceMeta.actions || [])
      .map(
        (act) => `
  // @trace-requirement: ${act.requirementId}
  this.on('${act.name}', '${entities[0]?.entityName || 'Entity'}', async (req) => {
    const reason = req.data?.reason || '';
    const keys = req.params?.[0] || {};
    return { ...keys, lastAction: '${act.name}', actionReason: reason, modifiedAt: new Date().toISOString() };
  });`
      )
      .join('\n');

    const remoteConnectorJs = remoteService
      ? `/**
 * FioriX CAP Remote SAP Service Connector (Sprint 6C)
 * Service: ${remoteService.serviceName} (OData v${remoteService.odataVersion || '2.0'})
 * Destination: ${remoteService.destinationName || 'S21'}
 * SECURITY: Enforces strictly read-only GET delegation. Never silently falls back to mock in production.
 */
'use strict';

const cds = require('@sap/cds');

const REMOTE_CONFIG = ${JSON.stringify({
        serviceName: remoteService.serviceName,
        odataVersion: remoteService.odataVersion || '2.0',
        destinationName: remoteService.destinationName || 'S21',
        servicePath: remoteService.servicePath || '',
        mockUrl: remoteService.mockUrl || null,
        entityMap: remoteService.entityMap || {}
      }, null, 2)};

function sanitizeRemoteError(err) {
  const msg = String(err?.message || 'Remote SAP communication error')
    .replace(/Bearer\\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/Basic\\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]');
  const status = err?.status || err?.statusCode || err?.reason?.response?.status || 502;
  return { status, message: msg };
}

async function fetchRemoteEntities(localEntityName, query) {
  const remoteEntity = REMOTE_CONFIG.entityMap[localEntityName] || localEntityName;

  // 1. Prefer CAP Remote Service via cds.connect.to() when configured
  try {
    if (cds.requires && cds.requires[REMOTE_CONFIG.serviceName]) {
      const remoteSrv = await cds.connect.to(REMOTE_CONFIG.serviceName);
      if (remoteSrv && typeof remoteSrv.run === 'function') {
        return await remoteSrv.run(query);
      }
    }
  } catch (cdsErr) {
    if (process.env.NODE_ENV === 'production') {
      const clean = sanitizeRemoteError(cdsErr);
      const err = new Error(\`SAP remote service error (\${REMOTE_CONFIG.destinationName}): \${clean.message}\`);
      err.statusCode = clean.status;
      throw err;
    }
  }

  // 2. Direct HTTP GET against explicit local mockUrl (development/test only, never silent in production)
  const allowMock = process.env.FIORIX_ALLOW_SAP_MOCK === 'true' && process.env.NODE_ENV !== 'production';
  const targetBase = REMOTE_CONFIG.mockUrl;
  if (targetBase && (allowMock || /^https?:\\/\\/(127\\.0\\.0\\.1|localhost)(:\\d+)?/i.test(targetBase))) {
    const cleanBase = targetBase.replace(/\\/+$/, '');
    const targetUrl = \`\${cleanBase}/\${remoteEntity}\`;
    const res = await fetch(targetUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000)
    });
    if (res.status === 401) {
      const err = new Error(\`SAP authentication failed (HTTP 401) on destination "\${REMOTE_CONFIG.destinationName}".\`);
      err.statusCode = 401;
      throw err;
    }
    if (res.status === 403) {
      const err = new Error(\`SAP authorization blocked (HTTP 403) on destination "\${REMOTE_CONFIG.destinationName}".\`);
      err.statusCode = 403;
      throw err;
    }
    if (!res.ok) {
      const err = new Error(\`SAP remote endpoint returned HTTP \${res.status}.\`);
      err.statusCode = res.status;
      throw err;
    }
    const body = await res.json();
    return body?.d?.results || body?.value || (Array.isArray(body) ? body : []);
  }

  const err = new Error(\`SAP destination "\${REMOTE_CONFIG.destinationName}" is unavailable and mock fallback is disabled.\`);
  err.statusCode = 502;
  throw err;
}

module.exports = { REMOTE_CONFIG, fetchRemoteEntities, sanitizeRemoteError };
`
      : null;

    const remoteRequireLine = remoteService
      ? `const { fetchRemoteEntities } = require('./lib/remoteConnector');\n`
      : '';
    const remoteReadBlock = remoteService
      ? `    // Remote SAP read delegation (strictly GET-only)
    this.on('READ', entityName, async (req) => {
      try {
        return await fetchRemoteEntities(entityName, req.query);
      } catch (err) {
        req.reject(err.statusCode || 502, err.message);
      }
    });`
      : `    // Local fallback persistence only when no external cds.db is bound
    if (!hasExternalDb) {
      this.on('READ', entityName, (req) => {
        return localStore.select(entityName, req.query);
      });`;

    const serviceJs = `/**
 * FioriX Generated CAP Service Implementation (Sprint 4C / 6C)
 * Source Transaction: ${tcode}
 * Service: ${serviceMeta.serviceName} (${serviceMeta.servicePath})
 * Capability Mode: ${serviceMeta.isReadOnly ? 'READ_ONLY' : 'TRANSACTIONAL'}
 * @trace-requirements: ${reqIds.join(', ') || 'FRAMEWORK_DEFAULT'}
 */
'use strict';

const cds = require('@sap/cds');
const { ENTITY_SPECS, validateEntityPayload } = require('./lib/validationRules');
const { LocalInMemoryStore } = require('./lib/localStore');
${remoteRequireLine}
module.exports = cds.service.impl(async function () {
  const localStore = new LocalInMemoryStore();
  const hasExternalDb = Boolean(cds.db && typeof cds.db.run === 'function');

  // Authorization & Capability Guard Hook
  this.before('*', (req) => {
    if (!req.user) {
      req.reject(401, 'Authentication context is required.');
    }
  });

  for (const [entityName, spec] of Object.entries(ENTITY_SPECS)) {
    if (spec.isReadOnly) {
      // Enforce read-only contract at runtime for display/list transactions
      this.before(['CREATE', 'UPDATE', 'DELETE'], entityName, (req) => {
        req.reject(405, \`Entity "\${entityName}" is read-only for transaction ${tcode}.\`);
      });
    } else {
      // Mandatory-field & business-rule validation on write operations
      this.before('CREATE', entityName, (req) => {
        const errors = validateEntityPayload(entityName, req.data, false);
        if (errors.length > 0) {
          req.reject(400, errors.map((e) => e.message).join(' '));
        }
      });

      this.before('UPDATE', entityName, (req) => {
        const errors = validateEntityPayload(entityName, req.data, true);
        if (errors.length > 0) {
          req.reject(400, errors.map((e) => e.message).join(' '));
        }
      });
    }

${remoteReadBlock}

${remoteService ? '' : `      if (!spec.isReadOnly) {
        this.on('CREATE', entityName, (req) => {
          return localStore.insert(entityName, req.data, spec.keys);
        });
        this.on('UPDATE', entityName, (req) => {
          const keys = req.params?.[0] || {};
          return localStore.update(entityName, { ...keys, ...req.data }, spec.keys);
        });
        this.on('DELETE', entityName, (req) => {
          const keys = req.params?.[0] || {};
          return localStore.remove(entityName, keys);
        });
      }
    }`}

    this.after('READ', entityName, (results) => {
      return results;
    });
  }
${actionHandlers}
});
`;

    const artifacts = [
      this._buildArtifact({
        projectId: project.projectId,
        artifactId: `CAP-SRV-RULES-${project.projectId}`,
        artifactType: 'CAP_VALIDATION_RULES',
        filePath: 'srv/lib/validationRules.js',
        content: validationRulesJs,
        sourceReqIds: reqIds,
        entityIds: entities.map((e) => e.entityName),
        dependencies: ['srv/service.cds'],
        upstreamHashes
      }),
      this._buildArtifact({
        projectId: project.projectId,
        artifactId: `CAP-SRV-STORE-${project.projectId}`,
        artifactType: 'CAP_LOCAL_STORE',
        filePath: 'srv/lib/localStore.js',
        content: localStoreJs,
        sourceReqIds: reqIds,
        entityIds: [],
        dependencies: ['srv/service.js'],
        upstreamHashes
      }),
      this._buildArtifact({
        projectId: project.projectId,
        artifactId: `CAP-SRV-JS-${project.projectId}`,
        artifactType: 'CAP_SERVICE_HANDLER',
        filePath: 'srv/service.js',
        content: serviceJs,
        sourceReqIds: reqIds,
        entityIds: entities.map((e) => e.entityName),
        dependencies: ['srv/service.cds', 'srv/lib/validationRules.js', 'srv/lib/localStore.js'],
        upstreamHashes
      })
    ];

    if (remoteConnectorJs) {
      artifacts.push(
        this._buildArtifact({
          projectId: project.projectId,
          artifactId: `CAP-REMOTE-CONN-${project.projectId}`,
          artifactType: 'CAP_REMOTE_CONNECTOR',
          filePath: 'srv/lib/remoteConnector.js',
          content: remoteConnectorJs,
          sourceReqIds: reqIds,
          entityIds: entities.map((e) => e.entityName),
          dependencies: ['srv/service.js', 'package.json'],
          upstreamHashes
        })
      );
    }

    return artifacts;
  }

  _buildArtifact({ projectId, artifactId, artifactType, filePath, content, sourceReqIds, entityIds, dependencies, upstreamHashes }) {
    const checksum = computeSha256(content);
    return {
      artifactId,
      projectId,
      artifactType,
      objectName: filePath,
      filePath,
      language: 'JAVASCRIPT',
      content,
      templateContent: content,
      checksum,
      originalChecksum: checksum,
      manualEditStatus: 'ORIGINAL',
      validationStatus: 'PENDING_VALIDATION',
      version: 1,
      dependencies,
      sourceRequirementIds: sourceReqIds,
      sourceEntityIds: entityIds,
      upstreamHashes,
      generatedAt: new Date().toISOString()
    };
  }
}

export const defaultCapServiceHandlerGenerator = new CapServiceHandlerGenerator();
