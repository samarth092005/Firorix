/**
 * FioriX — Domain Intelligence Engine (Sprint 3A)
 *
 * Converts an APPROVED Requirements Specification into a structured,
 * versioned, traceable Domain Model Specification for SAP CAP.
 *
 * Strictly enforces:
 * - Server-side Requirements Approval & specVersion freshness gate
 * - Approved requirements & evidence as authoritative source
 * - Preservation of provenance (VERIFIED | INFERRED | CUSTOMER_PROVIDED | UNKNOWN)
 * - No CDS file generation in Sprint 3A
 */

import { defaultDomainKnowledgeRegistry } from './domainKnowledgeRegistry.js';
import { EVIDENCE_CLASSIFICATIONS } from '../requirements/requirementsContract.js';
import { semanticArchetypeEngine } from '../datamodel/semanticArchetypeEngine.js';

function toCleanCapEntityName(rawName) {
  const clean = String(rawName || 'Entity').replace(/[^A-Za-z0-9_]/g, '');
  const stripped = clean.replace(/^(Z_I_|Z_C_|ZI_|ZC_|Z_)/i, '') || clean;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export class DomainIntelligenceEngine {
  constructor(options = {}) {
    this.registry = options.registry || defaultDomainKnowledgeRegistry;
  }

  /**
   * Enforces that Requirements Specification is explicitly APPROVED and not stale.
   */
  assertRequirementsApproved(project) {
    if (!project) {
      const err = new Error('Generation project is required.');
      err.code = 'NOT_FOUND';
      throw err;
    }

    const reqSpec = project.requirementsSpec || {};
    const approval = reqSpec.approval || null;
    const currentSpecVersion = reqSpec.specVersion || 1;

    if (!approval || approval.approved !== true) {
      const err = new Error('Domain modelling blocked: Requirements Specification is not approved.');
      err.code = 'APPROVAL_REQUIRED';
      throw err;
    }

    if (approval.specVersion !== currentSpecVersion) {
      const err = new Error(
        `Domain modelling blocked: Requirements approval is stale (approved specVersion=${approval.specVersion}, current specVersion=${currentSpecVersion}). Re-approval required.`
      );
      err.code = 'STALE_APPROVAL';
      throw err;
    }

    const activeReqs = (reqSpec.items || []).filter((r) => !r.isSuperseded);
    const approvedOrConfirmed = activeReqs.filter((r) => r.status === 'APPROVED' || r.status === 'CONFIRMED');
    if (approvedOrConfirmed.length === 0) {
      const err = new Error('Domain modelling blocked: zero approved or confirmed requirements found.');
      err.code = 'APPROVAL_REQUIRED';
      throw err;
    }

    const criticalConflicts = (reqSpec.conflicts || []).filter((c) => c.severity === 'CRITICAL');
    if (criticalConflicts.length > 0) {
      const err = new Error(`Domain modelling blocked: ${criticalConflicts.length} unresolved critical requirement contradiction(s).`);
      err.code = 'CONFLICT_BLOCKED';
      throw err;
    }

    return {
      approvedSpecVersion: approval.specVersion,
      approvedBy: approval.approvedBy,
      approvedAt: approval.approvedAt
    };
  }

  /**
   * Derives a structured, traceable Domain Model Specification from approved requirements.
   */
  buildDomainModel(project) {
    const approvalInfo = this.assertRequirementsApproved(project);
    const reqSpec = project.requirementsSpec || {};
    const activeReqs = (reqSpec.items || []).filter(
      (r) => !r.isSuperseded && (r.status === 'APPROVED' || r.status === 'CONFIRMED')
    );
    const bpu = reqSpec.businessProcessUnderstanding || {};
    const dataReqs = reqSpec.dataRequirements || {};
    const sourceIntel = project.assessmentContext?.sourceIntelligence || null;
    const tcode = String(project.sourceTransactionCode || bpu.tcode || 'CUSTOM').toUpperCase();

    const domainPack = this.registry.resolveDomainPack({
      businessDomain: bpu.businessDomain || project.assessmentContext?.businessDomain || '',
      tcode,
      capabilities: bpu.capabilities || sourceIntel?.capabilities || []
    });

    const openQuestions = [];
    const modelFindings = [];
    const entities = [];
    const relationships = [];
    const businessRules = [];
    const constraints = [];

    const reqIdsAll = activeReqs.map((r) => r.requirementId);
    const hasClarificationReqs = activeReqs.some(
      (r) => r.status === 'NEEDS_CLARIFICATION' || r.evidenceClassification === EVIDENCE_CLASSIFICATIONS.UNKNOWN
    );

    const dmEntities = Array.isArray(project.dataModelSpec?.entities) ? project.dataModelSpec.entities : [];
    const dmHasFields = dmEntities.some((e) => Array.isArray(e.fields) && e.fields.length > 0);
    const domainPackHasFields = Boolean(
      domainPack?.entities?.some((e) => Array.isArray(e.attributes) && e.attributes.length > 0)
    );

    // 1. Authoritative path: Domain Knowledge Registry (when it has real attributes)
    if (domainPack && domainPackHasFields) {
      for (const ent of domainPack.entities) {
        const matchingReqs = activeReqs.filter((r) => {
          const text = `${r.title} ${r.description} ${(r.relatedCapabilities || []).join(' ')}`.toLowerCase();
          return (
            text.includes(ent.name.toLowerCase()) ||
            ent.role === 'PRIMARY' ||
            (ent.role === 'CHILD' && /item|detail|line/i.test(text))
          );
        });
        const traceReqIds = matchingReqs.length > 0 ? matchingReqs.map((r) => r.requirementId) : reqIdsAll.slice(0, 1);
        const provenance = sourceIntel?.isVerifiedSource
          ? EVIDENCE_CLASSIFICATIONS.VERIFIED
          : EVIDENCE_CLASSIFICATIONS.INFERRED;

        entities.push({
          name: ent.name,
          role: ent.role,
          identifiers: [...ent.identifiers],
          provenance,
          sourceRequirementIds: traceReqIds,
          evidenceRefs: [...(domainPack.evidenceRefs || [])],
          attributes: ent.attributes.map((attr) => ({
            ...attr,
            provenance,
            sourceRequirementIds: traceReqIds
          }))
        });
      }

      for (const rel of domainPack.relationships) {
        relationships.push({
          ...rel,
          provenance: sourceIntel?.isVerifiedSource ? EVIDENCE_CLASSIFICATIONS.VERIFIED : EVIDENCE_CLASSIFICATIONS.INFERRED,
          sourceRequirementIds: reqIdsAll.slice(0, 2)
        });
      }

      businessRules.push(...(domainPack.businessRules || []));
      constraints.push(...(domainPack.constraints || []));
    } else if (dmHasFields) {
      // 1b. Tab 2 / Screenshot AI / SE11 / S21 OData Data Model Spec -> CAP Domain Model
      const idToCapName = new Map();
      for (const dmEnt of dmEntities) {
        const capName = toCleanCapEntityName(dmEnt.name);
        if (dmEnt.entityId) idToCapName.set(dmEnt.entityId, capName);
        if (dmEnt.name) idToCapName.set(dmEnt.name, capName);

        const fields = Array.isArray(dmEnt.fields) ? dmEnt.fields : [];
        const entProvenance =
          dmEnt.source === 'SAP_ODATA' || dmEnt.source === 'SE11'
            ? EVIDENCE_CLASSIFICATIONS.VERIFIED
            : dmEnt.source === 'AI_VISION' || dmEnt.source === 'USER'
              ? EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED
              : EVIDENCE_CLASSIFICATIONS.INFERRED;

        const attrs = fields.map((f) => ({
          name: f.name,
          label: f.label || f.name,
          type: f.type || 'String',
          length: f.length || undefined,
          isKey: Boolean(f.isKey || f.semanticRole === 'KEY'),
          mandatory: Boolean(f.isMandatory),
          semanticRole: f.semanticRole || 'GENERAL',
          provenance: entProvenance,
          sourceRequirementIds: reqIdsAll.slice(0, 3)
        }));

        const keyNames = attrs.filter((a) => a.isKey).map((a) => a.name);
        entities.push({
          name: capName,
          role: dmEnt.entityType === 'ROOT' || dmEnt.isRoot ? 'PRIMARY' : 'CHILD',
          identifiers: keyNames.length > 0 ? keyNames : ['ID'],
          provenance: entProvenance,
          sourceRequirementIds: reqIdsAll.slice(0, 3),
          evidenceRefs: dmEnt.source ? [dmEnt.source] : ['DataModelDesigner'],
          attributes: attrs
        });
      }

      const dmRels = Array.isArray(project.dataModelSpec?.relationships) ? project.dataModelSpec.relationships : [];
      for (const rel of dmRels) {
        const fromName = idToCapName.get(rel.sourceEntityId) || idToCapName.get(rel.from) || toCleanCapEntityName(rel.from || rel.sourceEntityId);
        const toName = idToCapName.get(rel.targetEntityId) || idToCapName.get(rel.to) || toCleanCapEntityName(rel.to || rel.targetEntityId);
        if (!fromName || !toName) continue;
        relationships.push({
          name: String(rel.name || `${toName}s`).replace(/^_+/, '') || `${toName}s`,
          from: fromName,
          to: toName,
          type: rel.relationshipType === 'ASSOCIATION' ? 'ASSOCIATION' : 'COMPOSITION',
          cardinality: String(rel.cardinality || '0..*').replace(/[\[\]]/g, ''),
          provenance: EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED,
          sourceRequirementIds: reqIdsAll.slice(0, 2)
        });
      }
    } else if (
      Array.isArray(dataReqs.candidateEntities) &&
      dataReqs.candidateEntities.length > 0
    ) {
      // 2. Custom / Unregistered Domain: Build strictly from candidateEntities & customer dataRequirements
      const hasCustomerTables = dataReqs.candidateEntities.some(
        (e) => e.provenance === EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED || e.provenance === EVIDENCE_CLASSIFICATIONS.VERIFIED
      );

      for (const candEnt of dataReqs.candidateEntities) {
        const entProvenance = candEnt.provenance || EVIDENCE_CLASSIFICATIONS.UNKNOWN;
        const candAttrs = (dataReqs.candidateAttributes || [])
          .filter((a) => a.entity === candEnt.name)
          .map((a) => ({
            name: a.name,
            type: 'String',
            length: 40,
            isKey: Boolean(a.isIdentifier),
            mandatory: Boolean(a.isIdentifier),
            provenance: a.provenance || entProvenance,
            sourceRequirementIds: reqIdsAll
          }));

        if (candAttrs.length === 0) {
          openQuestions.push(`Attributes and data types for entity "${candEnt.name}" are not yet specified.`);
        }

        entities.push({
          name: candEnt.name,
          role: candEnt.role || 'PRIMARY',
          identifiers: candAttrs.filter((a) => a.isKey).map((a) => a.name),
          provenance: entProvenance,
          sourceRequirementIds: reqIdsAll,
          evidenceRefs: candEnt.source ? [candEnt.source] : [],
          attributes: candAttrs
        });
      }

      for (const rel of dataReqs.relationships || []) {
        relationships.push({
          name: `${rel.to}_Assoc`,
          from: rel.from,
          to: rel.to,
          type: 'COMPOSITION',
          cardinality: rel.cardinality || '0..*',
          provenance: rel.provenance || EVIDENCE_CLASSIFICATIONS.INFERRED,
          sourceRequirementIds: reqIdsAll
        });
      }

      if (!hasCustomerTables) {
        openQuestions.push(`Custom transaction "${tcode}" lacks verified DDIC tables or customer-declared entities.`);
      }
    } else {
      // 3. Fallback hint from SemanticArchetypeEngine (strictly tagged INFERRED, never VERIFIED)
      const hint = semanticArchetypeEngine.synthesizeArchetype({
        tcode,
        description: bpu.transactionPurpose || project.description || '',
        businessArea: bpu.businessDomain || ''
      });
      for (const ent of hint.starterDataModel?.entities || []) {
        entities.push({
          name: ent.name,
          role: ent.isRoot ? 'PRIMARY' : 'CHILD',
          identifiers: (ent.fields || []).filter((f) => f.isKey).map((f) => f.name),
          provenance: EVIDENCE_CLASSIFICATIONS.INFERRED,
          sourceRequirementIds: reqIdsAll,
          evidenceRefs: ['Supporting Semantic Archetype Hint'],
          attributes: (ent.fields || []).map((f) => ({
            name: f.name,
            type: f.type || 'String',
            length: f.length || 40,
            isKey: Boolean(f.isKey),
            mandatory: Boolean(f.isMandatory),
            provenance: EVIDENCE_CLASSIFICATIONS.INFERRED,
            sourceRequirementIds: reqIdsAll
          }))
        });
      }
    }

    // Map requirement ruleSpecs into domain businessRules & check for missing target fields
    const allAttrNames = new Set(entities.flatMap((e) => e.attributes.map((a) => a.name.toLowerCase())));
    for (const req of activeReqs) {
      if (req.ruleSpec?.ruleType) {
        businessRules.push({
          id: req.requirementId,
          ruleType: req.ruleSpec.ruleType,
          targetField: req.ruleSpec.targetField || null,
          description: req.description,
          provenance: req.evidenceClassification || EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED,
          sourceRequirementIds: [req.requirementId]
        });

        if (req.ruleSpec.targetField && !allAttrNames.has(String(req.ruleSpec.targetField).toLowerCase())) {
          modelFindings.push({
            code: 'MODEL_GAP',
            severity: 'WARNING',
            requirementId: req.requirementId,
            message: `Requirement "${req.requirementId}" references field "${req.ruleSpec.targetField}" which is not yet present in candidate entities.`
          });
        }
      }
      if (Array.isArray(req.openQuestions) && req.openQuestions.length > 0) {
        openQuestions.push(...req.openQuestions);
      }
    }

    const hasUnknownOnly =
      entities.length === 0 ||
      entities.every((e) => e.provenance === EVIDENCE_CLASSIFICATIONS.UNKNOWN) ||
      hasClarificationReqs;

    return {
      specVersion: (project.domainModelSpec?.specVersion || 0) + 1,
      status: hasUnknownOnly || openQuestions.length > 0 ? 'NEEDS_CLARIFICATION' : 'VALIDATED',
      targetArchitecture: 'SAP_CAP',
      domain: domainPack?.domainName || bpu.businessDomain || 'Unclassified',
      businessProcesses: domainPack?.businessProcesses || bpu.processStages || [],
      sourceRequirementsSpecVersion: approvalInfo.approvedSpecVersion,
      approvalReference: approvalInfo,
      entities,
      relationships,
      businessRules,
      constraints,
      openQuestions: Array.from(new Set(openQuestions)),
      findings: modelFindings,
      createdAt: project.domainModelSpec?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }
}

export const defaultDomainIntelligenceEngine = new DomainIntelligenceEngine();
