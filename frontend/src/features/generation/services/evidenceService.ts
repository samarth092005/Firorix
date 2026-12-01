/**
 * FioriX — Custom evidence workspace client (Sprint 5).
 * Talks to /api/v1/generation/projects/:projectId/evidence and /workspace/coverage.
 */
import { authFetch } from './generationProjectService';

const API_PROJECTS = '/api/v1/generation/projects';

export const EVIDENCE_CATEGORY_OPTIONS = [
  { value: 'SCREENSHOT', label: 'Screenshot' },
  { value: 'PROCESS_DOCUMENT', label: 'Process document' },
  { value: 'FUNCTIONAL_SPECIFICATION', label: 'Functional specification' },
  { value: 'FIELD_DEFINITIONS', label: 'Field definitions' },
  { value: 'BUSINESS_RULES', label: 'Business rules' },
  { value: 'TEST_SCENARIOS', label: 'Test scenarios' },
  { value: 'SAMPLE_DATA', label: 'Sample data' },
  { value: 'TECHNICAL_ARTIFACT', label: 'Technical artifact' },
  { value: 'OTHER', label: 'Other' }
] as const;

export type EvidenceCategory = (typeof EVIDENCE_CATEGORY_OPTIONS)[number]['value'];

export type EvidenceReviewStatus =
  | 'UNREVIEWED'
  | 'IN_REVIEW'
  | 'ACCEPTED'
  | 'NEEDS_CLARIFICATION'
  | 'REJECTED'
  | 'WITHDRAWN';

/** Allowed next review states — mirrors the backend contract. */
export const EVIDENCE_REVIEW_TRANSITIONS: Record<EvidenceReviewStatus, EvidenceReviewStatus[]> = {
  UNREVIEWED: ['IN_REVIEW', 'ACCEPTED', 'NEEDS_CLARIFICATION', 'REJECTED', 'WITHDRAWN'],
  IN_REVIEW: ['ACCEPTED', 'NEEDS_CLARIFICATION', 'REJECTED', 'WITHDRAWN'],
  NEEDS_CLARIFICATION: ['IN_REVIEW', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'],
  ACCEPTED: ['NEEDS_CLARIFICATION', 'WITHDRAWN'],
  REJECTED: ['IN_REVIEW', 'WITHDRAWN'],
  WITHDRAWN: []
};

export const REASON_REQUIRED: EvidenceReviewStatus[] = ['NEEDS_CLARIFICATION', 'REJECTED', 'WITHDRAWN'];

export const ACCEPTED_FILE_TYPES = '.png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.csv,.txt,.md';

export interface EvidenceHistoryEntry {
  action: string;
  actorId: string;
  actorName?: string;
  at: string;
  details?: Record<string, unknown>;
}

export interface EvidenceItem {
  evidenceId: string;
  projectId: string;
  transactionCode: string | null;
  category: EvidenceCategory;
  categorySource: 'INFERRED_FROM_FILE_TYPE' | 'CUSTOMER_SELECTED';
  description: string;
  originalFilename: string;
  extension: string;
  detectedType: string;
  mimeType: string;
  family: string;
  sizeBytes: number;
  sha256: string;
  contentNotes: string[];
  evidenceClassification: string;
  processingStatus: string;
  reviewStatus: EvidenceReviewStatus;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewReason?: string | null;
  uploadedBy: string;
  uploadedByName?: string;
  uploadedAt: string;
  updatedAt: string;
  history: EvidenceHistoryEntry[];
  linkedRequirementIds: string[];
}

export interface EvidenceListResponse {
  success: boolean;
  projectId: string;
  revision: number;
  limits: { maxFileBytes: number; maxFilesPerProject: number; maxTotalBytesPerProject: number };
  summary: { total: number; totalBytes: number; byReviewStatus: Record<string, number>; byCategory: Record<string, number> };
  items: EvidenceItem[];
}

export interface CaptureAreaCoverage {
  areaId: string;
  label: string;
  state: 'MISSING' | 'EVIDENCE_ONLY' | 'CAPTURED_UNCONFIRMED' | 'CONFIRMED';
  requirementCount: number;
  confirmedRequirementCount: number;
  evidenceCount: number;
}

export interface WorkspaceCoverageResponse {
  success: boolean;
  projectId: string;
  transactionCode: string | null;
  areas: CaptureAreaCoverage[];
  missingAreas: string[];
  completeAreaCount: number;
  totalAreaCount: number;
  requirementsWithoutEvidence: Array<{ requirementId: string; title: string; evidenceClassification: string }>;
  reviewItems: Array<{ type: string; evidenceId?: string; requirementId?: string; evidenceStatus?: string; reviewStatus?: string; originalFilename?: string }>;
}

async function parseOrThrow<T>(res: Response, fallback: string): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { errorMessage?: string }).errorMessage || `${fallback} (HTTP ${res.status})`);
  }
  return data as T;
}

const base = (projectId: string) => `${API_PROJECTS}/${encodeURIComponent(projectId)}`;

export const evidenceClient = {
  async list(projectId: string): Promise<EvidenceListResponse> {
    return parseOrThrow(await authFetch(`${base(projectId)}/evidence`), 'Failed to load evidence');
  },

  async upload(projectId: string, file: File, category?: EvidenceCategory, description?: string): Promise<EvidenceItem> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'X-Evidence-Filename': encodeURIComponent(file.name)
    };
    if (category) headers['X-Evidence-Category'] = category;
    if (description) headers['X-Evidence-Description'] = encodeURIComponent(description);
    const res = await authFetch(`${base(projectId)}/evidence`, { method: 'POST', headers, body: file });
    const data = await parseOrThrow<{ evidence: EvidenceItem }>(res, `Upload of ${file.name} failed`);
    return data.evidence;
  },

  async update(
    projectId: string,
    evidenceId: string,
    patch: { category?: EvidenceCategory; description?: string; reviewStatus?: EvidenceReviewStatus; reason?: string }
  ): Promise<EvidenceItem> {
    const res = await authFetch(`${base(projectId)}/evidence/${encodeURIComponent(evidenceId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    const data = await parseOrThrow<{ evidence: EvidenceItem }>(res, 'Failed to update evidence');
    return data.evidence;
  },

  /** Downloads the original file (with the session's credentials) and saves it. */
  async download(projectId: string, item: EvidenceItem): Promise<void> {
    const res = await authFetch(`${base(projectId)}/evidence/${encodeURIComponent(item.evidenceId)}/content`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { errorMessage?: string }).errorMessage || `Download failed (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.originalFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  async coverage(projectId: string): Promise<WorkspaceCoverageResponse> {
    return parseOrThrow(await authFetch(`${base(projectId)}/workspace/coverage`), 'Failed to load workspace coverage');
  }
};
