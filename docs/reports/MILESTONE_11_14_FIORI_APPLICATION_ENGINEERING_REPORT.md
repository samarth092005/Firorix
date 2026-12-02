# Milestone 11–14 — Fiori Application Engineering & Delivery

Branch `test-04`. Verification class: **LOCAL / MOCK MODE** (this workspace: Node 22, SQLite,
PostgreSQL 16, Google Chrome headless, npm registry). No Cloud Foundry deployment, no SAP system,
no SAP write operations, no external AI.

Representative scenario: custom transaction `ZFI_VENDINV` (Vendor Invoice Approval), the
fictitious customer evidence and approved specification from Milestone 6–10.

## 1. Commits

| Gate | Commit | Content |
|---|---|---|
| 11 | `8365dd6` | SAPUI5 generation from the approved spec + design; FioriX review screens; runtime/release modules |
| 12 | `03c995e` | Genuine preview: generated app runs in FioriX; isolation, failures, connection states |
| 13 | `032240b` | Browser end-to-end tests of the generated application and of the FioriX workflow |
| 14 | see `git log` (`feat(sprint-14)`) | Regeneration, CAP-native ZIP export, clean-room execution, documentation |

## 2. Acceptance gates

| Gate | Result | Focused evidence |
|---|---|---|
| 11 — Genuine SAPUI5/Fiori generation | **PASS** | `sprint11Ui5Generation` 12/12; real UI5 build; app exercised against its CAP backend in Chrome |
| 12 — Genuine preview and runtime | **PASS** | `sprint12AppRuntimePreview` 16/16 |
| 13 — Generated application testing | **PASS** | `sprint13GeneratedAppE2E` 23/23 (18-step scenario + generated suites + FioriX workflow) |
| 14 — Lifecycle, regeneration, ZIP | **PASS** | `sprint14ExportCleanRoom` 14/14 (18-step clean-room acceptance) |

No regressions: SQLite 899/916 and PostgreSQL 83/91 have exactly the baseline failure sets
(`TESTING_BASELINE.md`); frontend 230/230; backend syntax 311/311; Milestone 6–10 demo 14/14.

## 3. Existing generators and modules reused

- `FioriGeneratorEngine.generateCapFioriApplication` — same entry point; spec-driven projects
  branch to the design-driven generator, legacy projects keep `CapFioriAppGenerator`.
- `CapFioriContractExtractor` — CSN entity-set extraction refactored into `entitySetsFromCsn`
  and reused; new `extractFromDesign` adds the approved-spec / design / CAP lineage gates.
- `SpecDrivenCapGenerator` + templates (Milestone 6–10) — extended (workspaces, build scripts,
  UI serving, connection states, integrity), not replaced.
- `ArtifactRegistry` — manual-edit preservation reused; now reports per-file changes and keeps
  artifact lineage (`upstreamHashes`) correct on regeneration.
- `ExportManager` + `zipArchiver` + existing export/download routes — CAP-native branch added.
- Existing preview route conventions (same-origin proxy, session cookie) — reused for the runtime proxy.
- Sprint 5–8 endpoints for evidence, findings, specification and design — used unchanged by the new UI.

## 4. New capabilities

- Design-driven SAPUI5 generator (`generation/fiori/designDrivenUi5Generator.js`) and static
  validator (`designDrivenUi5Validator.js`).
- Generation releases with inventory, source fingerprint, change sets, customer-modified files,
  before/after comparison (`generation/runtime/applicationReleaseService.js`).
- Dependency/build toolchain with content-addressed cache: lockfile resolution, `npm ci`, UI5
  build (`generation/runtime/dependencyToolchain.js`).
- Application runtime manager (`generation/runtime/appRuntimeManager.js`) and authenticated
  same-origin proxy (`routes/applicationRoutes.js`).
- Generated server: built-UI serving, seven SAP connection states, generation integrity
  (fingerprint recomputation), declared demo users, stale WAL clean-up.
- Generated backend build (`scripts/build-backend.js`: CDS → `gen/srv/csn.json` + EDMX, handler load check).
- CAP-native export with secret scan, delivery docs, deployment/destination templates.
- Consistency guard: preview and export refuse a backend and UI from different spec versions.
- FioriX screens: findings review, specification approval, design review, application build,
  runtime preview, export & releases (`ApplicationLifecyclePanels.tsx`).

Implementation decision (recorded in the generated design as `UI-TECHNOLOGY`): the list report /
object page floorplans are realised as **freestyle SAPUI5 on OpenUI5 1.136 LTS**. SAP Fiori
elements V4 editing on CAP requires draft-enabled entities (the generated service is
transactional without draft) and `sap.fe` is part of the licensed SAPUI5 distribution, not
OpenUI5; freestyle OpenUI5 installs and builds offline from npm and ships in the ZIP.

## 5. Generated SAPUI5 project structure (ZFI_VENDINV)

```
fiorix-zfi-vendinv/
├── package.json            CAP root; npm workspaces ["app/*"]; build / test / test:ui scripts
├── package-lock.json       resolved for backend + UI workspace (registry.npmjs.org)
├── server.js               CAP bootstrap: OData V4, /app/<slug>/, /health, /fiorix/status
├── scripts/build-backend.js
├── db/schema.cds  db/data/*.csv (seed)
├── srv/service.cds  srv/service.js  srv/lib/{rules.json,businessRules.js}
├── test/service.test.js  test/fixtures.json
├── app/zfi-vendinv/
│   ├── package.json  ui5.yaml (OpenUI5 1.136.22)  README.md  test/ui.test.mjs
│   └── webapp/
│       ├── index.html  manifest.json  Component.js  css/style.css  i18n/i18n.properties
│       ├── model/appConfig.js (grants, actions from the spec)  model/formatter.js
│       ├── view/App | VendorInvoiceList | VendorInvoiceObjectPage | InvoiceItemObjectPage | NotFound
│       └── controller/BaseController | App | VendorInvoiceList | VendorInvoiceObjectPage | InvoiceItemObjectPage | NotFound
├── xs-security.json  .env.example  .gitignore  .cdsrc.json  README.md
├── fiorix-generation.json  fiorix-export-manifest.json            (export)
├── docs/DELIVERY.md  deploy/{README.md, mta.yaml.template, destinations.example.json}  (export)
```

Functions generated from the approved spec (and only those): shell with MOCK/CONNECTED badge,
SAP connection state and demo-user switcher; list report with search (`$search`), filters
(text contains, date range, status multi-select), sort dialog, paging (growing), count, create;
object page with breadcrumbs, header status/amount/attributes, edit/save/cancel (batched),
child table with add/delete (only with DELETE grant), deep create, lifecycle actions visible by
role and source status, parameter dialogs with mandatory checks, confirmation dialogs, message
popover, field value states from backend messages; child detail page; not-found page; empty,
loading and error states; responsive pop-in. Not generated: delete of invoices (no role holds
DELETE in the spec).

## 6. Preview runtime architecture

```
Browser (FioriX session cookie)
  └─ /api/v1/generation/projects/:id/application-runtime/content/*   ← authorised, tenant-scoped
       └─ proxy (strips FioriX cookie/bearer, no WWW-Authenticate, SAMEORIGIN, CSP)
            └─ 127.0.0.1:<free port>  node server.js  (generated CAP + built SAPUI5)
                 └─ <runtime-work-dir>/<tenant>/<project>/<generationId>/db/fiorix-demo.sqlite
```

Start: resolve release → materialise workspace (once per generation) → `npm ci` from the
generated lockfile into a shared cache keyed by lockfile hash → UI5 build cached by UI source
hash → spawn on a free loopback port → health check (timeout) → `/fiorix/status` must report the
release fingerprint (**parity VERIFIED**, else `PARITY_MISMATCH`) → RUNNING. Lifecycle: stop
(SIGTERM → SIGKILL, port released), restart (database kept), reset demo data (re-seed), crash
detection, idle shutdown, LRU capacity limit (`FIORIX_RUNTIME_MAX`), all children killed when
FioriX exits. Errors carry code, phase and log tail (`START_FAILED`, `START_TIMEOUT`,
`DEPENDENCY_INSTALL_FAILED`, `UI_BUILD_FAILED`, `RUNTIME_CRASHED`). Configuration:
`FIORIX_RUNTIME_CACHE_DIR`, `FIORIX_RUNTIME_WORK_DIR`, `FIORIX_RUNTIME_MAX`,
`FIORIX_RUNTIME_IDLE_MS`, `FIORIX_RUNTIME_START_TIMEOUT_MS`.

The synthetic HTML preview (`fioriHorizonTemplate.js`) refuses spec-driven projects
(`USE_APPLICATION_RUNTIME`).

## 7. FioriX internal review screens

| Screen | Stage | Actions (all through governed endpoints) |
|---|---|---|
| Evidence findings review | Requirements | filter by type/status, accept, reject (reason), undo, create requirement; consent state shown |
| Specification & Design | Architecture & Gates → “Specification & Design” | generate draft, submit, approve on behalf of the customer (separation of duties enforced by the backend), reject with reason, version list, compare |
| Design review | same | generate/regenerate, staleness against the approved spec, pages, floorplans, deferrals, decisions |
| Generate the application | Build (spec-driven projects) | one-click design → CDS → CAP → SAPUI5, step results, UI validation, file list, release |
| Run the generated application | Live Preview (spec-driven projects) | start mock/connected, phase progress, restart, reset demo data, stop, log, parity/mode/connection badges, embedded app |
| Download the application | Export & Connect (spec-driven projects) | create ZIP, download, generation id, release history with change sets and customer-modified files |

Legacy projects keep the previous screens unchanged.

## 8. Backend integration results

UI → CAP OData V4 (`../../odata/v4/vendor-invoice/`, relative, works standalone and behind the
proxy). Verified in the browser: `$count`, `$search`, `$filter`, `$orderby`, `$expand`
(auto-expand-select), deep create (header + items in one POST), batched PATCH/POST/DELETE on
save, bound actions `submit` / `approve(note)` / `reject(reason)`, 400 validation messages with
field targets, 403 role refusals, 409 lifecycle refusals (including from a stale tab).

## 9. Mock data and persistence

Seeded on first start from `db/data` (5 invoices from the customer sample CSV + generated items,
labelled demo values). Persistence verified across backend restarts in the preview (Gate 12, 13)
and in the extracted ZIP (Gate 14); “reset demo data” re-seeds. Every UI surface states
**MOCK / DEMO DATA — not connected to SAP**; mock responses are never presented as SAP data.

## 10. Visual evidence

Screenshots in `docs/reports/milestone-11-14/` (taken by the automated browser tests):

| File | Shows |
|---|---|
| `01-list-report-seeded.png` | list report, 5 seeded invoices, mode badge, connection state, demo user |
| `03-object-page.png` | object page with header, sections and items |
| `04-create-with-items.png` | create mode with two line items |
| `08-edit.png` | edit mode with added item and footer |
| `09b-status-filter.png`, `09c-empty-state.png` | status filter result; empty state |
| `11a-reject-reason-required.png` | reject dialog: mandatory reason enforced |
| `13-approved.png` | approved invoice with approval note |
| `14-approve-twice-refused.png` | backend 409 shown in a stale second tab |
| `15-viewer-read-only.png` | read-only persona without create/edit |
| `16a-validation-amount.png` | backend validation message and field state |
| `18-after-restart.png` | data intact after backend restart |
| `state-load-error.png`, `state-phone-list.png` | error/retry state; phone layout with pop-in |
| `fiorix-01…05-*.png` | FioriX: findings review, spec approval, design review, build, preview panel |
| `15-exported-app-list.png`, `16-exported-app-approved.png` | the app running from the extracted ZIP |

Step logs: `e2e-steps.json`, `cleanroom.json`.

## 11. Test commands and results

| Command | Result |
|---|---|
| `node backend/scripts/run-tests.mjs --lane=generated-app` | **53 / 53** (sprint12 16, sprint13 23, sprint14 14), 0 skipped |
| `npm run test:backend` (SQLite lane) | 916 tests, 899 pass, 17 fail — baseline set (9 files) |
| `DATABASE_URL=… npm run test:backend:postgres` | 91 tests, 83 pass, 8 fail — baseline set (4 files) |
| `npm --prefix frontend test` | 230 / 230 |
| `npm run typecheck`, `npm run build` | pass |
| `npm run check:backend` | 311 / 311 files |
| `node backend/scripts/demo-pipeline.mjs` | 14 / 14 (Milestone 6–10 demo still passes) |
| inside the exported project: `npm test`, `npm run test:ui` | 23 / 23, 2 / 2 |

Changes vs the Milestone 6–10 baseline: SQLite +12 tests (Sprint 11 suite), same 17 failures;
PostgreSQL unchanged; frontend +8.

## 12. ZIP contents and fingerprint

Clean-room run (Gate 14): ZIP 111 KB, 47 files under `fiorix-zfi-vendinv/`: the 40 release
source files listed in §5 (`fiorix-generation.json` lists each with sha256 and origin), plus
`fiorix-export-manifest.json`, `docs/DELIVERY.md`, `deploy/README.md`,
`deploy/mta.yaml.template` and `deploy/destinations.example.json`. Excluded by construction:
`node_modules`, `*.sqlite*`, `app/*/dist`, `gen/`, logs, `.env`, customer evidence. Secret scan
(private keys, cloud/GitHub/Slack tokens, JWTs, client secrets, credentials in URLs) passed; a
test proves a planted private key blocks the export.

Fingerprint of that run: preview = export manifest = running exported app =
`47378cfe2d88eb928a3562ee220cf248a97d8c0b5bb6002c5200d83dfd927091`
(generation `GEN-001-47378cfe2d`, specification v1). Fingerprints differ per run because each
test generates a new project with its own specification id.

## 13. Clean-folder independent execution

All 18 mandated steps passed (`cleanroom.json`): generate → preview → record → export via API →
extract with `unzip` into an empty folder outside the workspace → required files, exclusions,
no machine paths, checksums → `npm ci` (real install, not a link) → `npm run build:backend`
(CSN + EDMX) → `npm run build:ui` (UI5 self-contained, 47 s) → `npm test` 23/23 and
`npm run test:ui` 2/2 → first start creates and seeds the database → backend and frontend
served (`/` → app) → browser: create with item, update, submit as clerk, approve as approver →
restart keeps data → `/fiorix/status` reports the same fingerprint and specification as the
preview. The environment passed to the extracted project contained only OS and network
settings (PATH, HOME, proxy, CA bundle) — no FioriX variables.

## 14. Known limitations

- The machine's npm cache was warm, so `npm ci` in the clean room took seconds; the UI5
  framework cache (`~/.ui5`) was also shared. Project files and `node_modules` were independent.
- The first preview of a new dependency set needs npm registry access (lockfile, `npm ci`,
  OpenUI5 download); later previews reuse the cache. Air-gapped FioriX installs need a
  pre-populated cache or an internal registry.
- Fiori elements is not generated for this transactional service (see the `UI-TECHNOLOGY` decision);
  read-only applications could use Fiori elements in a later sprint.
- The specification does not restrict editing by status, so approved invoices remain editable
  by clerks; the generator does not invent that rule.
- Status colours and the amount/currency header pairing are presentation defaults derived from
  names (documented in the generated report and code).
- The preview proxy authorises by FioriX session (SameSite=Lax cookie); a CSRF token for
  state-changing preview requests is planned for Sprint 15.
- Production profile (XSUAA, HANA) and the `mta.yaml` template are not verified.
- Test hygiene (pre-existing): a PostgreSQL-lane test writes pre-migration backup snapshots to
  `backend/data/backups/` (git-ignored) instead of the isolated data directory. Snapshots
  created by this milestone's runs were removed; the test should honour `FIORIFY_DATA_DIR`.
- The legacy synthetic preview and the legacy RAP/ABAP generators still exist for projects
  without an approved specification (3 legacy RAP test failures remain in the baseline).

## 15. Remaining live SAP dependencies

- S21 authorisation (ADT/DDIC 401/403) — blocks live discovery/analysis verification.
- No live SAP OData service has been called by a generated app; connected mode is verified only
  against local SAP OData mocks (VERIFIED, AUTHORIZATION_BLOCKED, PARTIALLY_AVAILABLE,
  CONNECTION_FAILED, NOT_CONFIGURED, DISCONNECTED).
- BTP Destination/Connectivity/Cloud Connector for generated apps: templates only.
- Complete Fiori Apps Library source (BUILD_NEW for standard T-codes stays unreachable).

## 16. Sprint 15 — security and hardening plan

1. Preview proxy: CSRF token for non-GET runtime requests; restrict cookie path; per-runtime
   rate limits and request-size limits.
2. Runtime sandboxing: run generated apps under a restricted OS user / container, CPU and memory
   limits, no outbound network in mock mode, read-only source mount.
3. Dependency governance: `npm audit` gate and an allow-list for the generated lockfile;
   pinned OpenUI5 / @sap/cds versions; SBOM in the export manifest.
4. Export: signed export manifest; optional evidence export with explicit approval; widen the
   secret scan (entropy check) and scan uploaded evidence.
5. Upload/parsing hardening (zip bombs, PDF/XLSX parser limits already partial), remaining
   security suite failures (`secMasterRegressionSuite` hash chain, 413 handling).
6. Production profile: XSUAA login through an approuter for generated apps, removal of mocked
   users from production builds, HANA deployment verification.
7. Decide: retire or repair the legacy RAP/ABAP generator and the synthetic preview.

## 17. Cloud Foundry deployment prerequisites

- CF CLI access and credentials for the target org/space (not available in the agent workspace);
  confirm the space is not production.
- Bound services per `manifest.fiorify-staging.yml`: XSUAA, Destination, Connectivity; a
  persistent database service (PostgreSQL or HANA) — the staging manifest still uses
  container-local SQLite.
- Generated-app preview on CF needs: outbound access to the npm registry (or an internal
  mirror), disk for the runtime cache (`FIORIX_RUNTIME_CACHE_DIR`), memory for up to
  `FIORIX_RUNTIME_MAX` child processes, and Chrome only for tests (not at runtime).
- Build the FioriX frontend before `cf push` (`npm run build`).
- Post-deploy checks: health, login, findings/spec/design screens, application build, preview
  start (parity VERIFIED), ZIP download.
