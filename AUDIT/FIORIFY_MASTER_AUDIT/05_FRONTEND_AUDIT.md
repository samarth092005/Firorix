# 05 — Frontend Audit

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix\frontend`  
**Stack:** React 18.3.1, TypeScript 5.5.3, Vite 5.4.1, `react-router-dom` 6.28.0, `lucide-react`, `jspdf`  

---

## 1. Architecture & Build Verification

- **Static Typecheck (`tsc --noEmit`):** **PASSED** (0 errors).
- **Production Build (`vite build`):** **PASSED** (2,072 modules transformed in 14.76s, code-split lazy chunks verified).
- **Unit/Component Tests (`vitest run --run`):** **PASSED** (21 test files, 218 tests passed).

---

## 2. Routing & Navigation Inventory (`frontend/src/app/router.tsx`)

| Route | Component | Auth Guard | Status |
|---|---|---|---|
| `/`, `/landing` | `LandingPage` | Public | `IMPLEMENTED AND VERIFIED` |
| `/login` | `LoginPage` | Public | `IMPLEMENTED AND VERIFIED` |
| `/overview` | `OverviewPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/transaction-discovery` | `TransactionDiscoveryPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/catalogue`, `/catalogue/:id` | `CataloguePage`, `AppDetailPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/assessment-results/:id` | `AssessmentResultsPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/assessment-history` | `AssessmentHistoryPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/generation-studio` | `GenerationStudioPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/system-configuration` | `SystemConfigurationPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/system-configuration/mcp`, `/mcp` | `McpManagementPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| `/settings` | `SettingsPage` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |
| Legacy redirects (`/dashboard`, `/systems`, `/explorer`, `/jobs`) | `<Navigate>` / `ContextualAssessmentRedirect` | `ProtectedRoute` | `IMPLEMENTED AND VERIFIED` |

---

## 3. Generation Studio UI Audit (`GenerationStudioPage.tsx`)

- **URL-Driven Refresh Persistence:** Active `projectId` and `view` are synced to URL search params (`?projectId=...&view=...`), so browser refresh reloads the exact project and active stage from the backend.
- **6-Stage Single-Row Pipeline (`StudioNavigation.tsx`):**
  1. `Requirements` (`RequirementsDesigner.tsx`)
  2. `CDS Model` (`DataModelDesigner.tsx`)
  3. `Architecture & Gates` (`ArchitectureAndGatesView.tsx` — zoomable cards for RAP Blueprint & 13-Gate Lifecycle)
  4. `Build` (`BuildWorkspaceView.tsx` — zoomable cards for ABAP Generator & Fiori UI Generator + 1-click Full-Stack Build)
  5. `Live Preview` (`PreviewValidationView.tsx` + `PreviewCopilotDrawer.tsx`)
  6. `Export & Connect` (`ReviewExportView.tsx` + `DeploymentWorkspaceView.tsx`)
- **View Modes:** Supports `TECHNICAL` and `BUSINESS` view modes (hiding technical CDS/Architecture stages in Business mode).

---

## 4. Findings, UX Gaps & Observations

1. **Intentional Placeholder / Hold Screen (`DeploymentWorkspaceView.tsx`):**
   - `DeploymentWorkspaceView` renders a static `"On Hold · Coming Soon — Direct SAP DEV Deployment is Currently On Hold"` card directing users to `Review & ZIP Export`. The original `_LegacyDeploymentWorkspaceView` (with Preflight, Compatibility, Plan, Execution, Verification tabs) is retained in the same file but not exported as active.
   - *Assessment:* Appropriate for the Zero-Write SAP boundary, though customers expecting BTP Cloud Foundry deployment automation should see clear BTP/abapGit runbook guidance.
2. **Legacy / Secondary Components:**
   - `AssessmentWorkspacePage.tsx` (0.55 kB chunk) and `GeneratedArtifactsPage.tsx` exist as secondary/legacy routes alongside the primary `AssessmentResultsPage` and `GenerationStudioPage`.
3. **Uncommitted Working Tree Changes (Branch `test-01`):**
   - `GenerationStudioPage.tsx`, `BuildWorkspaceView.tsx`, `DataModelDesigner.tsx`, `LaunchpadView.tsx`, `StudioHeader.tsx`, and `StudioNavigation.tsx` currently have uncommitted local edits on `test-01`.
4. **No Automated Browser E2E Suite in CI:**
   - Component tests run in Vitest, and ad-hoc scripts exist (`scripts/browser_regression_qa02.mjs`), but there is no Playwright E2E suite in `.github/workflows/ci.yml` verifying real browser click-throughs, error toasts, or unauthorized approval blocks.
5. **Rewriting React to SAPUI5:**
   - **NOT RECOMMENDED.** The React + TypeScript + Vite architecture is clean, fast, well-tested (218 passing tests), and already uses Fiori Horizon–aligned UX patterns. Rewriting it to SAPUI5 would add zero customer value.
