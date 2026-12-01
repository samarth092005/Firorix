/**
 * FioriX — SAP CAP Project Generator (Sprint 4A)
 *
 * Generates standard CAP project scaffolding (package.json, .cdsrc.json, server.js,
 * app/.gitkeep, test/service.test.js) while keeping generated output strictly
 * isolated from FioriX internal platform code.
 */

import { defaultCapRuntimeConfigManager } from './capRuntimeConfigManager.js';
import { computeSha256 } from '../abap/abapArtifactContract.js';

export class CapProjectGenerator {
  constructor(options = {}) {
    this.configManager = options.configManager || defaultCapRuntimeConfigManager;
  }

  /**
   * Generates CAP project structure artifacts around the validated db/schema.cds.
   *
   * @param {Object} params
   * @param {Object} params.project
   * @param {Object} params.serviceMeta
   * @param {Object} params.upstreamHashes
   * @returns {Array<Object>}
   */
  generate({ project, serviceMeta, upstreamHashes, remoteService = null }) {
    const configArtifacts = this.configManager.generate({
      project,
      serviceMeta,
      upstreamHashes,
      remoteService
    });

    const primaryEntity = serviceMeta.exposedEntities[0]?.entityName || 'Items';
    const serviceTestJs = `/**
 * FioriX Generated CAP Runtime Smoke Test
 * Transaction: ${project.sourceTransactionCode || 'CUSTOM'}
 * Service: ${serviceMeta.serviceName}
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCapApp } = require('../server');

test('${serviceMeta.serviceName} boots and exposes OData V4 metadata and ${primaryEntity}', async () => {
  const { app } = await createCapApp();
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const metaRes = await fetch(\`http://127.0.0.1:\${port}${serviceMeta.servicePath}/$metadata\`);
    assert.equal(metaRes.status, 200);
    const metaXml = await metaRes.text();
    assert.ok(metaXml.includes('${serviceMeta.serviceName}'));

    const entityRes = await fetch(\`http://127.0.0.1:\${port}${serviceMeta.servicePath}/${primaryEntity}\`);
    assert.equal(entityRes.status, 200);
    const body = await entityRes.json();
    assert.ok(Array.isArray(body.value));
  } finally {
    server.close();
  }
});
`;

    const appPlaceholder = `# SAPUI5 / Fiori Frontend Integration Directory\n# Reserved for Sprint 5 Fiori application generation for ${project.sourceTransactionCode || 'CUSTOM'}\n`;
    const appChecksum = computeSha256(appPlaceholder);
    const testChecksum = computeSha256(serviceTestJs);

    return [
      ...configArtifacts,
      {
        artifactId: `CAP-APP-PLACEHOLDER-${project.projectId}`,
        projectId: project.projectId,
        artifactType: 'CAP_APP_DIRECTORY',
        objectName: 'app/.gitkeep',
        filePath: 'app/.gitkeep',
        language: 'TEXT',
        content: appPlaceholder,
        templateContent: appPlaceholder,
        checksum: appChecksum,
        originalChecksum: appChecksum,
        manualEditStatus: 'ORIGINAL',
        validationStatus: 'PENDING_VALIDATION',
        version: 1,
        dependencies: [],
        sourceRequirementIds: serviceMeta.sourceRequirementIds || [],
        sourceEntityIds: [],
        upstreamHashes,
        generatedAt: new Date().toISOString()
      },
      {
        artifactId: `CAP-TEST-${project.projectId}`,
        projectId: project.projectId,
        artifactType: 'CAP_RUNTIME_TEST',
        objectName: 'test/service.test.js',
        filePath: 'test/service.test.js',
        language: 'JAVASCRIPT',
        content: serviceTestJs,
        templateContent: serviceTestJs,
        checksum: testChecksum,
        originalChecksum: testChecksum,
        manualEditStatus: 'ORIGINAL',
        validationStatus: 'PENDING_VALIDATION',
        version: 1,
        dependencies: ['srv/service.cds', 'srv/service.js', 'server.js'],
        sourceRequirementIds: serviceMeta.sourceRequirementIds || [],
        sourceEntityIds: serviceMeta.exposedEntities.map((e) => e.entityName),
        upstreamHashes,
        generatedAt: new Date().toISOString()
      }
    ];
  }
}

export const defaultCapProjectGenerator = new CapProjectGenerator();
