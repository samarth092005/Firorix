# FioriX — Master Product Roadmap (revised against the real repository)

Source vision: `FIORIX_MASTER_PROJECT_CONTEXT_AND_EXECUTION_PLAN.md` and the
final execution directive (test-04, local synchronisation, Cloud Foundry
redeployment). This revision keeps every capability in scope. It reorders and
re-scopes sprints because much of the generation stack already exists (see
`IMPLEMENTATION_INVENTORY.md`). Existing modules are extended, not rebuilt.

Branch: `test-04` (from `test-03` @ `7e3600d`). No merge to `test-03`,
`test-02` or `main` without explicit approval.

## Delivery target

T-code → discovery → standard matching → autonomous analysis **or** custom
evidence → approved application specification → CDS → CAP backend → genuine
SAPUI5/Fiori app → seeded mock database → configurable SAP connectivity →
preview **of that same generated app** → automated tests → ZIP export that
runs independently → redeployed FioriX on Cloud Foundry.

## Sprints

| # | Sprint | Builds on (existing) | Real gaps to close | Acceptance gate |
|---|---|---|---|---|
| R | **Baseline remediation** ✅ | — | Catalogue regression, test contamination, lanes, scripts, lockfile, GOV-003 | Done: `f22c55c`, `a60fdf1`, `f4cd4c9` |
| 5 | Custom Evidence Intake & Requirements Workspace ✅ | `artifactStorage.js`, `requirements/*`, `RequirementsDesigner.tsx` | Evidence model + migration, secure upload API, immutable originals, typed requirement↔evidence links, capture-area coverage, cross-project isolation, UI panel, fix requirements-import drift | Z-code workspace without the autonomous path; multi-file upload; type/size/content checks; originals unchanged; links validated; review state persisted and audited; no cross-project access |
| 6 | Evidence Intelligence ✅ (Milestone 6–10) | `aiArchitectService.js` (vision) | Extractor routing: native DOCX/PDF/XLSX/CSV first, vision behind a **consent gate**, OCR fallback only for image-only pages, optional GUI-scripting import (file-based, read-only), screen grouping, schema-validated findings with provenance | Searchable docs parsed without OCR; no external processing without consent; findings carry source locations; low-confidence items go to review |
| 7 | Requirements Intelligence & Canonical Specification ✅ | `requirementsIntelligenceEngine.js`, `specificationVersioningService.js` | One versioned canonical spec contract fed by both paths; gap/conflict detection; approval creates immutable versions | Same contract from standard and custom paths; invalid specs rejected; approval history persisted |
| 8 | Design Workspace & Semantic Model ✅ | `datamodel/*`, `architecture/*` | Derive design + semantic model from the canonical spec; fix data-model test drift | Every spec screen/action maps to a design element or explicit deferral; model validates |
| 9 | CDS & CAP Scaffolding ✅ | `cap/*` (compiler-validated) | Drive generation from the canonical spec; deterministic output; decide repair vs retire legacy RAP path | Generated project `npm install && cds compile` succeeds |
| 10 | CAP Business Logic & Persistence + **Mock/Demo data** ✅ | `capServiceHandlerGenerator.js` | Validations, actions, status transitions, seeded realistic CSV data **inside the generated project**, clearly marked mock mode | CRUD/actions against SQLite; restart persistence; invalid ops rejected |
| 11 | Genuine UI5/Fiori Generation ✅ (Milestone 11–14) | `fiori/*` | Floorplans from the design model; OData V4 binding to the generated CAP service | Generated app builds; routes and bindings valid |
| 12 | Functional Controls & **Genuine Preview** ✅ | `preview/previewManager.js` | Replace `fioriHorizonTemplate.js` preview with a sandboxed run of the generated CAP + UI5 project; delete the hand-built HTML path | Preview serves the generated `webapp/`; actions hit generated handlers; data persists; preview build hash = export hash |
| 13 | Testing of generated apps ✅ | `quality/qualityEngineeringService.js` | Generated backend tests, UI integration tests, E2E journey; environment lane for toolchain tests | Tests linked to spec version; negative paths covered |
| 14 | Lifecycle, Regeneration & **Independent ZIP Export** ✅ | `export/*`, version compare | Ownership boundaries for regeneration; export = preview project; clean-room extract-install-run check | Extracted ZIP installs, starts and passes its tests with no FioriX services; no secrets |
| C | **Configurable SAP Connectivity** | `infrastructure/connectivity/*`, `btpDestinationAdapter.js` | Generated project: destination-based remote service templates (OData V2/V4), explicit connected vs mock mode, no silent mock fallback; fix connectivity test drift | Mock mode works offline; connected mode reports real status; nothing hard-coded |
| 15 | Security & Product Hardening | `infrastructure/security/*` | Upload/parsing hardening, client-supplied outcome review, dependency audit, remaining security test failures | Security lanes green; no secrets in source/logs/exports |
| D | **Release, local sync & Cloud Foundry redeployment** | manifests, `xs-security.json` | Inspect CF target, back up config, deploy `test-04`, post-deploy validation, deployment report | App RUNNING, route works, health/DB/preview/export verified, report with URL |

## Blockers known now

| Blocker | Affects | Owner |
|---|---|---|
| No Cloud Foundry CLI/credentials in the agent workspace | Sprint D | User: run deployment locally, or provide CF access in the agent environment |
| S21 ADT/DDIC authorisation (HTTP 401/403 historically) | Live verification of discovery/analysis | Customer Basis |
| No complete Fiori Apps Library source | BUILD_NEW for standard T-codes | Product decision: licensed full export, or live sync with explicit completeness proof |
| Consent for sending evidence to an external AI provider | Sprint 6 vision | User / customer |
