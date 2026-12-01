# 08 — SAP Standard Transaction Discovery Audit (Phase 2)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Standard SAP transaction (`TSTC`, `TSTCT`, `TADIR`, `TRDIR`, DDIC, `SE93`, screens, FMs, classes, Gateway, authorizations), failure handling, and live connectivity.

---

## 1. Standard Transaction Discovery Inventory

### Table 2A — Standard Discovery

| Capability | Status | Existing file | Existing API | Data source | What works | Missing functionality | Required changes |
|---|---|---|---|---|---|---|---|
| **TSTC (Transaction Def)** | PARTIAL | `sapTransactionDiscoveryAdapter.js`, `transactionDiscoveryProviders.js` | `POST /discovery/transaction`, `/tcode-search` | ADT `/sap/bc/adt/vit/wb/object_type/trant/object_name/{TCODE}` + `TransactionMasterIndex` | Resolves program & existence in ADT or 21-item baseline + JSON | No direct `TSTC` table read (`Z_Fiorify_DISCOVERY_SRV` is only a comment/placeholder) | Add read-only `TSTC`/SE93 service or ADT field extraction |
| **TSTCT (Description)** | PARTIAL | `transactionDiscoveryProviders.js` (`TransactionDescriptionProvider`) | Same | ADT `adt:description` + `STANDARD_TRANSACTION_CATALOG` | Returns description from ADT or curated JSON | Falls back to lexical synthesis without always flagging field provenance | Tag per-field `VERIFIED` vs `INFERRED` |
| **TADIR (Repository)** | PARTIAL | `sapTransactionDiscoveryAdapter.js`, `transactionDiscoveryProviders.js` | Same | ADT `/sap/bc/adt/packages/{PKG}` + snapshot | Extracts package & software component via ADT | `searchAdtTransaction` (`L415-439`) drops `softwareComponent`; `RepositoryMetadataProvider` hardcodes `'S4CORE 108'`/`'HOME'` | Preserve `softwareComponent` in `searchAdtTransaction`; remove hardcoded defaults |
| **TRDIR (Program Dir)** | **NO** | `technicalEvidenceEngine.js` (mentions label only) | None | None | Label exists in evidence taxonomy | **Zero live querying** of `TRDIR` attributes (program type, subc, status) | Implement read-only ADT program metadata query |
| **DDIC Tables / Structures / Elements / Domains** | **NO** | `DDICMetadataProvider` (`transactionDiscoveryProviders.js`) | None | Snapshot `sourceTables` or default `['TSTC', 'TSTCT']` | Static snapshot fallback only | **Zero live querying** of `DD02L`, `DD03L`, `DD04L`, `DD01L`/`DD07L`, or structures | Implement read-only ADT DDIC queries (`/sap/bc/adt/ddic/tables/...`) |
| **SE93 Metadata** | **NO** | None | None | None | None | No transaction type classification (report vs dialog vs OO vs parameter/variant) | Add SE93 metadata extraction via ADT |
| **Screens / FMs / Classes & Methods** | **NO** | `TransactionDiscoveryService` (schema columns only) | None | Static `customSample` / baseline only | DB columns exist (`screen_count`, `badi_count`) | **Zero live querying** of Dynpro screens, Function Modules (`/adt/functions/...`), or Classes (`/adt/oo/classes/...`) | Implement read-only ADT object & where-used queries |
| **Gateway (OData)** | PARTIAL | `sapGatewayMetadataAdapter.js` | `GET /gateway/services`, `/systems/:id/gateway/metadata` | `/IWFND/CATALOGSERVICE;v=2/ServiceCollection` + EDMX parser | Parses OData V2/V4 EDMX (`EntitySets`, `EntityTypes`, `Properties`, `Actions`) | **Silent baseline fallback** (`getS21BaselineCatalog`) returns `success: true, httpStatus: 200` on any Gateway failure; `isFallback` vs `isOfflineFallback` mismatch | Return `success: false` on live failure; align `isFallback` flag |
| **Bulk Discovery** | PARTIAL (Mock/Static) | `transactionDiscoveryService.js` (`executeDiscovery`) | `POST /discovery/executions` | `VERIFIED_TRANSACTION_BASELINE`, JSON, 3 hardcoded `customSample` | Persists `transaction_master_records` & `transaction_technical_objects` | **Never calls live SAP APIs**; synthesizes fake `${kw}_SRV` & `C_${tcode}_CDS` | Connect `executeDiscovery` to live SAP adapter when `useLiveSap=true` |

---

## 2. Authorization Discovery

### Table 2E — Authorization

| Capability | Status | Actual source | Existing behavior | Limitation | Required changes |
|---|---|---|---|---|---|
| **Required Auth Objects (SU24 / `USOBX_C`)** | PARTIAL (Static) | `AuthorizationEvidenceProvider` (`transactionDiscoveryProviders.js:471-506`) | Static lookup for 19 standard T-Codes; all others return `['S_TCODE']` (`STANDARD_S_TCODE_FALLBACK`) | **Zero live SU24 querying**; `TransactionDiscoveryEngine.discover` (`L238`) reads `rawTx.authorizationObject` instead of `authorizationObjects` | Query live SU24 or mark fallback explicitly as `INFERRED`; fix `authorizationObjects` wiring |
| **PFCG Role Assignments** | PARTIAL | `PfcgRoleMappingEngine` (`pfcgRoleMappingEngine.js`), `POST /matching/pfcg-map` | Queries `APS_IAM_SI_SRV/RoleSet` **only if** `connectivityProvider` is passed | `discoveryRoutes.js:894` omits `connectivityProvider`, so live role extraction never runs via HTTP | Pass `connectivityProvider` from `discoveryRoutes.js:894` |
| **Effective User Access** | **NO** | `SapPreflightService` (`L506-537`) | Only probes technical user access to `/IWFND/CATALOGSERVICE` & `/sap/bc/adt/discovery` | Preflight check 12 marks `S_RFC`/`S_TABU_DIS` `VERIFIED` without testing them; no `USR02`/`AGR_USERS` check | Separate technical-user probe from target business-user access; remove unverified `VERIFIED` claims |

---

## 3. Discovery Failure Handling

### Table 2F — Error Handling

| Error condition | Existing behavior | Correct? | Missing handling | Required change |
|---|---|---|---|---|
| **HTTP 401 / 403** | `sapErrorTaxonomy.js` classifies `401` (`AUTHENTICATION_FAILED`) and `403` (`AUTHORIZATION_BLOCKED`, `canConcludeMissingApp: false`) | **NO** (overwritten downstream) | `SapTransactionDiscoveryAdapter` sets `httpStatus: 200` on 403 ADT; `TransactionDiscoveryEngine` (`L221-226, L607`) drops `AUTHORIZATION_BLOCKED` to `PARTIALLY_AVAILABLE`; `searchAdtTransaction` swallows 401/403 | Preserve `AUTHORIZATION_BLOCKED` (`BLOCKED_BY_AUTHORIZATION`) end-to-end; stop swallowing 401/403 in `searchAdtTransaction` |
| **HTTP 404** | Distinguishes Gateway catalog 404 (`GATEWAY_SERVICE_NOT_ACTIVATED`) vs entity 404 (`NOT_FOUND`) | PARTIAL | `TransactionRegistryProvider.checkExistence` (`L176-186`) has test-string backdoor (`NONEXISTENT`, `ZNOTEXIST`) | Remove hardcoded test-string backdoor in live mode |
| **Timeouts / Network Errors** | `btpDestinationAdapter.js` catches `ECONNREFUSED`/`ENOTFOUND`/timeout | **NO (Bug)** | `btpDestinationAdapter.js:751` references undeclared `destinationUrl` -> throws `ReferenceError` on socket error | Fix `destinationUrl` reference |
| **Mock Mode `CONNECTION_ERROR` / `ACCESS_DENIED`** | `MockSapAdapter` returns `success: false, statusCode: 'CONNECTION_ERROR'` / `'ACCESS_DENIED'` | **NO** | `TransactionDiscoveryEngine.discover` (`L277-405`) ignores those codes and sets `verificationStatus: 'NOT_FOUND', statusCode: 'SUCCESS'` | Handle `CONNECTION_ERROR` and `ACCESS_DENIED` explicitly in mock branch |
| **Gateway Failure Fallback** | `SapGatewayMetadataAdapter.getCatalogServices` returns `S21_BASELINE_SNAPSHOT` with `success: true, httpStatus: 200` | **NO** | Masks live 401/403/504 and bypasses `options.strictLive` | Return `success: false` on live failure unless explicit offline mode requested |
| **Silent Offline Fallback in `/tcode-search`** | `discoveryRoutes.js:319-339` catches `CONNECTION_ERROR` and falls back to `S21-200-DEMO` | **NO** | Contradicts strict live/mock separation | Return `BLOCKED` / `LIVE_CONNECTION_FAILED` instead of silent demo fallback |
