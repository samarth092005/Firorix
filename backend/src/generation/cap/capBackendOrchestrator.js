/**
 * FioriX — SAP CAP Backend Generation Orchestrator (Sprint 4E)
 *
 * Coordinates Phases 4A–4E:
 * - Enforces Sprint 2 Requirements Approval & specVersion freshness
 * - Enforces Sprint 3 Domain Model & db/schema.cds CDS freshness
 * - Invokes Service Definition (4B), Node.js Handler (4C), and Project (4A) generators
 * - Validates full CAP project & live OData V4 runtime (4D/4E)
 * - Persists versioned artifacts, hashes, validation reports, and run history via ArtifactRegistry
 */

import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { ArtifactRegistry } from '../artifacts/artifactRegistry.js';
import { DomainIntelligenceEngine } from '../domain/domainIntelligenceEngine.js';
import { computeSha256 } from '../abap/abapArtifactContract.js';
import { defaultCapServiceDefinitionGenerator } from './capServiceDefinitionGenerator.js';
import { defaultCapServiceHandlerGenerator } from './capServiceHandlerGenerator.js';
import { defaultCapProjectGenerator } from './capProjectGenerator.js';
import { defaultCapRuntimeValidator } from './capRuntimeValidator.js';

const CAP_BACKEND_ARTIFACT_TYPES = new Set([
  'CAP_CDS_SCHEMA',
  'CAP_SERVICE_CDS',
  'CAP_SERVICE_HANDLER',
  'CAP_VALIDATION_RULES',
  'CAP_LOCAL_STORE',
  'CAP_PACKAGE_JSON',
  'CAP_RUNTIME_CONFIG',
  'CAP_SERVER_BOOTSTRAP',
  'CAP_APP_DIRECTORY',
  'CAP_RUNTIME_TEST',
  'CAP_REMOTE_CONNECTOR',
  'CAP_MTA_YAML',
  'CAP_XS_APP_JSON',
  'CAP_EXTERNAL_CDS',
  'CAP_EXTERNAL_CSN'
]);

export class CapBackendOrchestrator {
  constructor(options = {}) {
    this.projectStore = options.projectStore || defaultGenerationProjectStore;
    this.domainEngine = options.domainEngine || new DomainIntelligenceEngine();
    this.serviceDefGenerator = options.serviceDefGenerator || defaultCapServiceDefinitionGenerator;
    this.handlerGenerator = options.handlerGenerator || defaultCapServiceHandlerGenerator;
    this.projectGenerator = options.projectGenerator || defaultCapProjectGenerator;
    this.runtimeValidator = options.runtimeValidator || defaultCapRuntimeValidator;
  }

  async _loadAndVerifyUpstream(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    // 1. Requirements approval + specVersion + critical contradiction gate
    this.domainEngine.assertRequirementsApproved(project);

    const reqSpec = project.requirementsSpec || {};
    const currentReqVer = reqSpec.specVersion || 1;
    const domainModelSpec = project.domainModelSpec;

    if (!domainModelSpec || !Array.isArray(domainModelSpec.entities) || domainModelSpec.entities.length === 0) {
      const err = new Error('Cannot generate CAP backend: domainModelSpec is missing. Run Domain Modelling first.');
      err.code = 'MISSING_DOMAIN_MODEL';
      throw err;
    }

    if (domainModelSpec.sourceRequirementsSpecVersion && domainModelSpec.sourceRequirementsSpecVersion !== currentReqVer) {
      const err = new Error(
        `Cannot generate CAP backend: domainModelSpec is stale (built for requirements specVersion=${domainModelSpec.sourceRequirementsSpecVersion}, current=${currentReqVer}).`
      );
      err.code = 'STALE_DOMAIN_MODEL';
      throw err;
    }

    // 2. Validated db/schema.cds artifact & freshness check
    const artifacts = Object.values(project.artifactRegistry?.artifacts || {});
    const schemaArt = artifacts.find(
      (a) => a.filePath === 'db/schema.cds' || a.artifactType === 'CAP_CDS_SCHEMA'
    );
    if (!schemaArt || !schemaArt.content) {
      const err = new Error('Cannot generate CAP backend: db/schema.cds is missing. Generate CAP CDS first.');
      err.code = 'MISSING_CDS_SCHEMA';
      throw err;
    }

    if (schemaArt.validationStatus === 'INVALID') {
      const err = new Error('Cannot generate CAP backend: db/schema.cds validation status is INVALID.');
      err.code = 'INVALID_CDS_SCHEMA';
      throw err;
    }

    const domHash = computeSha256(JSON.stringify(domainModelSpec));
    if (
      (schemaArt.upstreamHashes?.domainModelSpecVersion &&
        schemaArt.upstreamHashes.domainModelSpecVersion !== (domainModelSpec.specVersion || 1)) ||
      (schemaArt.upstreamHashes?.requirementsSpecVersion &&
        schemaArt.upstreamHashes.requirementsSpecVersion !== currentReqVer) ||
      (schemaArt.upstreamHashes?.domainModelSpecHash &&
        schemaArt.upstreamHashes.domainModelSpecHash !== domHash)
    ) {
      const err = new Error(
        'Cannot generate CAP backend: db/schema.cds is stale relative to the current domainModelSpec or requirementsSpec. Re-generate CAP CDS first.'
      );
      err.code = 'STALE_CDS_ARTIFACT';
      throw err;
    }

    const upstreamHashes = {
      requirementsSpecHash: computeSha256(JSON.stringify(reqSpec)),
      domainModelSpecHash: domHash,
      cdsSchemaHash: schemaArt.checksum || computeSha256(schemaArt.content),
      requirementsSpecVersion: currentReqVer,
      domainModelSpecVersion: domainModelSpec.specVersion || 1
    };

    return { project, domainModelSpec, schemaArt, upstreamHashes };
  }

  /**
   * Generates and validates the complete runnable SAP CAP backend project.
   */
  async generateCapBackend(projectId, options = {}, userContext = null) {
    const { project, domainModelSpec, schemaArt, upstreamHashes } = await this._loadAndVerifyUpstream(
      projectId,
      userContext
    );

    const remoteService = options.remoteService || project.sapRemoteServiceSpec || null;

    // Phase 4B: Service Definition (srv/service.cds)
    const { artifact: serviceCdsArtifact, serviceMeta } = this.serviceDefGenerator.generate({
      project,
      domainModelSpec,
      upstreamHashes
    });

    // Phase 4C: Node.js Service Handlers (srv/service.js + srv/lib/*)
    const handlerArtifacts = this.handlerGenerator.generate({
      project,
      domainModelSpec,
      serviceMeta,
      upstreamHashes,
      remoteService
    });

    // Phase 4A: Project Structure & Runtime Configuration (package.json, .cdsrc.json, server.js, test/*, app/*)
    const projectArtifacts = this.projectGenerator.generate({
      project,
      serviceMeta,
      upstreamHashes,
      remoteService
    });

    const generatedArtifacts = [serviceCdsArtifact, ...handlerArtifacts, ...projectArtifacts];

    // Phase 4D + 4E: Full CAP compilation, JS syntax, structure & live OData V4 runtime validation
    const validationResult = await this.runtimeValidator.validate({
      artifacts: [schemaArt, ...generatedArtifacts],
      domainModelSpec,
      requirementsSpec: project.requirementsSpec,
      serviceMeta,
      verifyRuntime: options.verifyRuntime !== false
    });

    const registry = ArtifactRegistry.getRegistry(project);

    if (!validationResult.isValid) {
      registry.generationRuns.push({
        runId: `RUN-CAP-FAIL-${Date.now()}`,
        projectId,
        phase: 'SPRINT_4_CAP_BACKEND',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        result: 'FAILED',
        compilerVersion: validationResult.compilerVersion,
        runtimeVerified: Boolean(validationResult.runtimeVerification?.verified),
        errors: validationResult.findings.filter((f) => f.severity === 'ERROR'),
        warnings: validationResult.findings.filter((f) => f.severity === 'WARNING')
      });
      await this.projectStore.updateProject(
        projectId,
        { artifactRegistry: registry, capBackendValidationReport: validationResult },
        userContext
      );
      const err = new Error(`CAP backend validation failed with ${validationResult.errorsCount} error(s).`);
      err.code = 'CAP_BACKEND_VALIDATION_FAILED';
      err.issues = validationResult.findings;
      throw err;
    }

    // Commit artifacts via ArtifactRegistry (preserving manual MODIFIED edits)
    const runRecord = ArtifactRegistry.commitArtifacts(project, generatedArtifacts, {
      forceOverwrite: options.forceOverwrite === true,
      phase: 'SPRINT_4_CAP_BACKEND'
    });
    runRecord.compilerVersion = validationResult.compilerVersion;
    runRecord.validationStatus = validationResult.status;
    runRecord.runtimeVerified = Boolean(validationResult.runtimeVerification?.verified);
    runRecord.serviceName = serviceMeta.serviceName;
    runRecord.servicePath = serviceMeta.servicePath;

    for (const artId of runRecord.generatedArtifactIds) {
      const art = project.artifactRegistry.artifacts[artId];
      if (art) {
        art.validationStatus = validationResult.status;
        art.compilerVersion = validationResult.compilerVersion;
      }
    }

    const updated = await this.projectStore.updateProject(
      projectId,
      {
        artifactRegistry: project.artifactRegistry,
        capBackendValidationReport: validationResult
      },
      userContext
    );

    const allCapArtifacts = Object.values(updated.artifactRegistry?.artifacts || {}).filter((a) =>
      CAP_BACKEND_ARTIFACT_TYPES.has(a.artifactType)
    );

    return {
      success: true,
      projectId,
      serviceMeta: {
        serviceName: serviceMeta.serviceName,
        servicePath: serviceMeta.servicePath,
        isReadOnly: serviceMeta.isReadOnly,
        canCreate: serviceMeta.canCreate,
        canUpdate: serviceMeta.canUpdate,
        canDelete: serviceMeta.canDelete,
        actions: serviceMeta.actions
      },
      artifacts: allCapArtifacts,
      validation: validationResult,
      runRecord
    };
  }

  /**
   * Validates persisted (or caller-supplied) CAP backend artifacts.
   */
  async validateCapBackend(projectId, options = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    if (options.persist === true) {
      this.domainEngine.assertRequirementsApproved(project);
    }

    const artifacts = Array.isArray(options.artifacts)
      ? options.artifacts
      : Object.values(project.artifactRegistry?.artifacts || {}).filter((a) =>
          CAP_BACKEND_ARTIFACT_TYPES.has(a.artifactType)
        );

    const validationResult = await this.runtimeValidator.validate({
      artifacts,
      domainModelSpec: project.domainModelSpec || null,
      requirementsSpec: project.requirementsSpec || null,
      verifyRuntime: options.verifyRuntime !== false
    });

    if (options.persist === true) {
      await this.projectStore.updateProject(
        projectId,
        { capBackendValidationReport: validationResult },
        userContext
      );
    }

    return { success: true, projectId, validation: validationResult };
  }

  async getCapBackendArtifacts(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const artifacts = Object.values(project.artifactRegistry?.artifacts || {}).filter((a) =>
      CAP_BACKEND_ARTIFACT_TYPES.has(a.artifactType)
    );
    return { success: true, projectId, artifacts };
  }

  async getCapBackendValidation(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    return { success: true, projectId, validation: project.capBackendValidationReport || null };
  }

  async getCapBackendHistory(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Project "${projectId}" was not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const runs = (project.artifactRegistry?.generationRuns || []).filter(
      (r) => String(r.phase || '').includes('CAP_BACKEND')
    );
    return { success: true, projectId, history: runs };
  }
}

export const defaultCapBackendOrchestrator = new CapBackendOrchestrator();
