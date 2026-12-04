/**
 * FioriX — application lifecycle client (Sprints 6–14).
 *
 * Evidence intelligence findings review, application specification approval,
 * application design, application build (CDS → CAP → SAPUI5), generation
 * releases, runtime preview of the generated application and CAP-native export.
 * Every call goes to the existing governed backend endpoints; approval rules
 * (separation of duties, versioning) are enforced server-side.
 */
import { authFetch } from './generationProjectService';

const API_PROJECTS = '/api/v1/generation/projects';
const base = (projectId: string) => `${API_PROJECTS}/${encodeURIComponent(projectId)}`;

async function parseOrThrow<T>(res: Response, fallback: string): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data as { errorMessage?: string; error?: string; message?: string; details?: unknown };
    const e = new Error(d.errorMessage || d.error || d.message || `${fallback} (HTTP ${res.status})`) as Error & { status?: number; details?: unknown };
    e.status = res.status;
    e.details = d.details;
    throw e;
  }
  return data as T;
}

const post = (url: string, body?: unknown) =>
  authFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
const patch = (url: string, body?: unknown) =>
  authFetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

// ---------------------------------------------------------------- findings

export type FindingReviewStatus = 'PROPOSED' | 'ACCEPTED' | 'REJECTED' | 'CORRECTED';
export type FindingDecision = 'ACCEPT' | 'REJECT' | 'CORRECT' | 'RESET';

export interface EvidenceFinding {
  findingId: string;
  evidenceId: string;
  type: string;
  value: Record<string, unknown>;
  correctedValue?: Record<string, unknown> | null;
  method: string;
  provenance?: string;
  confidence: number;
  confidenceLevel: string;
  uncertainty?: string | string[] | null;
  location?: Record<string, unknown> | null;
  text?: string | null;
  reviewStatus: FindingReviewStatus;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewReason?: string | null;
  promotedRequirementId?: string | null;
}

export interface AiProcessingConsent {
  status: 'NOT_GRANTED' | 'GRANTED' | 'REVOKED' | string;
  projectId?: string;
  tenantId?: string | null;
  policyVersion?: string;
  providers: string[];
  scopes?: string[];
  availableScopes?: string[];
  statement?: string | null;
  grantedOnBehalfOf?: string | null;
  expiresAt?: string | null;
  recordedBy?: string;
  recordedByName?: string;
  recordedAt?: string;
  revokedBy?: string | null;
  revokedByName?: string | null;
  revokedAt?: string | null;
  revokeReason?: string | null;
  history?: Array<{ decision: string; providers?: string[]; scopes?: string[]; by?: string; byName?: string; at: string }>;
}

export interface AiConsentProviderSummary {
  id: string;
  locality: 'EXTERNAL' | 'LOCAL' | 'MOCK' | string;
  description: string;
  available: boolean;
}

export interface AiConsentStatusResponse {
  success: boolean;
  consent: AiProcessingConsent;
  providers: {
    vision: AiConsentProviderSummary | null;
    ocr: AiConsentProviderSummary | null;
    externalProcessingEnabledByPlatform: boolean;
  };
}

export interface EvidenceIntelligence {
  success: boolean;
  projectId: string;
  providers: Array<{ id: string; kind: string; available: boolean; reason?: string }>;
  consent: { status: string; providers: string[] };
  processing: Array<{ evidenceId: string; originalFilename: string; detectedType?: string; mimeType?: string; image?: { width: number; height: number } | null; processingStatus: string; methods: string[]; warnings: string[]; findingCount: number }>;
  summary: { findings: number; byType: Record<string, number>; byConfidence: Record<string, number>; awaitingReview: number };
  findings: EvidenceFinding[];
  conflicts: Array<{ conflictId?: string; subject: string; values: unknown[]; findingIds: string[] }>;
}

// ---------------------------------------------------------------- specification

export interface SpecVersionSummary {
  version: number;
  status: string;
  contentHash: string;
  approvedBy?: string;
  approvedAt?: string;
}

export interface ApplicationSpecState {
  success: boolean;
  projectId: string;
  current: (Record<string, unknown> & {
    status?: string;
    version?: number;
    identity?: { title?: string; transactionCode?: string };
    entities?: Array<{ name: string; label?: string; fields: Array<{ name: string; label?: string; type: string; mandatory?: boolean; provenance?: string }> }>;
    validations?: Array<{ ruleId: string; entity: string; field: string; operator: string; message?: string }>;
    actions?: Array<{ name: string; label?: string; entity: string; fromStatuses?: string[]; toStatus?: string; roles?: string[] }>;
    roles?: Array<{ roleId: string; name?: string }>;
    missingInformation?: Array<{ severity: string; message: string; area?: string }>;
    approvalReadiness?: { canApprove: boolean; blocking: unknown[] };
    completeness?: { score: number };
    workflowSpec?: {
      enabled?: boolean;
      scenarioType?: string;
      standardScenarios?: Array<{ scenarioId: string; name: string; appName?: string }>;
      approvalLevels?: Array<{ level: number; role?: string; agentType: string; mode?: string }>;
      exceptions?: { onReject?: string; escalationDays?: number | null } | null;
    };
    cdsConsumptionSpec?: {
      consumptionPath?: string;
      extensibilityRoute?: string;
      allC1Released?: boolean;
      standardCdsViews?: Array<{ technicalName: string; releaseContract: string; category?: string }>;
      cdsWarnings?: string[];
      dclRestrictions?: Array<{ entity: string; field: string; authObjects?: string[] }>;
    };
  }) | null;
  versions: SpecVersionSummary[];
  latestApprovedVersion: number | null;
  approvedSpecOutdated: { reason: string } | null;
  history: Array<{ action: string; version: number; byName?: string; at: string }>;
}

// ---------------------------------------------------------------- design

export interface ApplicationDesignState {
  success: boolean;
  projectId: string;
  current: {
    version: number;
    contentHash: string;
    sourceSpec: { specId: string; version: number; contentHash: string };
    generatedAt: string;
    design: {
      floorplans: Array<{ entity: string; floorplan: string; rationale: string[] }>;
      pages: Array<{ pageId: string; type: string; entity: string; columns?: string[]; filterFields?: string[]; sections?: Array<{ id: string; title: string; fields?: string[]; table?: { entity: string } }>; actions?: Array<{ name: string; label?: string; roles?: string[]; enabledInStatuses?: string[] }> }>;
      routes: Array<{ name: string; pattern: string; target: string }>;
      deferred: Array<{ item: string; reason: string }>;
      decisions: Array<{ id: string; decision: string; rationale: string; provenance: string }>;
      roleVisibility: Array<{ role: string; actions: string[]; writableEntities: string[] }>;
    };
  } | null;
  versions: Array<{ version: number; contentHash: string; generatedAt: string }>;
  staleAgainstSpec: string | null;
}

// ---------------------------------------------------------------- build / releases / runtime

export interface BuildResult {
  success: boolean;
  steps: Array<{ step: string; status: 'DONE' | 'FAILED'; durationMs: number; code?: string; message?: string }>;
  ui: { appSlug: string; technology: string; validation: string; files: number; lockfile: { status: string }; warnings: Array<{ code: string; message: string }> };
  release: { generationId: string; sourceFingerprint: string; fileCount: number };
}

export interface ReleaseSummary {
  generationId: string;
  sequence: number;
  createdAt: string;
  reason: string;
  specification: { specId: string; version: number; contentHash: string } | null;
  design: { version: number | null; contentHash: string | null } | null;
  ui: { appSlug: string; framework?: string; version?: string } | null;
  sourceFingerprint: string;
  fileCount: number;
  changes: { added: string[]; removed: string[]; modified: string[]; unchangedCount: number };
  customerModifiedFiles: string[];
}

export interface UiState {
  success: boolean;
  generated: boolean;
  config: { appSlug?: string; technology?: string; framework?: { name: string; version: string }; floorplans?: Array<{ entity: string; floorplan: string }>; sourceSpec?: { version: number } } | null;
  validation: { status: string; findings: Array<{ code: string; severity: string; message: string }> } | null;
  files: Array<{ filePath: string; artifactType: string; sizeBytes: number; manualEditStatus: string }>;
  latestRelease: Omit<ReleaseSummary, 'inventory'> | null;
  sourceChangedSinceRelease: boolean;
}

export type RuntimeStatus = 'PREPARING' | 'INSTALLING_DEPENDENCIES' | 'BUILDING_UI' | 'STARTING' | 'RUNNING' | 'STOPPED' | 'FAILED' | 'CRASHED';

export interface RuntimeView {
  runtimeId: string;
  generationId: string;
  specification: { specId: string; version: number; contentHash: string } | null;
  sourceFingerprint: string;
  mode: 'mock' | 'connected';
  status: RuntimeStatus;
  error: { code: string; message: string; phase: string; details?: { log?: string } | null } | null;
  startedAt: string;
  readyAt: string | null;
  appPath: string;
  timings: Record<string, number>;
  runningStatus: {
    mode: string;
    modeLabel: string;
    database: { kind: string; file: string | null; seededOnThisStart: boolean };
    connection: { state: string; services: Array<{ name: string; state: string; reason?: string }> };
  } | null;
  parity: { status: 'VERIFIED' | 'MISMATCH'; releaseFingerprint: string; runningFingerprint: string | null } | null;
  restarts: number;
  logTail: string[];
}

export const RUNTIME_ACTIVE: RuntimeStatus[] = ['PREPARING', 'INSTALLING_DEPENDENCIES', 'BUILDING_UI', 'STARTING'];

export function runtimeContentUrl(projectId: string, appPath: string): string {
  return `${base(projectId)}/application-runtime/content${appPath}`;
}

export const applicationClient = {
  // findings & consent (Sprint 6 / S16-01 endpoints)
  async getConsent(projectId: string): Promise<AiConsentStatusResponse> {
    return parseOrThrow(await authFetch(`${base(projectId)}/evidence/consent`), 'Failed to load AI processing consent status');
  },
  async setConsent(
    projectId: string,
    body: { decision: 'GRANT' | 'REVOKE'; providers?: string[]; scopes?: string[]; statement?: string; grantedOnBehalfOf?: string; reason?: string }
  ): Promise<{ success: boolean; consent: AiProcessingConsent }> {
    return parseOrThrow(await post(`${base(projectId)}/evidence/consent`, body), 'Failed to update AI processing consent');
  },
  async getIntelligence(projectId: string): Promise<EvidenceIntelligence> {
    return parseOrThrow(await authFetch(`${base(projectId)}/evidence-intelligence`), 'Failed to load evidence findings');
  },
  async processAll(projectId: string): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/evidence/process-all`), 'Failed to process evidence');
  },
  async processEvidence(projectId: string, evidenceId: string): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/evidence/${encodeURIComponent(evidenceId)}/process`), 'Failed to process evidence item');
  },
  async reviewFinding(projectId: string, evidenceId: string, findingId: string, body: { decision: FindingDecision; reason?: string; correctedValue?: unknown }): Promise<unknown> {
    return parseOrThrow(await patch(`${base(projectId)}/evidence/${encodeURIComponent(evidenceId)}/findings/${encodeURIComponent(findingId)}`, body), 'Failed to review finding');
  },
  async promoteFinding(projectId: string, evidenceId: string, findingId: string, overrides?: Record<string, unknown>): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/evidence/${encodeURIComponent(evidenceId)}/findings/${encodeURIComponent(findingId)}/promote`, overrides), 'Failed to create requirement');
  },

  // rules validation (S16-04)
  async validateRule(projectId: string, ruleSpec: Record<string, unknown>): Promise<{
    success: boolean;
    valid: boolean;
    definitionValid: boolean;
    configurationValid: boolean;
    executable: boolean;
    errors: string[];
    warnings: string[];
    normalizedRuleSpec: Record<string, unknown> | null;
  }> {
    const res = await post(`${base(projectId)}/rules/validate`, { ruleSpec });
    return res.json();
  },

  // specification (Sprint 7 endpoints)
  async getSpecification(projectId: string): Promise<ApplicationSpecState> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-spec`), 'Failed to load the application specification');
  },
  async generateSpecification(projectId: string): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/application-spec/generate`), 'Failed to generate the specification draft');
  },
  async submitSpecification(projectId: string): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/application-spec/submit`), 'Failed to submit the specification');
  },
  async approveSpecification(projectId: string, approvedOnBehalfOf: string, comment?: string): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/application-spec/approve`, { approvedOnBehalfOf, comment }), 'Failed to approve the specification');
  },
  async rejectSpecification(projectId: string, reason: string): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/application-spec/reject`, { reason }), 'Failed to reject the specification');
  },
  async compareSpecifications(projectId: string, from: number, to: number): Promise<Record<string, unknown>> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-spec/compare?from=${from}&to=${to}`), 'Failed to compare versions');
  },
  async getFunctionalSpec(projectId: string): Promise<{ success: boolean; filename: string; markdown: string }> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-spec/functional-spec`), 'Failed to generate Functional Spec');
  },

  // design (Sprint 8 endpoints)
  async getDesign(projectId: string): Promise<ApplicationDesignState> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-design`), 'Failed to load the application design');
  },
  async generateDesign(projectId: string): Promise<unknown> {
    return parseOrThrow(await post(`${base(projectId)}/application-design/generate`), 'Failed to generate the application design');
  },

  // application build, UI, releases (Sprints 11, 14)
  async buildApplication(projectId: string): Promise<BuildResult> {
    return parseOrThrow(await post(`${base(projectId)}/application-build`), 'Application generation failed');
  },
  async getUiState(projectId: string): Promise<UiState> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-ui`), 'Failed to load the generated application');
  },
  async listReleases(projectId: string): Promise<{ releases: ReleaseSummary[]; currentFingerprint: string; latestReleaseMatchesSource: boolean }> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-releases`), 'Failed to load generation releases');
  },
  async compareReleases(projectId: string, from: string, to: string): Promise<{ added: string[]; removed: string[]; modified: string[]; unchangedCount: number }> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-releases/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`), 'Failed to compare releases');
  },

  // runtime (Sprint 12)
  async getRuntime(projectId: string): Promise<{ runtime: RuntimeView | null }> {
    return parseOrThrow(await authFetch(`${base(projectId)}/application-runtime`), 'Failed to read the runtime status');
  },
  async startRuntime(projectId: string, mode: 'mock' | 'connected' = 'mock'): Promise<{ runtime: RuntimeView; reused: boolean }> {
    return parseOrThrow(await post(`${base(projectId)}/application-runtime/start`, { mode }), 'Failed to start the application');
  },
  async stopRuntime(projectId: string): Promise<{ runtime: RuntimeView | null }> {
    return parseOrThrow(await post(`${base(projectId)}/application-runtime/stop`), 'Failed to stop the application');
  },
  async restartRuntime(projectId: string): Promise<{ runtime: RuntimeView }> {
    return parseOrThrow(await post(`${base(projectId)}/application-runtime/restart`), 'Failed to restart the application');
  },
  async resetRuntimeData(projectId: string): Promise<{ runtime: RuntimeView }> {
    return parseOrThrow(await post(`${base(projectId)}/application-runtime/reset-data`), 'Failed to reset the demo data');
  },

  // export (existing endpoint; CAP-native packaging for spec-driven projects)
  async exportApplication(projectId: string, acknowledgedWarnings = true): Promise<{ filename: string; sizeBytes: number; zipSha256: string; downloadUrl: string; manifest: Record<string, unknown> }> {
    return parseOrThrow(await post(`${base(projectId)}/export`, { acknowledgedWarnings }), 'Export failed');
  }
};
