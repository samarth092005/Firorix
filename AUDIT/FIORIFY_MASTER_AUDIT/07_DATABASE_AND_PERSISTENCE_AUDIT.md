# 07 — Database & Persistence Audit

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix\backend\src\infrastructure\db`  

---

## 1. Dual-Dialect Persistence Architecture

Fiorify abstracts database access behind `DatabaseAdapterFactory` (`databaseAdapterFactory.js`):
- **Development / Testing:** `PostgresAdapter` (`pg` pool, `max: 20`, with `embedded-postgres` fallback when `FIORIFY_ALLOW_EMBEDDED_PG=true`).
- **Production (SAP BTP Cloud Foundry):** `HanaAdapter` (`@sap/hana-client`) bound via `VCAP_SERVICES` (`hana` / `hanatrial`).
- **Fail-Closed Production Invariant:** In `NODE_ENV=production`, `DatabaseAdapterFactory` **refuses to start** with PostgreSQL unless `FIORIFY_ALLOW_POSTGRES_IN_PRODUCTION=true` (staging opt-in) is explicitly set.

---

## 2. Migration Inventory (001–008)

Both `migrations/postgres/` and `migrations/hana/` contain matching migration sets (plus root `migrations/` 001–007):

| Migration | Scope | Up & Down Scripts |
|---|---|---|
| `001_initial_schema` | Core assessments, candidates, systems, history | Yes (`.sql` & `.down.sql`) |
| `002_security_audit` | Security audit events & tamper-evident hash chain | Yes |
| `003_handoffs_and_approvals` | Modernization handoffs & Lead Architect approvals | Yes |
| `004_sap_system_registry` | SAP system registry, credentials, diagnostics | Yes |
| `005_modernization_intelligence` | Fit-gap criteria, scoring models, candidate caches | Yes |
| `006_specification_lifecycle` | Generation projects, spec versions, approvals, traceability | Yes |
| `007_deployment_orchestration` | Deployment plans, cryptographic approvals, executions | Yes |
| `008_postgresql_rls_policies` / `008_hana_tenant_isolation` | Row-Level Security (PG) & Tenant Isolation (HANA) | PG has `.down.sql`; HANA has `.sql` |

---

## 3. Persistence Verification & Risks

1. **PostgreSQL & Embedded-PG:**
   - Verified operational in backend test suites (`databaseAdapterAndMigrations.test.js`, `db010RestartAndMultiInstance.test.js`, `generationPostgresIntegration.test.js`).
   - Browser refresh persistence is backed by PostgreSQL/store state + URL `projectId` sync.
2. **SAP HANA Cloud Adapter (`hanaAdapter.js`):**
   - `HanaAdapter.adaptSql()` translates `$1, $2` PostgreSQL placeholders to HANA `?` positional parameters via `sqlDialectHelper.js`, enforces TLS (`encrypt: true`, `sslValidateCertificate: true`), and reads `VCAP_SERVICES`.
   - **Risk / Status:** Live SAP HANA Cloud execution is `BLOCKED BY EXTERNAL DEPENDENCY` in this local environment (no live BTP HANA Cloud instance bound); only SQL adaptation and mock/unit contracts are verified locally.
3. **JSON File Stores in Local Dev:**
   - When `FIORIFY_PERSISTENCE` is not `postgres`/`hana`, `AssessmentStore` and `GenerationProjectStore` can fall back to local JSON files (`backend/data/`), which is suitable for local dev but explicitly blocked in production (`allowVolatileStoreInProduction` is false in prod).
