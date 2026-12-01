/**
 * Fiorify — GEN-06: SAP Fiori Elements Generator Engine
 *
 * Consumes the GEN-05 ABAP/RAP service contracts and synthesizes a complete,
 * reviewable SAP Fiori Elements (OData V4) application project.
 */

import { generateFioriManifest } from './manifestGenerator.js';
import { generateFioriAnnotationsXml } from './fioriAnnotationGenerator.js';
import { generateFioriProjectScaffolding } from './fioriProjectStructureGenerator.js';
import { generateFreestyleUi5Artifacts } from './freestyleUi5Generator.js';
import { createFioriArtifact, FIORI_ARTIFACT_TYPES } from './fioriArtifactContract.js';
import { ArtifactRegistry } from '../artifacts/artifactRegistry.js';
import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { defaultArchitectureDecisionEngine } from '../architecture/architectureDecisionEngine.js';
import { defaultCapFioriContractExtractor } from './capFioriContractExtractor.js';
import { defaultCapFioriAppGenerator } from './capFioriAppGenerator.js';
import { defaultCapFioriValidator } from './capFioriValidator.js';

export class FioriGeneratorEngine {
  constructor(projectStore = defaultGenerationProjectStore, archEngine = defaultArchitectureDecisionEngine, options = {}) {
    this.projectStore = projectStore;
    this.archEngine = archEngine;
    this.capContractExtractor = options.capContractExtractor || defaultCapFioriContractExtractor;
    this.capAppGenerator = options.capAppGenerator || defaultCapFioriAppGenerator;
    this.capValidator = options.capValidator || defaultCapFioriValidator;
  }

  /**
   * Generates SAP Fiori Elements application files based on GEN-05 contracts.
   */
  async generateFioriApplication(projectId, uiConfig = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const architecture = project.architectureSpec || this.archEngine.evaluate(project);

    const uiPrefs = {
      ...(project.requirementsSpec?.uiPreferences || {}),
      ...(uiConfig || {})
    };
    const effectiveFloorplan = String(uiPrefs.floorplan || '').toUpperCase();
    const isFreestylePattern =
      String(uiConfig.uiType || '').toUpperCase() === 'FREESTYLE' ||
      effectiveFloorplan === 'WORKLIST' ||
      effectiveFloorplan === 'ANALYTICAL_LIST_PAGE' ||
      effectiveFloorplan === 'OVERVIEW_PAGE' ||
      effectiveFloorplan === 'FREESTYLE_WIZARD';

    const fioriArtifacts = [];

    if (isFreestylePattern) {
      fioriArtifacts.push(...generateFreestyleUi5Artifacts(project, architecture, uiPrefs));
    } else {
      // 1. webapp/manifest.json
      const manifest = generateFioriManifest(project, architecture, uiPrefs);
      if (manifest) fioriArtifacts.push(manifest);

      // 2. webapp/annotations/annotations.xml
      const annotations = generateFioriAnnotationsXml(project, architecture, uiPrefs);
      if (annotations) fioriArtifacts.push(annotations);
    }

    // 3. Project Scaffolding (Component.js, index.html, i18n, package.json, ui5.yaml, xs-app.json, flpSandbox, README)
    const scaffolding = generateFioriProjectScaffolding(project, architecture, uiPrefs);
    fioriArtifacts.push(...scaffolding);

    // 4. QUnit Test Scaffolding + Optional TypeScript UI5 config
    const rootEntity = project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
    if (rootEntity) {
      fioriArtifacts.push(createFioriArtifact({
        projectId: project.projectId,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
        objectName: 'unitTests.qunit.html',
        filePath: 'webapp/test/unit/unitTests.qunit.html',
        content: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>UI5 Unit Tests</title></head><body><div id="qunit"></div><div id="qunit-fixture"></div></body></html>\n`,
        language: 'HTML',
        sourceEntityIds: [rootEntity.entityId]
      }));
      if (uiConfig.typescript === true) {
        fioriArtifacts.push(createFioriArtifact({
          projectId: project.projectId,
          artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
          objectName: 'tsconfig.json',
          filePath: 'tsconfig.json',
          content: JSON.stringify({
            compilerOptions: {
              target: 'es2022',
              module: 'es2022',
              moduleResolution: 'node',
              strict: true,
              types: ['@sapui5/types']
            },
            include: ['webapp/**/*']
          }, null, 2),
          language: 'JSON',
          sourceEntityIds: [rootEntity.entityId]
        }));
      }
    }

    // Prune obsolete floorplan artifacts when switching between Freestyle and Fiori Elements
    if (project.artifactRegistry?.artifacts) {
      const obsoletePaths = isFreestylePattern
        ? new Set(['webapp/annotations/annotations.xml'])
        : new Set(['webapp/view/Main.view.xml', 'webapp/controller/Main.controller.js']);
      for (const [artId, art] of Object.entries(project.artifactRegistry.artifacts)) {
        if (obsoletePaths.has(art?.filePath)) {
          delete project.artifactRegistry.artifacts[artId];
        }
      }
    }

    // Commit generated artifacts into the shared registry
    const runRecord = ArtifactRegistry.commitArtifacts(project, fioriArtifacts, {
      forceOverwrite: uiConfig.forceOverwrite === true,
      phase: 'GEN_06_FIORI'
    });

    const updated = await this.projectStore.updateProject(projectId, {
      artifactRegistry: project.artifactRegistry,
      isEngineOperation: true,
      author: userContext?.name || 'Lead Architect',
      actorId: userContext?.id || 'USR-LOCAL',
      activityAction: 'FIORI_GENERATED',
      activityDetails: {
        totalArtifacts: fioriArtifacts.length,
        runId: runRecord.runId,
        appId: uiConfig.appId || `com.fiorify.custom.${project.projectId.toLowerCase().replace(/[^a-z0-9]/g, '')}`
      }
    }, userContext);

    const registry = ArtifactRegistry.getRegistry(updated);

    return {
      success: true,
      projectId,
      totalGenerated: fioriArtifacts.length,
      artifacts: Object.values(registry.artifacts).filter((a) => a.filePath.startsWith('webapp/') || a.filePath.includes('ui5.yaml') || a.filePath.includes('ui5-mock.yaml') || a.filePath === 'mockserver.js' || a.filePath === 'start.js' || a.filePath === 'LOCAL_SETUP.md' || a.filePath === 'RUNBOOK.md' || a.filePath === 'manifest.yml' || a.objectName === 'README_FIORI' || a.filePath === 'package.json'),
      runRecord
    };
  }

  /**
   * Sprint 5: CAP-Native Enterprise Fiori Application Generation (5A-5D).
   */
  async generateCapFioriApplication(projectId, options = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const contract = this.capContractExtractor.extract(project);
    const fioriArtifacts = this.capAppGenerator.generate(contract);

    const allExisting = Object.values(project.artifactRegistry?.artifacts || {});
    const capArtifacts = allExisting.filter((a) => !String(a.filePath || '').startsWith('app/'));

    const validationResult = await this.capValidator.validate({
      fioriArtifacts,
      capArtifacts,
      contract,
      verifyRuntime: options.verifyRuntime !== false
    });

    const registry = ArtifactRegistry.getRegistry(project);
    if (!validationResult.isValid) {
      registry.generationRuns.push({
        runId: `RUN-CAP-FIORI-FAIL-${Date.now()}`,
        projectId,
        phase: 'SPRINT_5_CAP_FIORI',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        result: 'FAILED',
        errors: validationResult.findings.filter((f) => f.severity === 'ERROR'),
        warnings: validationResult.findings.filter((f) => f.severity === 'WARNING')
      });
      await this.projectStore.updateProject(
        projectId,
        { artifactRegistry: registry, fioriValidationReport: validationResult },
        userContext
      );
      const err = new Error(`CAP Fiori validation failed with ${validationResult.errorsCount} error(s).`);
      err.code = 'FIORI_VALIDATION_FAILED';
      err.issues = validationResult.findings;
      throw err;
    }

    const runRecord = ArtifactRegistry.commitArtifacts(project, fioriArtifacts, {
      forceOverwrite: options.forceOverwrite === true,
      phase: 'SPRINT_5_CAP_FIORI'
    });
    runRecord.appSlug = contract.appSlug;
    runRecord.floorplan = contract.floorplan;
    runRecord.serviceName = contract.serviceName;
    runRecord.servicePath = contract.servicePath;
    runRecord.validationStatus = validationResult.status;

    for (const artId of runRecord.generatedArtifactIds) {
      const art = project.artifactRegistry.artifacts[artId];
      if (art) {
        art.validationStatus = validationResult.status;
      }
    }

    const updated = await this.projectStore.updateProject(
      projectId,
      {
        artifactRegistry: project.artifactRegistry,
        fioriValidationReport: validationResult,
        fioriConfig: {
          ...(project.fioriConfig || {}),
          appId: contract.appId,
          appSlug: contract.appSlug,
          floorplan: contract.floorplan,
          serviceName: contract.serviceName,
          servicePath: contract.servicePath,
          isReadOnly: contract.isReadOnly
        },
        isEngineOperation: true
      },
      userContext
    );

    const savedFiori = Object.values(updated.artifactRegistry?.artifacts || {}).filter((a) =>
      String(a.filePath || '').startsWith(`app/${contract.appSlug}/`)
    );

    return {
      success: true,
      projectId,
      contract: {
        appId: contract.appId,
        appSlug: contract.appSlug,
        floorplan: contract.floorplan,
        serviceName: contract.serviceName,
        servicePath: contract.servicePath,
        isReadOnly: contract.isReadOnly,
        canCreate: contract.canCreate,
        actions: contract.actions,
        isNeedsClarification: contract.isNeedsClarification
      },
      artifacts: savedFiori,
      validation: validationResult,
      runRecord
    };
  }

  async validateCapFioriApplication(projectId, options = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const contract = this.capContractExtractor.extract(project);
    const allArts = Object.values(project.artifactRegistry?.artifacts || {});
    const fioriArtifacts = Array.isArray(options.artifacts)
      ? options.artifacts
      : allArts.filter((a) => String(a.filePath || '').startsWith(`app/${contract.appSlug}/`));
    const capArtifacts = allArts.filter((a) => !String(a.filePath || '').startsWith('app/'));

    const validationResult = await this.capValidator.validate({
      fioriArtifacts,
      capArtifacts,
      contract,
      verifyRuntime: options.verifyRuntime !== false
    });

    if (options.persist === true) {
      await this.projectStore.updateProject(projectId, { fioriValidationReport: validationResult }, userContext);
    }

    return { success: true, projectId, validation: validationResult };
  }

  async getCapFioriArtifacts(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const artifacts = Object.values(project.artifactRegistry?.artifacts || {}).filter(
      (a) => String(a.filePath || '').startsWith('app/') && a.filePath !== 'app/.gitkeep'
    );
    return { success: true, projectId, artifacts };
  }

  async getCapFioriValidation(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    return { success: true, projectId, validation: project.fioriValidationReport || null };
  }

  async getCapFioriHistory(projectId, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const history = (project.artifactRegistry?.generationRuns || []).filter(
      (r) => String(r.phase || '').includes('CAP_FIORI')
    );
    return { success: true, projectId, history };
  }
}

export const defaultFioriGeneratorEngine = new FioriGeneratorEngine();
