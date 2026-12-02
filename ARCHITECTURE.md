# FioriX — Architecture (as implemented)

Describes the code on `test-04`. Product intent lives in
`MASTER_PRODUCT_ROADMAP.md`; per-capability status lives in
`IMPLEMENTATION_INVENTORY.md`. Internal identifiers still use the former
name "Fiorify" (env vars `FIORIFY_*`, app names, package names).

## Runtime shape

```
Browser ─► Node.js HTTP server (backend/src/server.js, no Express)
            ├─ api/router.js ─► route modules (hand-rolled path matching)
            │    health · auth · systems · fiori-catalogue · discovery · fit-gap
            │    assessments · handoffs · generation/projects · generation/* · mcp
            ├─ api/staticSpaHandler.js ─► frontend/dist (React + Vite SPA)
            └─ api/middleware ─► security headers, CORS, rate limit, body limit (100 KB JSON)
```

Single deployable: the backend serves the built frontend. Cloud Foundry runs
`node backend/src/server.js` with `nodejs_buildpack`. The buildpack installs
the **root** `package.json`, so every runtime import of the backend must be
declared there (`@sap/cds` and `sql.js` were missing until 2026-12-01).

## Layers and main modules (`backend/src`)

| Layer | Modules |
|---|---|
| Transaction intelligence | `engine/transactionDiscoveryEngine.js`, `services/transactionIntelligenceEngine.js`, `services/transactionMasterIndex.js` |
| Catalogue & matching | `adapters/officialFioriCatalogueAdapter.js`, `engine/fioriMatchingEngine.js`, `engine/matching/matchingConstants.js`, `tools/ingestFAL.js` |
| Evidence & analysis | `engine/technicalEvidenceEngine.js`, `engine/standardTransactionAnalyzer.js`, `adapters/sapTransactionDiscoveryAdapter.js` |
| Decision & governance | `engine/recommendationEngine.js`, `engine/fitGapAssessmentEngine.js`, `services/assessmentStore.js`, `services/generationHandoffStore.js` |
| Generation Studio | `generation/projects` (project lifecycle, spec versioning), `requirements`, `domain`, `datamodel`, `architecture`, `cap`, `fiori`, `abap` (legacy RAP), `preview`, `export`, `quality`, `deployment` |
| SAP connectivity | `infrastructure/connectivity/*`, `adapters/btpDestinationAdapter.js`, `adapters/sapGatewayMetadataAdapter.js` |
| Persistence | `infrastructure/db` — `pool.js` (PostgreSQL / embedded PostgreSQL), `sqlitePool.js` (sql.js), `adapters/hanaAdapter.js`, migrations 001–007 (+ `postgres/`, `hana/` variants), repositories |
| Security | `infrastructure/security/*` (local auth, XSUAA, JWT, refresh tokens, revocation, signatures, audit log), `middleware/authMiddleware.js`, `securityFieldSanitizer.js` |
| AI | `services/ai/aiArchitectService.js` (Gemini, optional, key-gated) |
| MCP | `mcp/*` (SAP Fiori MCP server client, discovery orchestration) |

## Persistence modes

`FIORIFY_PERSISTENCE` selects the store: unset → JSON files for some stores
and PostgreSQL (`DATABASE_URL`, VCAP user-provided service, or embedded
PostgreSQL) for repositories; `sqlite` → sql.js file (`SQLITE_DB_PATH`);
`postgres`; `hana`. A SQLite file inside a Cloud Foundry container does not
survive container replacement.

## Data directories

| Kind | Location | Rules |
|---|---|---|
| Seed (tracked) | `backend/data/*.json` | Reference input. Never written at runtime or by tests. |
| Runtime | `FIORIFY_DATA_DIR` (default `backend/data/runtime/`, gitignored) | All application writes. Files are initialised from the seed on first use. |
| Generated projects / artifacts | `backend/data/generation-projects`, `backend/data/artifacts` (or under `FIORIFY_DATA_DIR` when it is set) | Gitignored |

Helper: `infrastructure/config/dataPaths.js`.

## Fiori catalogue model

- **Seed**: 409 records retrieved from the SAP Fiori Apps Reference Library
  (partial snapshot). Served as `OFFICIAL_CATALOGUE_CACHED`; the original
  retrieval stamp is kept in `retrievedAs`.
- **Runtime overlay**: records fetched live or imported at runtime.
- **Curated reference** (`services/knowledge/*.json`): FioriX-maintained
  T-code ↔ app knowledge, provenance `CURATED_REFERENCE` / canonical
  `CURATED`. Never persisted into the catalogue.
- **Synthesized placeholders**: SAP GUI tiles for known T-codes, provenance
  `SYNTHESIZED_PLACEHOLDER`, excluded from matching and never persisted.
- **Completeness**: `COMPLETE` only when a status file asserts
  `isCompleteGlobalLibrary: true` from a full-library sync. Otherwise a
  zero-candidate result is `NO_MATCH_PENDING` / `SEARCH_INCOMPLETE` and
  BUILD_NEW stays blocked.

## Generated application, preview and export (Milestone 11–14)

```
approved spec ─► design ─► CDS ─► CAP backend ─► SAPUI5 app ─► package-lock.json
                                   (specDrivenCapGenerator)  (designDrivenUi5Generator)
                                         │ artifact registry (customer edits preserved)
                                         ▼
                      generation release  (inventory + source fingerprint)
                         │                                  │
        AppRuntimeManager (preview)                 ExportManager (ZIP)
        workspace per tenant/project/generation     same release, project-relative paths
        npm ci from lockfile (shared cache)         + fiorix-generation.json, delivery docs
        UI5 build (OpenUI5 1.136 LTS)               secret scan, no node_modules/db/dist
        node server.js on 127.0.0.1:<free port>
        /fiorix/status must report the release fingerprint (parity)
        same-origin proxy …/application-runtime/content/* (FioriX session)
```

The generated project is one npm workspace root: CAP at the root, the SAPUI5
app in `app/<slug>` (UI5 Tooling, OpenUI5 from npm). `npm run build` compiles
CDS to `gen/` and builds the UI self-contained; `server.js` serves the built UI
at `/app/<slug>/` and the OData V4 service, reports mode, database, SAP
connection state and generation integrity at `/fiorix/status`.

The legacy synthetic preview (`fioriHorizonTemplate.js` + mock OData) and legacy RAP/ABAP generator (`backend/src/generation/abap/*`) remain retained only for backward compatibility with legacy projects without an approved application specification; both are deprecated for spec-driven projects (`USE_APPLICATION_RUNTIME`).

## Sprint 15 security & isolation boundary

- **Preview runtime**: same-origin proxy enforces `verifyPreviewCsrf` on cookie-authenticated state-changing requests, 1 MB body limit, per-runtime rate limiting, path traversal checks, and secret redaction in runtime logs.
- **Process isolation (local)**: each generated app runs as its own Node.js child process on `127.0.0.1:<free port>` with a tenant/project-scoped workspace, allow-listed environment, `NODE_OPTIONS=--max-old-space-size=512`, and `FIORIX_OUTBOUND_NETWORK=BLOCKED` in mock mode. This is process/workspace isolation, not OS container/cgroups sandboxing.
- **Export & dependency governance**: exports include a CycloneDX 1.5 SBOM (`docs/SBOM.cdx.json`), dependency allow-list & lockfile SRI integrity report (`docs/SECURITY_REPORT.json`), expanded secret scanning, forbidden-file blocking (`.env`, `*.sqlite*`, `node_modules/`), and a SHA-256 `manifestDigest` verifiable via `verifyExportArchive`.

## Testing

`backend/scripts/run-tests.mjs` with lanes (sqlite / postgres / generated-app / live-sap),
fresh temp data per lane. See `TESTING_BASELINE.md`.
