/**
 * FioriX — SAP CAP Service Definition Generator (Sprint 4B)
 *
 * Generates OData V4 service definitions (srv/service.cds) from compiler-validated
 * db/schema.cds, domainModelSpec, approved requirementsSpec, and transaction capabilities.
 *
 * Strictly enforces:
 * - No generic CRUD exposure for read-only transactions (e.g., VA05, ME23N)
 * - Selective entity exposure based on business roles & approved requirements
 * - Custom actions/functions emitted ONLY when traceable to approved requirements
 * - Provenance and requirement traceability comments
 */

import { computeSha256 } from '../abap/abapArtifactContract.js';

function sanitizeId(raw, fallback = 'Entity') {
  const cleaned = String(raw || fallback).replace(/[^A-Za-z0-9_]/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

function toKebabCase(str) {
  return String(str || 'service')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

export class CapServiceDefinitionGenerator {
  /**
   * Derives service capability profile strictly from approved requirements and transactionIntel.
   */
  analyzeCapabilities(project, domainModelSpec) {
    const reqSpec = project.requirementsSpec || {};
    const allReqs = Array.isArray(reqSpec.items)
      ? reqSpec.items
      : Array.isArray(reqSpec.requirements)
        ? reqSpec.requirements
        : Array.isArray(reqSpec.functional)
          ? reqSpec.functional
          : [];

    const activeReqs = allReqs.filter(
      (r) => !r.isSuperseded && r.status !== 'REJECTED' && r.status !== 'DEFERRED'
    );

    const intelCaps = project.transactionIntel?.capabilities || {};
    const tcode = String(project.sourceTransactionCode || 'CUSTOM').toUpperCase();
    const isIntelReadOnly = intelCaps.isReadOnly === true || intelCaps.mode === 'DISPLAY' || intelCaps.mode === 'LIST';

    const hasCreateReq = activeReqs.some(
      (r) =>
        r.category === 'DATA_CREATE' ||
        /\b(create|post|submit|new record|insert)\b/i.test(`${r.title || ''} ${r.description || ''}`)
    );
    const hasUpdateReq = activeReqs.some(
      (r) =>
        r.category === 'DATA_UPDATE' ||
        /\b(update|edit|modify|change|maintain)\b/i.test(`${r.title || ''} ${r.description || ''}`)
    );
    const hasDeleteReq = activeReqs.some(
      (r) =>
        r.category === 'DATA_DELETE' ||
        /\b(delete|remove|cancel)\b/i.test(`${r.title || ''} ${r.description || ''}`)
    );
    const hasDraftReq = activeReqs.some((r) => /\bdraft\b/i.test(`${r.title || ''} ${r.description || ''}`));

    const canCreate = !isIntelReadOnly && hasCreateReq;
    const canUpdate = !isIntelReadOnly && hasUpdateReq;
    const canDelete = !isIntelReadOnly && hasDeleteReq;
    const isReadOnly = !(canCreate || canUpdate || canDelete);
    const draftEnabled = !isReadOnly && hasDraftReq;

    // Derive custom actions ONLY from explicit WORKFLOW_ACTION requirements
    const actions = [];
    const seenActions = new Set();
    for (const r of activeReqs) {
      if (r.category === 'WORKFLOW_ACTION' && !isIntelReadOnly) {
        const text = `${r.title || ''} ${r.description || ''}`;
        const match = text.match(/\b(approve|reject|release|submit|post|cancel|confirm)\b/i);
        if (match) {
          const actionName = match[1].toLowerCase();
          if (!seenActions.has(actionName)) {
            seenActions.add(actionName);
            actions.push({
              name: actionName,
              kind: 'action',
              requirementId: r.reqId || r.id || 'REQ-ACTION',
              description: r.title || `Execute ${actionName}`
            });
          }
        }
      }
    }

    const entities = Array.isArray(domainModelSpec?.entities) ? domainModelSpec.entities : [];
    const primaryEntity = entities.find((e) => e.role === 'PRIMARY') || entities[0];
    const baseName = primaryEntity ? sanitizeId(primaryEntity.name) : sanitizeId(tcode);
    const serviceName = baseName.endsWith('Service') ? baseName : `${baseName}Service`;
    const servicePath = `/odata/v4/${toKebabCase(baseName)}`;
    const tcodeSlug = tcode.replace(/[^A-Za-z0-9_]/g, '').toLowerCase() || 'app';

    return {
      tcode,
      tcodeSlug,
      serviceName,
      servicePath,
      isReadOnly,
      canCreate,
      canUpdate,
      canDelete,
      draftEnabled,
      actions,
      activeReqs,
      sourceRequirementIds: Array.from(
        new Set(activeReqs.map((r) => r.reqId || r.id).filter(Boolean))
      )
    };
  }

  /**
   * Generates srv/service.cds artifact and returns service metadata for Phase 4C/4D.
   */
  generate({ project, domainModelSpec, upstreamHashes }) {
    const capProfile = this.analyzeCapabilities(project, domainModelSpec);
    const entities = Array.isArray(domainModelSpec?.entities) ? domainModelSpec.entities : [];
    const tcodeNamespace = `fiorix.${capProfile.tcodeSlug}`;

    // Select business-relevant entities (exclude orphaned technical/unreferenced entities if marked internal)
    const exposedEntities = entities.filter((e) => e.exposeInService !== false);

    const lines = [];
    lines.push(`// Generated by FioriX Sprint 4B CAP Service Definition Generator`);
    lines.push(`// Source Transaction: ${capProfile.tcode} | Domain: ${domainModelSpec.domain || 'Unclassified'}`);
    lines.push(`// Capability Profile: ${capProfile.isReadOnly ? 'READ_ONLY' : `TRANSACTIONAL (create=${capProfile.canCreate}, update=${capProfile.canUpdate}, delete=${capProfile.canDelete})`}`);
    if (capProfile.sourceRequirementIds.length > 0) {
      lines.push(`// @trace-requirements: ${capProfile.sourceRequirementIds.join(', ')}`);
    }
    lines.push(`using { ${tcodeNamespace} as db } from '../db/schema';`);
    lines.push('');
    lines.push(`@(path: '${capProfile.servicePath}')`);
    if (capProfile.isReadOnly) {
      lines.push(`@(readonly)`);
    }
    lines.push(`service ${capProfile.serviceName} {`);

    const exposedMeta = [];
    for (const ent of exposedEntities) {
      const entName = sanitizeId(ent.name);
      const isReference = ent.role === 'REFERENCE' || ent.role === 'LOOKUP';
      const entityReadOnly = capProfile.isReadOnly || isReference;
      const reqIds = Array.isArray(ent.sourceRequirementIds) ? ent.sourceRequirementIds.filter(Boolean) : [];

      lines.push('');
      lines.push(`  // @provenance: ${ent.provenance || 'UNKNOWN'} | role: ${ent.role || 'PRIMARY'}`);
      if (reqIds.length > 0) {
        lines.push(`  // @trace-requirements: ${reqIds.join(', ')}`);
      }

      if (entityReadOnly) {
        lines.push(`  @readonly`);
      } else {
        if (capProfile.draftEnabled && ent.role === 'PRIMARY') {
          lines.push(`  @odata.draft.enabled`);
        }
        lines.push(
          `  @Capabilities: { InsertRestrictions.Insertable: ${capProfile.canCreate}, UpdateRestrictions.Updatable: ${capProfile.canUpdate}, DeleteRestrictions.Deletable: ${capProfile.canDelete} }`
        );
      }

      const isPrimary = ent.role === 'PRIMARY' || ent === exposedEntities[0];
      if (isPrimary && capProfile.actions.length > 0) {
        lines.push(`  entity ${entName} as projection on db.${entName} actions {`);
        for (const act of capProfile.actions) {
          lines.push(`    // @trace-requirement: ${act.requirementId}`);
          lines.push(`    action ${act.name}(reason : String(255)) returns ${entName};`);
        }
        lines.push(`  };`);
      } else {
        lines.push(`  entity ${entName} as projection on db.${entName};`);
      }

      exposedMeta.push({
        entityName: entName,
        role: ent.role || 'PRIMARY',
        isReadOnly: entityReadOnly,
        provenance: ent.provenance || 'UNKNOWN',
        sourceRequirementIds: reqIds,
        attributes: Array.isArray(ent.attributes) ? ent.attributes : []
      });
    }

    lines.push(`}`);
    lines.push('');

    const content = lines.join('\n');
    const checksum = computeSha256(content);

    const serviceCdsArtifact = {
      artifactId: `CAP-SRV-CDS-${project.projectId}`,
      projectId: project.projectId,
      artifactType: 'CAP_SERVICE_CDS',
      objectName: 'srv/service.cds',
      filePath: 'srv/service.cds',
      language: 'CDS',
      content,
      templateContent: content,
      checksum,
      originalChecksum: checksum,
      manualEditStatus: 'ORIGINAL',
      validationStatus: 'PENDING_VALIDATION',
      version: 1,
      dependencies: ['db/schema.cds'],
      sourceRequirementIds: capProfile.sourceRequirementIds,
      sourceEntityIds: exposedMeta.map((e) => e.entityName),
      upstreamHashes,
      generatedAt: new Date().toISOString()
    };

    return {
      artifact: serviceCdsArtifact,
      serviceMeta: {
        ...capProfile,
        exposedEntities: exposedMeta
      }
    };
  }
}

export const defaultCapServiceDefinitionGenerator = new CapServiceDefinitionGenerator();
