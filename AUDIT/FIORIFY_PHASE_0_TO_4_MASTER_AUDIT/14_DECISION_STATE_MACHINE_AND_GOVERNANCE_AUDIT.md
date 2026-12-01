# 14 — Decision State Machine and Governance Audit (Phase 4)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Assessment & Generation Project state machines, backend API enforcement, RBAC, Separation of Duties (SoD), HMAC signatures, and audit integrity.

---

## 1. State Machine Audit

Fiorify maintains two primary state machines:
1. **Assessment Lifecycle** (`backend/src/services/assessment/assessmentConstants.js`): 9 states (`DRAFT`, `DISCOVERED`, `IN_REVIEW`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `GENERATION_READY`, `ARCHIVED`, etc.).
2. **Generation Project Lifecycle** (`backend/src/generation/contracts/generationProjectContract.js`, `generationProjectLifecycle.js`): 16 states (`DRAFT`, `REQUIREMENTS_CONFIRMED`, `DATA_MODEL_DESIGNED`, `ARCHITECTURE_LOCKED`, `GENERATED`, `VALIDATED`, `EXPORTED`, `ARCHIVED`, etc.).

### Table 4D — State Transition Matrix (Observed Gaps)

| Current state | Requested action | Expected state | Existing support | Gap |
|---|---|---|---|---|
| `DRAFT` (Assessment) | `PUT /api/v1/assessments/:id` with `{ lifecycleStatus: 'APPROVED', autoAdvance: true }` | **Rejected (409/403)** | **Bypassed** (`assessmentStore.js:907-923, 1041-1057`) | `autoAdvance` skips `ALLOWED_TRANSITIONS` and `PUT` has no `requireRole` |
| `DRAFT` (Project) | `PATCH /api/v1/generation/projects/:id` with `{ lifecycleStatus: 'EXPORTED', isEngineOperation: true }` | **Rejected (409/403)** | **Bypassed** (`generationProjectRoutes.js:471`, `generationProjectLifecycle.js:158-169`) | `isEngineOperation` is not in `PROTECTED_SECURITY_FIELDS`, bypassing `ALLOWED_PROJECT_TRANSITIONS` & `PHASE_1_BLOCKED_TARGET_STATES` |
| `ARCHIVED` (Project) | `PATCH` update in DB mode | **Rejected (Read-only)** | **Bypassed in DB mode** (`generationProjectStore.js:303-306`) | Delegates directly to `repository.updateProject()` before `ARCHIVED` or transition checks |
| `DRAFT` (Project) | `submitForReview` / `processApproval` (`SpecificationVersioningService`) | Valid lifecycle state | **Mismatched states** (`REQUIREMENTS_REVIEW`, `APPROVED_FOR_GENERATION`) | Neither state exists in `LIFECYCLE_STATUSES` or `ALLOWED_PROJECT_TRANSITIONS` |
| Any (Project) | `POST .../abap/generate` or `fiori/generate` | Requires `APPROVED_FOR_GENERATION` & readiness gates | **Not enforced** (`abapGeneratorEngine.js:37`, `fioriGeneratorEngine.js:26`) | Generators do not call `GenerationReadinessEngine.evaluateReadiness()` or check approval |

---

## 2. Backend API Bypass Assessment

### Table 4E — API Bypass Assessment

| API route | Current validation | Bypass possibility | Severity | Required correction |
|---|---|---|---|---|
| `PUT /api/v1/assessments/:id` | `sanitizeProtectedFields` | **No `requireRole`; `autoAdvance` & `isOverride` not stripped; bypasses `ALLOWED_TRANSITIONS`** | **CRITICAL (P0)** | Add `requireRole`, strip `autoAdvance`/`isOverride`, enforce `ALLOWED_TRANSITIONS` |
| `POST /api/v1/assessments/:id/archive` | None | **No `requireRole`; omits `currentUser` (`assessmentRoutes.js:228-237`)** | **HIGH (P0)** | Add `requireRole`, pass `currentUser` |
| `GET /api/v1/assessments/summary` | Auth only | **Calls `getSummary()` with no `tenantId` — cross-tenant count leak (`L175`)** | **HIGH (P0)** | Scope `getSummary` by `currentUser.tenantId` |
| `POST /api/v1/assessments/:id/modernization-action` | Auth only | **No `requireRole`; does not invoke `_evaluateBuildPreconditions()`** | **HIGH (P0)** | Add `requireRole` & precondition check |
| `POST /api/v1/generation/handoff` | Auth only | **No `requireRole`; skips `_evaluateBuildPreconditions()` & catalogue completeness** | **HIGH (P0)** | Add `requireRole` & precondition/completeness check |
| `PATCH /api/v1/generation/projects/:id` | `GENERATION_MANAGE` | **Client can pass `isEngineOperation: true` to force `lifecycleStatus: 'EXPORTED'`** | **CRITICAL (P0)** | Add `isEngineOperation` to `PROTECTED_SECURITY_FIELDS`; strip from HTTP bodies |
| `POST /api/v1/discovery/executions` | Auth only | **No `requireRole` (`VIEWER` can trigger discovery executions)** | **MEDIUM (P1)** | Add `requireRole` / `requirePermission` |

---

## 3. Governance & Approval Assessment

### Table 4F — Governance Assessment

| Control | Exists? | Backend-enforced? | Evidence | Missing work |
|---|---|---|---|---|
| **Separation of Duties (SoD)** | Partial | **Bypassed** | `assessmentStore.js:945, 1080` skips SoD if `isAuthorizedAdmin(userContext)` (which includes `LEAD_ARCHITECT`); `createHandoff`, `processApproval`, `approveDeploymentPlan` have **no** SoD check | Enforce `createdBy !== approverId` across all 4 approval flows |
| **Lead Architect Approval & HMAC** | Partial | **Auto-repaired / Buggy** | `generationProjectService.js:142-202` **auto-re-signs** missing/invalid HMAC signatures; `specificationVersioningService.js:255,346` signs with `user.id` but verifies with `row.approver` (display name); `generationHandoffStore.js:390-405` overwrites original approver signature & reads `undefined` `signed.manifestHash` | Remove HMAC auto-repair (fail closed); align `approverIdentifier`; preserve original approver signature |
| **Evidence & Artifact Hashes** | Yes | Yes | `ArtifactRegistry` SHA-256 `checksum`/`inputSnapshotHash`; `ExportManager` `manifestSha256`/`zipSha256` | `ExportManager._assertAdmin()` allows `SAP_CONSULTANT`/`APPROVER` |
| **Audit Chain Integrity** | Partial | **Shallow in DB mode** | `assessmentStore.js:1322-1343` & `securityAuditLogger.js:196-220` only check `previousHash` links in DB mode and **skip** recomputing `integrityHash` | Recompute & verify `integrityHash` in DB mode |
| **Reapproval on Material Changes** | Partial | Manual flag only | `AssessmentStore.update()` & `AssessmentRepository.update()` do **not** auto-invalidate `leadArchitectApproval` or increment `version` when `requirement`/`identifiedGaps`/`fitGapScore` change; `AssessmentRepository.update()` drops approval fields | Auto-invalidate approval on material edit; persist all approval fields in `AssessmentRepository.update()` |
| **Idempotency & Restart Recovery** | Partial | **Broken in DB mode** | `generationHandoffStore.js:308-316` checks only in-memory `_handoffs`; `deploymentOrchestrationService.js:486` ignores `idempotencyKey` in DB; `createProjectFromHandoff` lacks lock (>500 projects) | Query DB repository for idempotency keys; add per-assessment lock |
