# 12 — Functional Fit-Gap Audit (Phase 3)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Multi-dimensional fit-gap assessment (`FitGapAssessmentEngine`), candidate evaluation, explainability, and Phase 3 test coverage.

---

## 1. Fit-Gap Dimensions Audit

`FitGapAssessmentEngine` (`backend/src/engine/fitGapAssessmentEngine.js`) evaluates **10 weighted dimensions** (plus `evidenceCompleteness` as a meta-dimension), mapped to 5 legacy summary scores (`functional`, `technical`, `release`, `ux`, `cleanCore`).

### Table 3B — Fit-Gap Dimensions

| Dimension | Status | Existing logic | Evidence source | Missing logic | Required changes |
|---|---|---|---|---|---|
| **Functional Fit** | YES | `_evaluateFunctionalCoverage` (`weight: 0.25`) | `requiredCapabilities` vs `candidateApp` capabilities | Defaults to score 70 (`PENDING_VERIFICATION`) if empty (safe) | Preserve |
| **Data Fit (Entities & Fields)** | **NO** | None | None | **No dedicated Data Fit dimension** comparing SAP DDIC/business entities & required fields against Fiori OData EDMX entities | Add `dataModelAlignment` dimension |
| **Action Fit (CRUD / Approve)** | PARTIAL | `_evaluateTechnicalIntegrationReadiness` (`weight: 0.12`) | `requiredOperations` | **Bug (`L713`)**: Defaults to `score = 100` & `VERIFIED_FIT` when `requiredOperations` is empty | Fail closed (`PENDING_VERIFICATION`) when `requiredOperations` is empty |
| **Workflow Fit** | **NO** | None | None | **No dedicated Workflow Fit dimension** evaluating process transitions, approvals, or Flexible Workflow | Add `workflowAlignment` dimension |
| **Technical Fit** | YES | `_evaluateTechnicalIntegrationReadiness` (0.12) + `_evaluateODataGatewayReadiness` (0.10) | Gateway active services, Z-alias check, OData metadata | Relies on snapshot if Gateway failed silently | Fix Gateway silent fallback |
| **Release Fit** | YES | `_evaluateReleaseCompatibility` (`weight: 0.07`) | Target SAP release vs `productVersion` | None | Preserve |
| **Authorization Fit** | YES | `_evaluateAuthorizationAndRoles` (`weight: 0.08`) | `businessRole`, `authorizationObjects` | Static SU24 defaults unless live role extraction wired | Wire live SU24/PFCG |
| **Deployment Fit** | YES | `_evaluateOperationalAndDeploymentReadiness` (`weight: 0.06`) | SICF/Gateway activation, `deploymentType` | None | Preserve |
| *(Additional Existing)* | YES | `_evaluateBusinessProcessAlignment` (0.10), `_evaluateUxAppTypeSuitability` (0.08), `_evaluateExtensibilityAndCustomization` (0.08), `_evaluateCleanCoreAlignment` (0.06), `_evaluateEvidenceCompleteness` | Assessment inputs & evidence metadata | N/A | Preserve |

---

## 2. Candidate Assessment Fixtures (Observed in Repo)

### Table 3C — Candidate Assessment (From `shared/test-fixtures/engineParityScenarios.json` & `standardFioriApps.json`)

| Candidate | App ID | Functional fit | Technical fit | Release fit | Mandatory gaps | Final suitability |
|---|---|---|---|---|---|---|
| **Create Purchase Order** (`ME21N` — `SCN-01`) | `F0842A` | Verified (`VERIFIED_FIT`) | Verified | Verified (`S/4HANA 2023`) | None | `ADD_AND_CONFIGURE` |
| **Manage Purchase Orders** (`ME21N` — `SCN-02`) | `F0842A` | Partial (config-only gap) | Verified | Verified | None (optional/config only) | `ADD_AND_CONFIGURE` |
| **Standard App w/ Critical Gap** (`SCN-03`) | `F0842A` | Insufficient | Verified | Verified | Critical functional gap + `BUILD` approval | `BUILD` |
| **Custom T-Code (`ZPAY_CUSTOM` — `SCN-04`)** | None (`COMPLETED_ZERO_MATCHES`) | N/A (custom) | S/4HANA RAP/OData V4 feasible | Verified | All standard apps unsuitable | `BUILD` |

---

## 3. Phase 3 Test Coverage

### Table 3G — Test Coverage

| Test ID | Scenario | Expected outcome | Existing test | Executed? | Actual result | Missing test |
|---|---|---|---|---|---|---|
| **P3-T1** | Matching & Fit-Gap Engine V2 (`d3MatchingFitGap.test.js`, `fitGapAssessmentEngineV2.test.js`, `s5MatchingFitGapEngine.test.js`) | Weighted scoring, deterministic ranking, 10 dimensions, guardrails | Yes | Running in `npm run test:backend` | See `05_TESTING_AND_QUALITY_AUDIT.md` | Test for all-candidates-filtered-out no-match bypass (`L241-281`) |
| **P3-T2** | Empty `requiredOperations` in `FitGapAssessmentEngine` | Should not score 100 `VERIFIED_FIT` | **No** | No | N/A | Regression test for `L713` |
| **P3-T3** | Data & Workflow Fit-Gap dimensions | Dedicated entity/field & workflow evaluation | **No** | No | N/A | Unit tests once dimensions are added |
| **P3-T4** | Frontend Discovery & Matching Master (`discoveryMatchingMaster.test.ts`, `catalogue.test.ts`) | Frontend matching & catalogue filtering | Yes | **Yes** (`npm run test:frontend`) | **PASSED** (`discoveryMatchingMaster`: 3/3, `catalogue`: 14/14) | Pagination & FAL upload UI tests |
