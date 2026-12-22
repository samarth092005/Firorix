# Fiorify — Current Status, Truthfulness & Limitations

> **Last updated:** 2026-12-22 (`test-05` / `main` aligned)  
> This document supersedes any older claims in historical docs regarding "no TODO stubs", automatic S21 deployment, or unverified live S21 execution.

---

## 1. What Works & Is Verified Locally

- **AppBlueprint v2 Modular Fiori Elements V4 Compiler** (`backend/src/generation/blueprint/`):
  - Supports 4 dynamic floorplans: `ListReportObjectPage`, `Worklist`, `FormEntryObjectPage`, `AnalyticalListPage`.
  - Default currency: **`INR`** (configurable per project: `INR` / `USD` / `EUR`).
  - Consistent naming via `naming.resolved` across Fiori `manifest.json` and ABAP `serviceDefinitionGenerator.js`.
  - Produces local runnable SAPUI5 `1.120.0` apps (`npm ci && npm run start-mock`).
- **Security & Consent Hardening (`#9`, `#28`, `#29`):**
  - Default-deny external AI consent in `providers.js` (`CUSTOMER_CONSENT_NOT_RECORDED`) and `aiArchitectService.js`.
  - Full `SHA-256` screenshot hashing for AI blueprint cache keys.
- **ABAP RAP Activation & Source-of-Truth Fixes (`#1–#7`, `#10–#13`, `#15–#20`, `#22–#27`, `#31`):**
  - Safe `scale ?? decimals` parsing (`abap.curr`/`abap.dec`/`abap.quan`), `abap.cuky(5)`, `*_tstmpl` admin data elements (`VERIFY_ON_S21`).
  - Master/check tables (`T00*`, `MARA`, `MAKT`, `LFA1`, `KNA1`, `DD07*`) classified as `REFERENCE` + `ASSOCIATION`, not `CHILD` + `COMPOSITION`.
  - `reqEntityMap` merges onto live S21 DDIC base instead of discarding it.
  - Custom `Z*` T-codes touching standard SAP tables while transactional force `UNMANAGED_RAP`.
  - `contextFingerprint.js` checks T-code, S21 DDIC field labels, actions, and domain tie-breaker; includes `FIXED_FUNCTIONAL_CHECKLIST`.
  - Action handlers forward `lt_mod_failed` / `lt_mod_reported`; `S_TABU_DIS` fallback removed; fake-green `ltc_*` unit test stub replaced with explicit `fail( 'TODO...' )`.
  - `@Search.defaultSearchElement` and MDE title/list/selection exclude technical UUID fields.
  - `designDrivenUi5Generator.js` marked `@deprecated` in favor of `AppBlueprint v2`.

---

## 2. Manual SAP S21 Handover Scope (`#21`, `#36–#42`)

These items are **NOT** auto-executed or claimed as working on live S21:
- **#14 (part 2) Live S21 Verification:** Activate one exported `Z*` package manually in ADT, publish via `/IWFND/V4_ADMIN`, and test live `$metadata` / `GET`.
- **#21:** `SNRO` number range object & determination.
- **#23:** T100 message class creation & text translation.
- **#36:** Standard document posting API (`I_MaterialDocumentTP` / `BAPI_GOODSMVT_CREATE`) in save sequence.
- **#37:** Approval workflow (SAP Flexible Workflow / My Inbox).
- **#38:** Change documents / formal audit history (`SCDO` / `CDHDR`/`CDPOS`).
- **#39:** Output / print forms (Adobe Forms / Output Management).
- **#40:** Attachments backend service.
- **#41:** Fiori Launchpad Catalog, Space/Page, Target Mapping, IAM App, PFCG Role.
- **#42:** Transport Request (TR), ATC / Clean Core check on S21, UAT, user training, legacy Z-table migration.

---

## 3. SAP Technical User Security Recommendation (`#30`)

- Fiorify enforces **strict read-only (`GET`/`HEAD` only)** in application code.
- **Recommendation:** Do **NOT** use a `SAP_ALL` technical user (such as `int_samarth`) for ongoing discovery connections. Provision a dedicated **least-privilege read-only** communication user limited to `GET` access on required ADT/DDIC/catalogue read endpoints.
