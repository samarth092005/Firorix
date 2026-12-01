# 06 — New SAP Fiori Library Integration Feasibility Audit (Phase 1)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Feasibility, API/export investigation, catalogue data mapping, extraction quality, database impact, and recommended integration architecture for the SAP Fiori Apps Reference Library (FAL).

---

## 1. Library Access & API/Export Investigation

### Verified Endpoints in Codebase
- `OFFICIAL_FIORI_LIBRARY_BASE_URL` (`backend/src/adapters/officialFioriCatalogueAdapter.js:66-67`):  
  `https://fioriappslibrary.hana.ondemand.com/sap/fix/externalViewer/services/SingleApp.xsodata/InputFilterParam(InpFilterValue='1NA')/Results`
- `OFFICIAL_FIORI_LIBRARY_ENDPOINTS` (`L69-72`):
  - `PRIVATE_AND_ON_PREMISE`: `1NA`
  - `PUBLIC_CLOUD`: `1NS` (**Broken in `getAppById()`**: `L406` passes endpoint as 3rd argument to `queryLibrary(filter, top)` (`L309`), which only accepts 2 args and always uses `this.baseUrl` (`1NA`)).
- **Offline Import Pipeline:** `FALIngestionService` (`backend/src/tools/ingestFAL.js`) + `POST /api/v1/fiori-catalogue/import` (`backend/src/routes/catalogueRoutes.js:151-279`) supports JSON, CSV, and XLSX (buffer/base64).
  - **Bug:** `catalogueRoutes.js:190` reads request body as UTF-8 string (`body += chunk`), and CLI (`ingestFAL.js:989`) reads files as `'utf8'`, corrupting raw binary `.xlsx` files unless base64-encoded in JSON.

### Table 1A — Library Access Capabilities

| Capability | Status | Verified evidence | Current Fiorify support | Missing functionality | Required changes |
|---|---|---|---|---|---|
| **Public OData (`SingleApp.xsodata` `1NA`)** | PARTIAL | `officialFioriCatalogueAdapter.js:66-72, 309-361` | Unauthenticated `GET` with `$top` & `$filter` | No `$skip`/`__next` pagination, no retries, no `$inlinecount`, `1NS` broken | Fix `queryLibrary` endpoint param; add `$skip`/`$inlinecount` pagination & retry/backoff |
| **New Authenticated SAP Fiori Library Portal** | BLOCKED / NOT VERIFIED | No authenticated portal client in repo | None | SAP Universal ID / S-user / SSO / MFA session lifecycle not implemented; live portal access not verified | Investigate official SAP API/export terms; implement authorized token/export ingestion |
| **Offline Official Export Import (JSON/CSV/XLSX)** | PARTIAL | `ingestFAL.js:495-740`, `catalogueRoutes.js:151-279` | Atomic write, `.bak` rollback, prototype pollution guard, dedup | Raw binary `.xlsx` broken over HTTP/CLI string reads; `fiori_app_catalog_status.json` (272) out of sync with cache (32) | Support binary Buffer upload/CLI read; unify status & cache persistence |
| **MCP-Based Library Discovery** | NO | `@sap-ux/fiori-mcp-server@1.15.24` | Only `search_docs` / `list_fiori_apps` (local UI5/FE scaffolding) | Zero FAL catalogue tools in `@sap-ux/fiori-mcp-server` | Do not use UI5 MCP as FAL source |

---

## 2. Catalogue Data Mapping

| Data field | Available? | Source | Verification | Missing information |
|---|---|---|---|---|
| **App ID** | Yes | `normalizeCatalogueApp` (`L158`), `normalizeImportRecord` (`L376`) | Verified in code & `fiori_app_catalog_cache.json` (32 records) | N/A |
| **App name** | Yes | `normalizeCatalogueApp` (`L159`) | Verified | N/A |
| **Application type** | Yes | `appType` / `applicationType` (`L160`) | Verified | N/A |
| **Product release** | Partial | `productVersion`, `release`, `productSuite` | Verified | Only single string; no release matrix per version |
| **Functional description** | Yes | `description` | Verified | N/A |
| **Business process** | Yes | `businessProcess`, `lineOfBusiness` | Verified | N/A |
| **Deployment model** | Partial | `deploymentType`, `compatibilityMatrix` (`onPremise`, `privateCloud`, `publicCloud`) | Verified | Often defaulted/empty unless imported from full FAL export |
| **OData services** | Yes | `extractODataServices` (`L78-82`) | Verified | Version/activation status requires live Gateway cross-check |
| **Backend components** | Yes | `softwareComponent` / `softwareComponents` | Verified | Support Package (SP) level details missing |
| **UI technology** | Yes | `uiTechnology`, `sapui5Component` | Verified | UI5 min version / library dependencies missing |
| **Technical prerequisites** | Partial | `ingestFAL.js:286-290` (`implementationPrerequisites`, `configurationPrerequisites`) | Verified in import only | **NOT mapped** in `normalizeCatalogueApp` for live OData; not rendered in `AppDetailPage.tsx` |
| **Business roles/catalogues** | Yes | `businessRole`, `businessCatalog`, `technicalCatalog` | Verified | Spaces/Pages mapping only in `PfcgRoleMappingEngine` |
| **Implementation information** | Partial | `icfServices`, `bspApplicationUrl`, `documentationUrl` | Verified | SAP Notes, target mapping params, SICF full paths missing |
| **Version history** | **No** | Not present | Verified missing | Multi-version history / changelog per App ID |
| **Related applications** | Partial | `relatedTCodes` (`loadDiskCache`), `successorInformation` (import only) | Verified | Structured `relatedApps` / successor graph missing in `normalizeCatalogueApp` |

---

## 3. Existing Connector Comparison & Extraction Quality

### Table 1D — Existing Connector Comparison

| Requirement | Existing file/function | Current status | Reusable implementation | Missing implementation | Exact change |
|---|---|---|---|---|---|
| **Search & Detail Retrieval** | `officialFioriCatalogueAdapter.js` (`searchApps`, `getAppById`) | PARTIAL | `memoryCache`, `normalizeCatalogueApp`, dedup | `1NS` Public Cloud fallback broken; `cacheTtlMs` (`3600000`) unused | Pass endpoint to `queryLibrary(filter, top, endpoint)`; enforce TTL |
| **Bulk Import & Rollback** | `ingestFAL.js` (`FALIngestionService`) | PARTIAL | `_withWriteLock`, atomic `.tmp` rename, `.bak` rollback, XLSX guard | Binary `.xlsx` CLI/HTTP upload; `status.json` sync | Read CLI as Buffer; handle multipart/binary HTTP |
| **Controlled Sync** | `officialFioriCatalogueAdapter.js` (`syncCatalogue`) | PARTIAL | Dry-run & commit diffing | Does not fetch from live FAL; expects caller-provided `recordsToSync` | Wire paginated FAL fetcher or authorized export feed |

### Table 1E — Catalogue Extraction Quality

| Capability | Status | Existing code | Missing logic | Database impact | Required changes |
|---|---|---|---|---|---|
| **Pagination & Page Tracking** | NO | `queryLibrary` uses `$top=${top}` only | `$skip` / `__next` continuation loop & page cursor tracking | Add `failed_pages` / `cursor` to `fiori_catalog_sources` | Implement cursor/page loop |
| **Checkpointing & Failed Pages** | NO | `getCompletenessMetadata()` reads `failedPages` (`L747-780`) | Nothing ever writes `failedPages` or checkpoints | Add checkpoint columns | Record failed pages & resume |
| **Bounded Retries & Rate Limiting** | NO | Single `fetch()` with 12s `AbortController` | Retry with backoff, `429 Retry-After` handling | None | Add bounded retry wrapper |
| **Deduplication** | YES | `searchApps` (`uniqueMap`), `ingest` (`batchMap`) | None | `app_id` PK | Preserve |
| **Completeness & Reconciliation** | **BROKEN** | `getCompletenessMetadata()` (`L755`) | Marks `COMPLETE` at `>= 250` records; hardcoded `16000` vs `17049` denominators; `status.json` (272) != `cache.json` (32) | Add `expected_total`, `reconciled_at` | Reconcile against `$inlinecount` / manifest total; fix `>=250` threshold |

### Table 1F — Database Impact

| Entity/table | Exists? | Existing fields | Missing fields | Migration required? | Proposed changes |
|---|---|---|---|---|---|
| `fiori_catalog_apps` | Yes | `app_id` (PK), `app_name`, `app_type`, `product_version`, `compatibility_matrix`, etc. | `snapshot_id`, `source_version`, `implementation_prerequisites`, `version_history` | Yes | Add snapshot/versioning support so imports don't overwrite history in place |
| `fiori_catalog_sources` | Yes | `source_name`, `source_type`, `source_version`, `record_count`, `status`, `imported_at` | `expected_total`, `failed_pages`, `pagination_complete`, `reconciled_at` | Yes | Track extraction completeness & failed pages |

---

## 4. Recommended Integration Architecture

1. **Primary Authoritative Ingestion:** Maintain `FALIngestionService` (CSV/XLSX/JSON official export) as the primary bulk-load path until an authenticated SAP Fiori Library API/export token flow is authorized and verified.
2. **Paginated Live Enrichment:** Fix `queryLibrary(..., endpoint)` for `1NA`/`1NS`, add `$inlinecount=allpages`, `$skip` pagination, bounded retries, and `cacheTtlMs` enforcement.
3. **Honest Completeness:** Remove the `>= 250` `COMPLETE` shortcut; mark catalogue `COMPLETE` only when `recordCount` reconciles with `expectedTotal` and `failedPages.length === 0`.
