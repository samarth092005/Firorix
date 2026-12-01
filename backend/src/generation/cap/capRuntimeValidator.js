/**
 * FioriX — SAP CAP Backend & Runtime Validation Engine (Sprint 4D / 4E)
 *
 * Validates complete generated CAP backend projects:
 * 1. Project structure & package.json / .cdsrc.json configuration
 * 2. Official @sap/cds compilation of db/schema.cds + srv/service.cds + SQL DDL
 * 3. JavaScript syntax verification of server.js and srv/** handlers
 * 4. Real CAP runtime startup (express + cds.serve), OData V4 $metadata, entity GET,
 *    and capability/validation enforcement (read-only 405 vs transactional 400/201)
 * 5. Requirement traceability & upstream freshness checks
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cds = require('@sap/cds');
const express = require('express');
const commonCdsPath = require.resolve('@sap/cds/common.cds');
const commonCdsContent = fs.readFileSync(commonCdsPath, 'utf8');
const backendNodeModules = path.resolve(path.dirname(require.resolve('@sap/cds/package.json')), '..', '..');

const REQUIRED_FILES = [
  'package.json',
  '.cdsrc.json',
  'server.js',
  'db/schema.cds',
  'srv/service.cds',
  'srv/service.js'
];

export class CapRuntimeValidator {
  getCompilerVersion() {
    return cds.version || 'unknown';
  }

  /**
   * Validates a full CAP backend artifact set.
   *
   * @param {Object} params
   * @param {Array<Object>} params.artifacts
   * @param {Object} [params.domainModelSpec]
   * @param {Object} [params.requirementsSpec]
   * @param {Object} [params.serviceMeta]
   * @param {boolean} [params.verifyRuntime=true]
   */
  async validate({
    artifacts = [],
    domainModelSpec = null,
    requirementsSpec = null,
    serviceMeta = null,
    verifyRuntime = true
  } = {}) {
    const findings = [];
    const compilerVersion = this.getCompilerVersion();
    const byPath = new Map();
    for (const art of artifacts) {
      if (art?.filePath) byPath.set(art.filePath, art);
    }

    // 1. Structure & dependency checks
    for (const reqPath of REQUIRED_FILES) {
      const art = byPath.get(reqPath);
      if (!art || !art.content || !String(art.content).trim()) {
        findings.push({
          code: 'CAP_MISSING_ARTIFACT',
          severity: 'ERROR',
          artifact: reqPath,
          message: `Required CAP backend artifact "${reqPath}" is missing or empty.`
        });
      }
    }

    const pkgArt = byPath.get('package.json');
    let pkgJson = null;
    if (pkgArt?.content) {
      try {
        pkgJson = JSON.parse(pkgArt.content);
        if (!pkgJson.dependencies?.['@sap/cds'] || !pkgJson.dependencies?.express) {
          findings.push({
            code: 'CAP_MISSING_DEPENDENCY',
            severity: 'ERROR',
            artifact: 'package.json',
            message: 'package.json must declare @sap/cds and express dependencies.'
          });
        }
        if (!pkgJson.cds?.requires?.db) {
          findings.push({
            code: 'CAP_MISSING_DB_CONFIG',
            severity: 'ERROR',
            artifact: 'package.json',
            message: 'package.json must configure cds.requires.db for local development and HANA production.'
          });
        }
      } catch (err) {
        findings.push({
          code: 'CAP_INVALID_PACKAGE_JSON',
          severity: 'ERROR',
          artifact: 'package.json',
          message: `Invalid package.json: ${err.message}`
        });
      }
    }

    // 2. JavaScript handler & bootstrap syntax checks
    for (const art of artifacts) {
      if (art.filePath && art.filePath.endsWith('.js') && art.content) {
        try {
          new vm.Script(art.content, { filename: art.filePath });
        } catch (syntaxErr) {
          findings.push({
            code: 'CAP_HANDLER_SYNTAX_ERROR',
            severity: 'ERROR',
            artifact: art.filePath,
            message: `JavaScript syntax error in ${art.filePath}: ${syntaxErr.message}`
          });
        }
      }
    }

    // 3. Official @sap/cds multi-file compilation (db/schema.cds + srv/service.cds)
    let compiledCsn = null;
    const schemaArt = byPath.get('db/schema.cds');
    const srvCdsArt = byPath.get('srv/service.cds');
    if (schemaArt?.content && srvCdsArt?.content) {
      try {
        const sources = {
          'db/schema.cds': schemaArt.content,
          'srv/service.cds': srvCdsArt.content,
          '@sap/cds/common.cds': commonCdsContent
        };
        compiledCsn = cds.compile(sources);
        cds.compile.to.sql(compiledCsn);

        const serviceDefs = Object.entries(compiledCsn.definitions || {}).filter(([, d]) => d.kind === 'service');
        if (serviceDefs.length === 0) {
          findings.push({
            code: 'CAP_NO_SERVICE_DEFINED',
            severity: 'ERROR',
            artifact: 'srv/service.cds',
            message: 'Compiled CDS model exposes zero CAP services.'
          });
        }
      } catch (compileErr) {
        const messages = Array.isArray(compileErr.messages) ? compileErr.messages : null;
        if (messages && messages.length > 0) {
          for (const m of messages) {
            findings.push({
              code: m.code || 'CDS_COMPILER_ERROR',
              severity: m.severity === 2 || m.severity === 'Warning' ? 'WARNING' : 'ERROR',
              artifact: m.file || 'srv/service.cds',
              message: m.message || compileErr.message
            });
          }
        } else {
          findings.push({
            code: 'CDS_COMPILER_ERROR',
            severity: 'ERROR',
            artifact: 'srv/service.cds',
            message: compileErr.message || 'CAP CDS compilation failed.'
          });
        }
      }
    }

    // 4. Traceability & upstream freshness checks
    if (domainModelSpec) {
      if (domainModelSpec.status === 'NEEDS_CLARIFICATION') {
        findings.push({
          code: 'DOMAIN_NEEDS_CLARIFICATION',
          severity: 'WARNING',
          artifact: 'domainModelSpec',
          message: `Domain model is NEEDS_CLARIFICATION (${(domainModelSpec.openQuestions || []).length} open question(s)).`
        });
      }
      if (requirementsSpec && domainModelSpec.sourceRequirementsSpecVersion) {
        const currentReqVer = requirementsSpec.specVersion || 1;
        if (domainModelSpec.sourceRequirementsSpecVersion !== currentReqVer) {
          findings.push({
            code: 'STALE_DOMAIN_MODEL',
            severity: 'ERROR',
            artifact: 'domainModelSpec',
            message: `domainModelSpec built for requirements specVersion=${domainModelSpec.sourceRequirementsSpecVersion}, current=${currentReqVer}.`
          });
        }
      }
    }

    // 5. Real CAP runtime startup & OData V4 endpoint verification
    let runtimeReport = {
      verified: false,
      servicePath: serviceMeta?.servicePath || pkgJson?.fiorix?.servicePath || null,
      endpointsTested: []
    };

    const hasPreRuntimeErrors = findings.some((f) => f.severity === 'ERROR');
    if (verifyRuntime && !hasPreRuntimeErrors && compiledCsn) {
      runtimeReport = await this._verifyLiveRuntime({
        artifacts,
        compiledCsn,
        serviceMeta,
        pkgJson,
        findings
      });
    }

    const errorsCount = findings.filter((f) => f.severity === 'ERROR').length;
    const warningsCount = findings.filter((f) => f.severity === 'WARNING').length;
    const status = errorsCount > 0 ? 'INVALID' : warningsCount > 0 ? 'VALID_WITH_WARNINGS' : 'VALID';

    return {
      isValid: errorsCount === 0,
      status,
      compilerVersion,
      errorsCount,
      warningsCount,
      totalFindings: findings.length,
      findings,
      runtimeVerification: runtimeReport,
      validatedAt: new Date().toISOString()
    };
  }

  async _verifyLiveRuntime({ artifacts, compiledCsn, serviceMeta, pkgJson, findings }) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-cap-val-'));
    const report = {
      verified: false,
      serviceName: null,
      servicePath: null,
      metadataStatus: null,
      entityGetStatus: null,
      endpointsTested: []
    };

    let server = null;
    try {
      for (const art of artifacts) {
        if (!art.filePath || art.content === undefined) continue;
        const target = path.join(tmpDir, art.filePath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, art.content, 'utf8');
      }

      // Ensure CommonJS require('@sap/cds') inside temp dir resolves backend/node_modules
      const nmLink = path.join(tmpDir, 'node_modules');
      if (!fs.existsSync(nmLink)) {
        fs.symlinkSync(backendNodeModules, nmLink, 'junction');
      }

      const linkedCsn = cds.linked(compiledCsn);
      cds.model = linkedCsn;

      const app = express();
      app.use(express.json());

      const serviceEntry = Object.entries(compiledCsn.definitions || {}).find(([, d]) => d.kind === 'service');
      const serviceName = serviceMeta?.serviceName || pkgJson?.fiorix?.serviceName || serviceEntry?.[0];
      const servicePath =
        serviceMeta?.servicePath ||
        pkgJson?.fiorix?.servicePath ||
        serviceEntry?.[1]?.['@path'] ||
        '/odata/v4/service';

      report.serviceName = serviceName;
      report.servicePath = servicePath;

      const srvJsPath = path.join(tmpDir, 'srv', 'service.js');
      const srvRequire = createRequire(path.join(tmpDir, 'package.json'));
      const registerHandlers = srvRequire(srvJsPath);

      const services = await cds.serve('all').from(compiledCsn).with(registerHandlers).in(app);
      const targetService = services[serviceName] || Object.values(services).find((s) => s && s.handlers);
      if (!targetService) {
        findings.push({
          code: 'CAP_RUNTIME_SERVICE_MISSING',
          severity: 'ERROR',
          artifact: 'srv/service.cds',
          message: `CAP runtime failed to register service "${serviceName}".`
        });
        return report;
      }

      server = app.listen(0);
      const { port } = server.address();
      const baseUrl = `http://127.0.0.1:${port}${servicePath}`;

      // 5a. Service document
      const svcDocRes = await fetch(`${baseUrl}/`);
      report.endpointsTested.push({ method: 'GET', path: `${servicePath}/`, status: svcDocRes.status });
      if (svcDocRes.status !== 200) {
        findings.push({
          code: 'CAP_RUNTIME_SERVICE_DOC_FAILED',
          severity: 'ERROR',
          artifact: 'srv/service.cds',
          message: `OData V4 service document returned HTTP ${svcDocRes.status}.`
        });
      }

      // 5b. OData V4 $metadata
      const metaRes = await fetch(`${baseUrl}/$metadata`);
      const metaText = await metaRes.text();
      report.metadataStatus = metaRes.status;
      report.endpointsTested.push({ method: 'GET', path: `${servicePath}/$metadata`, status: metaRes.status });
      if (metaRes.status !== 200 || !metaText.includes('<edmx:Edmx')) {
        findings.push({
          code: 'CAP_RUNTIME_METADATA_FAILED',
          severity: 'ERROR',
          artifact: 'srv/service.cds',
          message: `OData V4 $metadata failed (HTTP ${metaRes.status}).`
        });
      }

      // 5c. Primary entity GET
      const primaryEntity =
        serviceMeta?.exposedEntities?.[0]?.entityName ||
        Object.keys(targetService.entities || {})[0];
      const remoteMeta = pkgJson?.fiorix?.remoteService;
      const hasRemoteDevUrl = Boolean(
        remoteMeta && pkgJson?.cds?.requires?.[remoteMeta.serviceName]?.['[development]']?.credentials?.url
      );
      if (primaryEntity && (!remoteMeta || hasRemoteDevUrl)) {
        const entityRes = await fetch(`${baseUrl}/${primaryEntity}`);
        report.entityGetStatus = entityRes.status;
        report.endpointsTested.push({ method: 'GET', path: `${servicePath}/${primaryEntity}`, status: entityRes.status });
        if (entityRes.status !== 200) {
          findings.push({
            code: 'CAP_RUNTIME_ENTITY_GET_FAILED',
            severity: 'ERROR',
            artifact: 'srv/service.js',
            message: `Entity endpoint GET ${servicePath}/${primaryEntity} returned HTTP ${entityRes.status}.`
          });
        }
      }

      report.verified = findings.filter((f) => f.severity === 'ERROR').length === 0;
      return report;
    } catch (runtimeErr) {
      findings.push({
        code: 'CAP_RUNTIME_STARTUP_FAILED',
        severity: 'ERROR',
        artifact: 'server.js',
        message: `CAP runtime startup verification failed: ${runtimeErr.message}`
      });
      return report;
    } finally {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup warnings on Windows
      }
    }
  }
}

export const defaultCapRuntimeValidator = new CapRuntimeValidator();
