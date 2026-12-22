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
import { generateDesignDrivenUi5App, toArtifacts } from './designDrivenUi5Generator.js';
import { validateDesignDrivenUi5 } from './designDrivenUi5Validator.js';
import { resolveLockfile } from '../runtime/dependencyToolchain.js';
import { ApplicationReleaseService } from '../runtime/applicationReleaseService.js';
import { buildBlueprintFromProject } from '../blueprint/blueprintBuilder.js';
import { emitFioriAppFiles } from '../blueprint/blueprintFioriEmitter.js';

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
    const tcodeUpper = String(project.sourceTransactionCode || project.sourceTcode || project.tcode || '').trim().toUpperCase();
    if (!uiPrefs.floorplan) {
      if (/^(ST22|ST03N|ST04|ST05|FBL[135]N|MB51|KOB1|KSB1)$/.test(tcodeUpper)) {
        uiPrefs.floorplan = 'ANALYTICAL_LIST_PAGE';
      } else if (/^(SM37|SM12|SM13|SM21|SLG1|SM50|SM66|SM04|AL08|QA32|MD04)$/.test(tcodeUpper)) {
        uiPrefs.floorplan = 'WORKLIST';
      } else {
        uiPrefs.floorplan = architecture?.uiPattern || 'LIST_REPORT_OBJECT_PAGE';
      }
    }
    const effectiveFloorplan = String(uiPrefs.floorplan || '').toUpperCase();
    const isBlueprintFloorplan =
      uiConfig.useLegacyFiori !== true &&
      String(uiConfig.uiType || '').toUpperCase() !== 'FREESTYLE' &&
      ['LIST_REPORT_OBJECT_PAGE', 'WORKLIST', 'FORM_ENTRY_OBJECT_PAGE', 'ANALYTICAL_LIST_PAGE'].includes(effectiveFloorplan);
    const isFreestylePattern =
      !isBlueprintFloorplan && (
        String(uiConfig.uiType || '').toUpperCase() === 'FREESTYLE' ||
        effectiveFloorplan === 'WORKLIST' ||
        effectiveFloorplan === 'ANALYTICAL_LIST_PAGE' ||
        effectiveFloorplan === 'OVERVIEW_PAGE' ||
        effectiveFloorplan === 'FREESTYLE_WIZARD'
      );

    const fioriArtifacts = [];
    const rootEntity = project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];

    // Primary path: AppBlueprint v2 Modular Fiori Elements V4 Compiler
    let blueprintEmitted = false;
    if (isBlueprintFloorplan && (project.dataModelSpec?.entities || []).length > 0) {
      const bpInput = {
        tcode: tcodeUpper || project.projectId,
        title: uiPrefs.pageTitle || project.projectName || project.title || `Manage ${tcodeUpper || project.projectId}`,
        description: project.description || `Fiori Elements V4 application for ${tcodeUpper || project.projectId}`,
        floorplan: effectiveFloorplan,
        defaultCurrency: uiConfig.defaultCurrency || uiPrefs.defaultCurrency || project.defaultCurrency || 'INR',
        ui5Version: uiPrefs.ui5Version || '1.120.0',
        uxFeatures: {
          sectionLayout: uiPrefs.objectPageStyle === 'TABS' ? 'Tabs' : 'Page',
          selectionMode: uiPrefs.bulkActions === false ? 'Single' : 'Multi',
        },
        actions: project.dataModelSpec?.actions || uiPrefs.customActions || project.actions || [],
        valueHelps: project.dataModelSpec?.valueHelps || project.valueHelps || [],
        lifecycle: project.dataModelSpec?.lifecycle || project.lifecycle || undefined,
        validations: project.dataModelSpec?.validations || project.validations || [],
        entities: (project.dataModelSpec?.entities || [])
          .filter((e) => e.entityType !== 'REFERENCE')
          .map((e, idx) => ({
            name: e.entityName || e.name || (idx === 0 ? 'Header' : `Item${idx}`),
            role: (e.entityType === 'ROOT' || e.isRoot || idx === 0) ? 'root' : 'item',
            label: e.label || e.entityName || e.name,
            labelPlural: e.labelPlural || `${e.label || e.entityName || e.name}s`,
            ...(e.parent || e.parentEntity ? { parent: e.parent || e.parentEntity } : {}),
            fields: (e.fields || []).map((f) => ({
              name: f.fieldName || f.name,
              label: f.label || f.fieldName || f.name,
              edmType: f.edmType,
              type: f.dataType || f.type,
              maxLength: f.length || f.maxLength,
              precision: f.precision,
              scale: f.scale ?? f.decimals,
              semanticRole: f.semanticRole,
              currencyRef: f.currencyRef || f.cukyField,
              unitRef: f.unitRef || f.unitField,
              mandatory: Boolean(f.isMandatory || f.mandatory),
              semanticKey: Boolean(f.isSemanticKey || f.semanticKey),
            })),
          })),
      };
      const blueprint = buildBlueprintFromProject(bpInput);
      const emittedBp = emitFioriAppFiles(blueprint);
      for (const [relPath, fileContent] of Object.entries(emittedBp.files)) {
        const mappedPath = relPath.startsWith('app/') ? relPath.slice(4) : relPath;
        const artType = mappedPath.endsWith('manifest.json')
          ? FIORI_ARTIFACT_TYPES.FIORI_MANIFEST
          : mappedPath.endsWith('annotation.xml')
          ? FIORI_ARTIFACT_TYPES.FIORI_ANNOTATIONS
          : mappedPath.endsWith('index.html')
          ? FIORI_ARTIFACT_TYPES.FIORI_INDEX
          : mappedPath.endsWith('Component.js')
          ? FIORI_ARTIFACT_TYPES.FIORI_COMPONENT
          : mappedPath.endsWith('i18n.properties')
          ? FIORI_ARTIFACT_TYPES.FIORI_I18N
          : FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION;
        fioriArtifacts.push(createFioriArtifact({
          projectId: project.projectId,
          artifactType: artType,
          objectName: mappedPath.split('/').pop(),
          filePath: mappedPath,
          content: fileContent,
          language: mappedPath.endsWith('.xml') ? 'XML' : mappedPath.endsWith('.js') ? 'JS' : mappedPath.endsWith('.html') ? 'HTML' : mappedPath.endsWith('.yaml') ? 'YAML' : mappedPath.endsWith('.md') ? 'MARKDOWN' : 'JSON',
          sourceEntityIds: rootEntity ? [rootEntity.entityId] : [],
        }));
      }
      project.blueprintSpec = blueprint;
      blueprintEmitted = true;
    }

    if (!blueprintEmitted) {
      if (isFreestylePattern) {
        fioriArtifacts.push(...generateFreestyleUi5Artifacts(project, architecture, uiPrefs));
      } else {
        // Legacy fallback path (when useLegacyFiori === true or project has no entities yet)
        const manifest = generateFioriManifest(project, architecture, uiPrefs);
        if (manifest) fioriArtifacts.push(manifest);
        const annotations = generateFioriAnnotationsXml(project, architecture, uiPrefs);
        if (annotations) fioriArtifacts.push(annotations);
      }

      const scaffolding = generateFioriProjectScaffolding(project, architecture, uiPrefs);
      fioriArtifacts.push(...scaffolding);
    }

    // 4. QUnit Test Scaffolding + Optional TypeScript UI5 config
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

    // 5. Prune obsolete floorplan artifacts when switching between Freestyle and Fiori Elements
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

    // Protect CAP backend root package.json / package-lock.json from being overwritten by legacy Fiori scaffolding
    const existingArtifacts = Object.values(project.artifactRegistry?.artifacts || {}).filter((a) => a && a.status !== 'RETIRED');
    const hasCapBackend = existingArtifacts.some((a) =>
      a.artifactType === 'CAP_PACKAGE_JSON' ||
      a.artifactType === 'CAP_SERVICE_CDS' ||
      (a.filePath === 'package.json' && typeof a.content === 'string' && (a.content.includes('@sap/cds') || a.content.includes('"workspaces"')))
    );
    const artifactsToCommit = hasCapBackend
      ? fioriArtifacts.filter((a) => a.filePath !== 'package.json' && a.filePath !== 'package-lock.json')
      : fioriArtifacts;

    // Commit generated artifacts into the shared registry
    const runRecord = ArtifactRegistry.commitArtifacts(project, artifactsToCommit, {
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
   * Generates a complete AppBlueprint-driven SAPUI5 1.120.0 Fiori Elements V4 app package.
   */
  async generateFromBlueprint(projectId, uiConfig = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    const blueprint = project.blueprintSpec || buildBlueprintFromProject({
      tcode: project.sourceTransactionCode || project.sourceTcode || project.tcode || project.projectId,
      title: project.projectName || project.title,
      defaultCurrency: uiConfig.defaultCurrency || project.defaultCurrency || 'INR',
      entities: (project.dataModelSpec?.entities || []).map((e, idx) => ({
        name: e.entityName || e.name || (idx === 0 ? 'Header' : `Item${idx}`),
        role: (e.entityType === 'ROOT' || e.isRoot || idx === 0) ? 'root' : 'item',
        label: e.label || e.entityName || e.name,
        fields: e.fields || [],
      })),
    });
    const emitted = emitFioriAppFiles(blueprint);
    const artifacts = Object.entries(emitted.files).map(([filePath, content]) =>
      createFioriArtifact({
        projectId: project.projectId,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
        objectName: filePath.split('/').pop(),
        filePath,
        content,
        language: filePath.endsWith('.xml') ? 'XML' : filePath.endsWith('.js') ? 'JS' : filePath.endsWith('.html') ? 'HTML' : 'JSON',
      })
    );
    return { success: true, projectId, blueprint, defaultCurrency: emitted.defaultCurrency, routeCount: emitted.routeCount, artifacts };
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

    if (/^[ZY]/i.test(String(project.sourceTransactionCode || "").trim()) && project.applicationSpec && project.domainModelSpec?.applicationSemantics) {
      return this._generateDesignDrivenUi(project, options, userContext);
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


  /**
   * Sprint 11: SAPUI5 application from the approved specification + application
   * design (spec-driven CAP projects). Validates statically, resolves the npm
   * lockfile for backend + frontend workspaces, commits through the artifact
   * registry (customer edits preserved) and records a generation release.
   */
  async _generateDesignDrivenUi(project, options = {}, userContext = null) {
    const projectId = project.projectId;
    const contract = this.capContractExtractor.extractFromDesign(project);
    const { files, report } = generateDesignDrivenUi5App(contract);
    const validation = validateDesignDrivenUi5({ files, contract, report });
    const registry = ArtifactRegistry.getRegistry(project);
    if (!validation.isValid) {
      registry.generationRuns.push({
        runId: `RUN-UI5-FAIL-${Date.now()}`, projectId, phase: 'SPRINT_11_UI5', startedAt: new Date().toISOString(), completedAt: new Date().toISOString(),
        result: 'FAILED', errors: validation.findings.filter((f) => f.severity === 'ERROR'), warnings: validation.findings.filter((f) => f.severity !== 'ERROR')
      });
      await this.projectStore.updateProject(projectId, { artifactRegistry: registry, fioriValidationReport: validation, isEngineOperation: true }, userContext);
      const err = new Error(`SAPUI5 application validation failed with ${validation.errorsCount} error(s).`);
      err.code = 'FIORI_VALIDATION_FAILED';
      err.issues = validation.findings;
      throw err;
    }

    // npm lockfile for root (CAP) + app workspace, so preview and ZIP install identical versions
    const rootPkg = Object.values(registry.artifacts).find((a) => a.filePath === 'package.json' && a.status !== 'RETIRED');
    const uiPkg = files.find(([p]) => p === `app/${contract.appSlug}/package.json`);
    let lockfile = { status: 'SKIPPED' };
    if (options.resolveLockfile !== false && rootPkg && uiPkg) {
      lockfile = await resolveLockfile([{ path: 'package.json', content: rootPkg.content }, { path: uiPkg[0], content: uiPkg[1] }]);
      if (lockfile.status === 'RESOLVED') {
        files.push(['package-lock.json', lockfile.content, 'CAP_LOCKFILE', 'JSON']);
      } else {
        validation.findings.push({ code: 'LOCKFILE_UNRESOLVED', severity: 'WARNING', message: `The npm lockfile could not be resolved (registry unreachable?): ${String(lockfile.error || '').slice(0, 300)}` });
        validation.warningsCount += 1;
      }
    }

    const artifacts = toArtifacts(files, {
      projectId,
      upstreamHashes: contract.upstreamHashes,
      sourceRequirementIds: [...new Set((contract.spec.entities || []).flatMap((e) => e.sourceRequirementIds || []))],
      sourceEntityIds: contract.entitySets.map((e) => e.entityName)
    });
    for (const a of artifacts) if (a.filePath === 'package-lock.json') a.dependencies = ['package.json', `app/${contract.appSlug}/package.json`];

    // Files of an earlier UI generation that this generation no longer produces are retired
    // (kept in the registry for history, excluded from preview/export). Customer-modified
    // files are never retired silently.
    const produced = new Set(artifacts.map((a) => a.filePath));
    const retired = [];
    const keptModified = [];
    for (const a of Object.values(registry.artifacts)) {
      if (!String(a.filePath || '').startsWith('app/') || produced.has(a.filePath) || a.status === 'RETIRED') continue;
      if (a.manualEditStatus === 'MODIFIED') { keptModified.push(a.filePath); continue; }
      a.status = 'RETIRED';
      a.retiredAt = new Date().toISOString();
      a.retiredReason = 'Not produced by the design-driven SAPUI5 generation.';
      retired.push(a.filePath);
    }

    const runRecord = ArtifactRegistry.commitArtifacts(project, artifacts, { forceOverwrite: options.forceOverwrite === true, phase: 'SPRINT_11_UI5' });
    runRecord.appSlug = contract.appSlug;
    runRecord.technology = report.technology;
    runRecord.retiredFiles = retired;
    runRecord.keptCustomerModifiedFiles = keptModified;
    runRecord.lockfile = { status: lockfile.status, cacheKey: lockfile.cacheKey || null };
    runRecord.validationStatus = validation.status;
    runRecord.sourceSpec = { specId: contract.spec.specId, version: contract.spec.version, contentHash: contract.spec.contentHash };
    for (const id of runRecord.generatedArtifactIds) if (registry.artifacts[id]) registry.artifacts[id].validationStatus = validation.status;
    const fioriConfig = {
      ...(project.fioriConfig || {}),
      appId: contract.appId,
      appSlug: contract.appSlug,
      technology: report.technology,
      framework: report.framework,
      floorplans: (contract.design.floorplans || []).map((f) => ({ entity: f.entity, floorplan: f.floorplan })),
      serviceName: contract.serviceName,
      servicePath: contract.servicePath,
      isReadOnly: false,
      generationReport: report,
      lockfile: runRecord.lockfile,
      sourceSpec: runRecord.sourceSpec,
      designVersion: contract.design.version,
      generatedAt: runRecord.completedAt
    };
    await this.projectStore.updateProject(projectId, { artifactRegistry: registry, fioriValidationReport: validation, fioriConfig, isEngineOperation: true }, userContext);
    const releases = new ApplicationReleaseService({ projectStore: this.projectStore });
    const { release } = await releases.resolveRelease(projectId, userContext, { reason: 'UI_GENERATED' });
    const updated = await this.projectStore.getProject(projectId, userContext);
    const savedUi = Object.values(updated.artifactRegistry?.artifacts || {}).filter((a) => String(a.filePath || '').startsWith(`app/${contract.appSlug}/`) && a.status !== 'RETIRED');
    return {
      success: true,
      projectId,
      contract: {
        appId: contract.appId,
        appSlug: contract.appSlug,
        technology: report.technology,
        framework: report.framework,
        floorplans: fioriConfig.floorplans,
        serviceName: contract.serviceName,
        servicePath: contract.servicePath,
        isReadOnly: false,
        canCreate: Object.values(contract.spec.authorizations || []).some((g) => g.grants.includes('CREATE')),
        actions: report.actions,
        sourceSpec: runRecord.sourceSpec
      },
      artifacts: savedUi,
      report,
      validation,
      runRecord,
      release: { generationId: release.generationId, sourceFingerprint: release.sourceFingerprint, fileCount: release.fileCount, changes: release.changes }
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
