# 09 — SAP Z/Y Custom Transaction Discovery Audit (Phase 2)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Customer-specific (`Z*`/`Y*`) transaction discovery, custom vs standard object resolution, and evidence provenance.

---

## 1. Z/Y Customer Transaction Discovery

### Table 2B — Z/Y Discovery

| Capability | Status | Existing implementation | Evidence source | Missing functionality | Required changes |
|---|---|---|---|---|---|
| **Namespace & Conflict Detection** | YES | `EvidenceClassifier.classify` (`backend/src/evidenceClassifier.js`) | T-Code prefix + TADIR `devclass`, `srcsystem`, `softwareComponent` | `normalizeAssessmentRecord` (`assessmentStore.js:291`) falls back to prefix-only without checking TADIR conflicts | Ensure all callers use `EvidenceClassifier` |
| **Actual Description & Main Program** | PARTIAL | `SapTransactionDiscoveryAdapter.fetchAdtTransactionDetails` | ADT `/vit/wb/object_type/trant/object_name/{TCODE}` | Only main program URL fetched; `searchAdtTransaction` drops `abapSignals` & `softwareComponent` | Preserve `abapSignals` & `softwareComponent` in `searchAdtTransaction` |
| **Includes (`TOP`/`PBO`/`PAI`/`F01`)** | **NO** | None (`fetchAdtProgramSignals` reads `/source/main` only) | None | Module pool `SAPMZ*` logic lives in `INCLUDE`s, which are completely missed | Recursively resolve `INCLUDE` statements via `/sap/bc/adt/programs/includes/...` |
| **Custom Tables & Standard Table Deps** | PARTIAL (Regex stub) | `fetchAdtProgramSignals` (`sapTransactionDiscoveryAdapter.js:328-359`) | Regex `TABLES:` on `/source/main` (max 15) | Does not parse `SELECT`/`INSERT`/`UPDATE`/`DELETE` or query DDIC (`DD02L`/`DD03L`) for custom vs standard tables | Add Open SQL table extraction + live DDIC table/field inspection |
| **DDIC Structures / Elements / Domains** | **NO** | None | None | Zero live DDIC resolution for custom Z/Y structures, data elements, or domain fixed values | Add read-only ADT DDIC queries |
| **FMs, Classes, Methods, BAdIs, Exits** | PARTIAL (Regex stub) | `fetchAdtProgramSignals` (`CALL FUNCTION 'BAPI_...'` regex only) | `/source/main` regex | Misses custom `Z*` FMs, `CALL METHOD`/`->`/`=>`, `GET BADI`/`CALL BADI`, `CALL CUSTOMER-FUNCTION`, enhancements | Expand read-only ABAP analyzer for FMs, classes, BAdIs, exits |
| **Custom CDS Views & OData Services** | PARTIAL | `SapGatewayMetadataAdapter` (correlates `Z*` OData services by keyword) | Gateway Catalog | No `/sap/bc/adt/ddic/ddl/sources/...` custom CDS inspection | Add ADT DDL source & service binding discovery |
| **Screens, Business Rules & Auth Checks** | **NO** | None | None | No Dynpro screen flow/field extraction, no `AUTHORITY-CHECK` extraction, no business-rule extraction | Add Dynpro & `AUTHORITY-CHECK` static parsing |
| **Never Infer Purpose from Name Alone** | PARTIAL | `normalizeCustomTransactionNaming` (`standardTransactionKnowledge.js:207`) | Lexical tokenization of T-Code/program/package | Generates display title/LoB by tokenizing Z/Y name when description is absent | Explicitly tag lexically synthesized titles as `INFERRED` and require user confirmation |

---

## 2. Evidence Provenance

### Table 2G — Evidence Provenance

| Evidence type | Stored? | Source tracking | Verification status | Missing functionality |
|---|---|---|---|---|
| **SAP System & Client** | Yes | `TechnicalEvidenceEngine` (`sourceSystem`, `sapClient`), `SapTransactionDiscoveryAdapter` (`discoveryProvenance`) | Implemented | In `TransactionDiscoveryEngine.discover` (`L171-209`), snapshot fallbacks in live mode are **falsely tagged** `LIVE_SAP` / `VERIFIED` |
| **Source Object & Retrieval Method** | PARTIAL | `sourceRecordId`, `sourceEndpoint` | Partial | `retrievalMethod` (`ADT_REST`, `ODATA_CATALOG`, `SNAPSHOT_CACHE`, `LEXICON_INFERENCE`) not recorded; `sourceEndpoint` often falls back to T-Code string |
| **Timestamp & Freshness** | Yes | `retrievedAt` / `retrievalTimestamp`, `freshness` | Implemented | No TTL/staleness enforcement based on `retrievedAt` |
| **Verification Statuses (`VERIFIED`, `INFERRED`, `UNKNOWN`, `BLOCKED`, `NOT_APPLICABLE`)** | PARTIAL | `TechnicalEvidenceEngine`, `McpEvidenceMapper`, `FitGapAssessmentEngine` | Inconsistent vocabularies | `NOT_APPLICABLE` missing from `TechnicalEvidenceEngine`; `discoveryRoutes.js:445` flattens evidence objects to strings; `evidenceSources` hardcoded to 3 items (`L258-262`) |
| **Database Persistence (`assessment_evidence`)** | **NO** | `assessment_evidence` table exists in `migrations/001` | Unused | Zero references to `assessment_evidence` in `AssessmentRepository` or `backend/src/` |
