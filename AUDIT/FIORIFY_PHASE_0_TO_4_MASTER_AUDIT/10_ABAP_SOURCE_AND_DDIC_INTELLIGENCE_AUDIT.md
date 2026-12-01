# 10 — ABAP Source and DDIC Intelligence Audit (Phase 2)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Read-only ABAP static analysis, technical relationship extraction, business functionality extraction, and customer clarification workflow.

---

## 1. ABAP Source-Code Intelligence & Technical Relationships

The only ABAP source-code inspection in the entire repository is `SapTransactionDiscoveryAdapter.fetchAdtProgramSignals()` (`backend/src/adapters/sapTransactionDiscoveryAdapter.js:328-359`), which runs 4 regexes (`TABLES`, `PARAMETERS`/`SELECT-OPTIONS`, `CALL FUNCTION 'BAPI_...'`, `CALL TRANSACTION '...'`) on `/source/main` of `Z*`/`Y*` programs—and its output (`abapSignals`) is currently **discarded** by `searchAdtTransaction()` (`L415-439`). All source analysis is strictly read-only (`GET` only; customer programs are never executed).

### Table 2C — Technical Relationships

| Relationship | Implemented? | Verified/inferred | Existing logic | Missing logic | Required changes |
|---|---|---|---|---|---|
| **SELECT / Open SQL / CDS Reads** | **NO** | N/A | None | No `SELECT`, `WITH`, `JOIN`, `FOR ALL ENTRIES`, or CDS entity extraction | Add read-only ABAP Open SQL parser |
| **INSERT / UPDATE / DELETE / MODIFY** | **NO** | N/A | None | No DB mutation statement extraction (critical for RAP behavior modeling) | Add DML statement extractor |
| **Function Module & BAPI Calls** | PARTIAL | Verified (when ADT runs) | `CALL FUNCTION 'BAPI_...'` regex on `/source/main` (dropped by `searchAdtTransaction`) | Misses non-BAPI `CALL FUNCTION`, custom `Z*` FMs, `IN UPDATE TASK`, and includes | Wire `abapSignals`; generalize `CALL FUNCTION` + include traversal |
| **Class & Method Calls** | **NO** | N/A | None | No `CALL METHOD`, `->`, `=>`, or `CL_*`/`ZCL_*` dependency extraction | Add OO ABAP call extractor |
| **Table Access (`TABLES` & DDIC)** | PARTIAL | Verified (stub) / Inferred | `TABLES:` regex (max 15); `DDICMetadataProvider` uses snapshot or `['TSTC','TSTCT']` | No live `DD02L`/`DD03L`/`DD04L`/`DD01L` metadata resolution | Add ADT DDIC table/field/domain client |
| **Validations & Calculations** | **NO** | N/A | None | No `MESSAGE ... TYPE 'E'/'A'`, `CHECK`, `RAISE EXCEPTION`, or `COMPUTE`/assignment analysis | Add validation & calculation signal extractor |
| **Status Transitions & Commit Boundaries** | **NO** | N/A | None | No `CASE`/`IF` status field mutation or `COMMIT WORK`/`ROLLBACK WORK` detection | Add state-transition & LUW boundary detector |
| **Authorization Checks** | **NO** | N/A | None (`AuthorizationEvidenceProvider` is static 19-TCode map) | No `AUTHORITY-CHECK OBJECT '...'` extraction from ABAP source | Add `AUTHORITY-CHECK` extractor |
| **Enhancements / BAdIs / User Exits** | **NO** | N/A | `transaction_master_records` has `has_user_exits` / `badi_count` columns (static fixtures only) | No live `GET BADI`/`CALL BADI`/`CALL CUSTOMER-FUNCTION` detection | Add enhancement/BAdI static scanner |

---

## 2. Business Functionality Extraction & Clarification

### Table 2D — Business Intelligence

| Business capability | Status | Existing evidence | Evidence quality | Missing functionality | Required changes |
|---|---|---|---|---|---|
| **Business Entities & Data Relationships** | PARTIAL | Generation Studio `DataModelService` / `SemanticArchetypeEngine` + `AiArchitectService` | Inferred / AI-synthesized (not derived from live ABAP/DDIC) | Discovery does not extract entities/relationships from SAP tables/CDS | Derive candidate entities from live DDIC/Open SQL evidence |
| **Business Operations (CRUD/Actions)** | PARTIAL | `FitGapAssessmentEngine` (`requiredOperations` input) | User/template-supplied | Not extracted from ABAP `INSERT`/`UPDATE`/`DELETE`/PAI modules | Extract CRUD/action signals from ABAP source & screens |
| **Inputs / Outputs** | PARTIAL | `fetchAdtProgramSignals` (`PARAMETERS` / `SELECT-OPTIONS` regex, discarded) | Stub (discarded) | Selection-screen & Dynpro screen I/O fields not surfaced to Discovery/Fit-Gap | Surface `PARAMETERS`/`SELECT-OPTIONS` & Dynpro fields |
| **Validation Rules / Calculations / Status / Exceptions** | **NO** | None in Discovery | N/A | Not extracted from ABAP source | Extract validation messages, calculations, & exceptions |
| **Workflow Actions & User Roles** | PARTIAL | `PfcgRoleMappingEngine` (if roles supplied), `AuthorizationEvidenceProvider` (static) | Static / User-supplied | No workflow task (`SWW*`/Flex Workflow) or live role-to-action extraction | Add live role & workflow signal discovery |
| **Customer / Consultant Clarification Workflow** | PARTIAL (Wrong Phase) | `RequirementsService` (`NEEDS_CLARIFICATION`, `REQUEST_CLARIFICATION`, `backend/src/generation/requirements/requirementsService.js`) | Implemented in Generation Studio | **Missing in Discovery phase** — no structured ambiguity/question capture during Case 3 Z/Y discovery | Add Discovery clarification questions/capture before `BUILD` recommendation |
