# 12 — Gap Analysis

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix`  

---

## 1. Summary of Missing, Partial, Simulated & Unverified Capabilities

| Gap ID | Area | Current State | Classification | Impact |
|---|---|---|---|---|
| **GAP-01** | **Live SAP S21 & HANA Cloud Verification** | Connectivity & HANA adapters are implemented, but live S21 (ADT/Gateway) and live BTP HANA Cloud execution could not be verified offline. | `BLOCKED BY EXTERNAL DEPENDENCY` | Cannot prove live customer S/4HANA extraction or BTP HANA runtime behavior without VPN/Cloud Connector & BTP bindings. |
| **GAP-02** | **Formal Playwright Browser E2E Suite** | Ad-hoc scripts (`scripts/browser_regression_qa02.mjs`) exist, `@vitest/browser-playwright` is in lockfile, but no CI-integrated Playwright E2E suite tests login, discovery, approval/rejection, workspace lock/unlock, and ZIP export end-to-end. | `MISSING` | UI regressions across multi-step user journeys are not caught automatically in CI. |
| **GAP-03** | **Direct SAP Deployment Workspace** | `DeploymentWorkspaceView.tsx` renders an `"On Hold · Coming Soon"` screen; `_LegacyDeploymentWorkspaceView` is commented/unexported. | `PARTIALLY IMPLEMENTED` | Intentional safety hold; customers must import ABAP via abapGit/ADT and deploy UI5 manually. |
| **GAP-04** | **Bulk Excel/CSV Inbound Import UI** | `xlsx` is installed and used in scripts/exports, but there is no end-user UI + validated API endpoint to bulk-upload T-Code lists or requirements spreadsheets. | `PARTIALLY IMPLEMENTED` | Enterprise customers with 100+ T-Codes must enter/discover them one by one. |
| **GAP-05** | **Performance / Load Testing (`k6`)** | No `k6` or automated load/concurrency test suite exists in `backend/test/` or CI. | `MISSING` | Concurrent multi-user behavior on Discovery & Generation APIs is unmeasured. |
| **GAP-06** | **BTP MTA + AppRouter Packaging** | `manifest.yml` deploys a single CF Node.js app serving `frontend/dist/`. No `mta.yaml` or `@sap/approuter` module exists at root. | `MISSING` (Optional) | Required only if customer mandates SAP Build Work Zone / Managed HTML5 App Repo integration. |
| **GAP-07** | **Generated UI5 QUnit Test Depth** | `fioriGeneratorEngine.js` generates a minimal `unitTests.qunit.html` shell without concrete QUnit assertions for the generated entities. | `PARTIALLY IMPLEMENTED` | Generated UI5 projects have a test placeholder rather than ready-to-run unit tests. |
| **GAP-08** | **Uncommitted Local Edits on `test-01`** | 11 files in `backend/src/generation/` and `frontend/src/features/generation/` have uncommitted changes in the working tree. | `IMPLEMENTED BUT NOT VERIFIED` (in Git HEAD) | Risk of drift between `test-01` HEAD and local workspace if not reviewed and committed cleanly. |
