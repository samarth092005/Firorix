# FioriX — Project Status

**Read this first when resuming.** Updated at every checkpoint.

| | |
|---|---|
| Repository | `samarth092005/Firorix` |
| Integration branch | `test-04` (created from `test-03` @ `7e3600d` on 2026-12-01) |
| Protected | `test-03` (`7e3600d`), `test-02`, `main` — not modified |
| Current sprint | Sprint 6 — Evidence Intelligence (next) |
| Last completed | Sprint 5 — Custom Evidence Intake & Requirements Workspace (PASS) |

Companion records: `MASTER_PRODUCT_ROADMAP.md`, `IMPLEMENTATION_INVENTORY.md`,
`ARCHITECTURE.md`, `TESTING_BASELINE.md`.

## Verification classes used

`MOCK` (fixtures / mocked SAP), `LOCAL` (this workspace: SQLite, PostgreSQL 16,
Node 22), `GITHUB` (pushed to origin), `CF` (deployed and checked on Cloud
Foundry), `LIVE_SAP` (checked against an authorised SAP system).

## Checkpoints

| Commit | Content | Verification |
|---|---|---|
| `f22c55c` | Catalogue: read-only seed (409 SAP-retrieved records) + runtime overlay, honest provenance, COMPLETE requires a full-library assertion | LOCAL, GITHUB |
| `a60fdf1` | Test infrastructure: `FIORIFY_DATA_DIR` isolation, lanes runner, npm scripts, root lockfile | LOCAL, GITHUB |
| `f4cd4c9` | GOV-003: administrators can no longer implicitly self-approve | LOCAL, GITHUB |
| `b08c7b9` | Status records; root runtime dependencies for Cloud Foundry (`@sap/cds`, `sql.js`); demo-password redaction in an old report | LOCAL, GITHUB |

## Sprint R — Baseline remediation: **PASS**

- Matching defect fixed at the root (catalogue overwritten in `cd960aa`).
  FB50→F0718, MM01→F1602 matched. SM50 and Z-codes stay
  `SEARCH_INCOMPLETE`.
- Tests no longer write tracked files. Lanes separated.
- SQLite lane 815/836 (was 838/925 with PostgreSQL tests mixed in and 87
  failing). PostgreSQL lane 81/89. Frontend 218/218. Syntax 279/279.
  Typecheck pass. Every remaining failure is classified in `TESTING_BASELINE.md`.
- Found during remediation:
  - A clean Cloud Foundry-style install could not start (`Cannot find
    module '@sap/cds'`). Fixed by declaring root dependencies; liveness
    returns 200 in a clean production install (LOCAL).
  - Catalogue provenance overclaimed: synthesized and curated records were
    labelled as official SAP data, and cached records as live. Fixed.

## Sprint 5 — Custom Evidence Intake & Requirements Workspace: **PASS**

Report: `docs/reports/SPRINT_05_CUSTOM_EVIDENCE_WORKSPACE_REPORT.md`.
Evidence upload API with content-based type checks, write-once
checksum-verified originals, review lifecycle with audit trail, validated
requirement↔evidence links, 12-area coverage, project/tenant isolation,
UI panel. Closed two governance gaps (generic PATCH could forge approvals).
SQLite lane 841/858, PostgreSQL lane 82/90, frontend 222/222 — no new
failures. Verification: LOCAL.

## Decisions taken (flag for the user)

1. **GOV-003 tightened**: admins must use the audited override to approve
   their own assessments. Security-relevant, matches the documented policy.
2. **Governed fields locked (Sprint 5)**: the generic project PATCH may
   only change descriptive fields and `requirementsSpec.uiPreferences`;
   requirement CONFIRMED/APPROVED only via the confirm/approve actions.
3. **BUILD_NEW for standard T-codes is unreachable** until a complete
   catalogue source exists. This was already true before (30 records), but
   it is now explicit. The Sprint 4 autonomous analysis is reachable only
   with an injected complete catalogue.
4. Two demo passwords were named in
   `docs/reports/MILESTONE_3_ACCEPTANCE_CLOSURE_REPORT.md`. Redacted; still
   in git history. Rotate them if they were ever used on a real environment.

## Open blockers

| Blocker | Needed from |
|---|---|
| Cloud Foundry deployment: no CF CLI or credentials in the agent workspace | User |
| Staging manifest uses SQLite in the container — data is lost when the container is replaced; no database service bound | User decision: bind PostgreSQL/HANA for staging |
| Live SAP (S21) authorisation | Customer Basis |
| External AI processing of customer evidence (Gemini) | User/customer consent policy before Sprint 6 |
| Complete Fiori Apps Library source | Product decision |

## Deployment notes (for Sprint D)

- Build the frontend before `cf push` (`npm run build`). `frontend/dist`
  is not in git; without it `/` returns the API description.
- `manifest.fiorify-staging.yml`: app `fiorify-staging`,
  `nodejs_buildpack`, health check `/api/v1/health/liveness`, services
  `Fiorify-destination`, `Fiorify-connectivity`, `Fiorify-xsuaa`.

## Local synchronisation (user machine, not yet done)

The agent works in a cloud workspace and cannot see `C:\Users\samarth\firorix`.
Nothing on the local machine has been synchronised or verified. Exact
commands are in the latest chat report. Note that local
`backend/data/fiori_app_catalog_cache.json` and `generationHandoffs.json`
were likely modified by earlier local test runs and will conflict.

## Exact next action

Sprint 6 — Evidence Intelligence. **Blocked on a consent decision** before any
customer evidence is sent to an external AI provider (Gemini is wired today).
Work that does not need the decision: native DOCX/XLSX/CSV/searchable-PDF
extraction into schema-validated findings with source locations
(`processingStatus` → EXTRACTED), image-only PDF detection, extraction
routing, and a consent gate (default off) in front of any external vision/OCR.
