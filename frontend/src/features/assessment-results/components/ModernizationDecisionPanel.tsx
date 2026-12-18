import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AssessmentRecord,
  CatalogueReference,
  RecommendationOutcome,
  GenerationHandoffPayload,
  RoleValidationRecord,
  ODataServiceValidationRecord,
  ReleaseCompatibilityRecord,
  SystemAvailabilityAudit,
  ModernizationDecisionRecord
} from '../../../services/contracts/types';
import { assessmentService } from '../../../services/assessmentService';
import {
  BookmarkCheck,
  Sliders,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ShieldAlert,
  ExternalLink,
  Save,
  CheckSquare,
  FileCode2,
  Cpu,
  Copy,
  Check,
  Clock,
  ShieldCheck,
  Server,
  Network,
  KeyRound,
  LayoutGrid
} from 'lucide-react';
import { ArchitectSignOffSection } from './ArchitectSignOffSection';

interface ModernizationDecisionPanelProps {
  assessment: AssessmentRecord;
  candidates: CatalogueReference[];
  selectedCandidate: CatalogueReference | null;
  onSelectCandidate: (candidate: CatalogueReference) => void;
  recommendationOutcome: RecommendationOutcome;
  roleValidation: RoleValidationRecord[];
  odataValidation: ODataServiceValidationRecord[];
  compatibility: ReleaseCompatibilityRecord;
  availability: SystemAvailabilityAudit;
  evidenceCompleteness: number;
  recommendationConfidence: number;
  onUpdateAssessment?: (updated: AssessmentRecord) => void;
}

export const ModernizationDecisionPanel: React.FC<ModernizationDecisionPanelProps> = ({
  assessment,
  candidates,
  selectedCandidate,
  onSelectCandidate,
  recommendationOutcome,
  roleValidation,
  odataValidation,
  compatibility,
  availability,
  evidenceCompleteness,
  recommendationConfidence,
  onUpdateAssessment
}) => {
  const navigate = useNavigate();

  const isNoStandardCandidate = !assessment.matchingFioriApp && (!candidates || candidates.length === 0);
  const isCustomBuildReq =
    (assessment.assessmentResult as string) === 'CUSTOM_RAP_REQUIRED' ||
    (assessment.assessmentResult as string) === 'CUSTOM_BUILD';

  // Normalize outcome to canonical values: Exactly 2 outcomes (ADD_AND_CONFIGURE vs BUILD) plus internal governance states
  const canonicalOutcome: 'ADD_AND_CONFIGURE' | 'BUILD' | 'INSUFFICIENT_EVIDENCE' | 'PENDING_VERIFICATION' | 'REVIEW' =
    recommendationOutcome === 'BUILD' || recommendationOutcome === 'TECHNICAL_ANALYSIS_REQUIRED' || isNoStandardCandidate || isCustomBuildReq
      ? 'BUILD'
      : recommendationOutcome === 'PENDING_VERIFICATION' || recommendationOutcome === 'INVESTIGATE_CATALOGUE_INFO'
      ? 'PENDING_VERIFICATION'
      : recommendationOutcome === 'INSUFFICIENT_EVIDENCE'
      ? 'INSUFFICIENT_EVIDENCE'
      : recommendationOutcome === 'REVIEW'
      ? 'REVIEW'
      : 'ADD_AND_CONFIGURE';

  const isBuildRecommended = canonicalOutcome === 'BUILD';

  // Sub-tabs in Modernization Workspace: Strictly 2 Decisive Strategic Paths
  const [activeTab, setActiveTab] = useState<'ADOPT_CONFIGURE' | 'BUILD_STUDIO'>(
    isBuildRecommended ? 'BUILD_STUDIO' : 'ADOPT_CONFIGURE'
  );

  // Keep activeTab synced when assessment/candidates load or change
  useEffect(() => {
    if (isBuildRecommended || isNoStandardCandidate) {
      setActiveTab('BUILD_STUDIO');
    }
  }, [isBuildRecommended, isNoStandardCandidate]);

  // Dynamic Resolution of Target Artifacts for the Current Transaction
  const tcodeUpper = (assessment.tcode || '').toUpperCase();
  const knownRoleFallback: Record<string, string> = {
    ME21N: 'SAP_BR_PURCHASER',
    VA01: 'SAP_BR_INTERNAL_SALES_REP',
    FB03: 'SAP_BR_GL_ACCOUNTANT',
    FB50: 'SAP_BR_GL_ACCOUNTANT',
    'F-28': 'SAP_BR_AR_ACCOUNTANT',
    'F-53': 'SAP_BR_AP_ACCOUNTANT'
  };
  const knownODataFallback: Record<string, string> = {
    ME21N: 'MM_PURCHASE_ORDER_PROCESS_SRV',
    VA01: 'SD_F1873_SO_MANAGE_SRV',
    FB03: 'FAR_MANAGE_JOURNAL_ENTRIES_SRV',
    FB50: 'FAR_MANAGE_JOURNAL_ENTRIES_SRV',
    'F-28': 'FAP_POST_INCOMING_PAYMENTS_SRV',
    'F-53': 'FAR_OUTGOING_PAYMENT_SRV'
  };
  const knownCatalogFallback: Record<string, string> = {
    ME21N: 'SAP_MM_BC_PO_PROC_PC',
    VA01: 'SAP_SD_BC_SO_PROC_PC',
    FB03: 'SAP_S4FIN_BC_GL_DOC_PC',
    FB50: 'SAP_S4FIN_BC_GL_DOC_PC',
    'F-28': 'SAP_S4FIN_BC_AR_PAYMENTS_PC',
    'F-53': 'SAP_S4FIN_BC_AP_PAYMENTS_PC'
  };

  const cleanRole = (r?: string | null) => (r && !/dummy\s*role/i.test(r) ? r : null);
  const resolvedRole =
    cleanRole(roleValidation?.[0]?.roleName) ||
    cleanRole(selectedCandidate?.businessRoles?.[0]) ||
    cleanRole(assessment.matchingFioriApp?.businessRoles?.[0]) ||
    cleanRole(assessment.applicationRequirements?.relevantBusinessRole) ||
    knownRoleFallback[tcodeUpper] ||
    'To be assigned by Basis / Security team';

  const resolvedRoleStatus =
    roleValidation?.[0]?.roleAvailabilityStatus === 'READY_FOR_USE' || availability?.roleAssignmentStatus === 'ASSIGNED'
      ? 'Assigned'
      : 'Pending Assignment';

  const isWebGuiMatch = /sap gui for html|webgui/i.test(
    selectedCandidate?.uiTechnology || assessment.matchingFioriApp?.uiTechnology || ''
  );

  const resolvedODataService = isWebGuiMatch
    ? 'ITS / SAP GUI for HTML (No OData Service)'
    : odataValidation?.[0]?.serviceName ||
      selectedCandidate?.odataServices?.[0] ||
      assessment.matchingFioriApp?.odataServices?.[0] ||
      (assessment.applicationRequirements?.knownODataService &&
        assessment.applicationRequirements.knownODataService !== 'ODATA_V4_CORE' &&
        assessment.applicationRequirements.knownODataService !== 'Service binding determined by FAL'
        ? assessment.applicationRequirements.knownODataService
        : '') ||
      knownODataFallback[tcodeUpper] ||
      'To be confirmed by Basis team';

  const resolvedODataStatus =
    isWebGuiMatch
      ? 'Not Required (WebGUI)'
      : odataValidation?.[0]?.registrationStatus === 'REGISTERED_ACTIVE' || availability?.serviceRegistrationStatus === 'REGISTERED'
        ? 'Active'
        : 'Pending Activation';

  const resolvedCatalog =
    knownCatalogFallback[tcodeUpper] ||
    (selectedCandidate?.appId ? `Fiori Catalog for ${selectedCandidate.appId}` : 'To be mapped in Fiori Launchpad');

  const resolvedIcfPath =
    odataValidation?.[0]?.icfPath ||
    (resolvedODataService.startsWith('To be') || isWebGuiMatch ? (isWebGuiMatch ? '/sap/bc/gui/sap/its/webgui' : 'To be confirmed in SICF') : `/sap/opu/odata/sap/${resolvedODataService}`);

  const currentSystemId = assessment.systemId || 'S21';
  const currentClient = assessment.client || '200';
  const activeCandidate = selectedCandidate || candidates[0] || assessment.matchingFioriApp;

  // Copy Feedback State
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  // CANDIDATE BINDING State
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>(
    selectedCandidate?.appId || candidates[0]?.appId || assessment.matchingFioriApp?.appId || ''
  );
  const [candidateSaveStatus, setCandidateSaveStatus] = useState<'IDLE' | 'SAVING' | 'SUCCESS' | 'ERROR'>('IDLE');
  const [candidateSaveMsg, setCandidateSaveMsg] = useState<string>('');

  // CONFIGURE / ADOPT State
  const [checklistAck, setChecklistAck] = useState<Record<string, boolean>>({
    pfcgRole: false,
    flpCatalog: false,
    odataMaint: false,
    sicfNode: false
  });
  const [readinessSaveStatus, setReadinessSaveStatus] = useState<'IDLE' | 'SAVING' | 'SUCCESS' | 'ERROR'>('IDLE');
  const [readinessSaveMsg, setReadinessSaveMsg] = useState<string>('');

  // Count acknowledged steps
  const acknowledgedCount = Object.values(checklistAck).filter(Boolean).length;
  const acknowledgedPercent = Math.round((acknowledgedCount / 4) * 100);

  // BUILD State
  const [architectApproved, setArchitectApproved] = useState<boolean>(canonicalOutcome === 'BUILD' || !assessment.matchingFioriApp);
  const [architectName, setArchitectName] = useState<string>('Lead SAP Enterprise Architect');
  const [architectJustification, setArchitectJustification] = useState<string>(
    canonicalOutcome === 'BUILD'
      ? `Proprietary transaction ${assessment.tcode} with 0 standard Fiori successor coverage. Custom RAP List Report required.`
      : ''
  );
  const [buildSaveStatus, setBuildSaveStatus] = useState<'IDLE' | 'SAVING' | 'SUCCESS' | 'ERROR'>('IDLE');
  const [buildError, setBuildError] = useState<string | null>(null);

  // Modernization Decisions Audit History
  const [recordedDecisions, setRecordedDecisions] = useState<ModernizationDecisionRecord[]>([]);

  const loadDecisionHistory = async () => {
    if (assessment.id) {
      try {
        const decisions = await assessmentService.getModernizationDecisions(assessment.id);
        if (Array.isArray(decisions)) {
          setRecordedDecisions(decisions);
          // Pre-hydrate Adoption Readiness checklist from latest saved record
          const latestReadiness = [...decisions]
            .reverse()
            .find((d) => d.actionType === 'CONFIGURE_ADOPT_READINESS' && (d as any).details?.checklist);
          if (latestReadiness) {
            const c = (latestReadiness as any).details.checklist;
            setChecklistAck({
              pfcgRole: c.pfcgRole === 'VERIFIED',
              flpCatalog: c.flpCatalog === 'VERIFIED',
              odataMaint: c.odataMaint === 'VERIFIED',
              sicfNode: c.sicfNode === 'VERIFIED'
            });
          }
        }
      } catch (e) {
        console.warn('Could not load modernization decisions history:', e);
      }
    }
  };

  useEffect(() => {
    loadDecisionHistory();
  }, [assessment.id]);

  // Handler 1: ADD FOUND CANDIDATE
  const handleSaveFoundCandidate = async () => {
    const candidateObj = candidates.find(c => c.appId === selectedCandidateId) || selectedCandidate || candidates[0];
    if (!candidateObj) return;

    onSelectCandidate(candidateObj);
    setCandidateSaveStatus('SAVING');
    setCandidateSaveMsg('');

    try {
      const result = await assessmentService.recordModernizationAction(assessment.id, {
        actionType: 'ADD_FOUND',
        details: {
          appId: candidateObj.appId,
          appName: candidateObj.appName,
          appType: candidateObj.uiTechnology,
          uiTechnology: candidateObj.uiTechnology,
          supportedRelease: candidateObj.supportedProductRelease,
          provenance: 'Official SAP Fiori Apps Reference Library',
          officialSourceUrl: candidateObj.officialSourceUrl,
          businessRoles: candidateObj.businessRoles,
          odataServices: candidateObj.odataServices
        },
        author: 'Lead SAP Consultant',
        comment: `Selected standard SAP Fiori application ${candidateObj.appId} ("${candidateObj.appName}").`
      });

      if (result && result.assessment && onUpdateAssessment) {
        onUpdateAssessment(result.assessment);
      }
      setCandidateSaveStatus('SUCCESS');
      setCandidateSaveMsg(`Standard SAP Fiori application ${candidateObj.appId} selected.`);
      await loadDecisionHistory();
    } catch (err: any) {
      setCandidateSaveStatus('ERROR');
      setCandidateSaveMsg(err.message || 'Failed to save found candidate.');
    }
  };

  // Handler 2: RECORD ADOPTION READINESS
  const handleRecordAdoptionReadiness = async () => {
    setReadinessSaveStatus('SAVING');
    setReadinessSaveMsg('');

    try {
      const result = await assessmentService.recordModernizationAction(assessment.id, {
        actionType: 'CONFIGURE_ADOPT_READINESS',
        details: {
          checklist: {
            pfcgRole: checklistAck.pfcgRole ? 'VERIFIED' : 'PENDING',
            flpCatalog: checklistAck.flpCatalog ? 'VERIFIED' : 'PENDING',
            odataMaint: checklistAck.odataMaint ? 'VERIFIED' : 'PENDING',
            sicfNode: checklistAck.sicfNode ? 'VERIFIED' : 'PENDING'
          },
          tcode: assessment.tcode,
          appId: activeCandidate?.appId || 'F0842A',
          systemId: currentSystemId,
          client: currentClient,
          role: resolvedRole,
          odataService: resolvedODataService,
          acknowledgedCount,
          totalSteps: 4
        },
        author: 'SAP Consultant',
        comment: `Confirmed adoption readiness (${acknowledgedCount}/4 steps completed).`
      });

      if (result && result.assessment && onUpdateAssessment) {
        onUpdateAssessment(result.assessment);
      }
      setReadinessSaveStatus('SUCCESS');
      setReadinessSaveMsg('Adoption readiness confirmed.');
      await loadDecisionHistory();
    } catch (err: any) {
      setReadinessSaveStatus('ERROR');
      setReadinessSaveMsg(err.message || 'Failed to record adoption readiness.');
    }
  };

  // Handler 3: TRANSFER TO GENERATION STUDIO
  const handleTransferToGenerationStudio = async () => {
    setBuildError(null);
    setBuildSaveStatus('SAVING');

    if (evidenceCompleteness < 30 && !architectApproved) {
      setBuildError(`Evidence completeness is ${evidenceCompleteness}% (missing S21 DDIC program/package or business scope). Confirm Lead Architect sign-off or complete discovery first.`);
      setBuildSaveStatus('ERROR');
      return;
    }

    const hasNativeStandardMatch = Boolean(
      (assessment.matchingFioriApp?.appId && !/webgui|sap gui for html/i.test(assessment.matchingFioriApp?.uiTechnology || '')) ||
      candidates.some((c: any) => !/webgui|sap gui for html/i.test(c?.uiTechnology || ''))
    );
    if (hasNativeStandardMatch && !architectApproved) {
      setBuildError('Clean Core Guardrail: A native Standard SAP Fiori candidate exists. Initiating custom Generation Studio build requires documented justification and Lead Enterprise Architect sign-off.');
      setBuildSaveStatus('ERROR');
      return;
    }

    if (!architectApproved) {
      setBuildError('Lead Architect approval confirmation is required to commission custom generation in Generation Studio.');
      setBuildSaveStatus('ERROR');
      return;
    }

    const handoffPayload: Partial<GenerationHandoffPayload> = {
      sourceAssessmentId: assessment.id,
      tcode: assessment.tcode,
      transactionDescription: assessment.description || `Transaction ${assessment.tcode}`,
      targetRelease: assessment.release || assessment.targetRelease || 'SAP S/4HANA 2023 Private Edition',
      systemId: currentSystemId,
      client: currentClient,
      programName: assessment.programName || '',
      packageName: assessment.packageName || '',
      classification: assessment.classification || 'STANDARD',
      recommendationOutcome,
      architectApproved: true,
      architectName,
      architectSignOffTimestamp: new Date().toISOString(),
      verifiedMetadata: {
        programName: assessment.programName || '',
        screenNumber: assessment.screenNumber || '',
        packageName: assessment.packageName || '',
        softwareComponent: assessment.softwareComponent || 'S4CORE'
      },
      businessRequirements: {
        process: assessment.businessArea || 'Core Enterprise Process',
        scenario: assessment.subArea || 'Standard Transaction Modernization',
        criticality: 'HIGH',
        requiredCapabilities: assessment.verifiedCapabilities || [
          'List Report Display',
          'Object Page Navigation',
          'Direct Processing'
        ]
      },
      fitGapSummary: {
        identifiedGaps: assessment.identifiedGaps?.map((g: any) => g.gapTitle || g.description) || [
          'Custom enterprise logic requires RAP managed framework.'
        ],
        missingCapabilities: assessment.missingCapabilities || [],
        justification: architectJustification || 'Architect-approved custom RAP development under Clean Core Tier 2.'
      },
      architectureBaseline: {
        backendModel: 'RAP_MANAGED',
        cdsViewType: 'VIEW_ENTITY',
        odataVersion: 'ODATA_V4',
        uiPattern: 'FIORI_ELEMENTS_LIST_REPORT_OBJECT_PAGE',
        cleanCoreTier: 'TIER_2_CLOUD_DEVELOPER'
      },
      standardTransactionAnalysis:
        (assessment as any).standardTransactionAnalysis ||
        (assessment as any).discoveryMetadata?.standardTransactionAnalysis ||
        undefined
    };

    try {
      const createdHandoff = await assessmentService.createGenerationHandoff(handoffPayload);
      const handoffId = createdHandoff?.handoffId || `HND-${Date.now()}`;

      try {
        sessionStorage.setItem('Fiorify_current_handoff_id', handoffId);
      } catch {
        // non-fatal
      }

      setBuildSaveStatus('SUCCESS');
      navigate(`/generation-studio?handoffId=${handoffId}`);
    } catch (err: any) {
      setBuildSaveStatus('ERROR');
      setBuildError(err.message || 'Failed to persist generation project handoff.');
    }
  };

  const hasStandardMatch = Boolean(assessment.matchingFioriApp?.appId || candidates.length > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', color: '#1D2D3E' }}>
      {/* 1. Header Banner & Recommendation Ribbon */}
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1px solid #DDE2E5',
          borderRadius: '8px',
          padding: '20px 24px',
          boxShadow: '0 1px 3px rgba(29, 45, 62, 0.05)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          position: 'relative',
          overflow: 'hidden'
        }}
      >
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '3px', background: 'linear-gradient(90deg, #0070F2 0%, #107E3E 50%, #E9730C 100%)' }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 8px', backgroundColor: '#EAF3FE', color: '#0070F2', border: '1px solid #C2DCFF', borderRadius: '4px', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>
              Stage 3 of 3 • Modernization Decision
            </div>
            <h2 style={{ fontSize: '18px', fontWeight: 700, color: '#0F233A', margin: '0 0 4px 0' }}>
              Modernization Decision & Enablement Workbench
            </h2>
            <p style={{ fontSize: '13px', color: '#556B82', margin: 0, lineHeight: 1.4 }}>
              Select and execute modernization actions governed by verified assessment evidence and Clean Core rules.
            </p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, textTransform: 'uppercase', color: '#64748B', letterSpacing: '0.5px' }}>
              Current Recommendation
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 14px',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 700,
                boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                backgroundColor:
                  canonicalOutcome === 'ADD_AND_CONFIGURE' ? '#EDF9F0' :
                  canonicalOutcome === 'BUILD' ? '#F7EDFD' :
                  canonicalOutcome === 'REVIEW' ? '#FFFBEB' : '#F1F5F9',
                color:
                  canonicalOutcome === 'ADD_AND_CONFIGURE' ? '#107E3E' :
                  canonicalOutcome === 'BUILD' ? '#8C19C5' :
                  canonicalOutcome === 'REVIEW' ? '#B45309' : '#475569',
                border: `1px solid ${
                  canonicalOutcome === 'ADD_AND_CONFIGURE' ? '#BCE6C6' :
                  canonicalOutcome === 'BUILD' ? '#E3BFFF' :
                  canonicalOutcome === 'REVIEW' ? '#FDE68A' : '#CBD5E1'
                }`
              }}
            >
              {canonicalOutcome === 'ADD_AND_CONFIGURE' ? 'ADD & CONFIGURE' :
               canonicalOutcome === 'BUILD' ? 'CUSTOM FIORI BUILD' :
               canonicalOutcome.replace(/_/g, ' ')}
            </span>
          </div>
        </div>

        {/* Metadata Ribbon */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', paddingTop: '14px', borderTop: '1px solid #EDF0F2' }}>
          <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '6px', padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '10.5px', fontWeight: 600, textTransform: 'uppercase', color: '#64748B' }}>Transaction</span>
            <span style={{ fontSize: '12.5px', fontWeight: 700, fontFamily: 'monospace', color: '#0070F2' }}>{assessment.tcode}</span>
          </div>
          <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '6px', padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '10.5px', fontWeight: 600, textTransform: 'uppercase', color: '#64748B' }}>Business Area</span>
            <span style={{ fontSize: '12.5px', fontWeight: 600, color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {assessment.businessArea || 'Core Operations'}
            </span>
          </div>
          <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '6px', padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '10.5px', fontWeight: 600, textTransform: 'uppercase', color: '#64748B' }}>Status</span>
            <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#0070F2' }}>
              {(assessment.lifecycleStatus || assessment.status) === 'APPROVED'
                ? 'Approved'
                : (assessment.lifecycleStatus || assessment.status) === 'COMPLETED'
                  ? 'Completed'
                  : 'Ready for Decision'}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Sub-Tabs Selector (Workbench Navigation - 2 Canonical Strategic Paths) */}
      <div style={{ display: 'grid', gridTemplateColumns: isNoStandardCandidate ? '1fr' : 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
        {/* Path 1: Adopt & Configure Standard Fiori App */}
        {!isNoStandardCandidate && (
        <button
          type="button"
          disabled={isNoStandardCandidate}
          onClick={() => !isNoStandardCandidate && setActiveTab('ADOPT_CONFIGURE')}
          title={isNoStandardCandidate ? 'Unavailable: Zero standard Fiori apps found for this transaction' : undefined}
          style={{
            backgroundColor: isNoStandardCandidate ? '#F8FAFC' : activeTab === 'ADOPT_CONFIGURE' ? '#F4F8FE' : '#FFFFFF',
            border: activeTab === 'ADOPT_CONFIGURE' && !isNoStandardCandidate ? '1.5px solid #0070F2' : '1px solid #DDE2E5',
            borderRadius: '8px',
            padding: '16px 20px',
            cursor: isNoStandardCandidate ? 'not-allowed' : 'pointer',
            opacity: isNoStandardCandidate ? 0.65 : 1,
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            textAlign: 'left',
            position: 'relative',
            boxShadow: activeTab === 'ADOPT_CONFIGURE' ? '0 0 0 1px #0070F2, 0 3px 8px rgba(0, 112, 242, 0.12)' : '0 1px 2px rgba(29, 45, 62, 0.03)',
            transition: 'all 0.2s ease'
          }}
        >
          {!isBuildRecommended && (
            <span style={{ position: 'absolute', top: '-8px', right: '14px', background: '#107E3E', color: '#FFFFFF', fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '10px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              Recommended Path
            </span>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: activeTab === 'ADOPT_CONFIGURE' ? '#0070F2' : '#F1F5F9', color: activeTab === 'ADOPT_CONFIGURE' ? '#FFFFFF' : '#475569' }}>
              <BookmarkCheck size={20} />
            </div>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: activeTab === 'ADOPT_CONFIGURE' ? '#0070F2' : '#94A3B8' }}>PATH 01</span>
          </div>
          <div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: activeTab === 'ADOPT_CONFIGURE' ? '#0050B3' : '#1E293B' }}>
              Adopt & Configure Standard Fiori App
            </div>
            <div style={{ fontSize: '12px', color: '#64748B', marginTop: '3px', lineHeight: 1.4 }}>
              Select verified SAP Fiori candidate &amp; complete adoption readiness checklist
            </div>
          </div>
        </button>
        )}

        {/* Path 2: Custom Clean Core RAP Build (Studio) */}
        <button
          type="button"
          onClick={() => setActiveTab('BUILD_STUDIO')}
          style={{
            backgroundColor: activeTab === 'BUILD_STUDIO' ? '#F4F8FE' : '#FFFFFF',
            border: activeTab === 'BUILD_STUDIO' ? '1.5px solid #8C19C5' : '1px solid #DDE2E5',
            borderRadius: '8px',
            padding: '16px 20px',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            textAlign: 'left',
            position: 'relative',
            boxShadow: activeTab === 'BUILD_STUDIO' ? '0 0 0 1px #8C19C5, 0 3px 8px rgba(140, 25, 197, 0.12)' : '0 1px 2px rgba(29, 45, 62, 0.03)',
            transition: 'all 0.2s ease'
          }}
        >
          {isBuildRecommended && (
            <span style={{ position: 'absolute', top: '-8px', right: '14px', background: '#8C19C5', color: '#FFFFFF', fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '10px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              Recommended Path
            </span>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: activeTab === 'BUILD_STUDIO' ? '#8C19C5' : '#F1F5F9', color: activeTab === 'BUILD_STUDIO' ? '#FFFFFF' : '#475569' }}>
              <Sparkles size={20} />
            </div>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: activeTab === 'BUILD_STUDIO' ? '#8C19C5' : '#94A3B8' }}>PATH 02</span>
          </div>
          <div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: activeTab === 'BUILD_STUDIO' ? '#6B0E99' : '#1E293B' }}>
              Custom Fiori App Build (Studio)
            </div>
            <div style={{ fontSize: '12px', color: '#64748B', marginTop: '3px', lineHeight: 1.4 }}>
              Commission a custom upgrade-safe SAP Fiori application for genuine gaps
            </div>
          </div>
        </button>
      </div>

      {/* 3. Path 01: Adopt & Configure Standard Fiori App */}
      {activeTab === 'ADOPT_CONFIGURE' && (
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #DDE2E5', borderRadius: '8px', padding: '22px 24px', boxShadow: '0 1px 3px rgba(29, 45, 62, 0.05)', display: 'flex', flexDirection: 'column', gap: '22px' }}>
          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingBottom: '14px', borderBottom: '1px solid #EDF0F2', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0F233A', margin: '0 0 4px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <BookmarkCheck size={20} color="#0070F2" />
                Standard SAP Fiori Adoption
              </h3>
              <p style={{ fontSize: '13px', color: '#556B82', margin: 0 }}>
                Select the target SAP Fiori application and confirm adoption readiness.
              </p>
            </div>
            {!isBuildRecommended && (
              <span style={{ padding: '4px 10px', borderRadius: '4px', backgroundColor: '#EDF9F0', color: '#107E3E', border: '1px solid #BCE6C6', fontSize: '12px', fontWeight: 700 }}>
                Recommended Path
              </span>
            )}
          </div>

          {/* Section A: Candidate Selection */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <h4 style={{ fontSize: '14px', fontWeight: 700, color: '#1E293B', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <BookmarkCheck size={18} color="#0070F2" />
              1. Select Target SAP Fiori Application
            </h4>

            {candidateSaveMsg && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 16px', borderRadius: '6px', backgroundColor: candidateSaveStatus === 'SUCCESS' ? '#EDF9F0' : '#FEF0F0', border: `1px solid ${candidateSaveStatus === 'SUCCESS' ? '#BCE6C6' : '#FECACA'}`, color: candidateSaveStatus === 'SUCCESS' ? '#107E3E' : '#B91C1C', fontSize: '13px' }}>
                {candidateSaveStatus === 'SUCCESS' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                <span>{candidateSaveMsg}</span>
              </div>
            )}

            {candidates.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '14px' }}>
                {(candidates.some(c => !/sap gui for html|webgui/i.test(c.uiTechnology || ''))
                  ? candidates.filter(c => !(c.appId === assessment.tcode && /sap gui for html|webgui/i.test(c.uiTechnology || '')))
                  : candidates
                ).map(candidate => {
                  const isSelected = selectedCandidateId === candidate.appId;
                  const cleanDesc = ((candidate.description || '')
                    .replace(/<[^>]+>/g, ' ')
                    .replace(/others\s*:\s*dummy role/gi, '')
                    .replace(/\s+/g, ' ')
                    .trim()) || 'Standard SAP Fiori application';
                  return (
                    <div
                      key={candidate.appId}
                      onClick={() => setSelectedCandidateId(candidate.appId)}
                      style={{
                        backgroundColor: isSelected ? '#F8FBFF' : '#FFFFFF',
                        border: isSelected ? '1.5px solid #0070F2' : '1px solid #E2E8F0',
                        borderRadius: '8px',
                        padding: '16px 18px',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        boxShadow: isSelected ? '0 0 0 1px #0070F2, 0 3px 8px rgba(0, 112, 242, 0.12)' : 'none',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontFamily: 'monospace', fontSize: '13px', fontWeight: 700, padding: '2px 8px', backgroundColor: '#EAF3FE', color: '#0070F2', borderRadius: '4px', border: '1px solid #C2DCFF' }}>
                          {candidate.appId}
                        </span>
                        {isSelected && (
                          <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', backgroundColor: '#DCFCE7', color: '#166534', borderRadius: '4px' }}>
                            Selected
                          </span>
                        )}
                      </div>
                      <h4 style={{ fontSize: '14.5px', fontWeight: 700, color: '#0F172A', margin: 0 }}>
                        {candidate.appName}
                      </h4>
                      <p style={{ fontSize: '12px', color: '#64748B', lineHeight: 1.4, margin: 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {cleanDesc}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ padding: '28px 24px', textAlign: 'center', backgroundColor: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
                <BookmarkCheck size={28} color="#64748B" />
                <div>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: '#0F172A', marginBottom: '4px' }}>
                    No Official Standard Fiori Candidate for {assessment.tcode}
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#64748B', maxWidth: '540px', lineHeight: 1.5 }}>
                    The SAP Fiori Apps Reference Library contains no standard replacement application for transaction <strong>{assessment.tcode}</strong>.
                    Under Clean Core governance, this requirement should be commissioned as a custom RAP application in <strong>Generation Studio</strong>.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('BUILD_STUDIO')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    backgroundColor: '#8C19C5',
                    color: '#FFFFFF',
                    padding: '9px 18px',
                    borderRadius: '6px',
                    border: 'none',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    boxShadow: '0 2px 5px rgba(140, 25, 197, 0.25)'
                  }}
                >
                  <Sparkles size={16} /> Switch to Path 02: Generation Studio BUILD
                </button>
              </div>
            )}

            {candidates.length > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '10px', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ fontSize: '12px', color: '#64748B' }}>
                Selected Candidate App: <strong style={{ color: '#0F172A' }}>{selectedCandidateId || 'None'}</strong>
              </div>
              <button
                type="button"
                onClick={handleSaveFoundCandidate}
                disabled={candidateSaveStatus === 'SAVING'}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  height: '36px',
                  padding: '0 18px',
                  fontSize: '13px',
                  fontWeight: 600,
                  borderRadius: '6px',
                  border: 'none',
                  cursor: candidateSaveStatus === 'SAVING' ? 'not-allowed' : 'pointer',
                  backgroundColor: '#0070F2',
                  color: '#FFFFFF',
                  boxShadow: '0 1px 2px rgba(0, 112, 242, 0.2)'
                }}
              >
                <Save size={15} />
                {candidateSaveStatus === 'SAVING' ? 'Confirming...' : 'Confirm Selected App'}
              </button>
            </div>
            )}
          </div>

          {/* Section B: Adoption & Readiness Checklist */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', paddingTop: '16px', borderTop: '1px solid #EDF0F2' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <h4 style={{ fontSize: '14px', fontWeight: 700, color: '#1E293B', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sliders size={18} color="#0070F2" />
                2. Adoption &amp; Readiness Checklist
              </h4>
            </div>

            {readinessSaveMsg && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 16px', borderRadius: '6px', backgroundColor: readinessSaveStatus === 'SUCCESS' ? '#EDF9F0' : '#FEF0F0', border: `1px solid ${readinessSaveStatus === 'SUCCESS' ? '#BCE6C6' : '#FECACA'}`, color: readinessSaveStatus === 'SUCCESS' ? '#107E3E' : '#B91C1C', fontSize: '13px' }}>
                {readinessSaveStatus === 'SUCCESS' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                <span>{readinessSaveMsg}</span>
              </div>
            )}

            {/* Compact Business Readiness Checklist */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
              {[
                { key: 'pfcgRole', title: 'Business Role Access', desc: 'Confirm target business users have the required role access.' },
                { key: 'flpCatalog', title: 'Fiori Launchpad Tile', desc: 'Confirm the app tile is available on the user launchpad.' },
                { key: 'odataMaint', title: 'Application Data Access', desc: 'Confirm the app data service is active for end users.' },
                { key: 'sicfNode', title: 'User Acceptance Sign-Off', desc: 'Confirm end-to-end testing is complete without access issues.' }
              ].map((step) => {
                const checked = Boolean(checklistAck[step.key]);
                return (
                  <label
                    key={step.key}
                    style={{
                      backgroundColor: checked ? '#FBFDFC' : '#FFFFFF',
                      border: `1px solid ${checked ? '#BCE6C6' : '#E2E8F0'}`,
                      borderRadius: '8px',
                      padding: '12px 14px',
                      display: 'flex',
                      gap: '10px',
                      alignItems: 'flex-start',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => setChecklistAck({ ...checklistAck, [step.key]: e.target.checked })}
                      style={{ width: '16px', height: '16px', marginTop: '2px', cursor: 'pointer', accentColor: '#0070F2', flexShrink: 0 }}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>{step.title}</span>
                      <span style={{ fontSize: '12px', color: '#64748B', lineHeight: 1.4 }}>{step.desc}</span>
                    </div>
                  </label>
                );
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '12px', borderTop: '1px solid #EDF0F2', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ fontSize: '12px', color: '#64748B' }}>
                Steps Completed: <strong style={{ color: '#0070F2' }}>{acknowledgedCount}/4</strong>
              </div>
              <button
                type="button"
                onClick={handleRecordAdoptionReadiness}
                disabled={readinessSaveStatus === 'SAVING' || acknowledgedCount < 4}
                title={acknowledgedCount < 4 ? 'Acknowledge all 4 prerequisites before recording readiness' : undefined}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  height: '38px',
                  padding: '0 20px',
                  fontSize: '13.5px',
                  fontWeight: 600,
                  borderRadius: '6px',
                  border: 'none',
                  cursor: (readinessSaveStatus === 'SAVING' || acknowledgedCount < 4) ? 'not-allowed' : 'pointer',
                  backgroundColor: (readinessSaveStatus === 'SAVING' || acknowledgedCount < 4) ? '#94A3B8' : '#0070F2',
                  color: '#FFFFFF',
                  boxShadow: '0 1px 2px rgba(0, 112, 242, 0.2)'
                }}
              >
                <CheckSquare size={16} />
                {readinessSaveStatus === 'SAVING' ? 'Confirming Readiness...' : 'Confirm Adoption Readiness'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Path 02: Custom Clean Core RAP Build (Generation Studio) */}
      {activeTab === 'BUILD_STUDIO' && (
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #DDE2E5', borderRadius: '8px', padding: '22px 24px', boxShadow: '0 1px 3px rgba(29, 45, 62, 0.05)', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingBottom: '14px', borderBottom: '1px solid #EDF0F2', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0F233A', margin: '0 0 4px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sparkles size={20} color="#8C19C5" />
                Handoff to Generation Studio (Custom Fiori App)
              </h3>
              <p style={{ fontSize: '13px', color: '#556B82', margin: 0 }}>
                Commission custom SAP Fiori application generation. Requires verified preconditions and architect sign-off.
              </p>
            </div>
            <span style={{ padding: '4px 10px', borderRadius: '4px', backgroundColor: isBuildRecommended ? '#F7EDFD' : '#FEF4E8', color: isBuildRecommended ? '#8C19C5' : '#C25E00', border: `1px solid ${isBuildRecommended ? '#E3BFFF' : '#FFDCB0'}`, fontSize: '12px', fontWeight: 700 }}>
              {isBuildRecommended ? 'BUILD Justified' : 'Clean Core Gate Active'}
            </span>
          </div>

          {/* Clean Core Guardrail Notice / Custom Build Justification */}
          {!hasStandardMatch ? (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '14px 16px', borderRadius: '6px', backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0', color: '#166534', fontSize: '12.5px', lineHeight: 1.45 }}>
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: '2px', color: '#16A34A' }} />
              <div>
                <strong>Custom Build Formally Justified:</strong> No standard SAP Fiori successor exists for <strong>{assessment.tcode}</strong>.
                Commissioning a custom, upgrade-safe SAP Fiori application is the recommended modernization path.
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '14px 16px', borderRadius: '6px', backgroundColor: '#FEF9F1', border: '1px solid #FFDCB0', color: '#8A4300', fontSize: '12.5px', lineHeight: 1.45 }}>
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: '2px', color: '#C25E00' }} />
              <div>
                <strong>Clean Core Standard-First Policy Active:</strong> Official standard SAP Fiori candidates exist for transaction <strong>{assessment.tcode}</strong>.
                Fiorify Clean Core governance strictly mandates adopting standard applications before custom code is justified.
                Building a custom application is restricted and requires an explicit Lead Enterprise Architect override with signed justification.
              </div>
            </div>
          )}

          {buildError && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 16px', borderRadius: '6px', backgroundColor: '#FEF0F0', border: '1px solid #FECACA', color: '#B91C1C', fontSize: '13px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <AlertTriangle size={18} />
                <span>{buildError}</span>
              </div>
              <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={handleTransferToGenerationStudio}
                  style={{
                    backgroundColor: '#B91C1C',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '4px',
                    padding: '5px 12px',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Retry BUILD Commissioning
                </button>
              </div>
            </div>
          )}

          {/* Architect Sign-Off Inputs (only shown when standard candidates exist) */}
          {hasStandardMatch ? (
            <ArchitectSignOffSection
              architectName={architectName}
              setArchitectName={setArchitectName}
              architectJustification={architectJustification}
              setArchitectJustification={setArchitectJustification}
              architectApproved={architectApproved}
              setArchitectApproved={setArchitectApproved}
              evidenceCompleteness={evidenceCompleteness}
              buildSaveStatus={buildSaveStatus}
              onTransferToGenerationStudio={handleTransferToGenerationStudio}
            />
          ) : (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '8px' }}>
              <button
                type="button"
                disabled={evidenceCompleteness < 50 || buildSaveStatus === 'SAVING'}
                onClick={handleTransferToGenerationStudio}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '10px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: evidenceCompleteness < 50 ? '#CBD5E1' : 'linear-gradient(180deg, #1A75FF 0%, #005CE6 100%)',
                  color: '#FFFFFF',
                  fontSize: '13.5px',
                  fontWeight: 600,
                  cursor: evidenceCompleteness < 50 ? 'not-allowed' : 'pointer'
                }}
              >
                {buildSaveStatus === 'SAVING' ? 'Opening Generation Studio...' : 'Proceed to Generation Studio →'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* 7. Action Summary & Audit History (shown only when decisions are recorded) */}
      {recordedDecisions.length > 0 && (
      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #DDE2E5', borderRadius: '8px', padding: '18px 22px', boxShadow: '0 1px 3px rgba(29, 45, 62, 0.05)', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #EDF0F2', paddingBottom: '10px' }}>
          <h3 style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F233A', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Clock size={16} color="#0070F2" />
            Modernization Action Summary
          </h3>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid #E2E8F0', borderRadius: '6px', overflow: 'hidden', maxHeight: '220px', overflowY: 'auto' }}>
          {recordedDecisions.map((dec, idx) => (
            <div key={dec.actionId || idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', backgroundColor: '#FFFFFF', borderBottom: idx < recordedDecisions.length - 1 ? '1px solid #EDF0F2' : 'none', fontSize: '12px', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '2px 6px', borderRadius: '4px', backgroundColor: '#EAF3FE', color: '#0070F2', whiteSpace: 'nowrap' }}>
                  {dec.actionType === 'ADD_FOUND' ? 'App Selected' : dec.actionType === 'CONFIGURE_ADOPT_READINESS' ? 'Readiness Confirmed' : dec.actionType.replace(/_/g, ' ')}
                </span>
                <span style={{ color: '#334155', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {(dec.comment || '')
                    .replace(/^Modernization Decision Stage \d+:\s*/i, '')
                    .replace(/\s+for\s+[A-Z0-9-]+\s+client\s+\d+\.?$/i, '.')}
                </span>
              </div>
              <span style={{ color: '#94A3B8', fontSize: '11px', whiteSpace: 'nowrap' }}>
                {dec.author} • {new Date(dec.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          ))}
        </div>
      </div>
      )}
    </div>
  );
};
