import { CheckCircle2, Clock, HelpCircle, AlertCircle, XCircle, Edit3, ShieldCheck } from 'lucide-react';
import { RequirementCategory, RequirementPriority, RequirementStatus, EvidenceClassification } from '../types';

export const CATEGORY_LABELS: Record<RequirementCategory, string> = {
  BUSINESS: 'Business Requirement',
  FUNCTIONAL: 'Functional Requirement',
  TECHNICAL: 'Technical / Architecture',
  NON_FUNCTIONAL: 'Non-Functional (Security/Perf)',
  DATA_READ: 'Data Read / Query',
  DATA_CREATE: 'Data Create / Insert',
  DATA_UPDATE: 'Data Update / Change',
  DATA_DELETE: 'Data Deletion',
  BUSINESS_RULE: 'Business Rule',
  VALIDATION: 'Field & Entity Validation',
  DETERMINATION: 'Field Determination',
  ACTION: 'Custom Business Action',
  UI_INTERACTION: 'UI & Interaction',
  AUTHORIZATION: 'Authorization & Security',
  REPORTING: 'Reporting & Analytics',
  INTEGRATION: 'Integration & API',
  ERROR_HANDLING: 'Error & Exception Handling',
  PROCESS: 'Business Process & Context',
  PERSONA: 'User Role / Persona',
  SCREEN: 'Screen / Page',
  FIELD: 'Field Definition',
  TABLE: 'Table / List',
  CALCULATION: 'Calculation',
  WORKFLOW: 'Workflow & Approval',
  STATUS_LIFECYCLE: 'Status Lifecycle',
  DATA_SOURCE: 'Data Source & Output',
  ACCEPTANCE_SCENARIO: 'Acceptance Scenario & Sample Data',
  OTHER: 'General / Other'
};

export const PRIORITY_BADGES: Record<RequirementPriority, { label: string; bg: string; text: string }> = {
  MUST_HAVE: { label: 'Must Have', bg: '#fee2e2', text: '#991b1b' },
  SHOULD_HAVE: { label: 'Should Have', bg: '#fef3c7', text: '#92400e' },
  NICE_TO_HAVE: { label: 'Nice to Have', bg: '#f1f5f9', text: '#475569' }
};

export const STATUS_CONFIG: Record<RequirementStatus, { label: string; bg: string; text: string; tooltip?: string; icon: any }> = {
  APPROVED: {
    label: 'Approved',
    bg: '#E0E7FF',
    text: '#3730A3',
    tooltip: 'Approved as part of a frozen specification.',
    icon: ShieldCheck
  },
  CONFIRMED: {
    label: 'Confirmed',
    bg: '#DCFCE7',
    text: '#166534',
    tooltip: 'Confirmed by reviewer, pending specification approval.',
    icon: CheckCircle2
  },
  IN_REVIEW: { label: 'In Review', bg: '#eff6ff', text: '#1d4ed8', icon: Clock },
  HUMAN_EDITED: { label: 'Human Edited', bg: '#f3e8ff', text: '#6b21a8', icon: Edit3 },
  DRAFT: { label: 'Pending Review', bg: '#f8fafc', text: '#475569', icon: Clock },
  NEEDS_CLARIFICATION: { label: 'Needs Clarification', bg: '#fffbeb', text: '#b45309', icon: HelpCircle },
  DEFERRED: { label: 'Deferred', bg: '#f1f5f9', text: '#64748b', icon: AlertCircle },
  REJECTED: { label: 'Rejected', bg: '#fef2f2', text: '#991b1b', icon: XCircle }
};

export const EVIDENCE_BADGES: Record<EvidenceClassification, { label: string; bg: string; text: string }> = {
  VERIFIED: { label: 'Verified SAP', bg: '#ecfdf5', text: '#047857' },
  CUSTOMER_PROVIDED: { label: 'Customer Provided', bg: '#eff6ff', text: '#1d4ed8' },
  INFERRED: { label: 'Inferred', bg: '#fef3c7', text: '#92400e' },
  UNKNOWN: { label: 'Unknown', bg: '#f1f5f9', text: '#475569' }
};
