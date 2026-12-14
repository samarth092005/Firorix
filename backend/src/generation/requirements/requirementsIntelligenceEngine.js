/**
 * FioriX — Requirements Intelligence Engine (Sprint 2)
 *
 * Transforms a Sprint 1 TransactionIntelligenceSpec + optional customer context
 * into an evidence-backed Requirements Specification:
 *   - Business Process Understanding (domain, purpose, actors, stages, capabilities)
 *   - Functional, Rule, UI, Error-Handling, and Authorization Requirements
 *   - Candidate Data Requirements (entities, attributes, relationships with provenance; NO CDS files)
 *   - Clarification Engine (missing info & custom Z- or Y-namespace intake prompts)
 *   - Duplicate & Contradiction Detector
 */

import {
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
  REQUIREMENT_SOURCE_TYPES,
  REQUIREMENT_TYPES,
  EVIDENCE_CLASSIFICATIONS,
  CONFIDENCE_LEVELS,
  createRequirementRecord
} from './requirementsContract.js';
import { FOUR_CASE_CLASSIFICATIONS, EXISTENCE_STATES } from '../../services/transactionIntelligenceEngine.js';

export class RequirementsIntelligenceEngine {
  /**
   * Generates a structured Requirements Intelligence bundle from Sprint 1 intelligence.
   */
  generate({ projectId, sourceIntelligence, customerContext = {}, userContext = null } = {}) {
    const intel = sourceIntelligence || {};
    const tcode = String(intel.tcode || customerContext.tcode || 'ZCUSTOM').trim().toUpperCase();
    const capabilities = Array.isArray(intel.capabilities) ? intel.capabilities : [];
    const domain = intel.businessDomain || customerContext.businessProcess || 'Unclassified';
    const isVerified = intel.existenceState === EXISTENCE_STATES.VERIFIED || intel.isVerifiedSource === true;
    const isCustom = intel.classification === FOUR_CASE_CLASSIFICATIONS.CUSTOM_INTAKE || /^[ZY]/i.test(tcode);
    const hasCustomerDocs = Boolean(
      customerContext.description ||
      customerContext.businessContextText ||
      customerContext.documentationText ||
      intel.customIntake?.provided
    );
    const parsedAbap = intel.customIntake?.parsedAbap || null;
    const s21Reqs = Array.isArray(intel.customIntake?.s21Requirements)
      ? intel.customIntake.s21Requirements
      : (Array.isArray(parsedAbap?.requirementCandidates) ? parsedAbap.requirementCandidates : []);
    const screenshotFindings = Array.isArray(customerContext.screenshotFindings)
      ? customerContext.screenshotFindings
      : (Array.isArray(intel.customIntake?.screenshotFindings) ? intel.customIntake.screenshotFindings : []);
    const ddicTables = intel.customIntake?.ddicTables || customerContext.ddicTables || [];

    const baseEvidenceClass = isVerified || s21Reqs.length > 0
      ? EVIDENCE_CLASSIFICATIONS.VERIFIED
      : hasCustomerDocs || parsedAbap || ddicTables.length > 0 || screenshotFindings.length > 0
        ? EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED
        : EVIDENCE_CLASSIFICATIONS.UNKNOWN;

    const baseConfidence = isVerified
      ? CONFIDENCE_LEVELS.HIGH
      : hasCustomerDocs || parsedAbap
        ? CONFIDENCE_CLASSIFICATIONS_SAFE('MEDIUM')
        : CONFIDENCE_LEVELS.NONE;

    const evidenceRefs = (intel.evidenceRefs || []).map((e) => `${e.type}: ${e.reference} [${e.provenance}]`);
    const purposeText =
      customerContext.primaryScenario ||
      customerContext.description ||
      intel.customIntake?.description ||
      (intel.verifiedFacts?.[0]?.fact) ||
      `Execution of SAP transaction ${tcode}`;

    // 1. Business Process Understanding
    const businessProcessUnderstanding = this._buildBusinessProcessUnderstanding({
      tcode,
      domain,
      purposeText,
      capabilities,
      isCustom,
      isVerified
    });

    // 2. Clarification Questions (whenever evidence is incomplete or custom Z*/Y* lacks details)
    const clarificationQuestions = [...(intel.clarificationQuestions || [])];
    if (intel.existenceState === EXISTENCE_STATES.UNVERIFIED) {
      clarificationQuestions.push(`SAP DDIC metadata for "${tcode}" is unverified. Confirm authorization/connectivity or provide functional specification.`);
    }
    if (Array.isArray(intel.unknowns) && intel.unknowns.length > 0 && clarificationQuestions.length === 0) {
      clarificationQuestions.push(`Confirm missing technical metadata for "${tcode}": ${intel.unknowns[0]}`);
    }
    if (isCustom && !hasCustomerDocs && !parsedAbap && ddicTables.length === 0 && !isVerified) {
      clarificationQuestions.push(
        `Custom transaction "${tcode}" has no verified SAP metadata or customer documentation. Please provide a process description, DDIC tables, ABAP code, or screenshots.`
      );
    }

    // 3. Candidate Requirements (prefer S21 ABAP code + screenshot findings; template only as fallback)
    const requirements = [];

    if (s21Reqs.length > 0 || screenshotFindings.length > 0) {
      const ruleKindToCategory = {
        RAP_VALIDATION: REQUIREMENT_CATEGORIES.VALIDATION,
        RAP_DETERMINATION: REQUIREMENT_CATEGORIES.DETERMINATION,
        RAP_ACTION: REQUIREMENT_CATEGORIES.ACTION,
        RAP_AUTHORIZATION: REQUIREMENT_CATEGORIES.AUTHORIZATION,
        RAP_READ_ONLY_ALV: REQUIREMENT_CATEGORIES.REPORTING,
        RAP_BAPI_CALL: REQUIREMENT_CATEGORIES.INTEGRATION,
        RAP_CHILD_ENTITY: REQUIREMENT_CATEGORIES.TABLE
      };
      const ruleKindToType = {
        RAP_AUTHORIZATION: REQUIREMENT_TYPES.SECURITY,
        RAP_READ_ONLY_ALV: REQUIREMENT_TYPES.REPORTING,
        RAP_BAPI_CALL: REQUIREMENT_TYPES.INTEGRATION
      };

      s21Reqs.forEach((cand, idx) => {
        requirements.push(
          createRequirementRecord(
            {
              projectId,
              requirementId: cand.id || `REQ-${tcode}-S21-${idx + 1}`,
              title: cand.title || `S21 Rule ${idx + 1}`,
              description: `${cand.description || cand.title} (Verified from S21 code)`,
              requirementType: ruleKindToType[cand.ruleKind] || REQUIREMENT_TYPES.FUNCTIONAL,
              category: ruleKindToCategory[cand.ruleKind] || REQUIREMENT_CATEGORIES.BUSINESS_RULE,
              priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
              status: REQUIREMENT_STATUSES.DRAFT,
              sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
              sourceTransaction: tcode,
              evidenceClassification: EVIDENCE_CLASSIFICATIONS.VERIFIED,
              confidence: CONFIDENCE_LEVELS.HIGH,
              assumptions: [],
              relatedCapabilities: capabilities,
              relatedEvidenceReferences: [
                cand.sourceRef ? `Verified from S21 code (${cand.sourceRef})` : 'Verified from S21 code',
                ...evidenceRefs
              ],
              acceptanceCriteria: [
                `Behavior matches S21 ABAP source${cand.sourceRef ? ` at ${cand.sourceRef}` : ''}.`
              ]
            },
            userContext
          )
        );
      });

      let ssIdx = 1;
      for (const f of screenshotFindings) {
        const v = f?.correctedValue || f?.value || {};
        if (f?.type === 'ACTION_CANDIDATE' || f?.type === 'BUTTON') {
          const label = String(v.label || v.actionName || '').trim();
          if (!label) continue;
          requirements.push(
            createRequirementRecord(
              {
                projectId,
                requirementId: `REQ-${tcode}-SS-ACT-${ssIdx++}`,
                title: `Action: ${label}`,
                description: `Support UI action "${label}"${v.screen ? ` on screen ${v.screen}` : ''} (From screenshot).`,
                requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
                category: REQUIREMENT_CATEGORIES.ACTION,
                priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
                status: REQUIREMENT_STATUSES.DRAFT,
                sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
                sourceTransaction: tcode,
                evidenceClassification: EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED,
                confidence: CONFIDENCE_LEVELS.MEDIUM,
                relatedEvidenceReferences: ['From screenshot'],
                acceptanceCriteria: [`Action "${label}" is executable in the Fiori UI.`]
              },
              userContext
            )
          );
        } else if (f?.type === 'FIELD_DEFINITION' || f?.type === 'SCREEN_FIELD' || f?.type === 'FIELD') {
          const fieldLabel = String(v.label || v.name || '').trim();
          if (!fieldLabel) continue;
          if (v.required === true || v.mandatory === true) {
            requirements.push(
              createRequirementRecord(
                {
                  projectId,
                  requirementId: `REQ-${tcode}-SS-VAL-${ssIdx++}`,
                  title: `Mandatory Check: ${fieldLabel}`,
                  description: `Validate that "${fieldLabel}" is populated before save/submit (From screenshot).`,
                  requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
                  category: REQUIREMENT_CATEGORIES.VALIDATION,
                  priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
                  status: REQUIREMENT_STATUSES.DRAFT,
                  sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
                  sourceTransaction: tcode,
                  evidenceClassification: EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED,
                  confidence: CONFIDENCE_LEVELS.MEDIUM,
                  relatedEvidenceReferences: ['From screenshot'],
                  acceptanceCriteria: [`Saving without "${fieldLabel}" raises a clear validation error.`]
                },
                userContext
              )
            );
          } else if (v.calculated === true || (v.readOnly === true && v.formula)) {
            requirements.push(
              createRequirementRecord(
                {
                  projectId,
                  requirementId: `REQ-${tcode}-SS-CALC-${ssIdx++}`,
                  title: `Calculation: ${fieldLabel}`,
                  description: `Compute read-only field "${fieldLabel}"${v.formula ? ` (${v.formula})` : ''} via RAP determination (From screenshot).`,
                  requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
                  category: REQUIREMENT_CATEGORIES.CALCULATION,
                  priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
                  status: REQUIREMENT_STATUSES.DRAFT,
                  sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
                  sourceTransaction: tcode,
                  evidenceClassification: EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED,
                  confidence: CONFIDENCE_LEVELS.MEDIUM,
                  relatedEvidenceReferences: ['From screenshot'],
                  acceptanceCriteria: [`"${fieldLabel}" is read-only on UI and automatically calculated.`]
                },
                userContext
              )
            );
          }
        }
      }
    }

    if (requirements.length === 0 && isCustom && !isVerified && !hasCustomerDocs && !parsedAbap && ddicTables.length === 0) {
      // Insufficient information for Z*/Y*: do NOT invent domain requirements from T-code name!
      requirements.push(
        createRequirementRecord(
          {
            projectId,
            requirementId: `REQ-${tcode}-CLARIFY-01`,
            title: `Clarify Functional Scope for Custom Transaction ${tcode}`,
            description: `Custom transaction ${tcode} lacks verified SAP DDIC metadata and customer documentation. Functional scope must be supplied before modelling.`,
            requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
            category: REQUIREMENT_CATEGORIES.BUSINESS,
            priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
            status: REQUIREMENT_STATUSES.NEEDS_CLARIFICATION,
            sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
            sourceTransaction: tcode,
            evidenceClassification: EVIDENCE_CLASSIFICATIONS.UNKNOWN,
            confidence: CONFIDENCE_LEVELS.NONE,
            assumptions: ['Custom transaction purpose cannot be inferred from T-code name alone.'],
            openQuestions: clarificationQuestions.slice(0, 3),
            relatedCapabilities: capabilities,
            relatedEvidenceReferences: evidenceRefs,
            acceptanceCriteria: ['Customer or architect provides verified scope, entities, and actions for this transaction.']
          },
          userContext
        )
      );
    } else if (requirements.length === 0) {
      const supportsWrite =
        capabilities.includes('DOCUMENT_CREATE') ||
        capabilities.includes('DOCUMENT_UPDATE') ||
        /create|post|maintain|edit|update|submit|approve/i.test(purposeText);

      const isReadOnlyOnly =
        !supportsWrite &&
        (capabilities.includes('READ_AND_LIST') ||
          capabilities.includes('READ_ONLY_MONITORING') ||
          capabilities.includes('UPDATE_QUEUE_MONITORING') ||
          capabilities.includes('SYSTEM_LOG_ANALYSIS') ||
          capabilities.includes('WORK_PROCESS_MONITORING') ||
          capabilities.includes('RUNTIME_DUMP_ANALYSIS'));

      // A. Data Display & Navigation
      requirements.push(
        createRequirementRecord(
          {
            projectId,
            requirementId: `REQ-${tcode}-READ-01`,
            title: `Data Display & Detail Navigation (${tcode})`,
            description: `Provide list overview and detail inspection for ${domain} (${purposeText}).`,
            requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
            category: REQUIREMENT_CATEGORIES.DATA_READ,
            priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
            status: REQUIREMENT_STATUSES.DRAFT,
            sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
            sourceTransaction: tcode,
            evidenceClassification: baseEvidenceClass,
            confidence: baseConfidence,
            assumptions: isVerified ? [] : ['Display layout inferred from transaction context; verify exact fields with business owner.'],
            openQuestions: isVerified ? [] : ['Which exact columns and detail sections are mandatory on the UI?'],
            relatedCapabilities: capabilities,
            relatedEvidenceReferences: evidenceRefs,
            acceptanceCriteria: [
              `List view renders primary ${domain} records with key identifiers and status.`,
              'Selecting a record navigates to a detail view displaying associated line/detail attributes.'
            ]
          },
          userContext
        )
      );

      // B. Search, Filtering, Sorting & Pagination
      requirements.push(
        createRequirementRecord(
          {
            projectId,
            requirementId: `REQ-${tcode}-SEARCH-01`,
            title: `Search, Filtering, Sorting & Pagination (${tcode})`,
            description: `Support OData V4 server-side search, attribute filtering, multi-column sorting, and paginated retrieval for ${tcode}.${parsedAbap?.selectionFields?.length ? ` Selection fields detected: ${parsedAbap.selectionFields.join(', ')}.` : ''}`,
            requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
            category: REQUIREMENT_CATEGORIES.UI_INTERACTION,
            priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
            status: REQUIREMENT_STATUSES.DRAFT,
            sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
            sourceTransaction: tcode,
            evidenceClassification: parsedAbap?.selectionFields?.length ? EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED : baseEvidenceClass,
            confidence: baseConfidence,
            assumptions: parsedAbap?.selectionFields?.length ? [] : ['Filter fields derived from primary domain keys and status attributes.'],
            relatedCapabilities: capabilities,
            relatedEvidenceReferences: evidenceRefs,
            acceptanceCriteria: [
              'Filter bar filters records via OData V4 $filter without full client-side table scan.',
              'Sorting ($orderby) and pagination ($top/$skip) preserve deterministic result ordering.'
            ]
          },
          userContext
        )
      );

      // C. Write / User Actions (ONLY if supported by capabilities or customer context)
      if (supportsWrite && !isReadOnlyOnly) {
        requirements.push(
          createRequirementRecord(
            {
              projectId,
              requirementId: `REQ-${tcode}-ACTION-01`,
              title: `Transactional Processing & Business Actions (${tcode})`,
              description: `Support authorized create/update or business state transitions aligned with "${purposeText}".`,
              requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
              category: capabilities.includes('WORKFLOW_APPROVAL') ? REQUIREMENT_CATEGORIES.ACTION : REQUIREMENT_CATEGORIES.DATA_CREATE,
              priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
              status: REQUIREMENT_STATUSES.DRAFT,
              sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
              sourceTransaction: tcode,
              evidenceClassification: isVerified ? EVIDENCE_CLASSIFICATIONS.VERIFIED : EVIDENCE_CLASSIFICATIONS.INFERRED,
              confidence: isVerified ? CONFIDENCE_LEVELS.HIGH : CONFIDENCE_LEVELS.MEDIUM,
              assumptions: isVerified ? [] : ['Transactional write scope inferred from description; confirm whether create/edit/approve are all required.'],
              relatedCapabilities: capabilities,
              relatedEvidenceReferences: evidenceRefs,
              acceptanceCriteria: [
                'CAP service validates mandatory inputs before persisting changes.',
                'State transitions return clear success or structured OData V4 error messages.'
              ]
            },
            userContext
          )
        );

        // C2. Business Rules & Field Validations
        requirements.push(
          createRequirementRecord(
            {
              projectId,
              requirementId: `REQ-${tcode}-RULE-01`,
              title: `Business Rules & Input Validation (${tcode})`,
              description: `Enforce mandatory field checks, domain value constraints, and pre-save business validations for ${domain} (${tcode}).`,
              requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
              category: REQUIREMENT_CATEGORIES.BUSINESS_RULE,
              priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
              status: REQUIREMENT_STATUSES.DRAFT,
              sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
              sourceTransaction: tcode,
              evidenceClassification: isVerified ? EVIDENCE_CLASSIFICATIONS.VERIFIED : EVIDENCE_CLASSIFICATIONS.INFERRED,
              confidence: isVerified ? CONFIDENCE_LEVELS.HIGH : CONFIDENCE_LEVELS.MEDIUM,
              assumptions: isVerified ? [] : ['Exact mandatory fields and threshold validations must be confirmed with functional owner.'],
              openQuestions: isVerified ? [] : [`Which mandatory fields and business validation rules apply before saving in ${tcode}?`],
              relatedCapabilities: capabilities,
              relatedEvidenceReferences: evidenceRefs,
              acceptanceCriteria: [
                'Invalid or missing mandatory business fields are rejected before persistence.',
                'Validation errors identify the offending field and business reason.'
              ]
            },
            userContext
          )
        );

        // C3. Status Lifecycle (when approval/workflow/posting lifecycle applies)
        if (capabilities.includes('WORKFLOW_APPROVAL') || /\b(approve|reject|status|workflow|release|post)\b/i.test(purposeText)) {
          requirements.push(
            createRequirementRecord(
              {
                projectId,
                requirementId: `REQ-${tcode}-STATUS-01`,
                title: `Document Status Lifecycle & Transitions (${tcode})`,
                description: `Manage explicit business status transitions (e.g., Draft -> Submitted -> Approved/Rejected or Posted) for ${tcode}.`,
                requirementType: REQUIREMENT_TYPES.FUNCTIONAL,
                category: REQUIREMENT_CATEGORIES.STATUS_LIFECYCLE,
                priority: REQUIREMENT_PRIORITIES.SHOULD_HAVE,
                status: REQUIREMENT_STATUSES.DRAFT,
                sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
                sourceTransaction: tcode,
                evidenceClassification: EVIDENCE_CLASSIFICATIONS.INFERRED,
                confidence: CONFIDENCE_LEVELS.MEDIUM,
                assumptions: ['Standard document lifecycle states (Draft/Submitted/Approved/Rejected) apply unless overridden.'],
                openQuestions: [`Confirm exact status values and allowed transitions for ${tcode}.`],
                relatedCapabilities: capabilities,
                relatedEvidenceReferences: evidenceRefs,
                acceptanceCriteria: [
                  'Only valid state transitions are permitted by CAP action handlers.',
                  'Terminal states prevent unauthorized modification.'
                ]
              },
              userContext
            )
          );
        }
      }

      // D. Error & Exception Handling
      requirements.push(
        createRequirementRecord(
          {
            projectId,
            requirementId: `REQ-${tcode}-ERR-01`,
            title: `Structured Error & Exception Handling (${tcode})`,
            description: `Return standardized OData V4 error responses for invalid parameters, missing records, or failed business validations in ${tcode}.`,
            requirementType: REQUIREMENT_TYPES.NON_FUNCTIONAL,
            category: REQUIREMENT_CATEGORIES.ERROR_HANDLING,
            priority: REQUIREMENT_PRIORITIES.SHOULD_HAVE,
            status: REQUIREMENT_STATUSES.DRAFT,
            sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
            sourceTransaction: tcode,
            evidenceClassification: EVIDENCE_CLASSIFICATIONS.INFERRED,
            confidence: CONFIDENCE_LEVELS.MEDIUM,
            assumptions: ['Standard SAP OData V4 / RAP error messaging convention applies.'],
            relatedCapabilities: capabilities,
            relatedEvidenceReferences: evidenceRefs,
            acceptanceCriteria: [
              'Validation failures return HTTP 400 with field-level target references.',
              'Missing entity lookups return HTTP 404 without exposing stack traces.'
            ]
          },
          userContext
        )
      );

      // E. Authorization Requirements
      const authObjs = parsedAbap?.authObjects || [];
      const domainLabel = domain && domain !== 'Unclassified' ? domain : `${tcode} business`;
      requirements.push(
        createRequirementRecord(
          {
            projectId,
            requirementId: `REQ-${tcode}-AUTH-01`,
            title: `Role-Based Access & Authorization Control (${tcode})`,
            description: authObjs.length > 0
              ? `Enforce SAP RAP DCL and PFCG role policies aligned with ABAP authorization objects: ${authObjs.join(', ')}.`
              : `Enforce SAP RAP DCL and PFCG role policies for ${domainLabel} access in ${tcode}.`,
            requirementType: REQUIREMENT_TYPES.SECURITY,
            category: REQUIREMENT_CATEGORIES.AUTHORIZATION,
            priority: REQUIREMENT_PRIORITIES.MUST_HAVE,
            status: REQUIREMENT_STATUSES.DRAFT,
            sourceType: REQUIREMENT_SOURCE_TYPES.TRANSACTION_INTELLIGENCE,
            sourceTransaction: tcode,
            evidenceClassification: authObjs.length > 0
              ? EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED
              : (isVerified ? EVIDENCE_CLASSIFICATIONS.INFERRED : EVIDENCE_CLASSIFICATIONS.UNKNOWN),
            confidence: authObjs.length > 0 ? CONFIDENCE_LEVELS.HIGH : CONFIDENCE_LEVELS.LOW,
            openQuestions: authObjs.length > 0 ? [] : [`Which SAP roles / scopes should be authorized to access ${tcode}?`],
            relatedCapabilities: capabilities,
            relatedEvidenceReferences: evidenceRefs,
            acceptanceCriteria: [
              'Unauthenticated requests are rejected with HTTP 401.',
              'Unauthorized roles are rejected with HTTP 403 at OData V4 / RAP service boundary.'
            ]
          },
          userContext
        )
      );
    }

    // 4. Candidate Data Requirements (NO CDS generation here!)
    const dataRequirements = this._extractDataRequirements({
      tcode,
      domain,
      parsedAbap,
      ddicTables,
      isVerified
    });

    // 5. Duplicate & Contradiction Analysis
    const consistency = this.detectDuplicatesAndContradictions(requirements, intel);

    return {
      businessProcessUnderstanding,
      requirements,
      dataRequirements,
      clarificationQuestions: Array.from(new Set(clarificationQuestions)),
      conflicts: consistency.conflicts,
      duplicates: consistency.duplicates
    };
  }

  _buildBusinessProcessUnderstanding({ tcode, domain, purposeText, capabilities, isCustom, isVerified }) {
    const actors = ['Business End User', 'Application Administrator'];
    if (capabilities.includes('WORKFLOW_APPROVAL')) actors.push('Approver');
    if (domain.includes('Basis')) actors.splice(0, actors.length, 'SAP Basis Administrator', 'Support Engineer');

    const processStages = ['1. Filter & Search', '2. Inspect Detail'];
    if (capabilities.includes('DOCUMENT_CREATE')) processStages.push('3. Create & Validate');
    if (capabilities.includes('DOCUMENT_UPDATE')) processStages.push('3. Update & Save');
    if (capabilities.includes('WORKFLOW_APPROVAL')) processStages.push('4. Review & Approve/Reject');

    const sapModule = inferSapModule(domain, isCustom);

    return {
      tcode,
      sapModule,
      businessDomain: domain,
      transactionPurpose: purposeText,
      isCustomTransaction: isCustom,
      isSourceVerified: isVerified,
      actors,
      processStages,
      capabilities,
      workflowSummary: `${domain} workflow for ${tcode}: ${processStages.join(' -> ')}`
    };
  }

  _extractDataRequirements({ tcode, domain, parsedAbap, ddicTables, isVerified }) {
    const candidateEntities = [];
    const candidateAttributes = [];
    const relationships = [];

    const declaredTables = Array.from(new Set([...(ddicTables || []), ...(parsedAbap?.tables || [])]));
    for (const tbl of declaredTables) {
      candidateEntities.push({
        name: tbl,
        role: candidateEntities.length === 0 ? 'PRIMARY' : 'RELATED',
        provenance: EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED,
        source: parsedAbap?.tables?.includes(tbl) ? 'CUSTOMER_ABAP_SOURCE' : 'CUSTOMER_DDIC'
      });
    }

    if (candidateEntities.length === 0) {
      candidateEntities.push({
        name: `${tcode}_PrimaryEntity`,
        role: 'PRIMARY',
        provenance: isVerified ? EVIDENCE_CLASSIFICATIONS.INFERRED : EVIDENCE_CLASSIFICATIONS.UNKNOWN,
        source: domain
      });
    }

    for (const sel of parsedAbap?.selectionFields || []) {
      candidateAttributes.push({
        name: sel,
        entity: candidateEntities[0].name,
        isIdentifier: false,
        provenance: EVIDENCE_CLASSIFICATIONS.CUSTOMER_PROVIDED
      });
    }

    if (candidateEntities.length > 1) {
      relationships.push({
        from: candidateEntities[0].name,
        to: candidateEntities[1].name,
        cardinality: '1..*',
        provenance: EVIDENCE_CLASSIFICATIONS.INFERRED
      });
    }

    return { candidateEntities, candidateAttributes, relationships };
  }

  /**
   * Detects duplicate requirements and semantic/evidence contradictions.
   */
  detectDuplicatesAndContradictions(items = [], sourceIntelligence = null) {
    const activeItems = (items || []).filter((r) => !r.isSuperseded && r.status !== REQUIREMENT_STATUSES.REJECTED);
    const duplicates = [];
    const conflicts = [];

    // 1. Duplicate detection by normalized title or identical ruleSpec signature
    const seenTitles = new Map();
    const seenRules = new Map();
    for (const r of activeItems) {
      const normTitle = String(r.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (normTitle && seenTitles.has(normTitle)) {
        duplicates.push({
          type: 'DUPLICATE_TITLE',
          severity: 'WARNING',
          requirementIds: [seenTitles.get(normTitle), r.requirementId],
          message: `Duplicate requirement title detected: "${r.title}".`
        });
      } else if (normTitle) {
        seenTitles.set(normTitle, r.requirementId);
      }

      if (r.ruleSpec?.ruleType && r.ruleSpec?.targetField) {
        const ruleSig = `${r.ruleSpec.ruleType}:${r.ruleSpec.targetField}:${r.ruleSpec.operator || ''}`;
        if (seenRules.has(ruleSig)) {
          const prev = seenRules.get(ruleSig);
          if (r.ruleSpec.threshold !== undefined && prev.threshold !== undefined && r.ruleSpec.threshold !== prev.threshold) {
            conflicts.push({
              type: 'CONFLICTING_RULE_THRESHOLD',
              severity: 'CRITICAL',
              requirementIds: [prev.requirementId, r.requirementId],
              message: `Conflicting validation thresholds on field "${r.ruleSpec.targetField}" (${prev.threshold} vs ${r.ruleSpec.threshold}).`
            });
          } else {
            duplicates.push({
              type: 'DUPLICATE_RULE',
              severity: 'WARNING',
              requirementIds: [prev.requirementId, r.requirementId],
              message: `Duplicate ruleSpec "${ruleSig}".`
            });
          }
        } else {
          seenRules.set(ruleSig, { requirementId: r.requirementId, threshold: r.ruleSpec.threshold });
        }
      }
    }

    // 2. Contradiction between Read-Only source intelligence & Write/Delete requirements
    const caps = sourceIntelligence?.capabilities || [];
    const isReadOnlySource = caps.includes('READ_ONLY_MONITORING') && !caps.includes('DOCUMENT_CREATE') && !caps.includes('DOCUMENT_UPDATE');
    if (isReadOnlySource) {
      for (const r of activeItems) {
        if (r.category === REQUIREMENT_CATEGORIES.DATA_CREATE || r.category === REQUIREMENT_CATEGORIES.DATA_DELETE) {
          conflicts.push({
            type: 'SOURCE_CAPABILITY_CONTRADICTION',
            severity: 'CRITICAL',
            requirementIds: [r.requirementId],
            message: `Requirement "${r.title}" (${r.category}) contradicts verified read-only source transaction "${sourceIntelligence.tcode}".`
          });
        }
      }
    }

    return { duplicates, conflicts };
  }
}

function inferSapModule(domain = '', isCustom = false) {
  if (isCustom) return 'CUSTOM';
  const d = String(domain).toLowerCase();
  if (d.includes('financ') || d.includes('accounting') || d.includes('gl') || d.includes('ap') || d.includes('ar')) return 'FI';
  if (d.includes('controlling') || d.includes('cost')) return 'CO';
  if (d.includes('material') || d.includes('procure') || d.includes('purchas') || d.includes('inventory')) return 'MM';
  if (d.includes('sales') || d.includes('billing') || d.includes('order') || d.includes('sd')) return 'SD';
  if (d.includes('production') || d.includes('manufact')) return 'PP';
  if (d.includes('plant') || d.includes('maintenance')) return 'PM';
  if (d.includes('human') || d.includes('hr') || d.includes('hcm')) return 'HCM';
  if (d.includes('basis') || d.includes('admin') || d.includes('system')) return 'BC';
  return 'GENERAL';
}

function CONFIDENCE_CLASSIFICATIONS_SAFE(val) {
  return CONFIDENCE_LEVELS[val] || CONFIDENCE_LEVELS.MEDIUM;
}

export const defaultRequirementsIntelligenceEngine = new RequirementsIntelligenceEngine();
