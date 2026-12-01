# Milestone Sprint 6–10 — Application Intelligence & Backend Engineering Pipeline

**Result: PASS (all five internal gates).** Branch `test-04`. Verification class:
LOCAL (Node 22, SQLite, PostgreSQL 16, local Tesseract). Not Cloud Foundry
deployed, not live-SAP verified, no external AI call made.

End-to-end evidence: `docs/reports/MILESTONE_06_10_PIPELINE_DEMO.md` (14/14 steps,
reproducible with `node backend/scripts/demo-pipeline.mjs <outDir> <report.md>`).

## Pipeline as implemented

```
evidence files ──► native extraction / optional OCR / consent-gated vision ──► findings (provenance, confidence)
                                                                                   │ customer review
confirmed requirements with structured specs ◄── promote findings ◄───────────────┘
        │  (+ StandardTransactionAnalysis for standard T-codes)
        ▼
canonical application specification (validated, versioned, approved by a second person)
        ▼
application design + semantic model (project.domainModelSpec + applicationSemantics)
        ▼
db/schema.cds (existing generator, @sap/cds compiler) ─► spec-driven CAP project
        ▼
separate Node.js process: SQLite file DB seeded on first start, OData V4, mocked roles,
validations, lifecycle actions, mock/connected modes, generated tests
```

Every stage reads the stored output of the previous one; staleness is detected
(requirements → spec → design → CDS → CAP).

## Gates

| Gate | Scope | Focused tests | Checkpoint |
|---|---|---|---|
| 6 | Evidence intelligence | `sprint6EvidenceIntelligence` 13/13 | `32060f7` |
| 7 | Canonical specification | `sprint7CanonicalSpecification` 8/8 | `16baef3` |
| 8 | Design + semantic model | `sprint8ApplicationDesign` 10/10, `sprint7And8PostgresPipeline` 1/1 | `f2e6e4d` |
| 9 | CDS + CAP project | `sprint9And10CapPipeline` (Gate 9 block) 5/5 | `432e337` |
| 10 | Business logic, persistence, auth, modes | `sprint9And10CapPipeline` (Gate 10 block) 10/10; generated suite 23/23 | `432e337` |

Regression after the last gate: SQLite lane 887/904, PostgreSQL lane 83/91
(all failures pre-existing, see `TESTING_BASELINE.md`), frontend 222/222,
typecheck pass, backend syntax 301/301.

## Existing modules reused

Evidence storage (Sprint 5), requirements workspace and confirm/approve actions,
`StandardTransactionAnalysis`, the CDS generator and `@sap/cds` validator,
`DataModelService.generateCapCds`, `CapBackendOrchestrator`, `CapRuntimeValidator`
(static checks), `ArtifactRegistry`, the ZIP reader, the `xlsx` library,
`aiArchitectService` (Gemini transport only).

## Defects found and fixed in existing code

1. Generated CAP backends never connected a database; writes went to an
   in-memory JavaScript store, and `@cap-js/sqlite` was not installed.
2. Compositions between entities with single `ID` keys were joined
   `child.ID = parent.ID`, so each parent could have only one child.
3. The PostgreSQL project repository silently dropped `domainModelSpec`, the
   CDS/CAP/Fiori/quality reports and `assessmentContext`.
4. Generated `package.json` test script did not run on Node 22.
5. CAP `@requires` on bound actions was observed not to block a user without
   the role; generated handlers now check roles themselves.

## Limitations and dependencies

- **Live SAP**: S21 authorisation still blocked. Connected mode is
  implemented as configuration + honest status reporting; no live call made.
- **External AI**: Gemini vision path unexercised; requires platform flag and
  recorded customer consent.
- **SAP GUI Scripting import**: not implemented (needs customer opt-in and an
  agreed export format).
- **Standard path actions**: cannot be derived from static analysis; must be
  confirmed as requirements. BUILD_NEW for standard T-codes still requires a
  complete catalogue source.
- **HANA**: CDS is HANA-compatible; deployment with `@cap-js/hana`/HDI untested.
- **Frontend**: no FioriX UI yet for findings review, specification approval
  or design review (APIs exist). The generated application has no SAPUI5
  frontend yet.
- **Legacy paths**: heuristic CAP generation and the HTML preview remain for
  projects without an approved specification.

## Remaining Fiori frontend/runtime work (next milestone)

Generate the SAPUI5/Fiori elements app from `applicationDesign` (List Report +
Object Page, annotations, routes, actions bound to the generated service),
replace the hand-built HTML preview with a sandboxed run of the generated CAP
project plus its `app/`, and prove preview/export parity by source hash
(`/fiorix/status` already reports `sourceHash`).

## ZIP export dependencies

The generated CAP project is already independently runnable (`npm install &&
npm start / npm test`). Export must: package the committed artifacts (incl.
`db/data`, tests, README, xs-security.json, .env.example), exclude
`node_modules` and `*.sqlite`, include the approved spec version and source
hash in a manifest, and be verified by extracting to a clean directory,
running `npm install` against the registry and `npm test`.

## Recommendation for the next milestone

Sprint 11–12: genuine Fiori frontend generation and real preview, followed by
Sprint 13–14 (end-to-end UI tests, regeneration with ownership boundaries,
clean-room ZIP export).
