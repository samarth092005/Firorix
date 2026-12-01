# 13 — Recommendation Engine and Decision Architecture Audit (Phase 4)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Canonical outcomes (`ADD_AND_CONFIGURE`, `BUILD`), decision preconditions, critical decision rules, three-scenario matrix, and parity tests.

---

## 1. Recommendation Engine Inventory

`RecommendationEngine` (`backend/src/engine/recommendationEngine.js`) enforces exactly two canonical business outcomes (`BUSINESS_OUTCOMES.ADD_AND_CONFIGURE`, `BUSINESS_OUTCOMES.BUILD`) and three non-business governance states (`GOVERNANCE_STATES.REVIEW`, `PENDING_VERIFICATION`, `INSUFFICIENT_EVIDENCE`). Legacy `EXTEND` records are normalized via `resolveLegacyExtendRecord()` (`backend/src/services/assessmentStore.js:148` and `AssessmentRepository.getById:314`).

### Table 4A — Recommendation Engine

| Capability | Status | Existing file/function | Current behavior | What works | Missing functionality | Required changes |
|---|---|---|---|---|---|---|
| **Canonical Outcome Enforcement** | YES | `RecommendationEngine.generate()` (`recommendationEngine.js`) | Returns only `ADD_AND_CONFIGURE` or `BUILD` for business outcomes; otherwise `REVIEW` / `PENDING_VERIFICATION` / `INSUFFICIENT_EVIDENCE` | Strict separation of business outcome vs governance hold | None | Preserve |
| **Legacy `EXTEND` Normalization** | YES | `resolveLegacyExtendRecord()` (`assessmentStore.js:148`), `AssessmentRepository.getById` (`L314`) | Maps `EXTEND` -> `BUILD` (critical gap + BUILD approval), `ADD_AND_CONFIGURE` (verified standard), or `REVIEW` | Prevents legacy `EXTEND` leak | None | Preserve |
| **Path A & Path B Build Preconditions** | PARTIAL | `_evaluateBuildPreconditions()` (`recommendationEngine.js:604-877`) | Evaluates **9 preconditions** across Path A (candidate exists) and Path B (zero matches) | Blocks `BUILD` when requirements are `"TBD"` or search incomplete | Only 9 of 12 preconditions; **bypassed** by `recordModernizationAction()` (`assessmentStore.js:1567`) and `createHandoff()` (`generationHandoffStore.js:113`) | Enforce `_evaluateBuildPreconditions` at action & handoff boundaries; align to 12 preconditions |
| **Staleness & Reapproval** | PARTIAL | `recommendationEngine.js:287-305, 473-491`, `generationProjectService.js:174-210` | Checks boolean `isStale`, `materialRequirementsChanged`, `expiresAt`, `assessmentVersion` | Blocks stale/modified approvals when flags are set | No timestamp TTL check on `lastAssessed`/`retrievalTimestamp`; `AssessmentStore.update()` does **not** auto-invalidate approval on material edits | Add TTL check; auto-invalidate `leadArchitectApproval` on material edit |

---

## 2. Decision Preconditions

### Table 4B — Decision Preconditions

| Precondition | Exists? | Backend-enforced? | Evidence source | Gap | Required correction |
|---|---|---|---|---|---|
| **1. Transaction Validity** | Yes | Yes (Path A/B #1) | `TransactionDiscoveryEngine` | Mock-mode `NOT_FOUND` returns `success: true` | Fix mock-mode `NOT_FOUND` flag |
| **2. Namespace (Standard vs Z/Y)** | Yes | Yes | `EvidenceClassifier` | `normalizeAssessmentRecord` (`L291`) falls back to prefix-only without TADIR check | Use `EvidenceClassifier` consistently |
| **3. SAP Discovery** | Yes | Yes (Path B #9) | `programName`, `packageName`, `VERIFIED` | Live mode tags snapshot fallbacks as `LIVE_SAP` | Fix per-item provenance tagging |
| **4. Catalogue Completeness** | Partial | Path B #2 only | `COMPLETED_ZERO_MATCHES` | Path A & `createHandoff()` do not check completeness; `>=250` threshold too weak | Enforce completeness on Path A, all-filtered-out, & `createHandoff()` |
| **5. Functional Fit** | Yes | Yes (Path A #3, #4, #8) | `FitGapAssessmentEngine` | Missing Data & Workflow dimensions | Add Data & Workflow dimensions |
| **6. Release Compatibility** | Yes | Yes (Path A #9, Path B #2) | `targetRelease`, `releaseCompatibility` | None | Preserve |
| **7. Requirements** | Yes | Yes (Path A/B #1, #4) | Non-placeholder check (`tbd\|n/a\|none\|placeholder\|test`) | Not enforced in `createHandoff()` directly if bypassed | Enforce via `_evaluateBuildPreconditions` |
| **8. Data Model** | Partial | No (Discovery) / Yes (Studio) | Studio `DataModelService` | Not extracted from live DDIC in Discovery | Extract DDIC entities in Discovery |
| **9. Dependencies** | Partial | Yes (Path A/B #5) | Gateway / ADT / `uiTechnology` | Missing FM/class/BAdI dependencies in Discovery | Expand ABAP dependency extraction |
| **10. Authorization** | Partial | Partial | Static SU24 / optional PFCG | Generic `S_TCODE` fallback not blocked as `PENDING_VERIFICATION` | Distinguish verified SU24/PFCG from fallback |
| **11. Approval** | Partial | Partial | `leadArchitectApproval` | Bypassed by `PUT /assessments/:id` `autoAdvance` & Lead Architect SoD bypass | Close `autoAdvance` & SoD bypasses |
| **12. Input Version / Freshness** | Partial | Partial | `assessmentVersion`, `isStale` boolean | No automatic timestamp TTL or auto-invalidation on edit | Add TTL & auto-invalidation |

---

## 3. Three-Scenario Decision Matrix

### Table 4C — Three-Scenario Decision Matrix

| Scenario | Expected decision | Current decision | Status | Incorrect behavior | Required modification |
|---|---|---|---|---|---|
| **Case 1: Standard T-Code + Suitable Fiori App** | `ADD_AND_CONFIGURE` | `ADD_AND_CONFIGURE` | YES | None (when live/fixture evidence present) | Preserve |
| **Case 2: Standard T-Code + No Suitable App** | `BUILD` (when evidence sufficient) | `REVIEW` / `CLASSIC_GUI_FALLBACK` (or `BUILD` with explicit critical gap + approval) | PARTIAL | If weak candidates exist and are filtered out, `NO_MATCH_CONFIRMED` skips completeness check; `WEBGUI_BRIDGE` defaults to `CLASSIC_GUI_FALLBACK` | Fix no-match completeness guard; route verified Case 2 to `BUILD` |
| **Case 3: Z*/Y* Customer T-Code** | `BUILD` (after custom evidence + clarification) | `BUILD` (if `COMPLETED_ZERO_MATCHES` + approval) or `REVIEW` | PARTIAL | Can proceed to `BUILD` without live ABAP/DDIC analysis or Discovery-phase customer clarification | Add ABAP/DDIC & Discovery clarification gate |

---

## 4. Decision Test Matrix

### Table 4G — Decision Test Matrix

| Test ID | Scenario | Expected outcome | Existing test? | Actual execution result | Missing test |
|---|---|---|---|---|---|
| **SCN-01..02** | Standard candidate (no/config-only gap) | `ADD_AND_CONFIGURE` | Yes (`engineParityScenarios.json`, `engineDecisionParity.test.ts`) | **PASSED** (14/14 frontend parity tests) | None |
| **SCN-03..04** | Critical gap / `ZPAY_CUSTOM` zero-match + approval | `BUILD` | Yes (`engineDecisionParity.test.ts`, `recQaDecisionValidation.test.js`) | **PASSED** (frontend) / Backend running | None |
| **SCN-05..14** | Incomplete discovery, stale, `"TBD"`, pending approval, cross-assessment reuse, `materialRequirementsChanged` | `REVIEW` / `INSUFFICIENT_EVIDENCE` | Yes (`engineDecisionParity.test.ts`) | **PASSED** (frontend) | Tests for `autoAdvance` bypass, TTL staleness, & `createHandoff` precondition enforcement |
