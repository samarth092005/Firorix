# FioriX — Implementation Inventory

Status vocabulary: `NOT_IMPLEMENTED`, `PARTIALLY_IMPLEMENTED`,
`IMPLEMENTED_UNVERIFIED`, `TEST_VERIFIED` (automated tests, local/mock),
`LIVE_VERIFIED` (against real SAP / Cloud Foundry), `BLOCKED`.

Verification column: what actually backs the status. **Nothing in this
repository is LIVE_VERIFIED as of `f4cd4c9`.** Earlier reports in `docs/`
describe staging deployments and S21 probes. They have not been re-verified
in this development cycle and are not relied on here.

Last full review: 2026-12-01, branch `test-04` (updated after Milestone 6–10).

## Transaction intelligence

| Capability | Status | Main code | Verification / evidence |
|---|---|---|---|
| T-code identity and classification (standard / custom / invalid) | TEST_VERIFIED | `engine/transactionDiscoveryEngine.js`, `services/transactionIntelligenceEngine.js` | `sprint1TransactionIntelligence`, `d2UniversalTransactionDiscovery`, `discoveryMasterSuite` (SQLite lane) |
| Standard Fiori catalogue matching | TEST_VERIFIED | `engine/fioriMatchingEngine.js`, `adapters/officialFioriCatalogueAdapter.js` | `transactionDiscoveryMatching` 19/19, `discoveryQaCatalogueExpansion` |
| Catalogue data | PARTIALLY_IMPLEMENTED | `backend/data/fiori_app_catalog_cache.json` (seed) | 409 records retrieved from the SAP Fiori Apps Reference Library, provenance self-declared at retrieval. **Partial**, not the ~16,000-app library. A full sync capability does not exist. |
| BUILD_NEW governance (no false BUILD on incomplete catalogue) | TEST_VERIFIED | `fioriMatchingEngine._buildNoMatchResult`, `getCompletenessMetadata` | COMPLETE now requires `isCompleteGlobalLibrary=true`, which nothing sets today. **Consequence:** BUILD_NEW and the Sprint 4 autonomous analysis are unreachable for standard T-codes until a complete catalogue source exists. |
| Recommendation / fit-gap / assessment lifecycle | TEST_VERIFIED | `engine/recommendationEngine.js`, `services/assessmentStore.js` | `governanceMasterSuite`, `assessmentLifecycle` |
| Separation of duties (GOV-003) | TEST_VERIFIED | `assessmentStore.js` | Admin self-approval removed in `f4cd4c9` |
| Standard autonomous analysis (ABAP, DDIC, Dynpro, dependency graph) | TEST_VERIFIED (mock ADT) | `engine/standardTransactionAnalyzer.js`, `adapters/sapTransactionDiscoveryAdapter.js` | `sprint4StandardTransactionAnalysis` 5/5, mock responses only |
| Live S21 ADT/DDIC/Dynpro | BLOCKED | same | Earlier reports: HTTP 401/403 from S21; requires SAP authorisation |

## Custom path and evidence

| Capability | Status | Main code | Verification / evidence |
|---|---|---|---|
| Custom Z/Y routing away from autonomous analysis | TEST_VERIFIED | `routes/discoveryRoutes.js:877` | `sprint4StandardTransactionAnalysis` exclusion test |
| Evidence intake (multi-file upload, type/size checks, immutable originals) | TEST_VERIFIED (local) | `generation/evidence/*`, `routes/evidenceRoutes.js` | Sprint 5: `sprint5CustomEvidenceWorkspace` 21/21, `sprint5EvidencePostgres` 1/1, runtime smoke. Files on local disk (ephemeral on CF). |
| Evidence storage abstraction | PARTIALLY_IMPLEMENTED | `infrastructure/db/artifactStorage.js` | Local filesystem only; durable object storage still needed for CF |
| Requirements workspace (CRUD, lifecycle, confirm/approve, 12 capture areas, coverage) | TEST_VERIFIED (local) | `generation/requirements/*`, `EvidenceWorkspacePanel.tsx` | `generationStudioMilestone2To4` 14/14, Sprint 2/3A suites; governed statuses only via confirm/approve |
| Requirement ↔ evidence links | TEST_VERIFIED (local) | `evidenceService.normalizeRequirementEvidenceLinks` | Typed, validated per project; withdrawn evidence rejected |
| Screenshot interpretation (vision) | TEST_VERIFIED (mock provider) / external IMPLEMENTED_UNVERIFIED | `generation/evidence/providers.js` | Provider interface; Gemini only with FIORIX_EXTERNAL_AI_ENABLED=true AND recorded project consent; transmissions logged. Real Gemini calls not exercised. |
| Native DOCX/PDF/XLSX/CSV extraction → findings | TEST_VERIFIED (local) | `generation/evidence/extraction/*`, `evidenceIntelligenceService.js` | `sprint6EvidenceIntelligence` 13/13 on realistic fixtures |
| OCR fallback (local Tesseract, optional) | TEST_VERIFIED (local) | `providers.js` | Only for image-only PDF pages / screenshots, when configured |
| Multi-screen map, conflicts, correlation, finding review | TEST_VERIFIED (local) | `evidenceIntelligenceService.js` | Hypotheses labelled; conflicts kept side by side |
| SAP GUI Scripting import | NOT_IMPLEMENTED | — | Deferred: needs customer opt-in and a defined export format |

## Specification, design, generation

| Capability | Status | Main code | Verification / evidence |
|---|---|---|---|
| Project snapshot versioning (legacy) | PARTIALLY_IMPLEMENTED | `generation/projects/specificationVersioningService.js`, migration 006 | `s7GenerationSpecificationEngine` 6/7 (PostgreSQL lane) |
| Canonical application specification (standard + custom, versioned, approved) | TEST_VERIFIED (local, file + PostgreSQL) | `generation/specification/*` | `sprint7CanonicalSpecification` 8/8, `sprint7And8PostgresPipeline` 1/1 |
| Application design + semantic model from approved spec | TEST_VERIFIED (local) | `generation/design/applicationDesignService.js` | `sprint8ApplicationDesign` 10/10; legacy data model designer unchanged |
| Architecture decision engine | IMPLEMENTED_UNVERIFIED | `generation/architecture/*` | — |
| CDS generation (validated by `@sap/cds` compiler) | TEST_VERIFIED (local) | `generation/cap/capCdsGenerator.js`, `capCdsValidator.js` | `sprint3BCapCdsGeneration` |
| CAP Node.js backend generation, spec-driven (real DB, rules, actions, auth, modes) | TEST_VERIFIED (local, separate process, SQLite) | `generation/cap/specDrivenCapGenerator.js`, `templates/*`, `capProcessRunner.js` | `sprint9And10CapPipeline` 15/15; generated suite 23/23; demo 14/14. HANA not verified. |
| CAP backend generation, legacy heuristic path | PARTIALLY_IMPLEMENTED | `generation/cap/*` | Writes went to an in-memory store (no DB); kept only for projects without an approved spec |
| SAPUI5 application generation from approved spec + design (freestyle OpenUI5 1.136 LTS; list report / object page / child detail; actions, validation, roles) | TEST_VERIFIED (local, real UI5 build + headless Chrome) | `generation/fiori/designDrivenUi5Generator.js`, `designDrivenUi5Validator.js`, `capFioriContractExtractor.extractFromDesign` | `sprint11Ui5Generation` 12/12; browser E2E `sprint13GeneratedAppE2E` 23/23 |
| SAPUI5 / Fiori elements generation, legacy heuristic path | PARTIALLY_IMPLEMENTED | `generation/fiori/capFioriAppGenerator.js` and others | `sprint5CapFioriGeneration` passes; used only for projects without an approved application specification |
| Legacy RAP / ABAP generation | PARTIALLY_IMPLEMENTED | `generation/abap/*` | 3 failing generator tests; not the default target |
| Preview of generated applications (runs the generated CAP + SAPUI5 project) | TEST_VERIFIED (local) | `generation/runtime/appRuntimeManager.js`, `dependencyToolchain.js`, `routes/applicationRoutes.js` (proxy) | `sprint12AppRuntimePreview` 16/16: parity, restart persistence, project/tenant isolation, failures, capacity, connection states |
| Legacy synthetic HTML preview | PARTIALLY_IMPLEMENTED (legacy only) | `generation/preview/*` (`fioriHorizonTemplate.js`) | Refuses spec-driven projects (`USE_APPLICATION_RUNTIME`); kept for legacy projects only |
| Mock/demo data in the generated project | TEST_VERIFIED (local) | `specDrivenCapGenerator.js` (db/data) | Customer sample rows validated against rules + labelled generated rows; persisted in SQLite |
| Preview mock data (legacy HTML preview) | PARTIALLY_IMPLEMENTED (legacy only) | `preview/mockOData*` | Not used for spec-driven applications |
| ZIP export of generated applications (CAP-native, same release as preview, secret scan) | TEST_VERIFIED (local clean-room) | `generation/export/exportManager.js` (`_packageGeneratedApplication`) | `sprint14ExportCleanRoom` 14/14: extract → npm ci → build → tests → seed → browser CRUD → restart → fingerprint = preview |
| ZIP export, legacy ABAP/RAP layout | IMPLEMENTED_UNVERIFIED | `generation/export/exportManager.js` | `gen08ReviewAndExport` 4/5 |
| Generation releases: inventory, source fingerprint, change sets, customer edits preserved and reported, before/after compare | TEST_VERIFIED (local; JSON + PostgreSQL persistence field) | `generation/runtime/applicationReleaseService.js`, `artifacts/artifactRegistry.js` | `sprint11` (manual edit preserved), `sprint14` (spec v1 → v2 regeneration) |
| SAP connection state of generated apps (NOT_CONFIGURED / DISCONNECTED / CONNECTION_FAILED / CONNECTED / AUTHORIZATION_BLOCKED / PARTIALLY_AVAILABLE / VERIFIED) | TEST_VERIFIED (against local SAP OData mocks) | `cap/templates/server.js.txt` | `sprint12` connection-state tests; **no live SAP** |
| FioriX review screens: findings, specification approval, design, build, runtime preview, export | TEST_VERIFIED (vitest + real browser) | `frontend/src/features/generation/components/ApplicationLifecyclePanels.tsx` | `applicationLifecycle.test.tsx` 8/8; `sprint13` FioriX workflow 4/4 |
| Regeneration / version compare (legacy project snapshots) | PARTIALLY_IMPLEMENTED | `generationProjectRoutes.js` (`/versions/compare`) | — |

## Platform

| Capability | Status | Main code | Verification / evidence |
|---|---|---|---|
| Persistence: JSON, SQLite, PostgreSQL, HANA migrations | TEST_VERIFIED (SQLite, PostgreSQL 16 local) | `infrastructure/db/*` | PostgreSQL lane 81/89; HANA not verified |
| Authentication / XSUAA / sessions / rate limit / security headers | TEST_VERIFIED (local) | `infrastructure/security/*`, `api/middleware/*` | `sec01Security`, `s14*`, `authIntegrationSuite` |
| SAP connectivity (BTP destination, Cloud Connector, preflight) | IMPLEMENTED_UNVERIFIED | `infrastructure/connectivity/*`, `adapters/btpDestinationAdapter.js` | 6 failing connectivity tests; no live run |
| Test isolation and lanes | TEST_VERIFIED | `backend/scripts/run-tests.mjs`, `infrastructure/config/dataPaths.js` | Tracked data unchanged after full runs |
| Cloud Foundry deployment | IMPLEMENTED_UNVERIFIED | `manifest.yml`, `manifest.fiorify-staging.yml`, `xs-security.json` | No CF CLI or credentials in this workspace |
| Frontend (React + Vite) | TEST_VERIFIED | `frontend/src` | vitest 230/230, typecheck, build |

## Known data and code inconsistencies

- `exportManager.js` stores projects in repo-root `data/generation-projects`;
  `generationProjectStore.js` uses `backend/data/generation-projects`.
- MM01 → F1602 is classified `VERIFIED_SUCCESSOR` using the in-code curated
  mapping. The candidate's provenance is shown as `CURATED_REFERENCE`, but
  the classification logic does not yet distinguish curated from retrieved
  evidence.
- The assessment store accepts a client-supplied `recommendation.outcome`
  when called directly. Hand-off still requires BUILD architect approval.
  To be reviewed in Sprint 15.

- Generic project PATCH and generic requirement create/update could write governed state (approval). Fixed in Sprint 5.
- Fixed in Milestone 6–10: composition join on shared single key; PostgreSQL repository dropping domainModelSpec/reports/assessmentContext; generated backends without database.
