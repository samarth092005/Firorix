# 17 — No-Code-Change Register

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Existing capabilities that are implemented, verified, and sufficient—and MUST NOT be rewritten or replaced.

---

## Table — No-Code-Change Register

| ID | Capability | Existing file | Evidence | Why it is sufficient | Recommendation |
|---|---|---|---|---|---|
| `NCC-01` | **Read-Only SAP HTTP Guardrails** | `backend/src/infrastructure/connectivity/sapHttpClient.js` | `assertReadOnly` (`GET`/`HEAD`/`OPTIONS`), `assertAllowedEndpoint`, TLS & host allowlisting | Strictly prevents any SAP write/mutation/activation | **NO CODE CHANGE** |
| `NCC-02` | **SAP Error Taxonomy Classifier** | `backend/src/infrastructure/connectivity/sapErrorTaxonomy.js` | `classifySapError` separates `401`, `403`, Gateway `404` vs entity `404`, `502`/`503`, `408`/`504` | Cleanly distinguishes infra/auth blocks from missing entities (`canConcludeMissingApp`) | **NO CODE CHANGE** |
| `NCC-03` | **Z/Y Namespace & TADIR Conflict Classifier** | `backend/src/evidenceClassifier.js` | `EvidenceClassifier.classify()` detects `Z*`/`Y*` vs `TADIR`/`DEVCLASS`/`SRCSYSTEM` conflicts | Prevents inferring custom vs standard from T-Code prefix alone | **NO CODE CHANGE** |
| `NCC-04` | **Canonical Recommendation Outcomes (`ADD_AND_CONFIGURE` / `BUILD`)** | `backend/src/engine/recommendationEngine.js`, `backend/src/services/assessmentStore.js` | `BUSINESS_OUTCOMES`, `GOVERNANCE_STATES`, `resolveLegacyExtendRecord()` | Enforces 2 canonical business outcomes + 3 governance states + legacy `EXTEND` normalization | **NO CODE CHANGE** (preserve core engine; only wire callers) |
| `NCC-05` | **Weighted Fiori Candidate Scoring & Ranking** | `backend/src/engine/fioriMatchingEngine.js`, `backend/src/engine/matching/matchingConstants.js` | `evaluateCandidate()`, deterministic sort, excludes `isCustom`/`isSynthesizedWebGui` | Deterministic, explainable, and tested (`14/14` parity tests) | **NO CODE CHANGE** (only fix `L241-281` no-match guard) |
| `NCC-06` | **ABAP/RAP & Fiori UI5 Code Generators (5 Floorplans)** | `backend/src/generation/abap/*`, `backend/src/generation/fiori/*` | Generates CDS, BDEF, Behavior Class, DCL, Service Def/Binding, UI5 floorplans | Complete, tested artifact generation pipeline | **NO CODE CHANGE** (only add pre-generation gate check in callers) |
| `NCC-07` | **Local Mock OData Preview & ZIP Exporter** | `backend/src/generation/preview/*`, `backend/src/generation/export/*` | `MockODataServer`, `ArtifactRegistry` SHA-256 checksums, `ExportManager` ZIP manifest | Working preview server, traceability, and SHA-256 export packaging | **NO CODE CHANGE** |
| `NCC-08` | **MCP Stdio Lifecycle & Read-Only Tool Policy** | `backend/src/mcp/client/mcpConnectionManager.js`, `backend/src/mcp/security/mcpToolPolicy.js` | State machine, reconnect backoff, blocks mutating/scaffolding MCP tools | Safe read-only MCP orchestration | **NO CODE CHANGE** |
| `NCC-09` | **Authentication Providers (XSUAA, Local scrypt, Session Cookie)** | `backend/src/services/authService.js`, `backend/src/infrastructure/security/xsuaaProvider.js`, `sessionCookie.js` | `RS256` XSUAA, `scrypt:v1`, `HttpOnly` cookie, token revocation | Production-ready auth foundation | **NO CODE CHANGE** |
| `NCC-10` | **Frontend Login & Assessment Workspace Shell** | `frontend/src/features/auth/LoginPage.tsx`, `frontend/src/features/assessments/AssessmentWorkspacePage.tsx` | Real `POST /auth/login`, loading/error states | Clean, working UI entrypoints | **NO CODE CHANGE** |

---

## Change Magnitude Summary

- **No Change:** 10 core subsystems (`NCC-01` through `NCC-10`).
- **Small Changes (LOW):** `CHG-10` (no-match guard & empty ops), `CHG-11` (`1NS`, `canonicalApp`, binary XLSX), `CHG-14` (wiring `abapSignals` & `connectivityProvider`).
- **Moderate Changes (MEDIUM):** `CHG-01`..`CHG-09`, `CHG-17`, `CHG-18`, `CHG-19`, `CHG-20`.
- **Major / New Functionality (HIGH / VERY HIGH):** `CHG-12` (paginated FAL sync & snapshots), `CHG-15` (read-only ABAP include/source & DDIC analyzer), `CHG-16` (Discovery-phase clarification workflow).
- **Externally Blocked:** `CHG-13` (authenticated new SAP Fiori Library access), `REQ-P0-10` / `REQ-P2-10` (live `S21` / BTP Cloud Foundry verification).
