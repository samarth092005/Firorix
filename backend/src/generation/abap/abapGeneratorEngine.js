/**
 * Fiorify — GEN-05: ABAP Generator Engine
 *
 * Orchestrates deterministic ABAP/RAP artifact generation for S/4HANA 2023 Clean Core:
 * Tables -> CDS View Entities -> Behavior Definitions -> Implementation Skeletons ->
 * Service Definitions -> Service Binding Proposals -> DCL -> Documentation.
 */

import { generatePersistenceTables } from './persistenceTableGenerator.js';
import { generateCdsEntities } from './cdsViewEntityGenerator.js';
import { generateBehaviorDefinition } from './rapBehaviorGenerator.js';
import { generateBehaviorImplementationClass, generateBehaviorImplementationClassHybrid } from './behaviorClassGenerator.js';
import { generateServiceDefinition } from './serviceDefinitionGenerator.js';
import { generateServiceBindingProposal } from './serviceBindingProposalGenerator.js';
import { generateDclAccessControl } from './dclAccessControlGenerator.js';
import { generateAbapDocumentation } from './abapDocumentationGenerator.js';
import { ArtifactRegistry } from '../artifacts/artifactRegistry.js';
import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { defaultArchitectureDecisionEngine } from '../architecture/architectureDecisionEngine.js';
import { LIFECYCLE_STATUSES } from '../contracts/generationProjectContract.js';
import { domainModelToDataModelSpec } from '../datamodel/dataModelService.js';
import { sanitizeCustomDataModel } from '../validation/inputGuardrails.js';
import { buildBlueprintFromProject } from '../blueprint/blueprintBuilder.js';

export class AbapGeneratorEngine {
  constructor(projectStore = defaultGenerationProjectStore, archEngine = defaultArchitectureDecisionEngine) {
    this.projectStore = projectStore;
    this.archEngine = archEngine;
  }

  /**
   * Generates all ABAP RAP artifacts for a project.
   *
   * @param {string} projectId
   * @param {Object} [options] - { forceOverwrite: boolean, overrides: Object }
   * @param {Object} [userContext]
   * @returns {Object} Generation result summary
   */
  async generateAbapArtifacts(projectId, options = {}, userContext = null) {
    const project = await this.projectStore.getProject(projectId, userContext);
    if (!project) {
      const err = new Error(`Generation project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    // Server-side Requirements Confirmation & Conflict Gate (Sprint 2)
    const activeReqs = (project.requirementsSpec?.items || []).filter((r) => !r.isSuperseded);
    const confirmedOrApproved = activeReqs.filter((r) => r.status === 'CONFIRMED' || r.status === 'APPROVED');
    const criticalConflicts = (project.requirementsSpec?.conflicts || []).filter((c) => c.severity === 'CRITICAL');
    if (activeReqs.length > 0 && confirmedOrApproved.length === 0) {
      const err = new Error('Cannot generate backend artifacts: at least one requirement must be CONFIRMED or APPROVED.');
      err.code = 'BAD_REQUEST';
      throw err;
    }
    if (criticalConflicts.length > 0) {
      const err = new Error(`Cannot generate backend artifacts: ${criticalConflicts.length} unresolved critical requirement contradiction(s) detected.`);
      err.code = 'BAD_REQUEST';
      throw err;
    }

    // Sync from domainModelSpec if dataModelSpec is empty (Single Canonical Model)
    if ((!project.dataModelSpec?.entities || project.dataModelSpec.entities.length === 0) && project.domainModelSpec?.entities?.length > 0) {
      const synced = domainModelToDataModelSpec(project.domainModelSpec);
      if (synced) {
        project.dataModelSpec = synced;
      }
    }

    // Apply central input parameter guardrails for Custom Z* and STANDARD_NO_APP projects
    if (
      project.generationMode === 'CUSTOM_EVIDENCE' ||
      project.generationMode === 'STANDARD_NO_APP' ||
      /^[ZY]/i.test(String(project.sourceTransactionCode || ''))
    ) {
      project.dataModelSpec = sanitizeCustomDataModel(project.dataModelSpec);
    }

    // Verify architecture spec exists or evaluate on-the-fly
    let architecture = project.architectureSpec;
    if (!architecture || architecture.status === 'EMPTY' || !architecture.selectedProfile) {
      architecture = this.archEngine.evaluate(project, options.overrides || {});
      project.architectureSpec = architecture;
    }

    if (architecture.selectedProfile === 'ARCHITECTURE_REVIEW_REQUIRED') {
      const err = new Error('Cannot generate ABAP artifacts: Architecture review required. Data model or confirmed requirements are incomplete.');
      err.code = 'BAD_REQUEST';
      err.issues = architecture.unresolvedDesignDecisions;
      throw err;
    }

    // #10: Build shared AppBlueprint v2 naming contract on-the-fly so ABAP & Fiori share exact names
    if (!architecture.blueprint && (project.dataModelSpec?.entities || []).length > 0) {
      const bpEntities = (project.dataModelSpec.entities || [])
        .filter((e) => e.entityType !== 'REFERENCE')
        .map((e, idx) => ({
          name: e.entityName || e.name || (idx === 0 ? 'Header' : `Item${idx}`),
          role: (e.entityType === 'ROOT' || e.isRoot || idx === 0) ? 'root' : 'item',
          label: e.label || e.entityName || e.name,
          ...(e.parent || e.parentEntity ? { parent: e.parent || e.parentEntity } : {}),
          fields: (e.fields || []).map((f) => ({
            name: f.fieldName || f.name,
            label: f.label || f.fieldName || f.name,
            type: f.dataType || f.type,
            edmType: f.edmType,
            maxLength: f.length || f.maxLength,
            precision: f.precision,
            scale: f.scale ?? f.decimals,
          })),
        }));
      if (bpEntities.length > 0) {
        architecture.blueprint = buildBlueprintFromProject({
          tcode: String(project.sourceTransactionCode || project.projectId || 'ZCUSTOM').toUpperCase(),
          title: project.projectName || project.title || project.sourceTransactionCode,
          actions: project.dataModelSpec?.actions || project.requirementsSpec?.uiPreferences?.customActions || [],
          entities: bpEntities,
        });
      }
    }

    const generatedArtifacts = [];

    // 1. Persistence Tables (skip CREATE TABLE DDL for existing S21 Z-tables)
    const hasOnlyExistingTables = (project.dataModelSpec?.entities || []).length > 0 &&
      (project.dataModelSpec?.entities || []).every((e) => e.persistenceStrategy === 'EXISTING_TABLE');
    const tables = hasOnlyExistingTables ? [] : generatePersistenceTables(project, architecture);
    generatedArtifacts.push(...tables);

    // 2. CDS View Entities (Interface, Projection, MDE)
    const cdsEntities = generateCdsEntities(project, architecture);
    generatedArtifacts.push(...cdsEntities);

    // 3. RAP Behavior Definition
    const bdefs = generateBehaviorDefinition(project, architecture);
    generatedArtifacts.push(...bdefs);

    // 4. Behavior Implementation Class Skeleton (Hybrid AI EML when enabled, deterministic fallback otherwise)
    if (bdefs.length > 0) {
      const useHybrid = options.useHybridAi === true || process.env.FIORIFY_HYBRID_ABAP_AI === 'true';
      const classSkeleton = useHybrid
        ? await generateBehaviorImplementationClassHybrid(project, architecture, undefined, {
            aiOverrides: options.aiOverrides,
            apiKey: options.apiKey
          })
        : generateBehaviorImplementationClass(project, architecture, { aiOverrides: options.aiOverrides });
      generatedArtifacts.push(...classSkeleton);
    }

    // 5. Service Definition
    const srvd = generateServiceDefinition(project, architecture);
    generatedArtifacts.push(...srvd);

    // 6. Service Binding Proposal
    const srvb = generateServiceBindingProposal(project, architecture);
    generatedArtifacts.push(...srvb);

    // 7. DCL Access Control
    const dcl = generateDclAccessControl(project, architecture);
    generatedArtifacts.push(...dcl);

    // 8. ABAP Documentation
    const docs = generateAbapDocumentation(project, architecture, generatedArtifacts);
    generatedArtifacts.push(...docs);

    // 9. abapGit Repository & Package Descriptors
    const targetPackage = (project.targetPackage || 'ZCUSTOM_CORE').toUpperCase();
    const escXml = (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    generatedArtifacts.push(
      createAbapArtifact({
        projectId: project.projectId,
        artifactType: ABAP_ARTIFACT_TYPES.ABAP_DOCUMENTATION,
        objectName: 'ABAPGIT_CONFIG',
        filePath: '.abapgit.xml',
        language: 'XML',
        content: `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0">\n  <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n    <asx:values>\n      <DATA>\n        <MASTER_LANGUAGE>E</MASTER_LANGUAGE>\n        <STARTING_FOLDER>/src/</STARTING_FOLDER>\n        <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>\n      </DATA>\n    </asx:values>\n  </asx:abap>\n</abapGit>\n`
      }),
      createAbapArtifact({
        projectId: project.projectId,
        artifactType: ABAP_ARTIFACT_TYPES.ABAP_DOCUMENTATION,
        objectName: `${targetPackage}_DEVC`,
        filePath: `src/package.devc.xml`,
        language: 'XML',
        content: `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_DEVC" serializer_version="v1.0.0">\n  <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n    <asx:values>\n      <DEVC>\n        <CTEXT>${escXml(project.projectName || 'Fiorify Generated Clean Core Package')}</CTEXT>\n      </DEVC>\n    </asx:values>\n  </asx:abap>\n</abapGit>\n`
      })
    );

    const rootEntity = project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
    const rootKey = (rootEntity?.fields || []).find((f) => f.isKey);
    const cleanRoot = (rootEntity?.name || 'CUSTOM')
      .replace(/^(Z_I_|Z_C_|ZI_|ZC_|Z_)/i, '')
      .replace(/[^a-zA-Z0-9_]/g, '')
      .toUpperCase() || 'CUSTOM';
    generatedArtifacts.push(
      createAbapArtifact({
        projectId: project.projectId,
        artifactType: ABAP_ARTIFACT_TYPES.ABAP_DOCUMENTATION,
        objectName: `ZUI_${cleanRoot}_O4_SRVB`,
        filePath: `src/srvb/zui_${cleanRoot.toLowerCase()}_o4.srvb.xml`,
        language: 'XML',
        content: `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_SRVB" serializer_version="v1.0.0">\n  <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n    <asx:values>\n      <SRVB>\n        <METADATA><NAME>ZUI_${cleanRoot}_O4</NAME><TYPE>SRVB/SVB</TYPE></METADATA>\n        <CONTENT><BIND_TYPE_IMPL><NAME>ODATA_V4_UI</NAME></BIND_TYPE_IMPL><SERVICES><item><NAME>ZUI_${cleanRoot}</NAME></item></SERVICES></CONTENT>\n      </SRVB>\n    </asx:values>\n  </asx:abap>\n</abapGit>\n`
      })
    );
    if (rootKey && rootKey.type !== 'sysuuid_x16') {
      const nrobName = `Z${cleanRoot.slice(0, 9)}`.toUpperCase();
      const enquName = `EZ_${cleanRoot.slice(0, 13)}`.toUpperCase();
      generatedArtifacts.push(
        createAbapArtifact({
          projectId: project.projectId,
          artifactType: ABAP_ARTIFACT_TYPES.ABAP_DOCUMENTATION,
          objectName: nrobName,
          filePath: `src/objects/${nrobName.toLowerCase()}.nrob.xml`,
          language: 'XML',
          content: `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_NROB" serializer_version="v1.0.0">\n  <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n    <asx:values><ATTRIBUTES><OBJECT>${nrobName}</OBJECT><DOMLEN>CHAR10</DOMLEN></ATTRIBUTES></asx:values>\n  </asx:abap>\n</abapGit>\n`
        }),
        createAbapArtifact({
          projectId: project.projectId,
          artifactType: ABAP_ARTIFACT_TYPES.ABAP_DOCUMENTATION,
          objectName: enquName,
          filePath: `src/objects/${enquName.toLowerCase()}.enqu.xml`,
          language: 'XML',
          content: `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_ENQU" serializer_version="v1.0.0">\n  <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n    <asx:values><DD25V><VIEWNAME>${enquName}</VIEWNAME><DDTEXT>Lock Object for ${cleanRoot}</DDTEXT></DD25V></asx:values>\n  </asx:abap>\n</abapGit>\n`
        })
      );
    }

    // Filter to selective target artifact if requested
    let artifactsToCommit = generatedArtifacts;
    if (options.artifactId) {
      const match = generatedArtifacts.filter(
        (a) => a.artifactId === options.artifactId ||
               a.filePath === options.artifactId ||
               a.objectName === options.artifactId
      );
      if (match.length > 0) {
        artifactsToCommit = match;
      }
    }

    // Commit generated artifacts into the authoritative registry
    const runRecord = ArtifactRegistry.commitArtifacts(project, artifactsToCommit, {
      forceOverwrite: options.forceOverwrite === true,
      phase: options.artifactId ? `GEN_05_SELECTIVE_${options.artifactId}` : 'GEN_05_ABAP'
    });

    // Advance project lifecycle status cleanly to GENERATED (stepping through intermediate states if needed)
    if (project.lifecycleStatus === LIFECYCLE_STATUSES.DATA_MODEL_VALIDATED) {
      await this.projectStore.updateProject(projectId, {
        lifecycleStatus: LIFECYCLE_STATUSES.READY_FOR_ARCHITECTURE,
        isEngineOperation: true
      }, userContext);
    }
    if ([
      LIFECYCLE_STATUSES.DATA_MODEL_VALIDATED,
      LIFECYCLE_STATUSES.READY_FOR_ARCHITECTURE,
      LIFECYCLE_STATUSES.DESIGN_IN_PROGRESS
    ].includes(project.lifecycleStatus)) {
      await this.projectStore.updateProject(projectId, {
        lifecycleStatus: LIFECYCLE_STATUSES.READY_FOR_GENERATION,
        isEngineOperation: true
      }, userContext);
    }
    const newStatus = LIFECYCLE_STATUSES.GENERATED;

    const updated = await this.projectStore.updateProject(projectId, {
      artifactRegistry: project.artifactRegistry,
      architectureSpec: architecture,
      lifecycleStatus: newStatus,
      isEngineOperation: true,
      author: userContext?.name || 'Lead Architect',
      actorId: userContext?.id || 'USR-LOCAL',
      activityAction: 'ABAP_GENERATED',
      activityDetails: {
        totalArtifacts: generatedArtifacts.length,
        runId: runRecord.runId,
        profile: architecture.selectedProfile,
        preservedManualEdits: runRecord.preservedManualEditsCount
      }
    }, userContext);

    const registry = ArtifactRegistry.getRegistry(updated);

    return {
      success: true,
      projectId,
      totalGenerated: generatedArtifacts.length,
      artifacts: Object.values(registry.artifacts).filter((a) => a.language === 'ABAP' || a.artifactType.startsWith('RAP_') || a.artifactType.startsWith('CDS_') || a.artifactType === 'DDL_SOURCE' || a.objectName === 'README_ABAP'),
      runRecord,
      lifecycleStatus: updated.lifecycleStatus
    };
  }
}

export const defaultAbapGeneratorEngine = new AbapGeneratorEngine();
