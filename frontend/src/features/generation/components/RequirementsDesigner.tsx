import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FileText,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  AlertCircle,
  XCircle,
  HelpCircle,
  DownloadCloud,
  Trash2,
  Save,
  Check,
  ChevronRight,
  ShieldCheck,
  Tag,
  ArrowRight,
  RefreshCw,
  LayoutTemplate,
  ChevronDown,
  Maximize2,
  Minimize2
} from 'lucide-react';
import {
  GenerationProject,
  GenerationRequirement,
  RequirementCategory,
  RequirementPriority,
  RequirementStatus,
  RequirementsSummary,
  StudioInternalView,
  FioriFloorplanType,
  RequirementsUiPreferences
} from '../types';
import { defaultFrontendGenerationProjectService } from '../services/generationProjectService';
import { CATEGORY_LABELS, PRIORITY_BADGES, STATUS_CONFIG, EVIDENCE_BADGES } from './requirementConstants';
import { EvidenceWorkspacePanel } from './EvidenceWorkspacePanel';
import { EvidenceConsentBanner } from './EvidenceConsentBanner';
import { FindingsReviewPanel, type FindingsSummarySnapshot } from './ApplicationLifecyclePanels';
import { applicationClient, type EvidenceFinding } from '../services/applicationService';
import { evaluateRequirementsJourney, getRequirementCounts, getBoxStatuses, getRequirementConflictFlags } from '../services/requirementsJourney';
import { isRequirementsV2Enabled } from './requirements/requirementsSteps';
import { RequirementsV2Shell } from './requirements/RequirementsV2Shell';

interface RequirementsDesignerProps {
  project: GenerationProject;
  onProjectUpdated: (updatedProject: GenerationProject) => void;
  onNavigateView: (view: StudioInternalView) => void;
}

export const RequirementsDesigner: React.FC<RequirementsDesignerProps> = (props) => {
  const [searchParams] = useSearchParams();
  const isCustomZTcode = /^[ZY]/i.test((props.project.sourceTransactionCode || '').trim());
  if (isCustomZTcode && isRequirementsV2Enabled(searchParams)) {
    return (
      <RequirementsV2Shell
        project={props.project}
        onProjectUpdated={props.onProjectUpdated}
        onNavigateView={props.onNavigateView}
      />
    );
  }
  return <RequirementsDesignerLegacy {...props} />;
};

const RequirementsDesignerLegacy: React.FC<RequirementsDesignerProps> = ({
  project,
  onProjectUpdated,
  onNavigateView
}) => {
  const [requirements, setRequirements] = useState<GenerationRequirement[]>(project.requirementsSpec?.items || []);
  const [summary, setSummary] = useState<RequirementsSummary | null>(null);
  const [selectedReqId, setSelectedReqId] = useState<string | null>(
    project.requirementsSpec?.items?.[0]?.requirementId || null
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [activeReqCard, setActiveReqCard] = useState<'functional' | 'ui' | null>(null);
  const [findingsRefreshKey, setFindingsRefreshKey] = useState<number>(0);
  const [evidenceProcessing, setEvidenceProcessing] = useState<boolean>(false);
  const [functionalApproved, setFunctionalApproved] = useState<boolean>(false);
  const [uiApproved, setUiApproved] = useState<boolean>(() => Boolean(project.requirementsSpec?.uiPreferences?.uiApproved));
  const [customActionInput, setCustomActionInput] = useState<string>('');
  const [customColumnInput, setCustomColumnInput] = useState<string>('');

  // Case 3 Custom Z*/Y* Intent & AI Blueprint Synthesis (only shown for Z*/Y* T-Codes)
  const isCustomZTcode = /^[ZY]/i.test((project.sourceTransactionCode || '').trim());
  const approvalMeta = (project.requirementsSpec as any)?.approval;
  const currentSpecVersion = Number((project.requirementsSpec as any)?.specVersion || 0);
  const approvedSpecVersion = Number(approvalMeta?.specVersion || 0);
  const isServerSpecApproved = Boolean(approvalMeta?.approved || summary?.isSpecApproved);
  const isStaleApproval = Boolean(approvalMeta?.approved && approvedSpecVersion > 0 && currentSpecVersion > approvedSpecVersion);
  const reqCounts = useMemo(() => getRequirementCounts(requirements), [requirements]);
  const isIncomplete = reqCounts.mustHaveUnconfirmed > 0 || reqCounts.missingAcceptanceCriteria > 0;

  const [logsApproved, setLogsApproved] = useState<boolean>(() => {
    if (!/^[ZY]/i.test((project.sourceTransactionCode || '').trim())) return true;
    return Boolean((project.requirementsSpec as any)?.approval?.approved);
  });
  const [showDetailedFindings, setShowDetailedFindings] = useState<boolean>(false);
  const [openQuestionAnswers, setOpenQuestionAnswers] = useState<Record<string, string>>({});
  const [findingsSummary, setFindingsSummary] = useState<FindingsSummarySnapshot>({
    findings: 0,
    awaitingReview: 0,
    acceptedOrCorrected: 0,
    rejected: 0,
    promoted: 0
  });
  const [acceptedFindings, setAcceptedFindings] = useState<EvidenceFinding[]>([]);
  const [flaggedOnly, setFlaggedOnly] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    applicationClient.getIntelligence(project.projectId)
      .then((res) => {
        if (!active) return;
        setAcceptedFindings((res.findings || []).filter((f) => f.reviewStatus === 'ACCEPTED' || f.reviewStatus === 'CORRECTED'));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [project.projectId, findingsRefreshKey]);

  const conflictFlags = useMemo(
    () => getRequirementConflictFlags(requirements, acceptedFindings, {
      isCustomZTcode,
      targetArchitecture: (project as any).targetArchitecture,
      isDraftEnabled: (project.architectureSpec as any)?.isDraftEnabled
    }),
    [requirements, acceptedFindings, isCustomZTcode, project]
  );

  const journey = evaluateRequirementsJourney({
    isCustomZTcode,
    awaitingFindingsCount: findingsSummary.awaitingReview,
    totalFindingsCount: findingsSummary.findings,
    requirementsCount: reqCounts.total,
    confirmedRequirementsCount: reqCounts.confirmedOrApproved,
    mustHaveUnconfirmed: reqCounts.mustHaveUnconfirmed,
    missingAcceptanceCriteria: reqCounts.missingAcceptanceCriteria,
    functionalApproved,
    uiApproved,
    hasUiPreferences: Boolean(project.requirementsSpec?.uiPreferences?.floorplan),
    isSpecApproved: isServerSpecApproved,
    isStaleApproval,
    isGateSatisfied: Boolean(summary?.isGateSatisfied)
  });

  const boxStatuses = getBoxStatuses({
    counts: reqCounts,
    isSpecApproved: isServerSpecApproved,
    isStaleApproval,
    uiApproved,
    hasUiPreferences: Boolean(project.requirementsSpec?.uiPreferences?.floorplan)
  });

  const [customIntentText, setCustomIntentText] = useState<string>('');
  const [customPatternChoice, setCustomPatternChoice] = useState<string>(
    project.requirementsSpec?.uiPreferences?.floorplan || 'LIST_REPORT_OBJECT_PAGE'
  );
  const [customScreenshotBase64, setCustomScreenshotBase64] = useState<string | null>(null);
  const [customScreenshotMime, setCustomScreenshotMime] = useState<string>('image/png');
  const [customScreenshotName, setCustomScreenshotName] = useState<string>('');
  const [isSynthesizingAi, setIsSynthesizingAi] = useState<boolean>(false);

  // Deterministic Executable Business Rule Builder (available for both Case 2 & Case 3)
  const rootEntityFields = (
    project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) ||
    project.dataModelSpec?.entities?.[0]
  )?.fields?.filter((f) => f.type !== 'sysuuid_x16') || [];
  const [ruleTypeChoice, setRuleTypeChoice] = useState<'FIELD_VALIDATION' | 'WORKFLOW_ACTION' | 'VALUE_HELP_BINDING' | 'DERIVATION_DETERMINATION'>('FIELD_VALIDATION');
  const [ruleTargetField, setRuleTargetField] = useState<string>(rootEntityFields[0]?.name || '');
  const [ruleOperator, setRuleOperator] = useState<string>('MANDATORY');
  const [ruleValueInput, setRuleValueInput] = useState<string>('');
  const [ruleVhEntity, setRuleVhEntity] = useState<string>('I_SupplierStdVH');
  const [ruleNameInput, setRuleNameInput] = useState<string>('');
  const [ruleLinkedReqId, setRuleLinkedReqId] = useState<string>('');
  const [ruleSeverity, setRuleSeverity] = useState<'ERROR' | 'WARNING'>('ERROR');
  const [ruleCustomMessage, setRuleCustomMessage] = useState<string>('');
  const [showAdvancedRule, setShowAdvancedRule] = useState<boolean>(false);
  const [ruleValidationPreview, setRuleValidationPreview] = useState<{ valid: boolean; executable: boolean; errors: string[]; warnings: string[] } | null>(null);
  const [isAddingRule, setIsAddingRule] = useState<boolean>(false);
  const [convertingFinding, setConvertingFinding] = useState<EvidenceFinding | null>(null);
  const [showAdvancedBuilder, setShowAdvancedBuilder] = useState<boolean>(false);

  const guessRuleFromStatement = (finding: EvidenceFinding) => {
    const val = (finding.correctedValue || finding.value || {}) as Record<string, any>;
    const statement = String(val.statement || val.text || val.label || val.name || val.title || '').trim();
    const lower = statement.toLowerCase();

    const matchedField = rootEntityFields.find((f) => {
      const fName = f.name.toLowerCase();
      const fLabel = (f.label || '').toLowerCase();
      return (fName.length > 2 && lower.includes(fName)) || (fLabel.length > 2 && lower.includes(fLabel));
    });
    const targetField = matchedField?.name || rootEntityFields[0]?.name || '';

    const isWorkflow = /\b(approve|reject|submit|workflow|release|post|action)\b/i.test(statement);
    let operator = 'MANDATORY';
    let guessedValue = '';

    if (!isWorkflow) {
      const numMatch = statement.match(/(?:<=|<|>=|>|=|max(?:imum)?|min(?:imum)?|limit|exceed)\s*\$?\s*(\d+(?:\.\d+)?)/i) || statement.match(/\b(\d+(?:\.\d+)?)\b/);
      if (/\b(positive|greater than 0|>\s*0)\b/i.test(statement)) {
        operator = 'POSITIVE';
      } else if (/(?:<=|max(?:imum)?|at most|not exceed|limit)/i.test(statement) && numMatch) {
        operator = 'MAX_VALUE';
        guessedValue = numMatch[1];
      } else if (/(?:>|greater than|more than|above)/i.test(statement) && numMatch) {
        operator = 'GREATER_THAN';
        guessedValue = numMatch[1];
      } else if (/(?:<|less than|below|under)/i.test(statement) && numMatch) {
        operator = 'LESS_THAN';
        guessedValue = numMatch[1];
      } else if (/\b(equals?|must be)\b/i.test(statement) && numMatch) {
        operator = 'EQUALS';
        guessedValue = numMatch[1];
      } else if (/\b(not empty|non-empty|required|mandatory|must not be blank)\b/i.test(statement)) {
        operator = 'MANDATORY';
      }
    } else {
      const actWord = statement.match(/\b(Approve|Reject|Submit|Release|Post|Close|Complete)\b/i);
      guessedValue = actWord ? actWord[1] : 'Approve';
    }

    setConvertingFinding(finding);
    setRuleTypeChoice(isWorkflow ? 'WORKFLOW_ACTION' : 'FIELD_VALIDATION');
    setRuleTargetField(targetField);
    setRuleOperator(operator);
    setRuleValueInput(guessedValue);
    setRuleNameInput(statement.slice(0, 80) || 'Converted Business Rule');
    setRuleCustomMessage(statement);
    setRuleValidationPreview(null);
    setLogsApproved(true);
    setActiveReqCard(null);
    setShowAdvancedBuilder(true);
  };

  const buildRulePayloadFromForm = () => {
    const fieldName = ruleTargetField || rootEntityFields[0]?.name || 'Status';
    const fieldMeta = rootEntityFields.find((f) => f.name === fieldName);
    const isCap = ((project as any).targetArchitecture === 'CAP' || (project as any).targetArchitecture === 'SAP_CAP');
    let title = '';
    let description = '';
    let category: GenerationRequirement['category'] = 'VALIDATION';
    let ruleSpec: Record<string, any> = { ruleType: ruleTypeChoice, targetField: fieldName };

    if (ruleTypeChoice === 'FIELD_VALIDATION') {
      category = 'VALIDATION';
      const opLabel = ruleOperator === 'POSITIVE'
        ? '> 0'
        : ruleOperator === 'MAX_VALUE'
          ? `<= ${ruleValueInput || '10000'}`
          : ['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'CONTAINS'].includes(ruleOperator)
            ? `${ruleOperator} ${ruleValueInput}`
            : ruleOperator === 'IS_EMPTY'
              ? 'Is Empty'
              : ruleOperator === 'IS_NOT_EMPTY'
                ? 'Is Not Empty'
                : 'Mandatory';
      title = ruleNameInput.trim() || `Validate ${fieldName} (${opLabel})`;
      description = isCap
        ? `Enforce CAP validation on save for ${fieldName}: ${opLabel}.`
        : `Enforce RAP validation on save for ${fieldName}: ${opLabel}.`;
      ruleSpec = {
        ruleType: 'FIELD_VALIDATION',
        ruleName: title,
        targetField: fieldName,
        ...(fieldMeta?.type ? { fieldType: fieldMeta.type } : {}),
        operator: ruleOperator,
        ...(['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'CONTAINS'].includes(ruleOperator) ? { value: ruleValueInput } : {}),
        threshold: ruleOperator === 'MAX_VALUE' ? Number(ruleValueInput || 10000) : 0,
        severity: ruleSeverity,
        outcome: ruleSeverity === 'WARNING' ? 'WARN' : 'BLOCK_SAVE',
        active: true,
        ...(ruleLinkedReqId ? { requirementId: ruleLinkedReqId } : {}),
        errorMessage: ruleCustomMessage.trim() || `${fieldName} failed rule (${opLabel}).`
      };
    } else if (ruleTypeChoice === 'WORKFLOW_ACTION') {
      category = 'ACTION';
      const actLabel = ruleValueInput.trim() || 'Approve';
      const targetSt = /reject/i.test(actLabel) ? 'REJECTED' : /post/i.test(actLabel) ? 'POSTED' : /close|complete/i.test(actLabel) ? 'COMPLETED' : 'APPROVED';
      title = ruleNameInput.trim() || `Action: ${actLabel}`;
      description = isCap
        ? `Execute CAP bound action "${actLabel}" updating ${fieldName} to ${targetSt}.`
        : `Execute RAP instance action "${actLabel}" updating ${fieldName} to ${targetSt}.`;
      ruleSpec = {
        ruleType: 'WORKFLOW_ACTION',
        ruleName: title,
        targetField: fieldName,
        targetValue: targetSt,
        active: true,
        ...(ruleLinkedReqId ? { requirementId: ruleLinkedReqId } : {})
      };
    } else if (ruleTypeChoice === 'VALUE_HELP_BINDING') {
      category = 'UI_INTERACTION';
      const vhMap: Record<string, string> = {
        I_SupplierStdVH: 'Supplier',
        I_CompanyCodeStdVH: 'CompanyCode',
        I_CurrencyStdVH: 'Currency',
        I_PlantStdVH: 'Plant',
        I_ProductStdVH: 'Product'
      };
      title = ruleNameInput.trim() || `Value Help: ${fieldName} -> ${ruleVhEntity}`;
      description = `Bind SAP C1 released value help ${ruleVhEntity} to ${fieldName} in CDS projection.`;
      ruleSpec = {
        ruleType: 'VALUE_HELP_BINDING',
        ruleName: title,
        targetField: fieldName,
        valueHelpEntity: ruleVhEntity,
        valueHelpElement: vhMap[ruleVhEntity] || fieldName,
        active: true,
        ...(ruleLinkedReqId ? { requirementId: ruleLinkedReqId } : {})
      };
    } else {
      category = 'DETERMINATION';
      const defVal = ruleValueInput.trim() || 'DRAFT';
      title = ruleNameInput.trim() || `Derive Default ${fieldName} = ${defVal}`;
      description = isCap
        ? `Set default value "${defVal}" on ${fieldName} via CAP before-create/update handler.`
        : `Set default value "${defVal}" on ${fieldName} via RAP determination on modify.`;
      ruleSpec = {
        ruleType: 'DERIVATION_DETERMINATION',
        ruleName: title,
        targetField: fieldName,
        targetValue: defVal,
        active: true,
        ...(ruleLinkedReqId ? { requirementId: ruleLinkedReqId } : {})
      };
    }
    return { fieldName, isCap, title, description, category, ruleSpec };
  };

  const handleValidateRulePreview = async () => {
    setError(null);
    try {
      const { ruleSpec } = buildRulePayloadFromForm();
      const res = await applicationClient.validateRule(project.projectId, ruleSpec);
      setRuleValidationPreview({ valid: res.valid, executable: res.executable, errors: res.errors || [], warnings: res.warnings || [] });
    } catch (err: any) {
      setError(err?.message || 'Unable to validate rule.');
    }
  };

  const handleCreateExecutableRule = async () => {
    const { fieldName, isCap, title, description, category, ruleSpec } = buildRulePayloadFromForm();
    setIsAddingRule(true);
    setError(null);
    setRuleValidationPreview(null);
    try {
      if (convertingFinding) {
        await applicationClient.promoteFinding(
          project.projectId,
          convertingFinding.evidenceId,
          convertingFinding.findingId,
          { title, description, category, ruleSpec }
        );
        setConvertingFinding(null);
        setFindingsRefreshKey((k) => k + 1);
      } else {
        await defaultFrontendGenerationProjectService.createRequirement(project.projectId, {
          title,
          description,
          category,
          priority: 'MUST_HAVE',
          status: 'CONFIRMED',
          acceptanceCriteria: [
            isCap
              ? `Verified in CAP service handler or CDS projection for ${fieldName}.`
              : `Verified in BDEF/EML or CDS projection for ${fieldName}.`
          ],
          ruleSpec
        });
      }
      await loadRequirements();
      setRuleValueInput('');
      setRuleNameInput('');
      setRuleCustomMessage('');
      setActionSuccess(
        convertingFinding
          ? `Converted finding into structured rule "${title}" and linked to requirement.`
          : isCap
            ? `Added executable rule "${title}" (generates CAP handler & CDS code).`
            : `Added executable rule "${title}" (generates real ABAP/CDS code).`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to add executable business rule.');
    } finally {
      setIsAddingRule(false);
    }
  };

  const handleCustomScreenshotUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError('SAP GUI screenshot must be under 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const b64 = result.includes(',') ? result.split(',')[1] : result;
      setCustomScreenshotBase64(b64 || null);
      setCustomScreenshotMime(file.type || 'image/png');
      setCustomScreenshotName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const handleRunCustomAiSynthesis = async () => {
    setIsSynthesizingAi(true);
    setError(null);
    try {
      const res = await defaultFrontendGenerationProjectService.aiSynthesizeProject(project.projectId, {
        businessContextText: customIntentText.trim() || undefined,
        preferredFloorplan: customPatternChoice,
        screenshotBase64: customScreenshotBase64 || undefined,
        screenshotMimeType: customScreenshotMime
      });
      onProjectUpdated(res.project);
      await loadRequirements();
      setActionSuccess(
        res.aiPowered
          ? `Tailored ${project.sourceTransactionCode} blueprint synthesized (Requirements, CDS Fields & Mock Data updated).`
          : `Updated ${project.sourceTransactionCode} floorplan to ${customPatternChoice}.`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to synthesize custom blueprint.');
    } finally {
      setIsSynthesizingAi(false);
    }
  };

  useEffect(() => {
    if (!activeReqCard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveReqCard(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeReqCard]);

  useEffect(() => {
    if (!actionSuccess) return;
    const t = setTimeout(() => setActionSuccess(null), 3200);
    return () => clearTimeout(t);
  }, [actionSuccess]);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Modal / Prompt states for defer/reject reason
  const [actionDialog, setActionDialog] = useState<{
    open: boolean;
    action: 'CONFIRM' | 'DEFER' | 'REJECT' | 'REQUEST_CLARIFICATION';
    reqId: string;
    reason: string;
  }>({
    open: false,
    action: 'CONFIRM',
    reqId: '',
    reason: ''
  });

  // Selected requirement form edit buffer
  const [editBuffer, setEditBuffer] = useState<Partial<GenerationRequirement>>({});
  const [newCriterion, setNewCriterion] = useState('');

  // Load requirements on mount
  useEffect(() => {
    loadRequirements();
  }, [project.projectId]);

  const loadRequirements = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await defaultFrontendGenerationProjectService.listRequirements(project.projectId);
      setRequirements(res.requirements);
      setSummary(res.summary);
      if (res.requirements.length > 0 && !selectedReqId) {
        setSelectedReqId(res.requirements[0].requirementId);
        setEditBuffer(res.requirements[0]);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load requirements');
    } finally {
      setIsLoading(false);
    }
  };

  const selectedRequirement = useMemo(() => {
    return requirements.find((r) => r.requirementId === selectedReqId) || null;
  }, [requirements, selectedReqId]);

  useEffect(() => {
    if (selectedRequirement) {
      setEditBuffer({ ...selectedRequirement });
    }
  }, [selectedRequirement]);

  const formatRequirementDescription = (req: GenerationRequirement): string => {
    const raw = (req.description || '').trim();
    const spec = (req as any).fieldSpec || (raw.startsWith('{') ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : null);
    if (spec && (spec.label || spec.name)) {
      const label = spec.label || spec.name;
      const len = spec.length ? `(${spec.length})` : spec.precision ? `(${spec.precision}${spec.scale ? `,${spec.scale}` : ''})` : '';
      const typePart = spec.type ? `${spec.type}${len}` : '';
      const reqPart = spec.mandatory === true || spec.required === true ? 'required' : '';
      return [label, typePart, reqPart].filter(Boolean).join(' · ');
    }
    return raw;
  };

  // Filtered requirements (exclude superseded items so list matches canonical counts)
  const filteredRequirements = useMemo(() => {
    return requirements.filter((r) => {
      if (r.isSuperseded) return false;
      if (flaggedOnly && !conflictFlags.has(r.requirementId)) return false;
      const matchesSearch =
        searchQuery === '' ||
        r.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (r.relatedGapReference && r.relatedGapReference.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesCat = categoryFilter === 'ALL' || r.category === categoryFilter;
      const matchesStatus = statusFilter === 'ALL' || r.status === statusFilter;

      return matchesSearch && matchesCat && matchesStatus;
    });
  }, [requirements, searchQuery, categoryFilter, statusFilter, flaggedOnly, conflictFlags]);

  const handleRejectFlagged = async () => {
    const flaggedIds = Array.from(conflictFlags.keys());
    if (flaggedIds.length === 0) return;
    const confirmed = window.confirm(
      `Reject ${flaggedIds.length} flagged requirement(s) that conflict with the stack or are not in customer evidence?`
    );
    if (!confirmed) return;
    setIsLoading(true);
    setError(null);
    try {
      for (const reqId of flaggedIds) {
        const reason = conflictFlags.get(reqId) || 'Possible conflict / not in customer evidence';
        await defaultFrontendGenerationProjectService.confirmRequirement(project.projectId, reqId, 'REJECT', reason);
      }
      await loadRequirements();
      setFlaggedOnly(false);
      setActionSuccess(`Rejected ${flaggedIds.length} flagged requirement(s).`);
      const updated = await defaultFrontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(updated);
    } catch (err: any) {
      setError(err?.message || 'Failed to reject flagged requirements.');
    } finally {
      setIsLoading(false);
    }
  };

  // Import from Discovery assessment
  const handleImportAssessment = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await defaultFrontendGenerationProjectService.importRequirementsFromAssessment(project.projectId);
      setActionSuccess(`Successfully imported ${res.importedCount} requirements from assessment!`);
      await loadRequirements();
      // Reload parent project
      const updated = await defaultFrontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(updated);
    } catch (err: any) {
      setError(err.message || 'Failed to import requirements');
    } finally {
      setIsLoading(false);
    }
  };

  // Add new requirement
  const handleAddNewRequirement = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const payload: Partial<GenerationRequirement> = {
        title: 'New Functional Requirement',
        description: 'Provide detailed functional description and business requirements.',
        category: 'BUSINESS_RULE',
        priority: 'MUST_HAVE',
        acceptanceCriteria: [
          ((project as any).targetArchitecture === 'CAP' || (project as any).targetArchitecture === 'SAP_CAP')
            ? 'Requirement behavior is verified in CAP unit tests.'
            : 'Requirement behavior is verified in RAP unit tests.'
        ]
      };
      const res = await defaultFrontendGenerationProjectService.createRequirement(project.projectId, payload);
      await loadRequirements();
      setSelectedReqId(res.requirement.requirementId);
      setEditBuffer(res.requirement);
      setActionSuccess('New requirement created!');
    } catch (err: any) {
      setError(err.message || 'Failed to create requirement');
    } finally {
      setIsLoading(false);
    }
  };

  // Save changes to current requirement
  const handleSaveEdit = async () => {
    if (!selectedReqId) return;
    if (!editBuffer.acceptanceCriteria || editBuffer.acceptanceCriteria.length === 0) {
      setError('At least one acceptance criterion is required to ensure deterministic behavior verification.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const patch = {
        title: editBuffer.title,
        description: editBuffer.description,
        category: editBuffer.category,
        priority: editBuffer.priority,
        cleanCoreImpact: editBuffer.cleanCoreImpact,
        acceptanceCriteria: editBuffer.acceptanceCriteria,
        developerNotes: editBuffer.developerNotes
      };
      const res = await defaultFrontendGenerationProjectService.updateRequirement(project.projectId, selectedReqId, patch);
      setRequirements((prev) => prev.map((r) => (r.requirementId === selectedReqId ? res.requirement : r)));
      setActionSuccess('Requirement updated successfully!');
    } catch (err: any) {
      setError(err.message || 'Failed to save requirement');
    } finally {
      setIsSaving(false);
    }
  };

  // Delete requirement
  const handleDelete = async (reqId: string) => {
    if (!window.confirm('Are you sure you want to delete this requirement?')) return;
    setIsLoading(true);
    setError(null);
    try {
      await defaultFrontendGenerationProjectService.deleteRequirement(project.projectId, reqId);
      const remaining = requirements.filter((r) => r.requirementId !== reqId);
      setRequirements(remaining);
      if (selectedReqId === reqId) {
        setSelectedReqId(remaining[0]?.requirementId || null);
      }
      setActionSuccess('Requirement deleted.');
      await loadRequirements();
    } catch (err: any) {
      setError(err.message || 'Failed to delete requirement');
    } finally {
      setIsLoading(false);
    }
  };

  // Execute confirmation action
  const handleExecuteAction = async () => {
    const { action, reqId, reason } = actionDialog;
    if ((action === 'DEFER' || action === 'REJECT') && !reason.trim()) {
      setError('A documented reason is mandatory when deferring or rejecting requirements.');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      if (action === 'CONFIRM' && selectedReqId === reqId && editBuffer.title) {
        await defaultFrontendGenerationProjectService.updateRequirement(project.projectId, reqId, {
          title: editBuffer.title,
          description: editBuffer.description,
          category: editBuffer.category,
          priority: editBuffer.priority,
          acceptanceCriteria: editBuffer.acceptanceCriteria
        });
      }
      const res = await defaultFrontendGenerationProjectService.confirmRequirement(
        project.projectId,
        reqId,
        action,
        reason
      );
      setActionDialog({ open: false, action: 'CONFIRM', reqId: '', reason: '' });
      await loadRequirements();
      setActionSuccess(`Requirement marked as ${res.requirement.status}!`);
      // Update parent project state in case lifecycle advanced
      const updated = await defaultFrontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(updated);
    } catch (err: any) {
      setError(err.message || 'Action failed');
    } finally {
      setIsLoading(false);
    }
  };

  // Batch confirm all actionable unconfirmed requirements (never APPROVED/REJECTED/DEFERRED)
  const handleConfirmAllRequirements = async () => {
    const unconfirmed = requirements.filter(
      (r) => !r.isSuperseded && !['CONFIRMED', 'APPROVED', 'REJECTED', 'DEFERRED'].includes(r.status)
    );
    if (unconfirmed.length === 0) {
      setActionSuccess('All actionable requirements are already confirmed or approved!');
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      for (const req of unconfirmed) {
        await defaultFrontendGenerationProjectService.confirmRequirement(
          project.projectId,
          req.requirementId,
          'CONFIRM',
          'Batch confirmed for architecture and code generation.'
        );
      }
      await loadRequirements();
      setActionSuccess(`Successfully confirmed all ${unconfirmed.length} requirements!`);
      const updated = await defaultFrontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(updated);
    } catch (err: any) {
      setError(err.message || 'Failed to confirm all requirements.');
    } finally {
      setIsLoading(false);
    }
  };

  // Acceptance criteria helpers
  const handleAddCriterion = () => {
    if (!newCriterion.trim()) return;
    const current = editBuffer.acceptanceCriteria || [];
    setEditBuffer({
      ...editBuffer,
      acceptanceCriteria: [...current, newCriterion.trim()]
    });
    setNewCriterion('');
  };

  const handleRemoveCriterion = (index: number) => {
    const current = [...(editBuffer.acceptanceCriteria || [])];
    current.splice(index, 1);
    setEditBuffer({ ...editBuffer, acceptanceCriteria: current });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      {/* Clean Workspace Entry Header (No Nested Tab Bar) */}
      {activeReqCard === null && (
        <div
          data-testid="requirements-journey-header"
          style={{
            padding: '16px 20px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, color: '#0066FF', backgroundColor: '#EFF6FF', padding: '2px 8px', borderRadius: '999px' }}>
                {project.sourceTransactionCode || 'Application'}
              </span>
              <span style={{ fontSize: '11.5px', fontWeight: 600, color: isCustomZTcode ? '#7C3AED' : '#0369A1', backgroundColor: isCustomZTcode ? '#F5F3FF' : '#E0F2FE', padding: '2px 8px', borderRadius: '999px' }}>
                {isCustomZTcode ? 'Custom Application' : 'Standard SAP Scope'}
              </span>
              {isServerSpecApproved && (
                <span
                  data-testid="spec-approval-badge"
                  title={
                    isStaleApproval
                      ? `Approved at v${approvedSpecVersion}, currently v${currentSpecVersion}`
                      : `Approved at v${approvedSpecVersion || currentSpecVersion}`
                  }
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    color: isStaleApproval ? '#92400E' : '#16A34A',
                    backgroundColor: isStaleApproval ? '#FEF3C7' : '#F0FDF4',
                    padding: '2px 8px',
                    borderRadius: '999px',
                    border: `1px solid ${isStaleApproval ? '#FDE68A' : '#BBF7D0'}`
                  }}
                >
                  <CheckCircle2 size={12} /> {isStaleApproval ? 'Approved (outdated)' : 'Approved'}
                </span>
              )}
              {isIncomplete && (
                <span
                  data-testid="spec-incomplete-badge"
                  title={`${reqCounts.mustHaveUnconfirmed} MUST_HAVE unconfirmed · ${reqCounts.missingAcceptanceCriteria} missing acceptance criteria`}
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 600,
                    color: '#991B1B',
                    backgroundColor: '#FEF2F2',
                    padding: '2px 8px',
                    borderRadius: '999px',
                    border: '1px solid #FECACA'
                  }}
                >
                  Action needed
                </span>
              )}
            </div>
            <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#0F172A' }}>
              {project.projectName} — Requirements &amp; UI Design
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: '13px', color: '#64748B' }}>
              {!logsApproved
                ? 'Upload SAP GUI screenshots to extract fields and actions, then configure Functional Requirements and UI Design.'
                : `${reqCounts.confirmedOrApproved} of ${reqCounts.total} requirements confirmed or approved · Open each box below to configure and approve.`}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {isCustomZTcode && logsApproved && (
              <button
                type="button"
                data-testid="back-to-evidence-logs-btn"
                onClick={() => setLogsApproved(false)}
                style={{
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFFFFF',
                  color: '#334155',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                ← Back to Evidence &amp; Logs
              </button>
            )}

            {logsApproved && (
              <button
                type="button"
                data-testid="continue-to-data-model-btn"
                disabled={!journey.canUnlockDataModel || isLoading}
                title={journey.dataModelLockReason || 'Proceed to Data Model'}
                onClick={() => {
                  if (journey.canUnlockDataModel) onNavigateView('data-model');
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '9px 16px',
                  background: journey.canUnlockDataModel
                    ? 'linear-gradient(180deg, #1A75FF 0%, #005CE6 100%)'
                    : isStaleApproval
                      ? '#FEF3C7'
                      : '#CBD5E1',
                  color: journey.canUnlockDataModel ? '#FFFFFF' : isStaleApproval ? '#92400E' : '#475569',
                  border: isStaleApproval && !journey.canUnlockDataModel ? '1px solid #F59E0B' : 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: journey.canUnlockDataModel ? 'pointer' : 'not-allowed'
                }}
              >
                <span>Next: CDS Model</span> <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* R36: Stale Approval Amber Banner */}
      {activeReqCard === null && isStaleApproval && (
        <div
          data-testid="stale-approval-banner"
          role="status"
          style={{
            padding: '10px 16px',
            backgroundColor: '#FFFBEB',
            border: '1px solid #FDE68A',
            color: '#92400E',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 500
          }}
        >
          Requirements changed after approval (approved on v{approvedSpecVersion}, now v{currentSpecVersion}) — review and re-approve.
        </div>
      )}

      {/* Error & Success Alerts */}
      {error && (
        <div
          style={{
            padding: '12px 16px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            borderRadius: '6px',
            fontSize: '13px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <span>{error}</span>
          <button onClick={() => setError(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
            ✕
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="studio-toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} color="#4ADE80" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Step 1: Evidence & Screenshot Upload + Live Processing Log (shown until Logs Approved) */}
      {isCustomZTcode && activeReqCard === null && !logsApproved && (
        <section aria-labelledby="custom-material-heading" data-testid="stage-evidence-panel" style={{ marginBottom: '16px', padding: '20px 22px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
            <div>
              <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', color: '#0066FF', textTransform: 'uppercase' }}>Step 1 · Screenshot Scan &amp; Extraction</div>
              <h3 id="custom-material-heading" style={{ margin: '4px 0 4px', fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
                Upload SAP GUI screenshots for {project.sourceTransactionCode || 'your transaction'}
              </h3>
              <p style={{ margin: 0, fontSize: '13px', color: '#64748B', maxWidth: '740px' }}>
                Drop your SAP GUI screenshots below to automatically extract fields, table columns, actions, and statuses — then continue to Functional Requirements &amp; UI Design.
              </p>
            </div>
            {evidenceProcessing && (
              <span role="status" style={{ fontSize: '12.5px', fontWeight: 600, color: '#0066FF', backgroundColor: '#EFF6FF', padding: '6px 10px', borderRadius: '999px' }}>
                Extracting findings…
              </span>
            )}
          </div>

          <div
            data-testid="screenshot-upload-guide"
            style={{
              marginBottom: '12px',
              padding: '10px 14px',
              borderRadius: '8px',
              backgroundColor: '#F8FAFC',
              border: '1px solid #E2E8F0',
              fontSize: '12px',
              color: '#334155'
            }}
          >
            <div style={{ fontWeight: 700, color: '#0F172A', marginBottom: '4px' }}>
              Recommended Screenshots (3–5 full SAP GUI screens with sample data):
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '6px' }}>
              <span>1. <strong>Initial Screen</strong> — selection fields, radio options, main buttons</span>
              <span>2. <strong>Header / Detail Screen</strong> — required markers &amp; read-only fields</span>
              <span>3. <strong>Items / Tabs</strong> — table control columns or weighment/vehicle tabs</span>
              <span>4. <strong>ALV Report / Popup</strong> — list columns, filters &amp; confirmation dialogs</span>
            </div>
          </div>

          <EvidenceWorkspacePanel
            projectId={project.projectId}
            refreshKey={findingsRefreshKey}
            onChanged={() => void loadRequirements()}
            onUploaded={async () => {
              setEvidenceProcessing(true);
              try {
                await applicationClient.processAll(project.projectId);
              } catch (err: any) {
                setError(err?.message || 'The uploaded files could not be processed.');
              } finally {
                setEvidenceProcessing(false);
                setFindingsRefreshKey((k) => k + 1);
                setShowDetailedFindings(true);
                void loadRequirements();
              }
            }}
          />

          <div style={{ marginTop: '12px' }}>
            <button
              type="button"
              onClick={() => setShowDetailedFindings((v) => !v)}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#F8FAFC',
                color: '#0F172A',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {showDetailedFindings ? 'Hide Extraction Review Table ▲' : 'Review Extracted Fields, Tables & Actions ▼'}
            </button>
            {showDetailedFindings && (
              <div style={{ marginTop: '10px' }}>
                <FindingsReviewPanel
                  projectId={project.projectId}
                  requirements={requirements}
                  refreshKey={findingsRefreshKey}
                  onSummaryChanged={setFindingsSummary}
                  onChanged={() => {
                    setFindingsRefreshKey((k) => k + 1);
                    void loadRequirements();
                  }}
                />
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #E2E8F0' }}>
            <button
              type="button"
              onClick={() => setLogsApproved(true)}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                color: '#475569',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Skip Screenshots &amp; Configure Manually →
            </button>
            <button
              type="button"
              data-testid="logs-approved-footer-btn"
              onClick={() => {
                setLogsApproved(true);
                void loadRequirements();
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '9px 18px',
                background: 'linear-gradient(180deg, #16A34A 0%, #15803D 100%)',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <CheckCircle2 size={15} />
              <span>Continue to Functional Requirements &amp; UI Design →</span>
            </button>
          </div>
        </section>
      )}

      {/* 2-Card Overview Grid (shown after Logs Approved when no modal is open) */}
      {activeReqCard === null && logsApproved && (
        <div className="studio-zoom-grid" style={{ order: isCustomZTcode ? 1 : undefined, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
          <div
            role="button"
            tabIndex={0}
            className="studio-zoom-card"
            onClick={() => setActiveReqCard('functional')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') setActiveReqCard('functional');
            }}
            style={{
              padding: '22px',
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '12px',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '16px',
              minHeight: '280px'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#EFF6FF', color: '#0066FF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FileText size={20} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span
                  data-testid="functional-box-status"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '12px',
                    fontWeight: 600,
                    padding: '3px 9px',
                    borderRadius: '999px',
                    backgroundColor:
                      boxStatuses.functionalStatus === 'Approved'
                        ? '#F0FDF4'
                        : boxStatuses.functionalStatus === 'Outdated'
                          ? '#FEF3C7'
                          : boxStatuses.functionalStatus === 'In progress'
                            ? '#EFF6FF'
                            : '#F1F5F9',
                    color:
                      boxStatuses.functionalStatus === 'Approved'
                        ? '#16A34A'
                        : boxStatuses.functionalStatus === 'Outdated'
                          ? '#92400E'
                          : boxStatuses.functionalStatus === 'In progress'
                            ? '#0066FF'
                            : '#475569',
                    border: `1px solid ${
                      boxStatuses.functionalStatus === 'Approved'
                        ? '#BBF7D0'
                        : boxStatuses.functionalStatus === 'Outdated'
                          ? '#FDE68A'
                          : boxStatuses.functionalStatus === 'In progress'
                            ? '#BFDBFE'
                            : '#E2E8F0'
                    }`
                  }}
                >
                  {boxStatuses.functionalStatus === 'Approved' && <CheckCircle2 size={13} />}
                  {boxStatuses.functionalStatus}
                </span>
                {(!isServerSpecApproved || isStaleApproval) && summary?.isGateSatisfied && !isIncomplete && (
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      try {
                        const res = await defaultFrontendGenerationProjectService.approveRequirementsSpec(project.projectId);
                        onProjectUpdated({ ...project, requirementsSpec: res.requirementsSpec });
                        setActionSuccess('Requirements Specification approved and persisted on server.');
                      } catch (err: any) {
                        setError(err?.message || 'Failed to approve requirements specification.');
                      }
                    }}
                    style={{ fontSize: '11px', fontWeight: 700, padding: '4px 10px', borderRadius: '999px', border: '1px solid #16A34A', backgroundColor: '#16A34A', color: '#FFFFFF', cursor: 'pointer' }}
                  >
                    {isStaleApproval ? 'Re-approve' : 'Approve Specification'}
                  </button>
                )}
              </div>
            </div>
            <div>
              <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
                1. Functional &amp; Business Requirements
              </h3>
              <p style={{ margin: '0 0 10px', fontSize: '13px', color: '#64748B', lineHeight: 1.5 }}>
                {reqCounts.total} requirement(s) · {reqCounts.confirmedOrApproved} confirmed or approved. Review rules, actions, and validations.
              </p>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12.5px', color: '#475569', lineHeight: 1.6 }}>
                <li>
                  {((project as any).targetArchitecture === 'CAP' || (project as any).targetArchitecture === 'SAP_CAP')
                    ? 'Validations, determinations & custom CAP actions'
                    : 'Validations, determinations & custom RAP actions'}
                </li>
                <li>Import or sync discovery gaps from SAP T-Code analysis</li>
                <li>Confirm all scope items to unlock CDS data modeling</li>
              </ul>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#0066FF' }}>
              <Maximize2 size={14} />
              <span>Open &amp; Configure</span>
            </div>
          </div>

          <div
            role="button"
            tabIndex={0}
            className="studio-zoom-card"
            onClick={() => {
              if (!journey.canEnterUiDesign) {
                setError(journey.uiDesignLockReason || 'Complete Functional & Business Requirements first.');
                return;
              }
              setActiveReqCard('ui');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                if (!journey.canEnterUiDesign) {
                  setError(journey.uiDesignLockReason || 'Complete Functional & Business Requirements first.');
                  return;
                }
                setActiveReqCard('ui');
              }
            }}
            style={{
              padding: '22px',
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '12px',
              cursor: journey.canEnterUiDesign ? 'pointer' : 'not-allowed',
              opacity: journey.canEnterUiDesign ? 1 : 0.72,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '16px',
              minHeight: '280px'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#EFF6FF', color: '#0066FF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <LayoutTemplate size={20} />
              </div>
              <span
                data-testid="ui-box-status"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '12px',
                  fontWeight: 600,
                  padding: '3px 9px',
                  borderRadius: '999px',
                  backgroundColor:
                    boxStatuses.uiStatus === 'Approved'
                      ? '#F0FDF4'
                      : boxStatuses.uiStatus === 'In progress'
                        ? '#EFF6FF'
                        : '#F1F5F9',
                  color:
                    boxStatuses.uiStatus === 'Approved'
                      ? '#16A34A'
                      : boxStatuses.uiStatus === 'In progress'
                        ? '#0066FF'
                        : '#475569',
                  border: `1px solid ${
                    boxStatuses.uiStatus === 'Approved'
                      ? '#BBF7D0'
                      : boxStatuses.uiStatus === 'In progress'
                        ? '#BFDBFE'
                        : '#E2E8F0'
                  }`
                }}
              >
                {boxStatuses.uiStatus === 'Approved' && <CheckCircle2 size={13} />}
                {boxStatuses.uiStatus}
              </span>
            </div>
            <div>
              <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
                2. UI &amp; Screen Design Requirements
              </h3>
              <p style={{ margin: '0 0 10px', fontSize: '13px', color: '#64748B', lineHeight: 1.5 }}>
                Floorplan:{' '}
                <strong>
                  {({
                    LIST_REPORT_OBJECT_PAGE: 'List Report & Object Page',
                    WORKLIST: 'Worklist',
                    ANALYTICAL_LIST_PAGE: 'Analytical List Page',
                    OVERVIEW_PAGE: 'Overview Cockpit',
                    FREESTYLE_WIZARD: 'Step-by-Step Guided Wizard'
                  } as Record<string, string>)[project.requirementsSpec?.uiPreferences?.floorplan || 'LIST_REPORT_OBJECT_PAGE'] ||
                    project.requirementsSpec?.uiPreferences?.floorplan ||
                    'List Report & Object Page'}
                </strong>
                .
              </p>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12.5px', color: '#475569', lineHeight: 1.6 }}>
                <li>Interactive wireframe layout &amp; section ordering</li>
                <li>KPI badges, status highlights &amp; bulk table actions</li>
                <li>
                  {((project as any).targetArchitecture === 'CAP' || (project as any).targetArchitecture === 'SAP_CAP')
                    ? 'Live custom action triggers mapped to CAP OData V4 backend'
                    : 'Live custom action triggers mapped to RAP backend'}
                </li>
              </ul>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#0066FF' }}>
              <Maximize2 size={14} />
              <span>Open &amp; Design UI</span>
            </div>
          </div>
        </div>
      )}

      {isCustomZTcode && activeReqCard === null && logsApproved && (
        <div style={{ marginTop: '12px', fontSize: '12.5px', color: '#475569' }}>
          <span style={{ fontWeight: 600 }}>Next:</span> Confirm all Functional &amp; Business Requirements to unlock CDS Data Model configuration, then design UI &amp; screen layouts.
        </div>
      )}

      {/* BOX 1: Functional & Business Requirements (Zoomed-Out Full Workspace) */}
      {activeReqCard === 'functional' && (
      <div
        className="studio-zoom-expanded"
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #0066FF',
          borderRadius: '10px',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            padding: '14px 18px',
            backgroundColor: '#F8FAFC',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FileText size={17} color="#0066FF" />
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A' }}>
                1. Functional &amp; Business Requirements
              </div>
              <div style={{ fontSize: '12px', color: '#64748B' }}>
                {reqCounts.total} requirement(s) · {reqCounts.confirmedOrApproved} confirmed or approved ({reqCounts.confirmed} confirmed, {reqCounts.approved} approved)
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {reqCounts.actionableUnconfirmed > 0 && (
              <button
                type="button"
                onClick={handleConfirmAllRequirements}
                disabled={isLoading}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '6px 11px',
                  borderRadius: '6px',
                  border: '1px solid #BBF7D0',
                  backgroundColor: '#F0FDF4',
                  color: '#15803D',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <Check size={13} />
                <span>Confirm All ({reqCounts.actionableUnconfirmed})</span>
              </button>
            )}
            {Boolean(project.sourceAssessmentId) && !requirements.some((r) => r.sourceType === 'FIT_GAP_FINDING' || String(r.requirementId).includes('-GAP-')) && (
              <button
                type="button"
                onClick={handleImportAssessment}
                disabled={isLoading}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '6px 11px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFFFFF',
                  color: '#334155',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <DownloadCloud size={13} />
                <span>Import Gaps</span>
              </button>
            )}
            <button
              type="button"
              data-testid="functional-approve-back-btn"
              disabled={isIncomplete || isLoading}
              title={
                isIncomplete
                  ? `Resolve ${reqCounts.mustHaveUnconfirmed} unconfirmed MUST_HAVE and ${reqCounts.missingAcceptanceCriteria} missing acceptance criteria first.`
                  : 'Approve Functional & Business Requirements and return'
              }
              onClick={async () => {
                try {
                  if (reqCounts.actionableUnconfirmed > 0) {
                    await handleConfirmAllRequirements();
                  }
                  const res = await defaultFrontendGenerationProjectService.approveRequirementsSpec(project.projectId);
                  onProjectUpdated({ ...project, requirementsSpec: res.requirementsSpec });
                  setActionSuccess('Requirements Specification approved and persisted on server.');
                  setFunctionalApproved(true);
                  setActiveReqCard(null);
                } catch (err: any) {
                  setError(err?.message || 'Failed to approve requirements specification.');
                }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: isIncomplete ? '#CBD5E1' : '#16A34A',
                color: isIncomplete ? '#475569' : '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: isIncomplete ? 'not-allowed' : 'pointer'
              }}
            >
              <CheckCircle2 size={14} />
              <span>Approve &amp; Back</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveReqCard(null)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                borderRadius: '6px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                color: '#334155',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Minimize2 size={13} />
              <span>Close</span>
            </button>
          </div>
        </div>

        <div style={{ padding: '14px 16px', borderTop: '1px solid #E2E8F0' }}>
          {Array.isArray((project.requirementsSpec as any)?.clarificationQuestions) &&
            (project.requirementsSpec as any).clarificationQuestions.length > 0 && (
              <div
                style={{
                  marginBottom: '12px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: '#FFFBEB',
                  border: '1px solid #FDE68A',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#92400E' }}>
                  Open Questions from Screenshot Analysis ({(project.requirementsSpec as any).clarificationQuestions.length})
                </div>
                {(project.requirementsSpec as any).clarificationQuestions.map((q: any, qIdx: number) => {
                  const qId = String(q.questionId || q.id || `oq-${qIdx}`);
                  const qText = typeof q === 'string' ? q : (q.question || q.text || '');
                  const opts: string[] = Array.isArray(q.options) ? q.options : [];
                  const chosen = openQuestionAnswers[qId] || q.answer || '';
                  return (
                    <div key={qId} style={{ fontSize: '12px', color: '#78350F', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div>
                        <strong>Q{qIdx + 1}:</strong> {qText}
                        {chosen && <span style={{ marginLeft: '8px', color: '#15803D', fontWeight: 700 }}>✓ {chosen}</span>}
                      </div>
                      {opts.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {opts.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setOpenQuestionAnswers((prev) => ({ ...prev, [qId]: opt }))}
                              style={{
                                padding: '3px 8px',
                                borderRadius: '6px',
                                border: chosen === opt ? '1px solid #15803D' : '1px solid #FCD34D',
                                backgroundColor: chosen === opt ? '#DCFCE7' : '#FFFFFF',
                                color: chosen === opt ? '#166534' : '#78350F',
                                fontSize: '11px',
                                fontWeight: 600,
                                cursor: 'pointer'
                              }}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          {/* R31 Legend + R32/R33 Pre-Approval Checklist */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px', fontSize: '11.5px', color: '#475569' }}>
            <span>
              <strong style={{ color: '#065F46' }}>Confirmed:</strong> reviewer verified, pending spec freeze ·{' '}
              <strong style={{ color: '#3730A3' }}>Approved:</strong> frozen in approved specification
            </span>
          </div>
          {isIncomplete && (
            <div
              data-testid="pre-approval-checklist"
              style={{ marginBottom: '12px', padding: '10px 12px', borderRadius: '8px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', fontSize: '12px', color: '#991B1B', display: 'flex', flexDirection: 'column', gap: '6px' }}
            >
              <strong>Resolve before approving Functional Requirements:</strong>
              {reqCounts.mustHaveUnconfirmed > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  <span>{reqCounts.mustHaveUnconfirmed} MUST_HAVE unconfirmed:</span>
                  {reqCounts.mustHaveUnconfirmedIds.map((id) => {
                    const reqObj = requirements.find((r) => r.requirementId === id);
                    const chipTitle = reqObj?.title ? (reqObj.title.length > 36 ? `${reqObj.title.slice(0, 35)}…` : reqObj.title) : id;
                    return (
                      <button
                        key={`mh-${id}`}
                        type="button"
                        title={id}
                        onClick={() => setSelectedReqId(id)}
                        style={{ padding: '2px 7px', borderRadius: '4px', border: '1px solid #FCA5A5', backgroundColor: '#FFFFFF', color: '#991B1B', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                      >
                        {chipTitle} →
                      </button>
                    );
                  })}
                </div>
              )}
              {reqCounts.missingAcceptanceCriteria > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  <span>{reqCounts.missingAcceptanceCriteria} missing acceptance criteria:</span>
                  {reqCounts.missingAcceptanceCriteriaIds.map((id) => {
                    const reqObj = requirements.find((r) => r.requirementId === id);
                    const chipTitle = reqObj?.title ? (reqObj.title.length > 36 ? `${reqObj.title.slice(0, 35)}…` : reqObj.title) : id;
                    return (
                      <button
                        key={`ac-${id}`}
                        type="button"
                        title={id}
                        onClick={() => setSelectedReqId(id)}
                        style={{ padding: '2px 7px', borderRadius: '4px', border: '1px solid #FCA5A5', backgroundColor: '#FFFFFF', color: '#991B1B', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                      >
                        {chipTitle} →
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Main Two-Column Layout */}
          <div className="studio-req-two-col">
        {/* Left Column: Requirements Backlog */}
        <div
          style={{
            background: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: '8px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          {/* Backlog Header & Controls */}
          <div style={{ padding: '14px 16px', borderBottom: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontWeight: 600, fontSize: '14px', color: '#1e293b' }}>
                Requirements ({filteredRequirements.length})
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  onClick={handleAddNewRequirement}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '4px 10px',
                    background: '#0284c7',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '4px',
                    fontSize: '12px',
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  <Plus size={14} /> New
                </button>
              </div>
            </div>

            {/* Search */}
            <div style={{ position: 'relative' }}>
              <Search size={14} color="#94a3b8" style={{ position: 'absolute', left: '10px', top: '10px' }} />
              <input
                type="text"
                placeholder="Search requirements or gaps..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  padding: '6px 10px 6px 30px',
                  border: '1px solid #cbd5e1',
                  borderRadius: '4px',
                  fontSize: '12px'
                }}
              />
            </div>

            {/* Status & Category Filters */}
            <div style={{ display: 'flex', gap: '8px' }}>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{ flex: 1, padding: '4px 8px', fontSize: '11px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Pending Review</option>
                <option value="CONFIRMED">Confirmed</option>
                <option value="REJECTED">Rejected</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                style={{ flex: 1, padding: '4px 8px', fontSize: '11px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
              >
                <option value="ALL">All Categories</option>
                {Object.keys(CATEGORY_LABELS).map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat as RequirementCategory]}
                  </option>
                ))}
              </select>
            </div>
            {conflictFlags.size > 0 && (
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  data-testid="flagged-filter-chip"
                  onClick={() => setFlaggedOnly((v) => !v)}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '999px',
                    border: flaggedOnly ? '1px solid #D97706' : '1px solid #FCD34D',
                    backgroundColor: flaggedOnly ? '#FEF3C7' : '#FFFBEB',
                    color: '#92400E',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Flagged ({conflictFlags.size})
                </button>
                <button
                  type="button"
                  data-testid="reject-flagged-btn"
                  disabled={isLoading}
                  onClick={() => void handleRejectFlagged()}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '6px',
                    border: '1px solid #FCA5A5',
                    backgroundColor: '#FEF2F2',
                    color: '#991B1B',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Reject flagged ({conflictFlags.size})
                </button>
              </div>
            )}
          </div>

          {/* List items */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px' }}>
            {filteredRequirements.length === 0 ? (
              <div style={{ padding: '32px 16px', textAlign: 'center', color: '#94a3b8', fontSize: '13px' }}>
                No requirements match filter criteria.
              </div>
            ) : (
              filteredRequirements.map((req) => {
                const statusCfg = STATUS_CONFIG[req.status] || STATUS_CONFIG.DRAFT;
                const priorityCfg = PRIORITY_BADGES[req.priority] || PRIORITY_BADGES.MUST_HAVE;
                const isSelected = req.requirementId === selectedReqId;

                return (
                  <div
                    key={req.requirementId}
                    onClick={() => {
                      setSelectedReqId(req.requirementId);
                      setEditBuffer(req);
                    }}
                    style={{
                      padding: '12px',
                      marginBottom: '6px',
                      borderRadius: '6px',
                      border: `1px solid ${isSelected ? '#0284c7' : '#e2e8f0'}`,
                      background: isSelected ? '#f0f9ff' : '#fff',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div style={{ fontWeight: 600, fontSize: '13px', color: '#1e293b', flex: 1 }}>
                        {req.title}
                      </div>
                      <span
                        title={statusCfg.tooltip}
                        style={{
                          fontSize: '10px',
                          fontWeight: 600,
                          padding: '2px 6px',
                          borderRadius: '10px',
                          background: statusCfg.bg,
                          color: statusCfg.text
                        }}
                      >
                        {statusCfg.label}
                      </span>
                    </div>

                    <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', lineClamp: 2, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {formatRequirementDescription(req)}
                    </div>

                    <div style={{ display: 'flex', gap: '6px', marginTop: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          background: priorityCfg.bg,
                          color: priorityCfg.text
                        }}
                      >
                        {priorityCfg.label}
                      </span>
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          background: '#f1f5f9',
                          color: '#475569'
                        }}
                      >
                        {CATEGORY_LABELS[req.category] || req.category}
                      </span>
                      {req.evidenceClassification && EVIDENCE_BADGES[req.evidenceClassification] && (
                        <span
                          style={{
                            fontSize: '10px',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            fontWeight: 600,
                            background: EVIDENCE_BADGES[req.evidenceClassification].bg,
                            color: EVIDENCE_BADGES[req.evidenceClassification].text
                          }}
                        >
                          {EVIDENCE_BADGES[req.evidenceClassification].label}
                        </span>
                      )}
                      {req.relatedGapReference && (
                        <span
                          style={{
                            fontSize: '10px',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            background: '#eff6ff',
                            color: '#1d4ed8'
                          }}
                        >
                          {req.relatedGapReference}
                        </span>
                      )}
                      {conflictFlags.has(req.requirementId) && (
                        <span
                          data-testid={`conflict-flag-${req.requirementId}`}
                          title={conflictFlags.get(req.requirementId)}
                          style={{
                            fontSize: '10px',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            fontWeight: 600,
                            background: '#FEF3C7',
                            color: '#92400E',
                            border: '1px solid #FDE68A'
                          }}
                        >
                          ⚠ Possible conflict / not in evidence
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Requirement Detail & Action Panel */}
        <div
          style={{
            background: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: '8px',
            display: 'flex',
            flexDirection: 'column',
            overflowY: 'auto'
          }}
        >
          {selectedRequirement ? (
            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Header & Status Actions */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                  paddingBottom: '16px',
                  borderBottom: '1px solid #e2e8f0'
                }}
              >
                <div>
                  <div style={{ fontSize: '12px', color: '#64748b', fontFamily: 'monospace' }}>
                    {selectedRequirement.requirementId}
                  </div>
                  <div style={{ fontSize: '16px', fontWeight: 600, color: '#1e293b' }}>
                    {selectedRequirement.title}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {!['CONFIRMED', 'APPROVED'].includes(selectedRequirement.status) && (
                    <button
                      data-testid="req-confirm-btn"
                      onClick={() =>
                        setActionDialog({
                          open: true,
                          action: 'CONFIRM',
                          reqId: selectedRequirement.requirementId,
                          reason: ''
                        })
                      }
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '6px 12px',
                        background: '#16a34a',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '6px',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      <Check size={14} /> Confirm
                    </button>
                  )}

                  {selectedRequirement.status === 'REJECTED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          setIsSaving(true);
                          await defaultFrontendGenerationProjectService.updateRequirement(
                            project.projectId,
                            selectedRequirement.requirementId,
                            { status: 'CONFIRMED' }
                          );
                          await loadRequirements();
                          setActionSuccess('Requirement restored & confirmed!');
                        } catch (err: any) {
                          setError(err?.message || 'Failed to restore requirement.');
                        } finally {
                          setIsSaving(false);
                        }
                      }}
                      style={{
                        padding: '6px 12px',
                        background: '#EFF6FF',
                        border: '1px solid #93C5FD',
                        color: '#1D4ED8',
                        borderRadius: '6px',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      Restore
                    </button>
                  )}

                  {selectedRequirement.status !== 'REJECTED' && (
                    <button
                      onClick={() =>
                        setActionDialog({
                          open: true,
                          action: 'REJECT',
                          reqId: selectedRequirement.requirementId,
                          reason: ''
                        })
                      }
                      style={{
                        padding: '6px 12px',
                        background: '#fff',
                        border: '1px solid #fca5a5',
                        color: '#dc2626',
                        borderRadius: '6px',
                        fontSize: '12px',
                        cursor: 'pointer'
                      }}
                    >
                      Reject
                    </button>
                  )}

                  <button
                    onClick={() => handleDelete(selectedRequirement.requirementId)}
                    style={{
                      padding: '6px 10px',
                      background: '#fff',
                      border: '1px solid #e2e8f0',
                      color: '#dc2626',
                      borderRadius: '6px',
                      cursor: 'pointer'
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {/* Form Fields */}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '16px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Requirement Title</label>
                  <input
                    type="text"
                    value={editBuffer.title || ''}
                    onChange={(e) => setEditBuffer({ ...editBuffer, title: e.target.value })}
                    style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '13px' }}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Priority</label>
                  <select
                    value={editBuffer.priority || 'MUST_HAVE'}
                    onChange={(e) => setEditBuffer({ ...editBuffer, priority: e.target.value as RequirementPriority })}
                    style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '13px' }}
                  >
                    <option value="MUST_HAVE">Must Have</option>
                    <option value="SHOULD_HAVE">Should Have</option>
                    <option value="NICE_TO_HAVE">Nice to Have</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Category</label>
                <select
                  value={editBuffer.category || 'BUSINESS_RULE'}
                  onChange={(e) => setEditBuffer({ ...editBuffer, category: e.target.value as RequirementCategory })}
                  style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '13px' }}
                >
                  {Object.keys(CATEGORY_LABELS).map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABELS[cat as RequirementCategory]}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Functional Description</label>
                <textarea
                  rows={4}
                  value={
                    (editBuffer.description || '').trim().startsWith('{')
                      ? formatRequirementDescription({ ...selectedRequirement, description: editBuffer.description || '' })
                      : (editBuffer.description || '')
                  }
                  onChange={(e) => setEditBuffer({ ...editBuffer, description: e.target.value })}
                  style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '13px', lineHeight: '1.4' }}
                />
              </div>

              {/* Acceptance Criteria */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>
                  Acceptance Criteria
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {(editBuffer.acceptanceCriteria || []).map((crit, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        borderRadius: '4px',
                        fontSize: '12px'
                      }}
                    >
                      <span>✓ {crit}</span>
                      <button
                        onClick={() => handleRemoveCriterion(idx)}
                        style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                  <input
                    type="text"
                    placeholder="Add explicit acceptance criterion..."
                    value={newCriterion}
                    onChange={(e) => setNewCriterion(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddCriterion()}
                    style={{ flex: 1, padding: '6px 10px', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '12px' }}
                  />
                  <button
                    onClick={handleAddCriterion}
                    style={{ padding: '6px 12px', background: '#0284c7', color: '#fff', border: 'none', borderRadius: '4px', fontSize: '12px', cursor: 'pointer' }}
                  >
                    Add
                  </button>
                </div>
              </div>

              {selectedRequirement.deferralOrRejectionReason && (
                <div style={{ padding: '10px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '12px', color: '#dc2626' }}>
                  <span style={{ fontWeight: 600 }}>Rejection Reason: </span>
                  {selectedRequirement.deferralOrRejectionReason}
                </div>
              )}

              {/* Evidence, Provenance, Assumptions & Open Questions (Sprint 2) */}
              <div style={{ padding: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <span>
                    <strong>Evidence:</strong>{' '}
                    {selectedRequirement.evidenceClassification || 'INFERRED'}
                  </span>
                  <span>
                    <strong>Confidence:</strong>{' '}
                    {selectedRequirement.confidence || 'MEDIUM'}
                  </span>
                  {selectedRequirement.humanEdited && (
                    <span style={{ color: '#6b21a8', fontWeight: 600 }}>Human-Edited (Protected)</span>
                  )}
                </div>
                {selectedRequirement.assumptions && selectedRequirement.assumptions.length > 0 && (
                  <div style={{ color: '#92400e' }}>
                    <strong>Assumptions:</strong> {selectedRequirement.assumptions.join(' | ')}
                  </div>
                )}
                {selectedRequirement.openQuestions && selectedRequirement.openQuestions.length > 0 && (
                  <div style={{ color: '#1d4ed8' }}>
                    <strong>Open Questions:</strong> {selectedRequirement.openQuestions.join(' | ')}
                  </div>
                )}
                {selectedRequirement.relatedEvidenceReferences && selectedRequirement.relatedEvidenceReferences.length > 0 && (
                  <div style={{ color: '#475569' }}>
                    <strong>Sources:</strong> {selectedRequirement.relatedEvidenceReferences.map((ref) => (typeof ref === 'string' ? ref : `${ref.evidenceId}${ref.location ? ` (${ref.location})` : ''}`)).join(', ')}
                  </div>
                )}
              </div>

              {/* Save Button */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  onClick={handleSaveEdit}
                  disabled={isSaving}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 16px',
                    background: '#0284c7',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <Save size={15} /> {isSaving ? 'Saving...' : 'Save Requirement'}
                </button>
              </div>
            </div>
          ) : (
            <div style={{ padding: '48px 24px', textAlign: 'center', color: '#94a3b8' }}>
              Select a requirement from the backlog to view and edit details.
            </div>
          )}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* BOX 2: Visual UI & Screen Design Requirements (Zoomed-Out Full Workspace) */}
      {activeReqCard === 'ui' && (
      <div
        className="studio-zoom-expanded"
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #0066FF',
          borderRadius: '10px',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            padding: '14px 18px',
            backgroundColor: '#F8FAFC',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <LayoutTemplate size={17} color="#0066FF" />
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A' }}>
                2. UI &amp; Screen Design Requirements
              </div>
              <div style={{ fontSize: '12px', color: '#64748B' }}>
                Floorplan:{' '}
                <strong>
                  {({
                    LIST_REPORT_OBJECT_PAGE: 'List Report & Object Page',
                    WORKLIST: 'Action Worklist Queue',
                    ANALYTICAL_LIST_PAGE: 'KPI & Analytics Cockpit',
                    OVERVIEW_PAGE: 'Executive Overview Cards',
                    FREESTYLE_WIZARD: 'Step-by-Step Guided Wizard'
                  } as Record<string, string>)[project.requirementsSpec?.uiPreferences?.floorplan || 'LIST_REPORT_OBJECT_PAGE'] ||
                    'List Report & Object Page'}
                </strong>{' '}
                · Customize layout, actions &amp; badges
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={async () => {
                try {
                  const nextPrefs: RequirementsUiPreferences = {
                    ...(project.requirementsSpec?.uiPreferences || {}),
                    floorplan: project.requirementsSpec?.uiPreferences?.floorplan || 'LIST_REPORT_OBJECT_PAGE',
                    uiApproved: true,
                    uiApprovedAt: new Date().toISOString()
                  };
                  const updated = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                    requirementsSpec: { ...project.requirementsSpec, uiPreferences: nextPrefs }
                  });
                  onProjectUpdated(updated);
                  setUiApproved(true);
                  setActionSuccess('UI & Screen Design approved and saved.');
                  setActiveReqCard(null);
                } catch (err: any) {
                  setError(err?.message || 'Failed to save UI design approval.');
                }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#16A34A',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <CheckCircle2 size={14} />
              <span>Approve &amp; Back</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveReqCard(null)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                borderRadius: '6px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                color: '#334155',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Minimize2 size={13} />
              <span>Close</span>
            </button>
          </div>
        </div>

        <div style={{ padding: '18px', borderTop: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Live Mini UI Preview Mockup */}
            {(() => {
              const p = project.requirementsSpec?.uiPreferences || {};
              const fp = p.floorplan || 'LIST_REPORT_OBJECT_PAGE';
              const fpLabels: Record<string, string> = {
                LIST_REPORT_OBJECT_PAGE: 'List Report & Object Page',
                WORKLIST: 'Action Worklist Queue',
                ANALYTICAL_LIST_PAGE: 'KPI & Analytics Cockpit',
                OVERVIEW_PAGE: 'Executive Overview Cards',
                FREESTYLE_WIZARD: 'Step-by-Step Guided Wizard'
              };
              const rootEnt = project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
              const allFields = rootEnt?.fields || [];
              const bizFields = allFields.filter((f) => f.type !== 'sysuuid_x16' && !/^(ADMIN_|KEY$)/i.test(String(f.semanticRole || '')) && !/^(CreatedAt|CreatedBy|LastChanged)/i.test(f.name));
              const defaultFields = (bizFields.length > 0 ? bizFields : allFields).slice(0, 6);
              const cols = Array.isArray(p.visibleColumns) && p.visibleColumns.length > 0
                ? p.visibleColumns.map((c) => allFields.find((f) => f.name === c)?.label || c)
                : defaultFields.map((f) => f.label || f.name);
              const acts = Array.isArray(p.customActions) ? p.customActions : [];
              const previewBarTitle = fp === 'WORKLIST'
                ? 'Worklist Queue: All · Pending Action · Processed'
                : fp === 'FREESTYLE_WIZARD'
                  ? 'Step 1: Enter Details → Step 2: Review & Submit'
                  : fp === 'OVERVIEW_PAGE'
                    ? 'Overview Cards + Quick Action Queue'
                    : fp === 'ANALYTICAL_LIST_PAGE'
                      ? 'KPI Chart + Analytical Drill-Down Table'
                      : 'Smart Filter Bar + Results Table';
              return (
                <div style={{ padding: '12px 14px', borderRadius: '8px', backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                      Live Layout Preview: {p.pageTitle || (project.sourceTransactionCode ? `Manage ${project.sourceTransactionCode}` : project.projectName)}
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 600, color: '#0066FF', backgroundColor: '#EFF6FF', padding: '2px 8px', borderRadius: '999px' }}>
                      {fpLabels[fp] || fp.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '6px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {(p.kpiHeader || fp === 'ANALYTICAL_LIST_PAGE' || fp === 'OVERVIEW_PAGE') && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                        {['Total Records', 'Active / Approved', 'Pending Action'].map((kpi) => (
                          <div key={kpi} style={{ padding: '6px 8px', borderRadius: '4px', backgroundColor: '#F0F9FF', border: '1px solid #BAE6FD', fontSize: '11px', fontWeight: 700, color: '#0369A1' }}>
                            {kpi}
                          </div>
                        ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px', borderBottom: '1px solid #F1F5F9', paddingBottom: '6px' }}>
                      <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#334155' }}>
                        {previewBarTitle}
                      </span>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        {p.bulkActions && <span style={{ fontSize: '10.5px', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#EFF6FF', color: '#0066FF', fontWeight: 600 }}>☑ Bulk Select</span>}
                        {acts.map((a, i) => (
                          <span key={i} style={{ fontSize: '10.5px', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#DCFCE7', color: '#15803D', fontWeight: 600 }}>{a.label}</span>
                        ))}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', fontSize: '11px', color: '#475569' }}>
                      {p.bulkActions && <span style={{ padding: '3px 6px', backgroundColor: '#EFF6FF', color: '#0066FF', borderRadius: '4px', fontWeight: 700 }}>☐</span>}
                      {(cols.length > 0 ? cols : ['Document ID', 'Status', 'Amount']).map((c) => (
                        <span key={c} style={{ padding: '3px 8px', backgroundColor: '#F1F5F9', borderRadius: '4px', fontWeight: 600 }}>{c}</span>
                      ))}
                      {p.statusBadge && <span style={{ padding: '3px 8px', backgroundColor: '#DCFCE7', color: '#166534', borderRadius: '999px', fontWeight: 700 }}>● Status Badge</span>}
                    </div>
                  </div>
                </div>
              );
            })()}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '12px' }}>
              {([
                {
                  id: 'LIST_REPORT_OBJECT_PAGE',
                  label: 'List Report & Object Page',
                  desc: 'Filter bar + table + detail tabs',
                  sketch: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px', backgroundColor: '#F1F5F9', borderRadius: '4px', height: '48px' }}>
                      <div style={{ height: '8px', backgroundColor: '#CBD5E1', borderRadius: '2px', width: '100%' }} />
                      <div style={{ flex: 1, backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '2px', display: 'flex', flexDirection: 'column', justifyContent: 'space-around', padding: '2px 4px' }}>
                        <div style={{ height: '3px', backgroundColor: '#94A3B8', width: '85%' }} />
                        <div style={{ height: '3px', backgroundColor: '#CBD5E1', width: '70%' }} />
                      </div>
                    </div>
                  )
                },
                {
                  id: 'WORKLIST',
                  label: 'Action Worklist Queue',
                  desc: 'Status tabs + row Approve/Reject',
                  sketch: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px', backgroundColor: '#F1F5F9', borderRadius: '4px', height: '48px' }}>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <div style={{ height: '6px', width: '26%', backgroundColor: '#0066FF', borderRadius: '2px' }} />
                        <div style={{ height: '6px', width: '26%', backgroundColor: '#CBD5E1', borderRadius: '2px' }} />
                      </div>
                      <div style={{ flex: 1, backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '2px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 6px' }}>
                        <div style={{ height: '4px', width: '55%', backgroundColor: '#94A3B8' }} />
                        <div style={{ height: '8px', width: '18px', backgroundColor: '#16A34A', borderRadius: '2px' }} />
                      </div>
                    </div>
                  )
                },
                {
                  id: 'ANALYTICAL_LIST_PAGE',
                  label: 'KPI & Analytics Cockpit',
                  desc: 'KPI tiles + distribution bars + table',
                  sketch: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px', backgroundColor: '#F1F5F9', borderRadius: '4px', height: '48px' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '3px' }}>
                        <div style={{ height: '12px', backgroundColor: '#DBEAFE', borderRadius: '2px' }} />
                        <div style={{ height: '12px', backgroundColor: '#DCFCE7', borderRadius: '2px' }} />
                        <div style={{ height: '12px', backgroundColor: '#FEF3C7', borderRadius: '2px' }} />
                      </div>
                      <div style={{ flex: 1, backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '2px', display: 'flex', alignItems: 'flex-end', gap: '3px', padding: '3px 6px' }}>
                        <div style={{ height: '10px', width: '20%', backgroundColor: '#0066FF' }} />
                        <div style={{ height: '16px', width: '20%', backgroundColor: '#10B981' }} />
                        <div style={{ height: '7px', width: '20%', backgroundColor: '#F59E0B' }} />
                      </div>
                    </div>
                  )
                },
                {
                  id: 'OVERVIEW_PAGE',
                  label: 'Executive Overview Cards',
                  desc: 'Multi-card cockpit + quick queue',
                  sketch: (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px', padding: '6px', backgroundColor: '#F1F5F9', borderRadius: '4px', height: '48px' }}>
                      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '2px' }} />
                      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '2px' }} />
                      <div style={{ gridColumn: 'span 2', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '2px' }} />
                    </div>
                  )
                },
                {
                  id: 'FREESTYLE_WIZARD',
                  label: 'Step-by-Step Guided Wizard',
                  desc: 'Wizard form + review summary',
                  sketch: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px', backgroundColor: '#F1F5F9', borderRadius: '4px', height: '48px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'center' }}>
                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#0066FF' }} />
                        <div style={{ height: '2px', width: '16px', backgroundColor: '#94A3B8' }} />
                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#CBD5E1' }} />
                      </div>
                      <div style={{ flex: 1, backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '2px', padding: '3px 6px' }}>
                        <div style={{ height: '4px', width: '60%', backgroundColor: '#CBD5E1', marginBottom: '3px' }} />
                        <div style={{ height: '6px', width: '90%', backgroundColor: '#E2E8F0' }} />
                      </div>
                    </div>
                  )
                }
              ] as Array<{ id: FioriFloorplanType; label: string; desc: string; sketch: React.ReactNode }>).map((fp) => {
                const currentFloorplan = project.requirementsSpec?.uiPreferences?.floorplan || 'LIST_REPORT_OBJECT_PAGE';
                const aiRecFloorplan = (project.requirementsSpec?.uiPreferences as any)?.aiRecommendedFloorplan;
                const aiRationale = (project.requirementsSpec?.uiPreferences as any)?.floorplanRationale;
                const isSelected = currentFloorplan === fp.id;
                const isAiRec = aiRecFloorplan === fp.id;
                return (
                  <button
                    key={fp.id}
                    type="button"
                    title={isAiRec && aiRationale ? aiRationale : fp.desc}
                    onClick={async () => {
                      const nextPrefs: RequirementsUiPreferences = {
                        ...(project.requirementsSpec?.uiPreferences || {}),
                        floorplan: fp.id
                      };
                      try {
                        const updated = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                          requirementsSpec: { ...project.requirementsSpec, uiPreferences: nextPrefs }
                        });
                        onProjectUpdated(updated);
                        setActionSuccess(`UI Floorplan updated to ${fp.label}`);
                      } catch (err: any) {
                        setError(err?.message || 'Failed to update floorplan');
                      }
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '10px',
                      borderRadius: '8px',
                      border: isSelected ? '2px solid #0066FF' : '1px solid #E2E8F0',
                      backgroundColor: isSelected ? '#EFF6FF' : '#FFFFFF',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      position: 'relative'
                    }}
                  >
                    {isAiRec && (
                      <span style={{ alignSelf: 'flex-start', fontSize: '10px', fontWeight: 700, color: '#6D28D9', backgroundColor: '#F3E8FF', border: '1px solid #DDD6FE', padding: '1px 7px', borderRadius: '999px' }}>
                        ✨ AI Recommended
                      </span>
                    )}
                    {fp.sketch}
                    <div>
                      <div style={{ fontSize: '12.5px', fontWeight: 700, color: isSelected ? '#0066FF' : '#0F172A' }}>
                        {fp.label}
                      </div>
                      <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                        {fp.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap', paddingTop: '8px', borderTop: '1px solid #F1F5F9', fontSize: '12.5px', color: '#334155' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={Boolean(project.requirementsSpec?.uiPreferences?.bulkActions)}
                  onChange={async (e) => {
                    const nextPrefs: RequirementsUiPreferences = {
                      ...(project.requirementsSpec?.uiPreferences || {}),
                      bulkActions: e.target.checked
                    };
                    try {
                      const updated = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                        requirementsSpec: { ...project.requirementsSpec, uiPreferences: nextPrefs }
                      });
                      onProjectUpdated(updated);
                    } catch (err: any) {
                      setError(err?.message || 'Failed to update UI preference');
                    }
                  }}
                />
                Enable Bulk Actions
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={Boolean(project.requirementsSpec?.uiPreferences?.statusBadge)}
                  onChange={async (e) => {
                    const nextPrefs: RequirementsUiPreferences = {
                      ...(project.requirementsSpec?.uiPreferences || {}),
                      statusBadge: e.target.checked
                    };
                    try {
                      const updated = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                        requirementsSpec: { ...project.requirementsSpec, uiPreferences: nextPrefs }
                      });
                      onProjectUpdated(updated);
                    } catch (err: any) {
                      setError(err?.message || 'Failed to update UI preference');
                    }
                  }}
                />
                Semantic Status Badges
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={Boolean(project.requirementsSpec?.uiPreferences?.kpiHeader)}
                  onChange={async (e) => {
                    const nextPrefs: RequirementsUiPreferences = {
                      ...(project.requirementsSpec?.uiPreferences || {}),
                      kpiHeader: e.target.checked
                    };
                    try {
                      const updated = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                        requirementsSpec: { ...project.requirementsSpec, uiPreferences: nextPrefs }
                      });
                      onProjectUpdated(updated);
                    } catch (err: any) {
                      setError(err?.message || 'Failed to update UI preference');
                    }
                  }}
                />
                KPI Summary Header
              </label>
            </div>

            {/* Extended UI Customization Controls */}
            {(() => {
              const prefs: RequirementsUiPreferences = project.requirementsSpec?.uiPreferences || {};
              const rootEntity = project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
              const entityFields = rootEntity?.fields || [];
              const evItems = ((project as any).evidenceRegister?.items || []) as Array<{ extraction?: { findings?: Array<any> } }>;
              const headerColMap = new Map<string, { name: string; label: string }>();
              const itemColMap = new Map<string, { name: string; label: string }>();
              for (const item of evItems) {
                for (const f of item?.extraction?.findings || []) {
                  if (!f || f.reviewStatus === 'REJECTED') continue;
                  const v = f.correctedValue || f.value || {};
                  if (f.type === 'FIELD_DEFINITION' || f.type === 'FIELD' || f.type === 'FORM_FIELD' || f.type === 'INPUT_FIELD') {
                    const lbl = String(v.label || v.name || '').trim();
                    const nm = String(v.name || lbl).replace(/[^A-Za-z0-9_]/g, '') || lbl;
                    if (lbl && !headerColMap.has(nm.toUpperCase())) {
                      headerColMap.set(nm.toUpperCase(), { name: nm, label: lbl });
                    }
                  } else if (f.type === 'TABLE_COLUMNS' && Array.isArray(v.columns)) {
                    const tName = String(v.tableName || v.title || v.screen || '');
                    const isReportOrHeader = /\b(report|alv|list|overview|register|header)\b/i.test(tName);
                    const targetMap = isReportOrHeader ? headerColMap : itemColMap;
                    for (const col of v.columns) {
                      const lbl = String(col || '').trim();
                      const nm = lbl.replace(/[^A-Za-z0-9_]/g, '') || lbl;
                      if (lbl && !targetMap.has(nm.toUpperCase())) {
                        targetMap.set(nm.toUpperCase(), { name: nm, label: lbl });
                      }
                    }
                  }
                }
              }
              const evidenceColMap = new Map<string, { name: string; label: string }>([...headerColMap, ...itemColMap]);
              const mergedFieldMap = new Map<string, { name: string; label?: string; type?: string; semanticRole?: string }>();
              for (const ef of evidenceColMap.values()) {
                mergedFieldMap.set(ef.name.toUpperCase(), ef);
              }
              if (evidenceColMap.size === 0) {
                for (const df of entityFields) {
                  mergedFieldMap.set(df.name.toUpperCase(), df);
                }
              }
              for (const c of Array.isArray(prefs.visibleColumns) ? prefs.visibleColumns : []) {
                if (!mergedFieldMap.has(String(c).toUpperCase())) {
                  mergedFieldMap.set(String(c).toUpperCase(), { name: String(c), label: String(c) });
                }
              }
              const availableFields = Array.from(mergedFieldMap.values());
              const businessDefaultFields = availableFields.filter(
                (f) => f.type !== 'sysuuid_x16' && !/^(ADMIN_|KEY$)/i.test(String(f.semanticRole || '')) && !/^(CreatedAt|CreatedBy|LastChanged)/i.test(f.name)
              );
              const selectedCols = Array.isArray(prefs.visibleColumns) && prefs.visibleColumns.length > 0
                ? prefs.visibleColumns
                : (businessDefaultFields.length > 0 ? businessDefaultFields : availableFields).slice(0, 6).map((f) => f.name);
              const customActions = Array.isArray(prefs.customActions) ? prefs.customActions : [];
              const defaultPageTitle = project.sourceTransactionCode ? `Manage ${project.sourceTransactionCode}` : project.projectName;

              const savePrefs = async (patch: Partial<RequirementsUiPreferences>) => {
                const nextPrefs: RequirementsUiPreferences = { ...prefs, ...patch };
                try {
                  const updated = await defaultFrontendGenerationProjectService.updateProject(project.projectId, {
                    requirementsSpec: { ...project.requirementsSpec, uiPreferences: nextPrefs }
                  });
                  onProjectUpdated(updated);
                } catch (err: any) {
                  setError(err?.message || 'Failed to update UI preferences');
                }
              };

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', paddingTop: '10px', borderTop: '1px solid #E2E8F0' }}>
                  {/* Row 1: App Page Title */}
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                      App Page Title
                    </label>
                    <input
                      type="text"
                      key={prefs.pageTitle || defaultPageTitle}
                      defaultValue={prefs.pageTitle || defaultPageTitle}
                      onBlur={(e) => savePrefs({ pageTitle: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void savePrefs({ pageTitle: (e.target as HTMLInputElement).value });
                        }
                      }}
                      placeholder="e.g. Manage Employees / Gate Pass Cockpit"
                      style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12.5px', boxSizing: 'border-box' }}
                    />
                  </div>

                  {/* Row 2: Visible Columns Picker + Add Custom Column */}
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                      Visible Table / Card Columns ({selectedCols.length} selected)
                    </div>
                    {availableFields.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                        {availableFields.map((f) => {
                          const active = selectedCols.includes(f.name);
                          return (
                            <button
                              key={f.name}
                              type="button"
                              onClick={() => {
                                const nextCols = active
                                  ? selectedCols.filter((c) => c !== f.name)
                                  : [...selectedCols, f.name];
                                if (nextCols.length > 0) void savePrefs({ visibleColumns: nextCols });
                              }}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '999px',
                                border: active ? '1px solid #0066FF' : '1px solid #CBD5E1',
                                backgroundColor: active ? '#EFF6FF' : '#F8FAFC',
                                color: active ? '#0066FF' : '#475569',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                cursor: 'pointer'
                              }}
                            >
                              {active ? '✓ ' : '+ '}{f.label || f.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="text"
                        value={customColumnInput}
                        onChange={(e) => setCustomColumnInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const col = customColumnInput.trim();
                            if (!col) return;
                            const nextCols = selectedCols.includes(col) ? selectedCols : [...selectedCols, col];
                            void savePrefs({ visibleColumns: nextCols });
                            setCustomColumnInput('');
                          }
                        }}
                        placeholder="Add custom column (e.g. Gate Pass No.)"
                        style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px', width: '240px' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const col = customColumnInput.trim();
                          if (!col) return;
                          const nextCols = selectedCols.includes(col) ? selectedCols : [...selectedCols, col];
                          void savePrefs({ visibleColumns: nextCols });
                          setCustomColumnInput('');
                        }}
                        style={{ padding: '5px 12px', borderRadius: '6px', border: 'none', backgroundColor: '#0066FF', color: '#FFFFFF', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                      >
                        + Add Column
                      </button>
                    </div>
                  </div>

                  {/* Row 3: Custom Toolbar / Row Actions */}
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                      Custom UI Action Buttons
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {customActions.map((act, idx) => (
                        <span
                          key={`${act.label}-${idx}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '4px 10px',
                            borderRadius: '999px',
                            backgroundColor: '#ECFDF5',
                            border: '1px solid #A7F3D0',
                            color: '#065F46',
                            fontSize: '12px',
                            fontWeight: 600
                          }}
                        >
                          {act.label}
                          <button
                            type="button"
                            onClick={() => savePrefs({ customActions: customActions.filter((_, i) => i !== idx) })}
                            style={{ border: 'none', background: 'transparent', color: '#065F46', cursor: 'pointer', padding: 0, fontWeight: 700 }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        type="text"
                        value={customActionInput}
                        onChange={(e) => setCustomActionInput(e.target.value)}
                        placeholder="Add button (e.g. Release PO)"
                        style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px', width: '200px' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const label = customActionInput.trim();
                          if (!label) return;
                          savePrefs({ customActions: [...customActions, { label }] });
                          setCustomActionInput('');
                        }}
                        style={{ padding: '5px 12px', borderRadius: '6px', border: 'none', backgroundColor: '#0066FF', color: '#FFFFFF', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                      >
                        + Add Action
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
      </div>
      )}

      {/* Action Dialog (Confirm with comment / Defer with reason / Reject with reason) */}
      {actionDialog.open && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000
          }}
        >
          <div
            style={{
              background: '#fff',
              borderRadius: '8px',
              padding: '24px',
              width: '460px',
              maxWidth: '90%',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            <div style={{ fontWeight: 600, fontSize: '16px', color: '#1e293b' }}>
              {actionDialog.action === 'CONFIRM' && 'Confirm Requirement'}
              {actionDialog.action === 'DEFER' && 'Defer Requirement to Later Phase'}
              {actionDialog.action === 'REJECT' && 'Reject Requirement'}
            </div>

            <div style={{ fontSize: '13px', color: '#64748b' }}>
              {actionDialog.action === 'CONFIRM'
                ? 'Optional architect sign-off comment for this confirmation.'
                : 'A documented architectural reason is mandatory for governance compliance.'}
            </div>

            {error && (
              <div
                style={{
                  padding: '8px 10px',
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: '6px',
                  color: '#b91c1c',
                  fontSize: '12px',
                  lineHeight: 1.4
                }}
              >
                {error}
              </div>
            )}

            <textarea
              rows={3}
              placeholder={actionDialog.action === 'CONFIRM' ? 'Optional comment...' : 'Documented reason (mandatory)...'}
              value={actionDialog.reason}
              onChange={(e) => setActionDialog({ ...actionDialog, reason: e.target.value })}
              style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '13px' }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => {
                  setError(null);
                  setActionDialog({ open: false, action: 'CONFIRM', reqId: '', reason: '' });
                }}
                style={{ padding: '6px 12px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '4px', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                onClick={handleExecuteAction}
                style={{
                  padding: '6px 14px',
                  background: actionDialog.action === 'CONFIRM' ? '#16a34a' : '#0284c7',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '4px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
