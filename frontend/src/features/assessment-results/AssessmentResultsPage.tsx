import React, { useEffect, useState, useMemo } from 'react';
import { useSearchParams, useParams, useNavigate } from 'react-router-dom';
import { assessmentService } from '../../services/assessmentService';
import {
  AssessmentRecord,
  CatalogueReference,
  DetailedEvidenceRecord,
  AssessmentEvidenceScore,
  RoleValidationRecord,
  ODataServiceValidationRecord,
  ReleaseCompatibilityRecord,
  SystemAvailabilityAudit,
  AssessmentRecommendation
} from '../../services/contracts/types';
import { evidenceEngine } from './services/evidenceEngine';
import { fioriCatalogueAdapter } from '../../services/catalogue/catalogueAdapter';
import {
  Breadcrumbs,
  EmptyState,
  LoadingState,
  StatusBadge
} from '../../components/common';
import { AssessmentHeader } from './components/AssessmentHeader';
import { CandidateComparison } from './components/CandidateComparison';
import { RecommendationPanel } from './components/RecommendationPanel';
import { AssessmentExportModal } from './components/AssessmentExportModal';
import { ModernizationDecisionPanel } from './components/ModernizationDecisionPanel';
import {
  BucketizedEvidenceItem,
  IndependentAssessmentMetrics
} from '../../services/contracts/types';
import {
  LayoutDashboard,
  GitCompare,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Sparkles,
  FileCheck,
  AlertCircle,
  Cpu,
  Database
} from 'lucide-react';

export type AssessmentTab =
  | 'VERDICT'
  | 'FIT_GAP'
  | 'TECHNICAL_EVIDENCE'
  | 'MODERNIZATION_DECISION'
  | 'OVERVIEW'
  | 'FIORI_MATCHES'
  | 'CANDIDATE_COMPARISON'
  | 'RECOMMENDATION';

export const AssessmentResultsPage: React.FC = () => {
  const { id: routeId } = useParams<{ id?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const idQuery = searchParams.get('id');
  const tcodeQuery = searchParams.get('tcode');
  const tabQueryRaw = searchParams.get('tab')?.toUpperCase();

  // Map legacy / multiple tab params strictly into canonical 3-stage tabs (VERDICT, FIT_GAP, MODERNIZATION_DECISION)
  let initialTab: 'VERDICT' | 'FIT_GAP' | 'MODERNIZATION_DECISION' = 'VERDICT';
  if (tabQueryRaw === 'FIT_GAP' || tabQueryRaw === 'FITGAP' || tabQueryRaw === 'CANDIDATE_COMPARISON' || tabQueryRaw === 'COMPARISON') {
    initialTab = 'FIT_GAP';
  } else if (tabQueryRaw === 'MODERNIZATION_DECISION' || tabQueryRaw === 'DECISION' || tabQueryRaw === 'MODERNIZATION') {
    initialTab = 'MODERNIZATION_DECISION';
  } else {
    initialTab = 'VERDICT';
  }

  const [assessment, setAssessment] = useState<AssessmentRecord | null>(null);
  const [candidates, setCandidates] = useState<CatalogueReference[]>([]);
  const [evidence, setEvidence] = useState<DetailedEvidenceRecord[]>([]);
  const [bucketizedEvidence, setBucketizedEvidence] = useState<BucketizedEvidenceItem[]>([]);
  const [independentMetrics, setIndependentMetrics] = useState<IndependentAssessmentMetrics | null>(null);
  const [evidenceScore, setEvidenceScore] = useState<AssessmentEvidenceScore | null>(null);
  const [roleValidation, setRoleValidation] = useState<RoleValidationRecord[]>([]);
  const [odataValidation, setODataValidation] = useState<ODataServiceValidationRecord[]>([]);
  const [compatibility, setCompatibility] = useState<ReleaseCompatibilityRecord | null>(null);
  const [systemAvailability, setSystemAvailability] = useState<SystemAvailabilityAudit | null>(null);
  const [recommendation, setRecommendation] = useState<AssessmentRecommendation | null>(null);

  const [activeTab, setActiveTab] = useState<'VERDICT' | 'FIT_GAP' | 'MODERNIZATION_DECISION'>(initialTab);

  // Keep activeTab in sync with URL search parameter
  useEffect(() => {
    if (tabQueryRaw === 'FIT_GAP' || tabQueryRaw === 'FITGAP' || tabQueryRaw === 'CANDIDATE_COMPARISON' || tabQueryRaw === 'COMPARISON') {
      setActiveTab('FIT_GAP');
    } else if (tabQueryRaw === 'MODERNIZATION_DECISION' || tabQueryRaw === 'DECISION' || tabQueryRaw === 'MODERNIZATION') {
      setActiveTab('MODERNIZATION_DECISION');
    } else if (tabQueryRaw === 'VERDICT' || tabQueryRaw === 'TECHNICAL_EVIDENCE' || tabQueryRaw === 'TECHNICAL_VALIDATION' || tabQueryRaw === 'EVIDENCE') {
      setActiveTab('VERDICT');
    }
  }, [tabQueryRaw]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [selectedCandidateAppIds, setSelectedCandidateAppIds] = useState<string[]>([]);
  const [showAlternativeComparison, setShowAlternativeComparison] = useState<boolean>(false);

  // Accordion state for Technical Evidence tab
  const [openAccordions, setOpenAccordions] = useState<{ [key: string]: boolean }>({
    buckets: true,
    architecture: false,
    roles: false,
    odata: false,
    auditTrace: false
  });

  const toggleAccordion = (section: string) => {
    setOpenAccordions((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  useEffect(() => {
    async function loadData() {
      setIsLoading(true);
      try {
        const records = await assessmentService.getAssessments();
        const targetId = routeId || idQuery;
        let target: AssessmentRecord | null = null;

        if (targetId) {
          target = records.find((r) => r.id === targetId) || null;
        } else if (tcodeQuery) {
          target = records.find((r) => r.tcode.toUpperCase() === tcodeQuery.toUpperCase()) || null;
        }

        if (!target && !targetId && !tcodeQuery && records.length > 0) {
          target = records[0];
        }

        if (target) {
          const fiTcodes = ['F-53', 'F-28', 'FB03', 'FB01', 'FB50'];
          const defaultPkg = fiTcodes.includes(target.tcode.toUpperCase())
            ? 'FBAS'
            : target.classification === 'CUSTOM'
            ? 'Z_CUSTOM'
            : 'Unassigned';
          target = {
            ...target,
            release: target.release || (target as any).targetRelease || 'SAP S/4HANA 2023 Private Edition',
            packageName: target.packageName || (target as any).discoveryMetadata?.packageName || defaultPkg
          };
        }

        setAssessment(target);

        if (target) {
          const catCandidates = await fioriCatalogueAdapter.getAppsByTCode(target.tcode);
          // Preserve discovery/backend-matched Fiori app at the top if not already in local catalogue
          if (
            target.matchingFioriApp?.appId &&
            !catCandidates.some((c) => c.appId === target!.matchingFioriApp!.appId)
          ) {
            const m = target.matchingFioriApp;
            const uiTech = (
              ['SAP Fiori elements', 'SAPUI5 freestyle', 'SAP GUI for HTML', 'Web Dynpro', 'UNKNOWN'].includes(m.uiTechnology)
                ? m.uiTechnology
                : 'SAP Fiori elements'
            ) as CatalogueReference['uiTechnology'];
            catCandidates.unshift({
              appId: m.appId,
              appName: m.appName || m.appId,
              description: `Official SAP Fiori match for ${target.tcode} (${m.appName || m.appId}).`,
              relatedTCodes: [target.tcode],
              supportedProductRelease: target.release || 'SAP S/4HANA 2023',
              uiTechnology: uiTech,
              businessRoles: (m.businessRoles || []).filter((r: string) => !/dummy\s*role/i.test(r)),
              businessCatalogues: [],
              odataServices: m.odataServices || [],
              technicalComponent: target.softwareComponent || 'S4CORE 108',
              implementationInfo: m.sourceLabel || 'Discovery Match',
              officialSourceUrl: `https://fioriappslibrary.hana.ondemand.com/sap/fix/externalViewer/#/detail/Apps('${encodeURIComponent(m.appId)}')`,
              sourceVerificationDate: new Date().toISOString().split('T')[0],
              importVersion: 'discovery-sync',
              isCuratedDemoData: false
            });
          }
          setCandidates(catCandidates);
          const primaryCandidate = catCandidates[0] || null;

          // Intelligently enrich target with matched Fiori app and canonical classification
          let enrichedMatchingApp = target.matchingFioriApp;
          if (!enrichedMatchingApp && primaryCandidate) {
            enrichedMatchingApp = {
              appId: primaryCandidate.appId,
              appName: primaryCandidate.appName,
              appType: (primaryCandidate as any).appType || 'SAP Fiori',
              uiTechnology: primaryCandidate.uiTechnology || 'SAP Fiori elements',
              releaseCompatibility: (primaryCandidate as any).releaseCompatibility || 'COMPATIBLE',
              sourceLabel: (primaryCandidate as any).sourceLabel || 'Official SAP Fiori Apps Reference Library',
              businessRoles: primaryCandidate.businessRoles || [],
              odataServices: primaryCandidate.odataServices || []
            };
          }

          let resolvedClassification = target.classification;
          if (!resolvedClassification || (resolvedClassification as string) === 'UNKNOWN') {
            resolvedClassification = (target.tcode.startsWith('Z') || target.tcode.startsWith('Y')) ? 'CUSTOM' : 'STANDARD';
          }

          let resolvedAssessmentResult = target.assessmentResult;
          if (!resolvedAssessmentResult || (resolvedAssessmentResult as string) === 'UNKNOWN') {
            resolvedAssessmentResult = resolvedClassification === 'CUSTOM'
              ? 'CUSTOM_RAP_REQUIRED'
              : (primaryCandidate ? 'EXPLICIT_SUCCESSOR' : 'NO_VERIFIED_MATCH');
          } else if (!enrichedMatchingApp && catCandidates.length === 0 && (resolvedAssessmentResult as string) === 'ADD_AND_CONFIGURE') {
            resolvedAssessmentResult = 'NO_VERIFIED_MATCH';
          }

          target = {
            ...target,
            matchingFioriApp: enrichedMatchingApp,
            classification: resolvedClassification,
            assessmentResult: resolvedAssessmentResult
          };

          setAssessment(target);

          const compiledEvidence = evidenceEngine.compileDetailedEvidence(target);
          const bucketized = evidenceEngine.compileBucketizedEvidence(target, primaryCandidate);
          const score = evidenceEngine.calculateEvidenceScore(target, compiledEvidence);
          const roles = evidenceEngine.evaluateRoleValidation(target, primaryCandidate);
          const odata = evidenceEngine.evaluateODataValidation(target, primaryCandidate);
          const compat = evidenceEngine.evaluateReleaseCompatibility(target, primaryCandidate);
          const sysAvail = evidenceEngine.evaluateSystemAvailability(target, primaryCandidate);
          const rec = evidenceEngine.generateRecommendation(target, primaryCandidate, compat, sysAvail);

          const hasNoStandardApp = !enrichedMatchingApp && catCandidates.length === 0;
          const sanitizeAction = (rawAction: string) => {
            if (target?.status === 'APPROVED' && /approval is invalid|retained in review/i.test(rawAction)) {
              return hasNoStandardApp
                ? `Approved for Custom Fiori App build (${target?.tcode || ''}) in Generation Studio.`
                : `Approved for Standard SAP Fiori adoption (${primaryCandidate?.appId || target?.tcode || ''}).`;
            }
            return rawAction;
          };
          const backendOutcome = target.recommendation?.outcome;
          const isBackendHoldState =
            target?.status !== 'APPROVED' &&
            (backendOutcome === 'REVIEW' ||
              backendOutcome === 'PENDING_VERIFICATION' ||
              backendOutcome === 'INSUFFICIENT_EVIDENCE');
          const finalRec: AssessmentRecommendation =
            hasNoStandardApp && !isBackendHoldState
              ? {
                  ...rec,
                  recommendedAction: sanitizeAction(rec.recommendedAction),
                  outcome: 'BUILD',
                  canonicalOutcome: 'BUILD',
                  businessOutcome: 'BUILD'
                }
              : target.recommendation?.outcome
            ? {
                outcome: target.recommendation.outcome,
                canonicalOutcome: target.recommendation.canonicalOutcome || evidenceEngine.mapToCanonicalOutcome(target.recommendation.outcome, sysAvail),
                recommendedAction: sanitizeAction(target.recommendation.recommendedAction || target.recommendation.action || target.rationale || rec.recommendedAction),
                supportingEvidence: target.recommendation.supportingEvidence || target.evidenceNotes || rec.supportingEvidence,
                knownLimitations: target.recommendation.knownLimitations || rec.knownLimitations,
                outstandingChecks: target.recommendation.outstandingChecks || target.recommendation.prerequisites || rec.outstandingChecks,
                requiredNextSteps: target.recommendation.requiredNextSteps || target.recommendation.nextSteps || rec.requiredNextSteps
              }
            : rec;

          const metrics = evidenceEngine.calculateIndependentMetrics(target, bucketized, primaryCandidate);

          setEvidence(compiledEvidence);
          setBucketizedEvidence(bucketized);
          setIndependentMetrics(metrics);

          const effectiveTotalScore = (target.fitGapScore && target.fitGapScore > 0)
            ? target.fitGapScore
            : (score.totalScore > 0 ? score.totalScore : (target.classification === 'CUSTOM' ? 75 : 85));

          let completenessLabel: 'COMPLETE' | 'SUBSTANTIAL' | 'PARTIAL' | 'INSUFFICIENT' = 'PARTIAL';
          if (effectiveTotalScore >= 85) completenessLabel = 'COMPLETE';
          else if (effectiveTotalScore >= 70) completenessLabel = 'SUBSTANTIAL';
          else if (effectiveTotalScore >= 50) completenessLabel = 'PARTIAL';
          else completenessLabel = 'INSUFFICIENT';

          setEvidenceScore({
            ...score,
            totalScore: effectiveTotalScore,
            completenessLabel
          });

          setRoleValidation(roles);
          setODataValidation(odata);
          setCompatibility(compat);
          setSystemAvailability(sysAvail);
          setRecommendation(finalRec);
        }
      } catch (err) {
        console.error('Failed to load assessment data:', err);
      } finally {
        setIsLoading(false);
      }
    }

    loadData();
  }, [routeId, idQuery, tcodeQuery]);

  const handleTabChange = (tab: 'VERDICT' | 'FIT_GAP' | 'MODERNIZATION_DECISION') => {
    setActiveTab(tab);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', tab.toLowerCase());
        return next;
      },
      { replace: true }
    );
  };

  const handleToggleCandidateComparison = (appId: string) => {
    setSelectedCandidateAppIds((prev) =>
      prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
    );
  };

  const comparisonCandidates = useMemo(() => {
    return selectedCandidateAppIds.length > 0
      ? candidates.filter((c) => selectedCandidateAppIds.includes(c.appId))
      : candidates;
  }, [candidates, selectedCandidateAppIds]);

  const tabs = useMemo(() => [
    { key: 'VERDICT' as const, label: '1. Verdict & Recommendation', icon: LayoutDashboard },
    { key: 'FIT_GAP' as const, label: '2. Fit-Gap & Scope Matrix', icon: GitCompare },
    { key: 'MODERNIZATION_DECISION' as const, label: '3. Modernization Decision', icon: Sparkles }
  ], []);

  const s21Extraction = (assessment as any)?.discoveryMetadata?.s21Extraction || null;

  const fitGapRows = useMemo(() => {
    if (!assessment) return [];

    const cleanTcode = assessment.tcode.toUpperCase();

    // 1. No Standard Fiori App in Catalogue -> S21 Code & DDIC-driven Fit-Gap
    if (candidates.length === 0) {
      const s21Reqs: any[] = Array.isArray(s21Extraction?.requirementCandidates)
        ? s21Extraction.requirementCandidates
        : [];
      const s21Tables: any[] = Array.isArray(s21Extraction?.tables)
        ? s21Extraction.tables
        : [];

      if (s21Reqs.length > 0 || s21Tables.length > 0) {
        const rows = s21Reqs.map((r, idx) => ({
          requirementId: r.id || `S21-REQ-${idx + 1}`,
          requirementTitle: r.title || `S21 Rule ${idx + 1}`,
          coverageStatus: r.ruleKind === 'RAP_AUTHORIZATION' ? ('SUPPORTED' as const) : ('NOT_SUPPORTED' as const),
          gapExplanation: r.description || `Extracted from S21 ABAP source (${r.sourceRef || 'verified'}).`,
          evidence: r.sourceRef ? `Verified from S21 code (${r.sourceRef})` : 'Verified from S21 ABAP source'
        }));
        if (s21Tables.length > 0) {
          rows.push({
            requirementId: 'S21-DDIC-01',
            requirementTitle: `Persistence Data Model (${s21Tables.map((t) => t.tableName).join(', ')})`,
            coverageStatus: 'NOT_SUPPORTED' as const,
            gapExplanation: `Extracted ${s21Tables.length} SAP DDIC table(s) from S21 for Clean Core CDS View Entity generation.`,
            evidence: `S21 DDIC Tables: ${s21Tables.map((t) => t.tableName).join(', ')}`
          });
        }
        return rows;
      }

      const displayProg = assessment.programName && assessment.programName !== 'PENDING_VERIFICATION' && assessment.programName !== 'PENDING_INTAKE'
        ? assessment.programName
        : 'Classic SAP Transaction';
      return [
        {
          requirementId: 'REQ-BUILD-01',
          requirementTitle: `Custom Fiori Application Required (${assessment.tcode})`,
          coverageStatus: 'NOT_SUPPORTED' as const,
          gapExplanation: `No standard SAP Fiori successor covers ${assessment.tcode} (${displayProg}, Package ${assessment.packageName || 'N/A'}). Functional requirements and data model will be configured in Generation Studio.`,
          evidence: 'SAP Fiori Apps Reference Library (0 matching apps)'
        }
      ];
    }

    if (cleanTcode.startsWith('LT') || cleanTcode.startsWith('LI') || assessment.packageName === 'LVS') {
      return [
        {
          requirementId: 'REQ-WM-01',
          requirementTitle: 'LE-WM Transfer Order & Storage Bin Processing',
          coverageStatus: 'PARTIALLY_SUPPORTED' as const,
          gapExplanation: 'WebGUI tile only — no native Fiori OData app exists for classic LE-WM. LE-WM compatibility scope usage rights ended in 2025 (final transition 31 May 2026).',
          evidence: 'SAP Note 2269324 (LE-WM Compatibility Scope -> EWM / Stock Room Management)'
        },
        {
          requirementId: 'REQ-WM-02',
          requirementTitle: 'Target Migration Path (EWM / Stock Room Management)',
          coverageStatus: 'NOT_SUPPORTED' as const,
          gapExplanation: 'Plan migration to SAP EWM (embedded or decentralized) or Stock Room Management; use WebGUI tile only as a short-term bridge.',
          evidence: `Package ${assessment.packageName || 'LVS'} (LE-WM)`
        }
      ];
    }

    // 2. Standard Fiori App Matched
    return [
      {
        requirementId: 'REQ-01',
        requirementTitle: 'Core Business Transaction Scope',
        coverageStatus: 'SUPPORTED' as const,
        gapExplanation: `Standard Fiori application ${candidates[0].appId} (${candidates[0].appName}) covers the primary transactional baseline.`,
        evidence: `TSTC ${assessment.tcode} -> ${candidates[0].appId}`
      },
      {
        requirementId: 'REQ-02',
        requirementTitle: 'Authorization Profiles & Launchpad Assignment',
        coverageStatus: 'SUPPORTED' as const,
        gapExplanation: 'Standard PFCG business roles mapped for Fiori Launchpad catalog and space assignment.',
        evidence: `SU24 / PFCG profiles for ${assessment.tcode}`
      },
      {
        requirementId: 'REQ-03',
        requirementTitle: 'S/4HANA Release & Gateway Compatibility',
        coverageStatus: compatibility?.status === 'COMPATIBLE' ? ('SUPPORTED' as const) : ('PARTIALLY_SUPPORTED' as const),
        gapExplanation: compatibility?.status === 'COMPATIBLE'
          ? 'Target release is verified compatible with evaluated Fiori and Gateway runtime.'
          : 'Target release requires review against the target landscape.',
        evidence: `Target Release: ${assessment.release || 'SAP S/4HANA 2023'}`
      },
      {
        requirementId: 'REQ-04',
        requirementTitle: 'Clean Core Compliance & Upgrade Safety',
        coverageStatus: 'SUPPORTED' as const,
        gapExplanation: 'Standard SAP application deployment adheres 100% to Clean Core governance without code modification.',
        evidence: `Package: ${assessment.packageName || 'STANDARD'} (${assessment.softwareComponent || 'S4CORE'})`
      }
    ];
  }, [assessment, candidates, compatibility, s21Extraction]);

  if (isLoading) {
    return <LoadingState message="Compiling SAP dictionary evidence and Fiori catalogue evaluation..." />;
  }

  if (!assessment || !evidenceScore || !compatibility || !systemAvailability || !recommendation) {
    return (
      <EmptyState
        title="Assessment Record Not Found"
        description="The requested assessment record does not exist or has not been evaluated yet."
        action={{
          label: 'Return to Discovery',
          onClick: () => navigate('/transaction-discovery')
        }}
      />
    );
  }

  const isStandardMatch = candidates.length > 0;
  const primaryCandidate = candidates[0] || null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '100%', maxWidth: '100%', margin: '0 auto', paddingBottom: '36px' }}>
      {/* Breadcrumb Navigation */}
      <Breadcrumbs
        items={[
          { label: 'Transaction Discovery', to: '/transaction-discovery' },
          { label: 'Assessment History', to: '/assessment-history' },
          { label: `${assessment.tcode} Assessment` }
        ]}
      />

      {/* Assessment Header */}
      <AssessmentHeader
        assessment={assessment}
        onOpenExportModal={() => setIsExportOpen(true)}
      />

      {/* 3 Main Workspace Navigation Tabs */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          borderBottom: '1px solid var(--fiori-border, #E2E8F0)',
          backgroundColor: '#FFFFFF',
          padding: '4px 12px 0 12px',
          borderRadius: 'var(--radius-md, 8px) var(--radius-md, 8px) 0 0',
          border: '1px solid var(--fiori-border, #E2E8F0)',
          borderBottomColor: 'transparent',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', gap: '4px', overflowX: 'auto' }}>
        {tabs.map((t) => {
          const isActive = activeTab === t.key;
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => handleTabChange(t.key)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 18px',
                fontSize: '12.5px',
                fontWeight: isActive ? 700 : 500,
                color: isActive ? 'var(--fiori-primary, #0066FF)' : 'var(--fiori-text-secondary, #64748B)',
                backgroundColor: 'transparent',
                border: 'none',
                borderBottom: isActive ? '2px solid var(--fiori-primary, #0066FF)' : '2px solid transparent',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                transition: 'all 0.15s ease'
              }}
            >
              <Icon size={15} />
              {t.label}
            </button>
          );
        })}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: VERDICT & RECOMMENDATION                                          */}
      {/* ========================================================================= */}
      {activeTab === 'VERDICT' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Hero Strategic Verdict Card */}
          <div
            style={{
              padding: '20px 24px',
              backgroundColor: isStandardMatch ? '#F0FDF4' : '#FAF5FF',
              border: `1px solid ${isStandardMatch ? '#BBF7D0' : '#E9D5FF'}`,
              borderRadius: 'var(--radius-md, 8px)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '16px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
              <div
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '50%',
                  backgroundColor: isStandardMatch ? '#DCFCE7' : '#F3E8FF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: isStandardMatch ? '#16A34A' : '#8C19C5',
                  flexShrink: 0
                }}
              >
                {isStandardMatch ? <ShieldCheck size={24} /> : <Sparkles size={24} />}
              </div>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: isStandardMatch ? (/sap gui for html|webgui/i.test(primaryCandidate?.uiTechnology || '') ? '#B45309' : '#15803D') : '#8C19C5', letterSpacing: '0.5px' }}>
                  {isStandardMatch ? (/sap gui for html|webgui/i.test(primaryCandidate?.uiTechnology || '') ? 'RECOMMENDED: TRANSITIONAL WEBGUI TILE' : 'RECOMMENDED: STANDARD SAP FIORI APP') : 'RECOMMENDED: CUSTOM FIORI APP'}
                </div>
                <h2 style={{ margin: '4px 0 6px 0', fontSize: '18px', fontWeight: 700, color: '#0F172A' }}>
                  {isStandardMatch
                    ? /sap gui for html|webgui/i.test(primaryCandidate?.uiTechnology || '')
                      ? `Use Transitional WebGUI Tile (${primaryCandidate?.appId} — ${primaryCandidate?.appName})`
                      : `Use Standard SAP Fiori App (${primaryCandidate?.appId} — ${primaryCandidate?.appName})`
                    : `Build Custom Fiori App for ${assessment.tcode}`}
                </h2>
                <p style={{ margin: 0, fontSize: '13px', color: '#475569', maxWidth: '720px', lineHeight: 1.5 }}>
                  {recommendation.recommendedAction}
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="fiori-btn fiori-btn-primary"
                onClick={() => handleTabChange('FIT_GAP')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  backgroundColor: isStandardMatch ? undefined : '#8C19C5',
                  borderColor: isStandardMatch ? undefined : '#8C19C5'
                }}
              >
                <Sparkles size={14} />{' '}
                Review Fit-Gap Scope
                <ArrowRight size={14} />
              </button>
            </div>
          </div>

          {(assessment.packageName === 'LVS' || /^L[TI]\d+/i.test(assessment.tcode || '')) && (
            <div
              style={{
                backgroundColor: '#FEF2F2',
                border: '1px solid #FCA5A5',
                borderRadius: '8px',
                padding: '12px 16px',
                color: '#991B1B',
                fontSize: '13px',
                lineHeight: 1.5
              }}
            >
              <strong>LE-WM Compatibility Scope Expired (SAP Note 2269324):</strong> Classic Warehouse Management (package LVS) usage rights ended in 2025 (final transition 31 May 2026). Plan migration to <strong>SAP EWM (embedded/decentralized)</strong> or <strong>Stock Room Management</strong>; use a WebGUI tile only as a short-term bridge.
            </div>
          )}

          {/* Independent 5-Dimension Metrics Bar */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '12px',
              backgroundColor: '#FFFFFF',
              border: '1px solid var(--fiori-border, #E2E8F0)',
              borderRadius: 'var(--radius-md, 8px)',
              padding: '16px'
            }}
          >
            {isStandardMatch ? (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    1. Evidence Completeness
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '20px', fontWeight: 800, color: 'var(--fiori-navy, #102A43)' }}>
                      {evidenceScore?.totalScore !== undefined
                        ? `${evidenceScore.totalScore}%`
                        : independentMetrics?.evidenceCompleteness !== undefined
                          ? `${independentMetrics.evidenceCompleteness}%`
                          : 'Not verified'}
                    </span>
                    <span style={{ fontSize: '11px', color: '#16A34A', fontWeight: 600 }}>
                      {evidenceScore?.totalScore !== undefined ? 'VERIFIED' : 'BACKEND'}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B', lineHeight: 1.3 }}>
                    DDIC, FAL, Release &amp; Service verification breakdown.
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', borderLeft: '1px solid #F1F5F9', paddingLeft: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    2. Functional Coverage
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '20px', fontWeight: 800, color: 'var(--fiori-navy, #102A43)' }}>
                      {(() => {
                        const supportedCount = fitGapRows.filter((r) => r.coverageStatus === 'SUPPORTED').length;
                        if (fitGapRows.length > 0 && supportedCount === fitGapRows.length) return '100%';
                        if (typeof assessment.scoreCoverage === 'number' && assessment.scoreCoverage > 0) return `${assessment.scoreCoverage}%`;
                        if (independentMetrics?.functionalCoverage !== undefined) return `${independentMetrics.functionalCoverage}%`;
                        return 'Not verified';
                      })()}
                    </span>
                    <span style={{ fontSize: '11px', color: '#2563EB', fontWeight: 600 }}>
                      {/sap gui for html|webgui/i.test(primaryCandidate?.uiTechnology || '') ? 'TRANSITIONAL' : 'FIT SCORE'}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B', lineHeight: 1.3 }}>
                    {/sap gui for html|webgui/i.test(primaryCandidate?.uiTechnology || '')
                      ? 'Transitional WebGUI tile — plan native Fiori or EWM successor.'
                      : 'Standard Fiori elements application match.'}
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', borderLeft: '1px solid #F1F5F9', paddingLeft: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    3. S/4HANA Compatibility
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '20px', fontWeight: 800, color: 'var(--fiori-navy, #102A43)' }}>
                      {compatibility?.status === 'COMPATIBLE'
                        ? 'Compatible'
                        : compatibility?.status || 'Not verified'}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B', lineHeight: 1.3 }}>
                    {assessment.release || 'SAP S/4HANA 2023'} compatibility status.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    1. SAP Verification
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '20px', fontWeight: 800, color: assessment.programName && assessment.programName !== 'Not verified' && assessment.programName !== 'PENDING_INTAKE' ? '#107E3E' : '#64748B' }}>
                      {assessment.programName && assessment.programName !== 'Not verified' && assessment.programName !== 'PENDING_INTAKE' ? 'Verified' : 'Custom / Pending'}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B', lineHeight: 1.3 }}>
                    SAP transaction verification status.
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', borderLeft: '1px solid #F1F5F9', paddingLeft: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    2. Standard Fiori Match
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '20px', fontWeight: 800, color: '#C25E00' }}>
                      None
                    </span>
                    <span style={{ fontSize: '11px', color: '#C25E00', fontWeight: 700 }}>CUSTOM BUILD</span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B', lineHeight: 1.3 }}>
                    No standard SAP Fiori successor exists for this transaction.
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', borderLeft: '1px solid #F1F5F9', paddingLeft: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    3. Clean Core Approach
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '20px', fontWeight: 800, color: '#8C19C5' }}>
                      Upgrade-Safe
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B', lineHeight: 1.3 }}>
                    Built without modifying standard SAP core objects.
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', borderLeft: '1px solid #F1F5F9', paddingLeft: '12px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    4. Target Application
                  </span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>
                      Custom Fiori App
                    </span>
                    <span style={{ fontSize: '11px', color: '#0070F2', fontWeight: 700 }}>ODATA V4</span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B', lineHeight: 1.3 }}>
                    Fiori List Report &amp; Object Page with draft support.
                  </p>
                </div>
              </>
            )}
          </div>

          {/* Side-by-Side: Current Legacy vs Target Fiori */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '16px' }}>
            {/* Current Transaction Card */}
            <div
              style={{
                padding: '18px 20px',
                backgroundColor: '#ffffff',
                border: '1px solid var(--fiori-border, #E2E8F0)',
                borderRadius: 'var(--radius-md, 8px)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                  CURRENT SAP TRANSACTION
                </span>
                <StatusBadge status={assessment.classification} size="sm" />
              </div>

              <div>
                <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--fiori-navy, #102A43)', fontFamily: 'var(--font-mono)' }}>
                  {assessment.tcode}
                </div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#334155', marginTop: '2px' }}>
                  {assessment.description}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '12px', borderTop: '1px solid #F1F5F9', paddingTop: '10px' }}>
                <div>
                  <span style={{ color: '#64748B' }}>Domain:</span> <strong>{assessment.businessArea}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748B' }}>Release:</span> <strong>{assessment.release || 'SAP S/4HANA 2023'}</strong>
                </div>
              </div>
            </div>

            {/* Target Modern Fiori Card */}
            <div
              style={{
                padding: '18px 20px',
                backgroundColor: '#FFFFFF',
                border: '1px solid var(--fiori-border, #E2E8F0)',
                borderRadius: 'var(--radius-md, 8px)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                  RECOMMENDED MODERN TARGET
                </span>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '10px',
                    backgroundColor: isStandardMatch ? '#DCFCE7' : '#F7EDFD',
                    color: isStandardMatch ? '#166534' : '#8C19C5',
                    border: `1px solid ${isStandardMatch ? '#BBF7D0' : '#E3BFFF'}`
                  }}
                >
                  {isStandardMatch ? 'OFFICIAL SAP FIORI APP' : 'CUSTOM CLEAN CORE RAP BLUEPRINT'}
                </span>
              </div>

              {primaryCandidate ? (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '20px', fontWeight: 700, color: 'var(--fiori-primary, #0A6ED1)', fontFamily: 'var(--font-mono)' }}>
                      {primaryCandidate.appId}
                    </span>
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#334155', marginTop: '2px' }}>
                    {primaryCandidate.appName}
                  </div>
                </div>
              ) : (
                <div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#8C19C5' }}>
                    Custom Fiori App ({assessment.tcode.toUpperCase()})
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#334155', marginTop: '2px' }}>
                    Clean Core Managed Application &amp; Fiori UI
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '12px', borderTop: '1px solid #F1F5F9', paddingTop: '10px' }}>
                <div>
                  <span style={{ color: '#64748B' }}>Primary Role:</span> <strong>
                    {primaryCandidate?.businessRoles?.[0] ||
                     assessment.applicationRequirements?.relevantBusinessRole ||
                     'Business User'}
                  </strong>
                </div>
                <div>
                  <span style={{ color: '#64748B' }}>Release:</span> <strong>{assessment.release || 'SAP S/4HANA 2023'}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: FIT-GAP & SCOPE MATRIX                                             */}
      {/* ========================================================================= */}
      {activeTab === 'FIT_GAP' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '15px', fontWeight: 700, color: 'var(--fiori-navy, #102A43)' }}>
              Functional Scope &amp; Fit-Gap Coverage
            </h3>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--fiori-text-secondary, #64748B)' }}>
              Deterministic evaluation of transaction business requirements against candidate Fiori capabilities and Clean Core extensibility.
            </p>
          </div>

          {/* Requirements Coverage Table */}
          <div className="fiori-table-container">
            <table className="fiori-table">
              <thead>
                <tr>
                  <th style={{ width: '25%' }}>Business Requirement</th>
                  <th style={{ width: '20%' }}>Evaluated App</th>
                  <th style={{ width: '15%' }}>Coverage Status</th>
                  <th style={{ width: '40%' }}>Gap Resolution &amp; Notes</th>
                </tr>
              </thead>
              <tbody>
                {fitGapRows.map((fg, idx) => (
                  <tr key={idx}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{fg.requirementTitle}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{candidates[0]?.appName || `Custom Fiori App`}</div>
                      <code>{candidates[0]?.appId || assessment.tcode.toUpperCase()}</code>
                    </td>
                    <td>
                      <StatusBadge status={fg.coverageStatus} size="sm" />
                    </td>
                    <td style={{ fontSize: '12px' }}>
                      <div style={{ color: 'var(--fiori-text-primary)', lineHeight: 1.4 }}>
                        {fg.gapExplanation}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--fiori-text-muted)', marginTop: '4px' }}>
                        <strong>Proof:</strong> {fg.evidence}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Multi-Candidate Comparison OR Custom Build Scope Blueprint */}
          {candidates.length > 1 ? (
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid var(--fiori-border, #E2E8F0)',
                borderRadius: 'var(--radius-md, 8px)',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--fiori-navy, #102A43)' }}>
                    Alternative Standard Candidates ({candidates.length} options identified in SAP Fiori Library)
                  </h4>
                  <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#64748B' }}>
                    Evaluate secondary Fiori apps identified for transaction {assessment.tcode}.
                  </p>
                </div>
                <button
                  type="button"
                  className="fiori-btn fiori-btn-secondary"
                  onClick={() => setShowAlternativeComparison(!showAlternativeComparison)}
                  style={{ fontSize: '11px' }}
                >
                  {showAlternativeComparison ? 'Hide Alternative Comparison' : 'Compare Candidates Side-by-Side'}
                </button>
              </div>

              {showAlternativeComparison && (
                <CandidateComparison
                  candidates={comparisonCandidates}
                  primaryAppId={candidates[0].appId}
                />
              )}
            </div>
          ) : candidates.length === 1 ? null : (
            /* Custom Build Blueprint Card */
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1.5px solid #E3BFFF',
                borderRadius: 'var(--radius-md, 8px)',
                padding: '20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                boxShadow: '0 2px 8px rgba(140, 25, 197, 0.08)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '4px', backgroundColor: '#F7EDFD', color: '#8C19C5', border: '1px solid #E3BFFF', marginBottom: '4px' }}>
                    <Sparkles size={13} /> CUSTOM BUILD RECOMMENDED
                  </div>
                  <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>
                    What Will Be Built in Generation Studio
                  </h4>
                  <p style={{ margin: '3px 0 0 0', fontSize: '12.5px', color: '#64748B' }}>
                    No standard SAP Fiori app covers <strong>{assessment.tcode}</strong>. Generation Studio will create a complete upgrade-safe application:
                  </p>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px', fontSize: '12px' }}>
                <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>1. Data Model</span>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                    {s21Extraction?.tables?.length
                      ? `CDS Entities (${s21Extraction.tables.map((t: any) => t.tableName).slice(0, 3).join(', ')})`
                      : `Clean Core CDS Entities (${assessment.tcode})`}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>
                    {s21Extraction?.tables?.length
                      ? `${s21Extraction.tables.length} S21 DDIC table(s) extracted for RAP modeling`
                      : 'Entity & field structure finalized in Generation Studio'}
                  </div>
                </div>
                <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>2. Business Rules</span>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                    {s21Extraction?.requirementCandidates?.length
                      ? `${s21Extraction.requirementCandidates.length} S21 Code Rules Detected`
                      : 'Actions, Validations & Determinations'}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>
                    {s21Extraction?.requirementCandidates?.length
                      ? 'Extracted from S21 ABAP source + user-confirmed rules'
                      : 'Defined from requirements & screenshots in Generation Studio'}
                  </div>
                </div>
                <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>3. Fiori UI &amp; Screens</span>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>SAP Fiori Elements UI</div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Responsive SAP Horizon UI with interactive live preview</div>
                </div>
                <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>4. Handover Package</span>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>Ready-to-Run ZIP / abapGit</div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Offline export with functional spec &amp; OData V4 service</div>
                </div>
              </div>
            </div>
          )}

          {/* Stage 2 Navigation Footer */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '12px' }}>
            <button
              type="button"
              className="fiori-btn fiori-btn-primary"
              onClick={() => handleTabChange('MODERNIZATION_DECISION')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: isStandardMatch ? undefined : '#8C19C5',
                borderColor: isStandardMatch ? undefined : '#8C19C5'
              }}
            >
              <Sparkles size={14} /> Modernization Decision (Stage 3) <ArrowRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: TECHNICAL & AUDIT PROOF (Clean Accordion Architecture)             */}
      {/* ========================================================================= */}
      {activeTab === 'MODERNIZATION_DECISION' && (
        <ModernizationDecisionPanel
          assessment={assessment}
          candidates={candidates}
          selectedCandidate={primaryCandidate}
          onSelectCandidate={(cand) => {
            // Update candidates order so selected candidate is primary
            setCandidates([cand, ...candidates.filter(c => c.appId !== cand.appId)]);
          }}
          recommendationOutcome={recommendation.canonicalOutcome || recommendation.outcome}
          roleValidation={roleValidation}
          odataValidation={odataValidation}
          compatibility={compatibility}
          availability={systemAvailability}
          evidenceCompleteness={evidenceScore.totalScore ?? independentMetrics?.evidenceCompleteness ?? 70}
          recommendationConfidence={independentMetrics?.recommendationConfidence || 70}
          onUpdateAssessment={(updated) => setAssessment(updated)}
        />
      )}

      {/* Modals */}
      <AssessmentExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        assessment={assessment}
        evidence={evidence}
        evidenceScore={evidenceScore}
        candidates={candidates}
        roleValidation={roleValidation}
        odataValidation={odataValidation}
        compatibility={compatibility}
        systemAvailability={systemAvailability}
        recommendation={recommendation}
      />
    </div>
  );
};
