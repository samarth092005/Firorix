/**
 * FioriX — Sprint 5A: CAP-Fiori Contract & Governance Extractor
 *
 * Enforces full upstream approval & freshness gates across:
 *   RequirementsSpec (Sprint 2) -> DomainModelSpec (Sprint 3A)
 *   -> db/schema.cds (Sprint 3B/3C) -> srv/service.cds + CAP Backend (Sprint 4)
 *
 * Extracts the exact OData V4 service contract from compiled @sap/cds CSN,
 * domainModelSpec, and approved requirementsSpec without inventing fields or actions.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import { DomainIntelligenceEngine } from '../domain/domainIntelligenceEngine.js';
import { computeSha256 } from '../abap/abapArtifactContract.js';
import { defaultCapServiceDefinitionGenerator } from '../cap/capServiceDefinitionGenerator.js';
import { APP_SPEC_STATUSES, specContent, stableHash } from '../specification/applicationSpecContract.js';

const require = createRequire(import.meta.url);
const cds = require('@sap/cds');
const commonCdsContent = fs.readFileSync(require.resolve('@sap/cds/common.cds'), 'utf8');

function mapCsnTypeToEdm(cdsType = '') {
  const t = String(cdsType).replace(/^cds\./, '');
  const map = {
    UUID: 'Edm.Guid',
    String: 'Edm.String',
    LargeString: 'Edm.String',
    Integer: 'Edm.Int32',
    Int64: 'Edm.Int64',
    Decimal: 'Edm.Decimal',
    Double: 'Edm.Double',
    Boolean: 'Edm.Boolean',
    Date: 'Edm.Date',
    Time: 'Edm.TimeOfDay',
    DateTime: 'Edm.DateTimeOffset',
    Timestamp: 'Edm.DateTimeOffset'
  };
  return map[t] || 'Edm.String';
}


/**
 * Authoritative OData entity sets of `serviceName` from compiled CSN, enriched
 * with labels / roles from the domain model. Shared by the legacy contract and
 * the design-driven contract.
 */
export function entitySetsFromCsn(csn, serviceName, domainModelSpec, serviceReadOnly = false) {
  const capProfile = { isReadOnly: serviceReadOnly };
  const domainEntitiesByName = new Map(
    domainModelSpec.entities.map((e) => [e.name, e])
  );

  const entitySets = [];
  for (const [fullName, def] of Object.entries(csn.definitions || {})) {
    if (def.kind !== 'entity' || !fullName.startsWith(`${serviceName}.`)) continue;
    const entityName = fullName.slice(serviceName.length + 1);
    const domEnt = domainEntitiesByName.get(entityName) || {};
    const domAttrsByName = new Map((domEnt.attributes || []).map((a) => [a.name, a]));

    const properties = [];
    const navigations = [];
    const keys = [];

    for (const [elName, elDef] of Object.entries(def.elements || {})) {
      if (['createdAt', 'createdBy', 'modifiedAt', 'modifiedBy'].includes(elName)) continue;
      if (elDef.type === 'cds.Association' || elDef.type === 'cds.Composition') {
        const targetShort = String(elDef.target || '').split('.').pop();
        navigations.push({
          name: elName,
          kind: elDef.type === 'cds.Composition' ? 'Composition' : 'Association',
          targetEntity: targetShort,
          isMany: Boolean(elDef.cardinality && (elDef.cardinality.max === '*' || Number(elDef.cardinality.max) > 1))
        });
        continue;
      }
      const domAttr = domAttrsByName.get(elName) || {};
      const isKey = Boolean(elDef.key);
      if (isKey) keys.push(elName);

      properties.push({
        name: elName,
        label: domAttr.label || elName.replace(/([a-z])([A-Z])/g, '$1 $2'),
        cdsType: String(elDef.type || 'cds.String').replace(/^cds\./, ''),
        edmType: mapCsnTypeToEdm(elDef.type),
        length: elDef.length || domAttr.length || null,
        isKey,
        mandatory: Boolean(domAttr.mandatory || elDef['@mandatory'] || elDef.notNull),
        semanticRole: domAttr.semanticRole || (isKey ? 'KEY' : elName.toLowerCase().includes('status') ? 'STATUS' : null)
      });
    }

    const actions = Object.entries(def.actions || {}).map(([actName, actDef]) => ({
      name: actName,
      params: Object.keys(actDef.params || {})
    }));

    entitySets.push({
      entityName,
      fullName,
      role: domEnt.role || (entitySets.length === 0 ? 'PRIMARY' : 'CHILD'),
      provenance: domEnt.provenance || 'UNKNOWN',
      sourceRequirementIds: Array.isArray(domEnt.sourceRequirementIds) ? domEnt.sourceRequirementIds : [],
      isReadOnly: Boolean(def['@readonly'] || capProfile.isReadOnly || domEnt.role === 'REFERENCE'),
      keys,
      properties,
      navigations,
      actions
    });
  }

  return entitySets;
}

export class CapFioriContractExtractor {
  constructor(options = {}) {
    this.domainEngine = options.domainEngine || new DomainIntelligenceEngine();
    this.serviceDefGen = options.serviceDefGen || defaultCapServiceDefinitionGenerator;
  }

  /**
   * Validates upstream governance & freshness and extracts the CAP-Fiori contract.
   */
  extract(project) {
    if (!project) {
      const err = new Error('Generation project is required.');
      err.code = 'NOT_FOUND';
      throw err;
    }

    // 1. Sprint 2 Requirements approval + specVersion + critical contradiction gate
    this.domainEngine.assertRequirementsApproved(project);

    const reqSpec = project.requirementsSpec || {};
    const currentReqVer = reqSpec.specVersion || 1;
    const domainModelSpec = project.domainModelSpec;

    // 2. Sprint 3A DomainModelSpec existence & freshness
    if (!domainModelSpec || !Array.isArray(domainModelSpec.entities) || domainModelSpec.entities.length === 0) {
      const err = new Error('Cannot generate CAP Fiori app: domainModelSpec is missing.');
      err.code = 'MISSING_DOMAIN_MODEL';
      throw err;
    }
    if (domainModelSpec.sourceRequirementsSpecVersion && domainModelSpec.sourceRequirementsSpecVersion !== currentReqVer) {
      const err = new Error(
        `Cannot generate CAP Fiori app: domainModelSpec is stale (specVersion=${domainModelSpec.sourceRequirementsSpecVersion}, current=${currentReqVer}).`
      );
      err.code = 'STALE_DOMAIN_MODEL';
      throw err;
    }

    // 3. Sprint 3B/3C db/schema.cds existence, validity, & freshness
    const artifacts = Object.values(project.artifactRegistry?.artifacts || {});
    const schemaArt = artifacts.find((a) => a.filePath === 'db/schema.cds' || a.artifactType === 'CAP_CDS_SCHEMA');
    if (!schemaArt || !schemaArt.content) {
      const err = new Error('Cannot generate CAP Fiori app: db/schema.cds is missing. Generate CAP CDS first.');
      err.code = 'MISSING_CDS_SCHEMA';
      throw err;
    }
    if (schemaArt.validationStatus === 'INVALID') {
      const err = new Error('Cannot generate CAP Fiori app: db/schema.cds validation status is INVALID.');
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
      const err = new Error('Cannot generate CAP Fiori app: db/schema.cds is stale relative to domainModelSpec.');
      err.code = 'STALE_CDS_ARTIFACT';
      throw err;
    }

    // 4. Sprint 4 CAP Backend existence, validation, & freshness
    const srvCdsArt = artifacts.find((a) => a.filePath === 'srv/service.cds' || a.artifactType === 'CAP_SERVICE_CDS');
    const pkgArt = artifacts.find((a) => a.filePath === 'package.json' || a.artifactType === 'CAP_PACKAGE_JSON');
    if (!srvCdsArt?.content || !pkgArt?.content) {
      const err = new Error('Cannot generate CAP Fiori app: Sprint 4 CAP backend (srv/service.cds / package.json) is missing.');
      err.code = 'MISSING_CAP_BACKEND';
      throw err;
    }

    const capVal = project.capBackendValidationReport;
    if (!capVal || capVal.isValid !== true) {
      const err = new Error('Cannot generate CAP Fiori app: Sprint 4 CAP backend has not passed validation.');
      err.code = 'INVALID_CAP_BACKEND';
      throw err;
    }

    const cdsSchemaHash = schemaArt.checksum || computeSha256(schemaArt.content);
    if (
      (srvCdsArt.upstreamHashes?.domainModelSpecHash && srvCdsArt.upstreamHashes.domainModelSpecHash !== domHash) ||
      (srvCdsArt.upstreamHashes?.cdsSchemaHash && srvCdsArt.upstreamHashes.cdsSchemaHash !== cdsSchemaHash) ||
      (srvCdsArt.upstreamHashes?.requirementsSpecVersion && srvCdsArt.upstreamHashes.requirementsSpecVersion !== currentReqVer)
    ) {
      const err = new Error('Cannot generate CAP Fiori app: Sprint 4 CAP backend is stale. Re-generate CAP backend first.');
      err.code = 'STALE_CAP_BACKEND';
      throw err;
    }

    // 5. Compile db/schema.cds + srv/service.cds to inspect authoritative CSN contract
    const csn = cds.compile({
      'db/schema.cds': schemaArt.content,
      'srv/service.cds': srvCdsArt.content,
      '@sap/cds/common.cds': commonCdsContent
    });

    const capPkg = JSON.parse(pkgArt.content);
    const capProfile = this.serviceDefGen.analyzeCapabilities(project, domainModelSpec);
    const serviceName = capPkg.fiorix?.serviceName || capProfile.serviceName;
    const servicePath = capPkg.fiorix?.servicePath || capProfile.servicePath;
    const tcode = String(project.sourceTransactionCode || capProfile.tcode || 'CUSTOM').toUpperCase();
    const tcodeSlug = tcode.replace(/[^A-Za-z0-9_]/g, '').toLowerCase() || 'app';
    const appSlug = tcodeSlug.replace(/_/g, '-');

    const entitySets = entitySetsFromCsn(csn, serviceName, domainModelSpec, capProfile.isReadOnly);

    const primaryEntity = entitySets.find((e) => e.role === 'PRIMARY') || entitySets[0];
    const isNeedsClarification = domainModelSpec.status === 'NEEDS_CLARIFICATION';

    // Select business-appropriate floorplan
    let floorplan = 'LIST_REPORT_OBJECT_PAGE';
    if (isNeedsClarification) {
      floorplan = 'CLARIFICATION_LIMITED_VIEW';
    } else if (!capProfile.isReadOnly && (capProfile.canCreate || capProfile.actions.length > 0)) {
      floorplan = 'TRANSACTIONAL_WORKFLOW';
    }

    const upstreamHashes = {
      requirementsSpecHash: computeSha256(JSON.stringify(reqSpec)),
      domainModelSpecHash: domHash,
      cdsSchemaHash,
      serviceCdsHash: srvCdsArt.checksum || computeSha256(srvCdsArt.content),
      requirementsSpecVersion: currentReqVer,
      domainModelSpecVersion: domainModelSpec.specVersion || 1
    };

    return {
      projectId: project.projectId,
      tcode,
      tcodeSlug,
      appSlug,
      appId: `fiorix.app.${tcodeSlug.replace(/_/g, '')}`,
      domain: domainModelSpec.domain || 'Enterprise Operations',
      domainStatus: domainModelSpec.status,
      isNeedsClarification,
      openQuestions: Array.isArray(domainModelSpec.openQuestions) ? domainModelSpec.openQuestions : [],
      serviceName,
      servicePath,
      isReadOnly: capProfile.isReadOnly,
      canCreate: capProfile.canCreate,
      canUpdate: capProfile.canUpdate,
      canDelete: capProfile.canDelete,
      actions: capProfile.actions,
      floorplan,
      primaryEntity,
      entitySets,
      sourceRequirementIds: capProfile.sourceRequirementIds,
      upstreamHashes
    };
  }

  /**
   * Sprint 11: contract for the design-driven SAPUI5 generator.
   * Gates: an APPROVED application specification whose stored hash verifies,
   * an application design derived from exactly that version, a CAP backend
   * generated from that version and validated, and a compilable service.
   */
  extractFromDesign(project) {
    const fail = (code, message, details) => { const err = new Error(message); err.code = code; if (details) err.details = details; throw err; };
    if (!project) fail('NOT_FOUND', 'Generation project is required.');
    const versions = (project.applicationSpec?.versions || []).filter((v) => v.status === APP_SPEC_STATUSES.APPROVED);
    const approved = versions[versions.length - 1];
    if (!approved) fail('SPEC_NOT_APPROVED', 'Cannot generate the SAPUI5 application: no approved application specification exists.');
    if (stableHash(specContent(approved.spec)) !== approved.contentHash) fail('SPEC_INTEGRITY_ERROR', `Approved specification v${approved.version} does not match its recorded hash.`);
    const designRecord = project.applicationDesign?.current;
    if (!designRecord?.design) fail('DESIGN_NOT_READY', 'Cannot generate the SAPUI5 application: generate the application design first.');
    if (designRecord.sourceSpec?.contentHash !== approved.contentHash) {
      fail('STALE_DESIGN', `The application design was derived from specification v${designRecord.sourceSpec?.version}; the approved version is v${approved.version}. Regenerate the design first.`);
    }
    const domainModelSpec = project.domainModelSpec;
    if (!domainModelSpec?.applicationSemantics) fail('MISSING_DOMAIN_MODEL', 'The semantic data model for the approved specification is missing. Regenerate the design.');
    const artifacts = Object.values(project.artifactRegistry?.artifacts || {});
    const byPath = (p) => artifacts.find((a) => a.filePath === p);
    const schemaArt = byPath('db/schema.cds');
    const srvCdsArt = byPath('srv/service.cds');
    const pkgArt = byPath('package.json');
    if (!schemaArt?.content) fail('MISSING_CDS_SCHEMA', 'Cannot generate the SAPUI5 application: db/schema.cds is missing. Generate CAP CDS first.');
    if (!srvCdsArt?.content || !pkgArt?.content) fail('MISSING_CAP_BACKEND', 'Cannot generate the SAPUI5 application: the CAP backend has not been generated.');
    const capPkg = JSON.parse(pkgArt.content);
    if (capPkg.fiorix?.sourceSpec?.contentHash !== approved.contentHash) {
      fail('STALE_CAP_BACKEND', `The CAP backend was generated from specification ${capPkg.fiorix?.sourceSpec ? `v${capPkg.fiorix.sourceSpec.version}` : '(unknown)'}; the approved version is v${approved.version}. Regenerate the CAP backend first.`);
    }
    if (project.capBackendValidationReport?.isValid !== true) fail('INVALID_CAP_BACKEND', 'Cannot generate the SAPUI5 application: the CAP backend has not passed validation.');

    const csn = cds.compile({ 'db/schema.cds': schemaArt.content, 'srv/service.cds': srvCdsArt.content, '@sap/cds/common.cds': commonCdsContent });
    const serviceName = capPkg.fiorix.serviceName;
    const servicePath = capPkg.fiorix.servicePath;
    const entitySets = entitySetsFromCsn(csn, serviceName, domainModelSpec, false);
    const spec = { ...approved.spec, version: approved.version, contentHash: approved.contentHash };
    const tcode = String(spec.identity?.transactionCode || project.sourceTransactionCode || 'APP').toUpperCase();
    const tcodeSlug = tcode.replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'app';
    return {
      projectId: project.projectId,
      tcode,
      appSlug: tcode.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'app',
      appId: `fiorix.${tcodeSlug}`,
      title: spec.identity?.title || serviceName,
      serviceName,
      servicePath,
      spec,
      design: { ...designRecord.design, version: designRecord.version, contentHash: designRecord.contentHash },
      entitySets,
      upstreamHashes: {
        applicationSpecId: spec.specId,
        applicationSpecVersion: approved.version,
        applicationSpecHash: approved.contentHash,
        applicationDesignVersion: designRecord.version,
        applicationDesignHash: designRecord.contentHash,
        cdsSchemaHash: schemaArt.checksum || computeSha256(schemaArt.content),
        serviceCdsHash: srvCdsArt.checksum || computeSha256(srvCdsArt.content)
      }
    };
  }
}

export const defaultCapFioriContractExtractor = new CapFioriContractExtractor();
