# 11 — Standard Fiori Matching Audit (Phase 3)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Candidate discovery, weighted matching, catalogue completeness, no-match validation, and Case 1/2/3 scenario routing.

---

## 1. Matching Engine Inventory

### Table 3A — Matching Engine

| Capability | Status | Existing file/function | Current behavior | What works | Missing logic | Required changes |
|---|---|---|---|---|---|---|
| **Candidate Discovery** | PARTIAL | `OfficialFioriCatalogueAdapter.searchApps()` (`officialFioriCatalogueAdapter.js:469-712`) | Searches local cache + `STANDARD_TRANSACTION_CATALOG` + optional live FAL (`substringof` on `AppName`) | T-Code successor resolution, `Z/Y` skip (`L533`), WebGUI fallback synthesis | Hardcoded `limit: 50` in `FioriMatchingEngine.match()` (`L192`) without pagination or release-scope pre-filter | Enforce full pagination/release filtering when confirming no-match |
| **Weighted Scoring & Ranking** | YES | `FioriMatchingEngine.match()` & `evaluateCandidate()` (`fioriMatchingEngine.js`) | Scores 5 dimensions (`tcodeRelationship: 30`, `functionalFit: 25`, `technicalFit: 25`, `businessContext: 10`, `releaseCompatibility: 10`) | Deterministic tie-breaking (`L213-221`), excludes `isCustom`/`isSynthesizedWebGui` | Data & Workflow fit not scored | Add Data & Workflow sub-scores |
| **Match Classifications** | PARTIAL | `MATCH_CLASSIFICATIONS` (`matchingConstants.js`) | Uses `VERIFIED_SUCCESSOR`, `POTENTIAL_ALTERNATIVE`, `WEAK_CANDIDATE`, `NO_MATCH_CONFIRMED`, `NO_MATCH_PENDING`, `DISCOVERY_BLOCKED`, `INSUFFICIENT_EVIDENCE`, `PENDING_VERIFICATION` | Prevents weak/partial candidates from masquerading as verified successors | `FULL_MATCH` and `NO_SUITABLE_MATCH` do not exist verbatim (`PARTIAL_MATCH` is only an alias to `POTENTIAL_ALTERNATIVE`) | Document canonical aliases or map cleanly in API responses |
| **Explainability** | YES | `evaluateCandidate()` (`fioriMatchingEngine.js`) | Emits `matchingReasons`, `positiveFactors`, `negativeFactors`, `functionalGaps`, `technicalGaps`, `missingEvidence`, `conflicts`, `assumptions`, `verificationRequirements` | Detailed rationale per candidate | None | Preserve |

---

## 2. Catalogue Completeness & No-Match Validation

### Table 3D — Catalogue Completeness

| Validation rule | Existing support | Status | Missing functionality | Required changes |
|---|---|---|---|---|
| **Complete Catalogue Snapshot** | `getCompletenessMetadata()` (`officialFioriCatalogueAdapter.js:724-782`) | **PARTIAL / BROKEN** | Marks `completenessState = 'COMPLETE'` if `isExportImported && totalRecords >= 250`, despite `totalExpectedRecords = 16000` (and cache currently has 32 vs status 272) | Require `totalRecords >= expectedTotal` (or verified OData `$inlinecount`) and `status.json` reconciliation |
| **Pagination Completed** | None in `queryLibrary` | **NO** | `queryLibrary` only passes `$top`; `match()` uses `limit: 50` | Implement `$skip`/`__next` pagination loop & track `paginationComplete` |
| **Release Scope Verified** | `evaluateReleaseCompatibility()` (`L907-960`) | PARTIAL | Evaluates per-candidate after `searchApps`, not as a search-completeness precondition | Record `targetRelease` in search query audit |
| **No Blocking Auth/Network Failures** | `FioriMatchingEngine.match()` (`L91-183`) | PARTIAL | Checked when `candidateApps.length === 0`, **bypassed** when `candidateApps.length > 0` but all are filtered out (`L241-281`) | Apply `isBlocked` & `completeness.isComplete` guard on `verifiedCandidates.length === 0` branch (`L241-281`) |

### Table 3E — No-Match Validation

| Rule | Existing implementation | Status | Failure scenario | Required correction |
|---|---|---|---|---|
| **Zero-Candidate Guard** | `fioriMatchingEngine.js:91-183` | YES | Returns `DISCOVERY_BLOCKED` on 403/network error, `NO_MATCH_PENDING` on incomplete catalogue, `NO_MATCH_CONFIRMED` only when `COMPLETE` | Preserve |
| **All-Candidates-Filtered-Out Guard** | `fioriMatchingEngine.js:241-281` | **NO (Bug)** | If `candidateApps.length > 0` (e.g., all `INCOMPATIBLE` or `WEAK_CANDIDATE`) and `verifiedCandidates.length === 0`, falls through to `NO_MATCH_CONFIRMED` without checking `isBlocked` or `completeness.isComplete` | Check `isBlocked` and `catalogueCompleteness.isComplete` before returning `NO_MATCH_CONFIRMED` |
| **Mock-Mode `NOT_FOUND` Alignment** | `transactionDiscoveryEngine.js:366-404` vs `discoveryRoutes.js:352, 732` | **NO (Bug)** | Mock mode returns `success: true, exists: false, verificationStatus: 'NOT_FOUND'`, bypassing `discoveryRoutes` `!success` check | Return `success: false` or check `verificationStatus === 'NOT_FOUND'` in `discoveryRoutes` |

---

## 3. Scenario Routing

### Table 3F — Scenario Routing

| Scenario | Expected outcome | Current behavior | Status | Gap | Required change |
|---|---|---|---|---|---|
| **Case 1 (Standard T-Code + Suitable App)** | `ADD_AND_CONFIGURE` | `searchApps` resolves `fioriSuccessors`, `FioriMatchingEngine` classifies `VERIFIED_SUCCESSOR`, `FitGapAssessmentEngine` scores 10 dimensions | YES | Data & Workflow fit dimensions absent | Add Data & Workflow dimensions |
| **Case 2 (Standard T-Code + No Suitable App)** | Complete `BUILD` | `searchApps` synthesizes `WEBGUI_BRIDGE` (`SAP GUI`) if in catalog; `FitGapAssessmentEngine` returns `CLASSIC_GUI_FALLBACK` unless critical gaps + `BUILD` approval trigger `BUILD` | PARTIAL | `NO_MATCH_CONFIRMED` guard bypassed if weak candidates exist; no automatic `BUILD` design unless preconditions met | Fix no-match guard (`L241-281`) and ensure Case 2 routes cleanly to `BUILD` when WebGUI is insufficient |
| **Case 3 (Z*/Y* Customer T-Code)** | `BUILD` (after customer evidence & clarification) | `searchApps` skips standard lookup (`L533`), returns `[]` with `isCustom = true`; Generation Studio triggers `AiArchitectService` | PARTIAL | Discovery lacks ABAP/DDIC extraction & clarification capture before `BUILD` | Add Discovery ABAP/DDIC & clarification gate |
