# FioriX — Sprint 0 Architecture & Gap Baseline Report

**Branch:** `test-03`  
**Baseline Test Run:** `56 passed, 11 failed` (all 11 failures are in `s4TransactionDiscovery.test.js` and `s5MatchingFitGapEngine.test.js` due to `useDatabase: true` requiring Postgres when running locally with SQLite). `d2UniversalTransactionDiscovery.test.js`, `d3MatchingFitGap.test.js`, `recommendationEngine.test.js`, `sprint1TransactionIntelligence.test.js`, and `sprint6Discovery.test.js` all passed.

## Reusable Working Modules (Preserved)
- `backend/src/services/transactionDiscoveryProviders.js` (`validateTcodeSyntax`, 6 decoupled providers, `TRANSACTION_EXISTENCE_STATES`)
- `backend/src/engine/technicalEvidenceEngine.js` (evidence item builder, sanitization, confidence levels)
- `backend/src/services/transactionIntelligenceEngine.js` (4-case classification, domain/capability inference, custom ABAP source parser)
- `backend/src/adapters/officialFioriCatalogueAdapter.js` (FAL cache, `1NA`/`1NS` endpoints, `STANDARD_TRANSACTION_CATALOG`)
- `backend/src/engine/recommendationEngine.js` (canonical `ADD_AND_CONFIGURE` / `BUILD` / `REVIEW` governance)

## Defects Identified in Sprint 0 Audit
1. **Sprint 1 (`transactionDiscoveryEngine.js:350-404`):** In mock/offline mode, unindexed non-`Z/Y` T-Codes (e.g. `ABC123`) return `success: true, exists: false, classification: 'CUSTOM'` with a synthesized title instead of `NOT_FOUND`.
2. **Sprint 1 (`discoveryRoutes.js:320-351, 733`):** Live SAP connection errors silently fall back to `S21-200-DEMO` and can misclassify unreachable transactions as `CUSTOM` or `NOT_FOUND`; `/api/v1/discovery/match` lacks an explicit `CONNECTION_ERROR` / `VERIFICATION_UNAVAILABLE` guard before matching.
3. **Sprint 2 (`technicalEvidenceEngine.js`, `transactionDiscoveryEngine.js`):** Provenance uses mixed labels (`LIVE_SAP`, `CURATED_FIXTURE`, `CACHED_CATALOGUE`, `UNAVAILABLE`) instead of consistent `LIVE_VERIFIED`, `SOURCE_VERIFIED`, `USER_PROVIDED`, `INFERRED`, `FIXTURE`, `UNKNOWN`, and standard discovery lacks a unified 10-dimension summary + `missingInformation` list.
4. **Sprint 3 (`matchingConstants.js`, `fioriMatchingEngine.js:241-281`):** Missing explicit `NAME_ONLY_MATCH`, `NO_SUITABLE_APP`, and `MATCHING_UNAVAILABLE` classifications; when all candidates are filtered out (`verifiedCandidates.length === 0`), completeness/blocked checks are bypassed; name-only candidates can be treated as `PARTIAL_FIT`/`WEAK_CANDIDATE` without explicit `NAME_ONLY_MATCH` handling; no-app standard path lacks `autonomousModernizationPrep`.
