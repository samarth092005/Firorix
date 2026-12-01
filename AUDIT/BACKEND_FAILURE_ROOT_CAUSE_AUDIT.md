# FioriX — Backend Failure Root-Cause Audit

**Branch:** `test-03`  
**Latest Sprint 6 Commit:** `69c8150`  
**Environment:** Windows, Node.js `v20.18.0`, npm `10.8.2`  
**Audit Mode:** Read-only investigation (no source files, manifests, or databases modified)

---

## 1. Executive Summary

The majority of observed backend test failures on `test-03` stem from **three shared architectural/environment root causes** rather than broken business logic:

1. **Silent SQLite Override of PostgreSQL Tests (`ENVIRONMENT_ISSUE`):** Root `.env.local` sets `FIORIFY_PERSISTENCE=sqlite`. `DatabasePool.getPool()` (`backend/src/infrastructure/db/pool.js:37-50`) calls `loadLocalEnv()` at module load and unconditionally returns `SqlitePool` (`SQLite 3 (sql.js)`) whenever `FIORIFY_PERSISTENCE=sqlite` — overriding `NODE_ENV=test` and `Fiorify_ALLOW_EMBEDDED_PG=true`. As a result, PostgreSQL-only tests (`SHOW`, `xmax`, `json_agg`, RLS `008_postgresql_rls_policies.sql`) execute against SQLite.
2. **PostgreSQL `Date` vs. SQLite `TEXT` Timestamp Mismatch (`DATABASE_COMPATIBILITY`):** `pg` returns `TIMESTAMPTZ` columns as JS `Date` objects, whereas `SqlitePool` (`sql.js`) returns ISO `TEXT` strings. Repositories (`generationProjectRepository.js:324, 337-338`, `assessmentRepository.js:405, 413-414`) call `.toISOString()` directly without checking type, crashing `getById()` and causing downstream `404` / persistence failures.
3. **Pre-Sprint-6 Multi-Clause `ALTER TABLE` Migration Failure (`DATABASE_COMPATIBILITY`):** PostgreSQL migrations `004_sap_system_registry.sql` and `005_modernization_intelligence.sql` combine `ALTER COLUMN ... TYPE` with multiple `ADD COLUMN` clauses in a single `ALTER TABLE`. Prior to Sprint 6's `sqlitePool.js` splitter fix (and still for `005` on pre-existing `backend/data/fiorify.sqlite`), SQLite rejected those statements, leaving `assessments.readiness_state` and `assessments.scoring_breakdown` missing.

---

## 2. Backend Test Failure Categories

| Category | Symptoms Observed | Classification |
|---|---|---|
| **Database Adapter Selection** | Tests expecting PostgreSQL (`embedded-postgres`) receive `SQLite 3 (sql.js)` | `ENVIRONMENT_ISSUE` |
| **Timestamp Hydration** | `e.timestamp.toISOString is not a function` at `generationProjectRepository.js:324` & `assessmentRepository.js:405` | `DATABASE_COMPATIBILITY` |
| **PostgreSQL-Only SQL in Repositories** | `json_agg` (`catalogueRepository.js:257, 262`), `xmax` (`transactionDiscoveryService.js:231`) | `DATABASE_COMPATIBILITY` |
| **PostgreSQL-Only SQL in Tests** | `SHOW app.current_tenant;` (`s2SecurityFoundation.test.js:304, 310, 317`), `008` RLS migration tests | `ENVIRONMENT_ISSUE` |
| **Missing `readiness_state` Column** | `005_modernization_intelligence.sql:18-21` skipped/failed on SQLite due to `ALTER COLUMN` | `DATABASE_COMPATIBILITY` |
| **SAP Connectivity (`kbl_fiori`, `S21` vs `S21_FIORI`)** | `kbl_fiori:8000` allowlist/test mismatch; `S21` vs `S21_FIORI` config | **Fixed in post-69c8150 working tree** (`localBtpConnectivity`, `s11SapPreflight`, `s2SapConnectivity` now `16/16` pass) |
| **Audit Hash-Chain (`GENESIS`)** | `previousHash` `undefined` when persisted/hydrated without `previous_hash` or non-first event | `APPLICATION_DEFECT` / `DATABASE_COMPATIBILITY` (confirmed `previous_hash` mapping exists in `assessmentRepository.js:409`; needs isolated verification against clean DB) |
| **Discovery (`NO_MATCH_PENDING` vs `NO_MATCH_CONFIRMED`)** | `FioriMatchingEngine.match` returns `NO_MATCH_PENDING` when `catalogueCompleteness.state` is not `COMPLETE` | `TEST_FIXTURE_ISSUE` / `ENVIRONMENT_ISSUE` (cache completeness check) |
| **Secret Scanner & Oversized Payload Socket Error** | Scanner flags demo password strings in Markdown reports; HTTP 413 oversized payload drops socket | `SECURITY_REVIEW` / `TEST_FIXTURE_ISSUE` |

---

## 3. Root Causes Confirmed by Code Evidence

### Confirmed Findings
1. **`.env.local` forces SQLite for all `node --test` runs (`backend/src/infrastructure/db/pool.js:10, 37-50`):**
   - `loadLocalEnv()` populates `process.env.FIORIFY_PERSISTENCE = 'sqlite'` from root `.env.local`.
   - `DatabasePool.getPool()` checks `persistenceMode === 'sqlite'` **before** `Fiorify_ALLOW_EMBEDDED_PG` or `NODE_ENV === 'test'`.
2. **Unsafe `.toISOString()` calls (`backend/src/infrastructure/db/repositories/generationProjectRepository.js:324, 337-338` and `assessmentRepository.js:405, 413-414`):**
   - `generationProjectRepository.js:336` already uses `row.approved_at.toISOString ? row.approved_at.toISOString() : row.approved_at`, proving the author knew string timestamps occur, but lines `324`, `337`, `338` and `assessmentRepository.js:405, 413, 414` lack that guard.
3. **PostgreSQL-only SQL in shared code paths:**
   - `catalogueRepository.js:257, 262`: `SELECT json_agg(...)` (unsupported in SQLite; SQLite uses `json_group_array`).
   - `transactionDiscoveryService.js:231`: `RETURNING id, (xmax = 0) AS is_new;` (`xmax` is a PostgreSQL tuple header column).
   - `s2SecurityFoundation.test.js:304, 310, 317`: `SHOW app.current_tenant;` (PostgreSQL GUC command).
4. **Migration `005_modernization_intelligence.sql:18-27` on existing SQLite DB:**
   - Combines `ALTER COLUMN system_id TYPE VARCHAR(64)` with `ADD COLUMN IF NOT EXISTS readiness_state`. `SqlitePool` (`sqlitePool.js`) previously failed to split `ALTER COLUMN` before `ADD COLUMN`; existing `backend/data/fiorify.sqlite` still lacks `readiness_state` unless repaired.
5. **Migration `008` location:**
   - `008_postgresql_rls_policies.sql` exists only under `backend/src/infrastructure/db/migrations/postgres/`, not `migrations/` or `migrations/hana/`.

### Likely Explanations (Not Re-Executed Against Live DB)
- **404 responses on assessment/generation retrieval:** Downstream consequence of `getById()` throwing `TypeError: e.timestamp.toISOString is not a function` or `INSERT` failing on missing `readiness_state` column, leaving records unpersisted.
- **Oversized payload socket failure (HTTP 413):** Node HTTP server destroys the socket before the client finishes streaming a >1MB body (`ECONNRESET` / `socket hang up` on client side).

### Unverified Assumptions
- Whether `embedded-postgres` (`^18.6.0-beta.19` in `backend/package.json`) starts cleanly on this Windows host when `FIORIFY_PERSISTENCE=postgres` is forced, or whether Windows Defender/antivirus or port `54334` blocks it.

---

## 4. Database Adapter & Persistence Assessment

- **Deterministic Selection Gap:** `DatabasePool.getPool()` lacks test-mode isolation. A local developer setting `FIORIFY_PERSISTENCE=sqlite` in `.env.local` silently forces `test:backend` onto `backend/data/fiorify.sqlite` (mutating dev data and breaking PG-specific tests).
- **Recommended Strategy:**
  - Keep PostgreSQL-specific SQL (`SHOW`, `xmax`, RLS `008`) for PostgreSQL suites, and **explicitly separate** PostgreSQL-only suites (skip or target PG when `FIORIFY_PERSISTENCE=sqlite`) from SQLite-compatible suites.
  - Normalize timestamps (`toIso(val)`) in `generationProjectRepository.js` and `assessmentRepository.js` so both `pg` (`Date`) and `SqlitePool` (`string`) work identically.
  - Ensure tests use an isolated temp `SQLITE_DB_PATH` (or `:memory:`) and never touch `backend/data/fiorify.sqlite`.

---

## 5. SAP Connectivity & Security Findings

- **Connectivity:** In the current working tree (post-`69c8150`), `localBtpConnectivity.test.js` (`2/2`), `s11SapPreflight.test.js` (`4/4`), and `s2SapConnectivity.test.js` (`8/8`) all pass (`16/16`, exit code `0`) after removing hardcoded `kbl_fiori` references and fixing `destinationUrl` and `sap_system_profiles` column repair.
- **Security:** `SapHttpClient.assertReadOnly()` (`GET`/`HEAD`/`OPTIONS` only) and credential scrubbing remain intact. Secret-scanner false positives on Markdown documentation should be scoped/excluded from `.md` report fixtures rather than weakening secret detection in source files.

---

## 6. Prioritized Minimal Remediation Plan

| Priority | Item | Classification | File & Line Reference | Minimal Safe Fix | Risk | Verification Test |
|---|---|---|---|---|---|---|
| **P0** | Test DB Isolation | `ENVIRONMENT_ISSUE` | `backend/src/infrastructure/db/pool.js:37-50` | Do not let `.env.local` override `NODE_ENV=test` when `Fiorify_ALLOW_EMBEDDED_PG=true` or `SQLITE_DB_PATH=:memory:`; isolate test DB from `backend/data/fiorify.sqlite`. | Low | `databaseAdapterAndMigrations.test.js` |
| **P0** | Timestamp `.toISOString()` Guard | `DATABASE_COMPATIBILITY` | `generationProjectRepository.js:324, 337-338`, `assessmentRepository.js:405, 413-414` | Add helper `toIso(v) => v?.toISOString ? v.toISOString() : v`. | Very Low | `s1PersistenceFoundation.test.js`, `generationPostgresIntegration.test.js` |
| **P1** | `assessments` SQLite Column Repair | `DATABASE_COMPATIBILITY` | `sqlitePool.js:122-155`, `005_modernization_intelligence.sql:18-21` | Extend `_ensureSapSystemColumns` (or generic column check) for `assessments.readiness_state` & `scoring_breakdown`. | Low | `s1PersistenceFoundation.test.js` |
| **P1** | `json_agg` & `xmax` Compatibility | `DATABASE_COMPATIBILITY` | `catalogueRepository.js:257, 262`, `transactionDiscoveryService.js:231` | Either run PG-only suites against PG or add dialect-aware query branch (`json_group_array` / `SELECT id` pre-check in SQLite). | Medium | `s4TransactionDiscovery.test.js`, `sprint7Catalogue.test.js` |
| **P2** | PG-Only RLS / `SHOW` Test Gating | `ENVIRONMENT_ISSUE` | `s2SecurityFoundation.test.js:304-317`, `db010RestartAndMultiInstance.test.js` | Guard `SHOW app.current_tenant` / RLS `008` assertions to skip cleanly when dialect is `sqlite` (not `postgres`). | Low | `s2SecurityFoundation.test.js`, `db010RestartAndMultiInstance.test.js` |
| **P2** | Secret Scanner & HTTP 413 Socket | `SECURITY_REVIEW` / `TEST_FIXTURE_ISSUE` | Secret scanner & HTTP body-limit handler | Exclude `.md` documentation examples from demo-password scan; drain/close request cleanly on 413. | Low | `secMasterRegressionSuite.test.js` |

---

## 7. Overall Backend Readiness Assessment

- **Sprints 1–6 CAP Modernization Pipeline:** **Healthy and passing** (`77/77` TAP tests, `275/275` syntax checks, `218/218` frontend tests).
- **Legacy S0/S1/S2 PostgreSQL Persistence Suites:** **Blocked primarily by `.env.local` forcing `sql.js` + 2-line `.toISOString()` / SQLite dialect gaps**, not by broken core business logic.
- **Recommended Next Action:** Authorize targeted application of **P0 + P1** fixes (test DB isolation, `toIso()` guard, `assessments` column repair, and PG-only test gating) without touching `backend/data/fiorify.sqlite`.
