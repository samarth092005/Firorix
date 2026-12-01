# 19 — Prioritized Implementation Roadmap

**Repository:** `c:\Users\samarth\firorix`  
**Principle:** Smallest safe implementation plan that preserves all working subsystems (`NCC-01`..`NCC-10`) and closes P0 security/decision gaps before expanding discovery and library capabilities.

---

## Phase A — P0 Security, Governance & State-Machine Hardening (Mandatory)
- **Objective:** Eliminate all API state-machine bypasses, SoD bypasses, HMAC auto-repair, and cross-tenant leaks.
- **Requirements Covered:** `REQ-P4-04`, `REQ-P4-05`, `REQ-P4-06`, `REQ-P4-07`, `REQ-P4-08`, `REQ-P4-09`, `REQ-P4-10`, `REQ-P0-03`.
- **Changes:** `CHG-01` through `CHG-08`.
- **DB/API/UI Impact:** Migration `009` (PG RLS on remaining 9 tables + HANA view/length alignment); APIs enforce 403/409 strictly; zero UI breaking changes.
- **Estimated Effort:** **MEDIUM** (4–6 dev days).
- **Acceptance Criteria:** `autoAdvance` & `isEngineOperation` rejected; Lead Architect cannot self-approve; invalid HMACs fail closed; DB `verifyAuditChain` recomputes hashes; all repos use `_getTenantClient`.

## Phase B — P0 Decision Integrity & Error-Handling Fixes (Mandatory)
- **Objective:** Ensure no incomplete catalogue, `403`, or mock/live error can produce a false `NO_MATCH_CONFIRMED` or `ADD_AND_CONFIGURE`/`BUILD` decision.
- **Requirements Covered:** `REQ-P2-01`, `REQ-P2-09`, `REQ-P3-08`, `REQ-P4-02`, `REQ-P4-03`.
- **Changes:** `CHG-09`, `CHG-10`.
- **DB/API/UI Impact:** No DB change; APIs return accurate `403`/`503`/`PENDING_VERIFICATION`.
- **Estimated Effort:** **LOW–MEDIUM** (2–3 dev days).
- **Acceptance Criteria:** `destinationUrl` `ReferenceError` fixed; `403` preserved as `AUTHORIZATION_BLOCKED`; `verifiedCandidates.length === 0` enforces `isComplete && !isBlocked`; `requiredOperations` empty fails closed; `createHandoff` & `recordModernizationAction` invoke `_evaluateBuildPreconditions`.

## Phase C — P1 Frontend Wiring & RBAC Alignment (Mandatory)
- **Objective:** Eliminate remaining `localStore` mocks and hardcoded `ADMIN` user context in the React SPA.
- **Requirements Covered:** `REQ-P0-05`, `REQ-P0-06`.
- **Changes:** `CHG-18`, `CHG-20`.
- **DB/API/UI Impact:** Frontend-only (`router.tsx`, `providers.tsx`, `GeneratedArtifactsPage.tsx`, `SystemDetailPage.tsx`, `CataloguePage.tsx`).
- **Estimated Effort:** **MEDIUM** (3–4 dev days).
- **Acceptance Criteria:** Zero mock `localStore` usage in active routes; `AppProvider` reflects `authService.getUser()`; `allowedRoles` enforced on admin/studio routes.

## Phase D — P1 SAP Fiori Library Pagination, Snapshot Versioning & Auth Investigation
- **Objective:** Reconcile FAL cache/status, fix `1NS`/MCP/XLSX bugs, implement paginated OData sync + snapshot versioning, and resolve authenticated new FAL portal access.
- **Requirements Covered:** `REQ-P1-01`..`REQ-P1-08`.
- **Changes:** `CHG-11`, `CHG-12`, `CHG-13` (blocked pending SAP API/credential verification).
- **External Dependencies:** SAP Universal ID / S-user / official FAL API terms & credentials.
- **Estimated Effort:** **HIGH** (5–8 dev days for `CHG-11`/`CHG-12`; **BLOCKED** for `CHG-13`).

## Phase E — P1 Deep SAP Standard & Z/Y ABAP/DDIC Discovery + Fit-Gap Expansion
- **Objective:** Add read-only ABAP include/source analysis, live DDIC/SU24/SE93 queries, Discovery-phase customer clarification, and Data/Workflow fit-gap dimensions.
- **Requirements Covered:** `REQ-P2-02`, `REQ-P2-04`, `REQ-P2-06`, `REQ-P2-07`, `REQ-P2-08`, `REQ-P3-03`, `REQ-P3-06`, `REQ-P3-07`.
- **Changes:** `CHG-14`, `CHG-15`, `CHG-16`, `CHG-17`.
- **External Dependencies:** Live `S21` / BTP Destination access for integration verification (`REQ-P0-10`, `REQ-P2-10`).
- **Estimated Effort:** **VERY HIGH** (10–15 dev days).

## Phase F — P2 Schema Polish, OpenAPI Sync & Test Hygiene (Optional / Quality)
- **Objective:** Wire `assessment_evidence`, add `generation_jobs` table, regenerate `openapi.json`, and fix `apiIntegration.test.ts` Vitest harness.
- **Requirements Covered:** `REQ-P0-04`, `REQ-P0-07`.
- **Changes:** `CHG-19`.
- **Estimated Effort:** **LOW–MEDIUM** (2–3 dev days).
