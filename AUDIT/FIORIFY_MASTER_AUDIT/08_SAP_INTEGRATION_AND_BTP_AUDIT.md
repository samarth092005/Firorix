# 08 — SAP Integration & BTP Deployment Audit

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix`  

---

## 1. SAP S/4HANA Connectivity (`S21`, Client 200)

- **SDK & Transport:** Uses `@sap-cloud-sdk/connectivity`, `@sap-cloud-sdk/http-client`, `btpDestinationAdapter.js`, and `sapHttpClient.js`.
- **Strict Read-Only Enforcement:**
  - `SapHttpClient.assertReadOnly(method)` blocks any method other than `GET`, `HEAD`, `OPTIONS` with `WRITE_OPERATION_BLOCKED`.
  - `SapHttpClient.assertAllowedEndpoint()` restricts requests to allowlisted prefixes (`/sap/opu/odata/`, `/sap/opu/odata4/`, `/sap/bc/adt/`, `/sap/bc/echo`, `/sap/public/bc/`, `/sap/public/ping`).
  - `SapHttpClient.isHostAllowed()` enforces host allowlists (`ALLOWED_SAP_HOSTS` or `DEFAULT_ALLOWED_HOST_PATTERNS`).
  - `assertTlsInvariants()` forbids `NODE_TLS_REJECT_UNAUTHORIZED=0` in production.
- **Cloud Connector:** Required when connecting BTP Cloud Foundry to an on-premise S/4HANA system (`S21`) via `Fiorify-connectivity` + `Fiorify-destination`.
- **Live S21 Status:** `BLOCKED BY EXTERNAL DEPENDENCY` in this audit (per SAP Safety Guardrail and offline local environment, no live S21 network calls were executed).

---

## 2. Cloud Foundry & BTP Service Bindings (`manifest.yml`, `xs-security.json`)

`manifest.yml` declares a single Cloud Foundry Node.js application (`Fiorify-platform`, 1024M RAM, `nodejs_buildpack`) bound to 4 BTP services:
1. `Fiorify-destination` (Destination Service)
2. `Fiorify-connectivity` (Connectivity Service / Cloud Connector tunnel)
3. `Fiorify-xsuaa` (XSUAA using `xs-security.json`, `tenant-mode: dedicated`)
4. `Fiorify-hana` (SAP HANA Cloud)

`manifest.fiorify-staging.yml` provides a staging configuration (e.g., PostgreSQL staging opt-in).

---

## 3. Do We Need `mta.yaml` + Application Router?

- **Current State:** `mta.yaml` and a platform-level `approuter` are **not present** in the root repo. Instead, `backend/src/server.js` serves both `/api/v1/*` and the built React SPA (`frontend/dist/`) via `staticSpaHandler.js`.
- **Architectural Assessment:**
  - **Standalone Cloud Foundry Hosting:** The current `manifest.yml` + `staticSpaHandler.js` architecture **is sufficient** for standalone CF deployment, provided XSUAA token exchange / login is handled at the app/edge layer.
  - **When `mta.yaml` + Approuter (`@sap/approuter`) ARE Necessary:**
    1. If the customer requires **SAP Build Work Zone** (Launchpad) integration.
    2. If the customer requires **HTML5 Applications Repository** hosting with managed SSO cookie-to-JWT forwarding (`@sap/approuter`) instead of handling login inside the Node.js backend.
    3. If deploying multi-module BTP artifacts (HDI deployer + backend + UI) as a single `cf deploy` `.mtar` archive.
  - **Note on Generated Apps:** Generated Fiori apps *do* include `xs-app.json` (in `fioriProjectStructureGenerator.js`) so the *generated* apps are ready for Managed AppRouter / HTML5 App Repo.
