# FioriX — Testing Baseline

Canonical record of how tests are run, what passes, what fails and why.
Update it whenever a sprint changes the numbers. All counts below were
reproduced in a Linux workspace with Node 22.23 and PostgreSQL 16.

## How to run

| Lane | Command | Needs | Notes |
|---|---|---|---|
| Backend syntax | `npm run check:backend` | — | 311 files |
| Frontend typecheck | `npm run typecheck` | — | `tsc --noEmit` |
| Frontend unit | `npm run test:frontend` | — | vitest |
| Frontend build | `npm run build` | — | vite |
| Backend SQLite (default) | `npm run test:backend` | — | Every file not assigned to another lane |
| Backend PostgreSQL | `DATABASE_URL=postgres://… npm run test:backend:postgres` | Disposable PostgreSQL database | Files listed in `backend/test/lanes.json` |
| Backend all | `npm run test:backend:all` | Optional `DATABASE_URL` | PostgreSQL lane reported **SKIPPED** (never passed) without it |
| Generated application | `node backend/scripts/run-tests.mjs --lane=generated-app` | Google Chrome/Chromium (`CHROME_PATH`), npm registry access on first run | Runs the GENERATED app: `npm ci` from its lockfile, UI5 build, CAP process, headless Chrome E2E, clean-folder ZIP execution. SKIPPED (not passed) without Chrome. `FIORIX_SCREENSHOT_DIR=<dir>` keeps screenshots. |
| Live SAP | `SAP_LIVE_TESTS=1 node backend/scripts/run-tests.mjs --lane=live-sap` | Authorised SAP destination | Empty today; nothing is live-verified |

Single files or name filters: `node backend/scripts/run-tests.mjs <name-fragment> …`.

Each lane runs with a fresh temporary `FIORIFY_DATA_DIR` and SQLite file.
Tests can no longer modify tracked files under `backend/data/`.

## History of the numbers

| Point | Command | Result |
|---|---|---|
| Reported Sprint 4 audit | "combined Sprint 4 + Sprint 0–3, sqlite" | 130 passed (command not recorded) |
| `7e3600d`, the two named suites | `sprint4StandardTransactionAnalysis` + `sprint0To3FoundationRelease` | **17 / 17** (5 + 12) |
| `7e3600d`, full suite, `FIORIFY_PERSISTENCE=sqlite` | `node --test 'backend/test/**/*.test.js'` | 925 tests, 838 pass, **87 fail** (25 files) |
| `7e3600d`, full suite, default mode | same, no env | 883 tests, 818 pass, ~65 fail (embedded PostgreSQL could not initialise) |
| `7e3600d`, `npm run test:backend` | `node --test backend/test/` | **Runs nothing on Node 22** (bare directory not expanded) |
| `f4cd4c9` + doc redaction, SQLite lane | `npm run test:backend` | 836 tests, **815 pass, 21 fail** (10 files; node's count includes one suite-level entry) |
| `f4cd4c9`, PostgreSQL lane | `npm run test:backend:postgres` | 89 tests, **81 pass, 8 fail** (4 files) |
| Frontend (at `7e3600d`) | `vitest run` | 218 / 218 |
| Sprint 5, SQLite lane | `npm run test:backend` | 858 tests, **841 pass, 17 fail** (9 files, all pre-existing) |
| Sprint 5, PostgreSQL lane | `npm run test:backend:postgres` | 90 tests, **82 pass, 8 fail** (4 files, all pre-existing) |
| Sprint 5, frontend | `vitest run` | 222 / 222 |
| Milestone 6–10, SQLite lane | `npm run test:backend` | 904 tests, **887 pass, 17 fail** (9 files, all pre-existing) |
| Milestone 6–10, PostgreSQL lane | `npm run test:backend:postgres` | 91 tests, **83 pass, 8 fail** (4 files, all pre-existing) |
| Milestone 6–10, frontend | `vitest run` | 222 / 222 |
| Milestone 6–10, generated app | `npm test` inside the generated project | 23 / 23 |
| Milestone 6–10, end-to-end demo | `node backend/scripts/demo-pipeline.mjs` | 14 / 14 steps |
| Milestone 11–14, SQLite lane | `npm run test:backend` | 916 tests, **899 pass, 17 fail** (same 9 files as before; +12 new `sprint11Ui5Generation`) |
| Milestone 11–14, PostgreSQL lane | `npm run test:backend:postgres` | 91 tests, **83 pass, 8 fail** (same 4 files) |
| Milestone 11–14, frontend | `vitest run` | 230 / 230 (+8 `applicationLifecycle`) |
| Milestone 11–14, generated-app lane | `--lane=generated-app` | 53 tests, **53 pass, 0 fail, 0 skipped** (3 files) |
| Milestone 11–14, generated project | `npm test` / `npm run test:ui` inside the exported project | 23 / 23 backend, 2 / 2 browser UI |

**130 vs 17.** The 130 figure cannot be reproduced from a recorded command.
Several combinations of the discovery and governance suites add up to exactly
130, but the original command was never recorded, so it is treated as
unverified. The authoritative numbers are the lane results above.

## Fixed in the remediation (`f22c55c`, `a60fdf1`, `f4cd4c9`)

| Root cause | Effect | Fix |
|---|---|---|
| Tracked catalogue cache overwritten (437 → 30 records) in `cd960aa` | FB50→F0718 and other matches lost; 5 matching + 2 Sprint 1 failures | Read-only seed + runtime overlay (see `PROJECT_STATUS.md`) |
| Tests wrote to tracked `backend/data/*.json` | Repo contamination, order-dependent results | `FIORIFY_DATA_DIR` isolation |
| Shared SQLite file across runs | State leaking between runs | Temp SQLite per lane |
| PostgreSQL-specific tests forced onto SQLite | ~40 failures (`toISOString`, `xmax`, `json_agg`, `SHOW`) | PostgreSQL lane |
| `node --test backend/test/` on Node 22 | Backend test script ran nothing | Runner script |
| Root `package-lock.json` out of sync | `npm ci` failed | Lockfile resynced |
| Admin self-approval exemption | GOV-003 failures; separation-of-duties defect | Exemption removed |
| Demo passwords named in a doc report | SEC-SCAN failure | Redacted |

Generated-app lane coverage: `sprint12AppRuntimePreview` (runtime, proxy,
parity, isolation, failures, connection states), `sprint13GeneratedAppE2E`
(18-step business scenario in the browser, generated suites, FioriX review
workflow), `sprint14ExportCleanRoom` (regeneration, secret scan, 18-step
clean-room ZIP execution).

## Remaining failures — SQLite lane (21 reported by node, 20 leaf tests, 10 files)

| File | Failing tests | Classification | Planned in |
|---|---|---|---|
| ~~`generationStudioMilestone2To4`~~ | ~~4~~ | **Fixed in Sprint 5**: tests now approve requirements through governed actions; import test reflects idempotent re-import. | — |
| `gen05Gen06FullVerificationAudit`, `gen08ReviewAndExport`, `s13ArtifactEngineering` | 3 | Legacy RAP/ABAP generator output assertions | Sprint 9 (decide: repair or retire RAP path) |
| `gen09ToolchainReadiness` | 1 | Environment-dependent workstation scan | Sprint 13 (move to an environment lane) |
| `db010RestartAndMultiInstance` | 1 | Expects 7 HANA migrations; migration parity drift | Sprint 10 (persistence) |
| `s3SapConnectivity` (2), `sapConnectivityMasterSuite` (4) | 6 | Test host `kbl_fiori:8000` rejected by the SAP host allowlist; probe-state assertions | Connectivity sprint |
| `secMasterRegressionSuite` | 2 | Audit hash-chain assertion; 413 body-limit test gets `fetch failed` (connection reset before response) | Sprint 15 (security) |
| `sprint75Audit` | 3 | Gateway catalogue error-state mapping (403/500/cached) | Connectivity sprint |

## Remaining failures — PostgreSQL lane (8 tests, 4 files)

| File | Classification |
|---|---|
| `s1LivePersistenceIntegration` (3) | Steps 1–6 pass. Generation-project hand-off is rejected because the HTTP flow ends with outcome `ADD_AND_CONFIGURE` even when the payload requests BUILD for a custom transaction. Needs tracing through the PostgreSQL assessment repository. |
| `s1PersistenceFoundation` (2) | Expects catalogue count ≥ 267 after migration; connection-interruption test uses DNS name `invalid-pg-host.corp` |
| `s2SapConnectivity` (2) | OData V2/V4 `$metadata` diagnostics assertions |
| `s7GenerationSpecificationEngine` (1) | 13-gate readiness percentage |

## Policy

- A sprint passes only if its focused tests pass and the lanes show **no new
  failures** against this baseline.
- Known failures are never hidden, skipped or deleted to make a lane green.
- Mock, local, PostgreSQL and live SAP results are reported separately.
