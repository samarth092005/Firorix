# 14 — Prioritized Engineering Roadmap

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix`  

This roadmap preserves Fiorify's existing React + Node.js + Dual-DB architecture and focuses strictly on closing verified gaps, hardening quality, and achieving customer-ready enterprise delivery.

---

## Roadmap Summary by Phase

| Phase | Focus | Priority | Complexity |
|---|---|---|---|
| **Phase 0** | Stabilize `test-01` uncommitted edits & fix failing backend subtest(s) | **P0 (Immediate)** | Low |
| **Phase 1** | Formal Playwright Browser E2E Suite (Discovery → Approval → Generation → Export) | **P1 (High)** | Medium |
| **Phase 2** | Live S21 & HANA Cloud Integration Verification (with Basis/BTP Access) | **P1 (High)** | Medium |
| **Phase 3** | Bulk Excel/CSV Inbound Import Pipeline (T-Codes & Requirements) | **P2 (Medium)** | Medium |
| **Phase 4** | Generated UI5 QUnit Test Generation & Build Verification in CI | **P2 (Medium)** | Medium |
| **Phase 5** | Performance & Concurrency Testing (`k6`) | **P3 (Normal)** | Low–Medium |
| **Phase 6** | Optional BTP `mta.yaml` + Managed/Standalone AppRouter for Work Zone | **P3 (Conditional)** | Medium |

---

## Detailed Task Specifications

### Task P0.1 — Reconcile `test-01` Uncommitted Edits & Fix Failing Backend Test(s)
- **Priority:** P0 | **Risk:** Low | **Estimated Complexity:** Low
- **Business Value:** Ensures `test-01` branch is clean, reproducible, and 100% green in CI.
- **Technical Reason:** `git status -s` shows 11 uncommitted files; backend test run observed `db010RestartAndMultiInstance.test.js` subtest failure (`relation "token_revocations" does not exist` warning / subtest failure).
- **Files Likely Modified:** `backend/test/db010RestartAndMultiInstance.test.js`, `backend/src/infrastructure/db/migrations/*`, and the 11 modified studio files.
- **Acceptance Criteria:** `npm run check`, `npm run test:frontend`, and `npm run test:backend` all exit 0 with 0 failures.

### Task P1.1 — Formal Playwright E2E Regression Suite in CI
- **Priority:** P1 | **Risk:** Low | **Estimated Complexity:** Medium
- **Business Value:** Prevents regressions in multi-step customer workflows (login, discovery, fit-gap, Separation of Duties approval, refresh persistence, 1-click Full-Stack Build, ZIP download).
- **Existing Dependency:** `scripts/browser_regression_qa02.mjs`, `.github/workflows/ci.yml`.
- **Files Likely Modified:** `frontend/e2e/*.spec.ts`, `playwright.config.ts`, `.github/workflows/ci.yml`.
- **Acceptance Criteria:** Headless Playwright suite runs in CI against local backend + embedded-postgres and verifies unauthorized approval rejection, rejection comments, and refresh persistence.

### Task P1.2 — Live S21 & SAP HANA Cloud Verification Runbook Execution
- **Priority:** P1 | **Risk:** Medium (External Dependency) | **Estimated Complexity:** Medium
- **Business Value:** Upgrades `BLOCKED BY EXTERNAL DEPENDENCY` items (live S21 ADT/Gateway extraction & BTP HANA Cloud persistence) to `IMPLEMENTED AND VERIFIED`.
- **Existing Dependency:** `backend/scripts/test-live-s21-connectivity.js`, `hanaAdapter.js`, `manifest.yml`.
- **Acceptance Criteria:** Read-only `GET` verification succeeds against S21 Client 200 via Cloud Connector; migrations `001–008` apply cleanly on BTP HANA Cloud.

### Task P2.1 — Bulk Excel/CSV Inbound Import for T-Codes & Requirements
- **Priority:** P2 | **Risk:** Low | **Estimated Complexity:** Medium
- **Business Value:** Allows enterprise customers to upload 100+ legacy T-Codes or requirement spreadsheets instead of manual entry.
- **Existing Dependency:** `xlsx` in `package.json`, `TransactionDiscoveryPage.tsx`, `RequirementsDesigner.tsx`.
- **Files Likely Modified:** `backend/src/routes/discoveryRoutes.js`, `backend/src/generation/routes/generationProjectRoutes.js`, frontend upload modal.
- **Acceptance Criteria:** Validates file size/extension, parses rows, reports row-level errors, and persists valid records with audit logging.

### Task P2.2 — Concrete Generated UI5 QUnit Assertions & `ui5 build` Verification
- **Priority:** P2 | **Risk:** Low | **Estimated Complexity:** Medium
- **Business Value:** Ensures exported Fiori ZIPs include real runnable QUnit tests (not just an HTML shell) and pass `ui5 build` in isolated CI verification.
- **Files Likely Modified:** `backend/src/generation/fiori/fioriGeneratorEngine.js`, `backend/test/gen06FioriElementsGenerator.test.js`.
- **Acceptance Criteria:** Exported ZIP passes `npm install` + `ui5 build` + QUnit test execution in an isolated temp directory.

### Task P3.1 — `k6` Load & Concurrency Testing
- **Priority:** P3 | **Risk:** Low | **Estimated Complexity:** Low–Medium
- **Business Value:** Validates p95 latency and connection pool (`max: 20`) stability under concurrent users.
- **Acceptance Criteria:** `k6` script tests `/api/v1/health`, `/api/v1/tcode-search`, and `/api/v1/generation/projects` with defined SLO thresholds.

### Task P3.2 — Conditional `mta.yaml` + AppRouter (Only If Work Zone Required)
- **Priority:** P3 (Conditional) | **Risk:** Medium | **Estimated Complexity:** Medium
- **Business Value:** Enables SAP Build Work Zone launchpad hosting and HTML5 App Repo integration.
- **Technical Reason:** Not needed for standalone Cloud Foundry hosting (`manifest.yml` + `staticSpaHandler.js` already work), so build only if a customer explicitly requires Work Zone.
