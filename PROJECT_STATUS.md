# FioriX — Project Status

**Read this first when resuming.** Updated at every checkpoint.

| | |
|---|---|
| Repository | `samarth092005/Firorix` |
| Integration branch | `test-04` (created from `test-03` @ `7e3600d` on 2026-12-01) |
| Protected | `test-03` (`7e3600d`), `test-02`, `main` — not modified |
| Current sprint | — (Milestone 11–14 complete; Sprint 15 not started, awaiting direction) |
| Last completed | Milestone 11–14 — Fiori Application Engineering & Delivery (PASS, LOCAL / MOCK) |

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

## Milestone 6–10 — Application Intelligence & Backend Engineering Pipeline: **PASS**

Report: `docs/reports/MILESTONE_06_10_APPLICATION_INTELLIGENCE_AND_BACKEND_REPORT.md`;
end-to-end run: `docs/reports/MILESTONE_06_10_PIPELINE_DEMO.md` (14/14).
Checkpoints `32060f7` (G6), `16baef3` (G7), `f2e6e4d` (G8), `432e337` (G9–10).
SQLite lane 887/904, PostgreSQL lane 83/91, frontend 222/222, generated app
tests 23/23. Verification: LOCAL / MOCK MODE.

Configuration introduced: `FIORIX_EXTERNAL_AI_ENABLED` (default off),
`FIORIX_VISION_PROVIDER` (none|gemini|fixture), `FIORIX_OCR_PROVIDER`
(none|tesseract), `FIORIX_ALLOW_MOCK_PROVIDERS` (tests only). Generated apps:
`FIORIX_APP_MODE` (mock|connected).

## Milestone 11–14 — Fiori Application Engineering & Delivery: **PASS**

Report: `docs/reports/MILESTONE_11_14_FIORI_APPLICATION_ENGINEERING_REPORT.md`; screenshots
`docs/reports/milestone-11-14/`.

| Gate | Scope | Status | Checkpoint |
|---|---|---|---|
| 11 | SAPUI5 app generated from approved spec + design; FioriX review screens | PASS (LOCAL) | see git log `feat(sprint-11)` |
| 12 | Real runtime preview of the generated app; isolation; parity | PASS (LOCAL) | see git log `feat(sprint-12)` |
| 13 | Generated-application testing (browser E2E) | PASS (LOCAL) | see git log `test(sprint-13)` |
| 14 | Regeneration, CAP-native ZIP export, clean-folder execution | PASS (LOCAL) | see git log `feat(sprint-14)` |

Gate 11 evidence: `backend/test/sprint11Ui5Generation.test.js` 12/12; frontend
230/230 (8 new); regression suites for CDS/CAP/Fiori/spec/design/evidence 74/75
(the 1 failure is the pre-existing legacy RAP audit in `TESTING_BASELINE.md`).
Generated app built with UI5 Tooling (OpenUI5 1.136.22 LTS) and exercised in
headless Chrome against its CAP backend (list, object page, deep create with
items, edit, submit/reject/approve, stale approval refused, validation messages,
search/filter, role-dependent controls). Verification: LOCAL / MOCK MODE.

Gate 12 evidence: `backend/test/sprint12AppRuntimePreview.test.js` 16/16 in
the new `generated-app` lane (real `npm ci` from the generated lockfile, UI5
build, CAP process, authenticated same-origin proxy, headless Chrome). Covers
parity (running server recomputes the release fingerprint), restart
persistence, project and tenant isolation, path traversal, startup failure
and timeout, crash detection, stop/port release, capacity limit, connected
mode, and the SAP connection states VERIFIED / AUTHORIZATION_BLOCKED /
PARTIALLY_AVAILABLE / CONNECTION_FAILED / NOT_CONFIGURED / DISCONNECTED
against local SAP OData mocks. The synthetic HTML preview now refuses
spec-driven projects (`USE_APPLICATION_RUNTIME`). Preview/export/security
regressions: only the 2 known legacy RAP failures. Verification: LOCAL / MOCK.

Gate 13 evidence: `backend/test/sprint13GeneratedAppE2E.test.js` 23/23 —
the 18-step ZFI_VENDINV scenario performed through the generated SAPUI5 UI in
the FioriX preview (headless Chrome, screenshots per step), error/empty/phone
states, the generated project's own suites (backend 23/23, browser UI 2/2) and
the FioriX review workflow in the real FioriX frontend (findings decision,
specification approval by a second user on behalf of the customer, design,
build, preview panel). Full lanes after Gate 13: SQLite 899/916 and PostgreSQL
83/91 — identical failure sets to the baseline; frontend 230/230.

Gate 14 evidence: `backend/test/sprint14ExportCleanRoom.test.js` 14/14 —
regeneration from spec v2 with a preserved customer edit and change set,
preview follows the new generation, inconsistent generations refused, planted
secret blocks the export, and the 18-step clean-room run: ZIP extracted to an
empty folder, `npm ci`, CDS/CAP build, UI5 build, generated tests 23/23 + 2/2,
seeded start, browser CRUD + submit/approve, restart persistence, fingerprint
identical to the preview. Final lanes: generated-app 53/53, SQLite 899/916,
PostgreSQL 83/91 (baseline sets), frontend 230/230, syntax 311/311.

Found and fixed: artifact lineage (`upstreamHashes`) was not updated on
regeneration, so CAP generation after a spec change failed with
`STALE_CDS_ARTIFACT`; legacy preview/export routes ignored the server's
project store.

Design decision recorded in the generated design (`UI-TECHNOLOGY`): the list
report / object page floorplans are realised as freestyle SAPUI5 (OpenUI5) —
Fiori elements V4 editing on CAP needs draft-enabled entities and `sap.fe` ships
only with licensed SAPUI5.

## Decisions taken (flag for the user)

1. **GOV-003 tightened**: admins must use the audited override to approve
   their own assessments. Security-relevant, matches the documented policy.
2. **Governed fields locked (Sprint 5)**: the generic project PATCH may
   only change descriptive fields and `requirementsSpec.uiPreferences`;
   requirement CONFIRMED/APPROVED only via the confirm/approve actions.
4. **External AI is off by default (Milestone 6–10)**: evidence goes to an
   external provider only with the platform flag AND recorded project consent.
3. **BUILD_NEW for standard T-codes is unreachable** until a complete
   catalogue source exists. This was already true before (30 records), but
   it is now explicit. The Sprint 4 autonomous analysis is reachable only
   with an injected complete catalogue.
5. Two demo passwords were named in
   `docs/reports/MILESTONE_3_ACCEPTANCE_CLOSURE_REPORT.md`. Redacted; still
   in git history. Rotate them if they were ever used on a real environment.

## Open blockers

| Blocker | Needed from |
|---|---|
| Cloud Foundry deployment: no CF CLI or credentials in the agent workspace | User |
| Staging manifest uses SQLite in the container — data is lost when the container is replaced; no database service bound | User decision: bind PostgreSQL/HANA for staging |
| Live SAP (S21) authorisation | Customer Basis |
| External AI processing of customer evidence (Gemini): off by default, consent-gated (Milestone 6–10) | Customer consent policy before enabling |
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

Await the next directive (Sprint 15 — security and hardening — is planned in
the Milestone 11–14 report §16 but not started). Open items: CF deployment
(blocked on CF access and a staging database service), live SAP verification
(S21 authorisation), local machine synchronisation (user action).
