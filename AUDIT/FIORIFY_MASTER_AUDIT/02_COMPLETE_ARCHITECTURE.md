# 02 — Complete Architecture

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix`  

---

## 1. High-Level Platform Architecture

Fiorify uses a decoupled three-tier architecture (React SPA + Modular Node.js API + Dual-Dialect PostgreSQL/HANA Persistence) with an isolated in-process Mock OData V4 sandbox and strict read-only connectivity to SAP S/4HANA.

```mermaid
flowchart TB
    subgraph Client ["Presentation Tier — React 18 + TypeScript + Vite"]
        UI_SHELL["AppShell + ProtectedRoute (RBAC)"]
        UI_DISC["Transaction Discovery & Checker"]
        UI_ASM["Assessment Results & Architect Sign-Off"]
        UI_CAT["Fiori Catalogue (18,000+ Apps)"]
        UI_GEN["Generation Studio (6-Stage Pipeline)"]
        UI_SYS["System Config & MCP Management"]
    end

    subgraph API ["Application & Engine Tier — Node.js 20/22 Native HTTP (/api/v1/*)"]
        MW["Middleware: CORS, Security Headers, RateLimiter, AuthMiddleware"]
        ROUTER["Central Router (backend/src/api/router.js)"]
        DISC_ENG["Discovery & Matching Engines\n(transactionDiscoveryEngine, fioriMatchingEngine)"]
        EVAL_ENG["Fit-Gap & Recommendation Engines\n(10-Dim FitGap + 9-Point BUILD Preconditions)"]
        GEN_ENG["Generation Studio Engines\n(ABAP RAP + Fiori Elements/UI5 + Static Validator)"]
        MOCK_ODATA["In-Process Mock OData V4 Server\n(127.0.0.1:4050-4099)"]
        EXPORT_ENG["ExportManager + PKZIP Archiver + Traceability"]
        MCP_SVC["SAP Fiori MCP Service (@sap-ux/fiori-mcp-server)"]
    end

    subgraph Data ["Persistence Tier — DatabaseAdapterFactory"]
        PG["PostgreSQL 15+ (Migrations 001–008 + RLS)\n(Dev/Test: embedded-postgres fallback)"]
        HANA["SAP HANA Cloud (Migrations 001–008)\n(Production BTP VCAP_SERVICES)"]
        JSON_CACHE["Local JSON Caches\n(fiori_app_catalog_cache.json, knowledge/*.json)"]
    end

    subgraph SAP ["External SAP Landscape — Strict Read-Only (GET/HEAD Only)"]
        BTP["BTP Destination & Connectivity Services\n+ Cloud Connector (On-Premise)"]
        S21["SAP S/4HANA 2023 (S21, Client 200)\nGateway Catalog + ADT Read-Only"]
    end

    UI_SHELL --> MW --> ROUTER
    ROUTER --> DISC_ENG & EVAL_ENG & GEN_ENG & EXPORT_ENG & MCP_SVC
    GEN_ENG --> MOCK_ODATA
    DISC_ENG & EVAL_ENG & GEN_ENG --> PG & HANA
    DISC_ENG --> JSON_CACHE
    DISC_ENG --> BTP --> S21
```

---

## 2. Generation Studio Pipeline Architecture

Inside `GenerationStudioPage.tsx`, a project progresses through a governed 6-stage pipeline (with a Launchpad hub and dual `TECHNICAL` / `BUSINESS` view modes):

```mermaid
flowchart LR
    H["Approved Assessment\n(BUILD Outcome + HMAC Sign-off)"] --> P["1. Requirements\n(RequirementsDesigner)"]
    P --> DM["2. CDS Data Model\n(DataModelDesigner)"]
    DM --> AG["3. Architecture & 13-Gate Check\n(ArchitectureAndGatesView)"]
    AG --> B["4. Build Workspace\n(ABAP RAP + Fiori UI5 Cards)"]
    B --> PV["5. Live Preview\n(Mock OData V4 + Diff Copilot)"]
    PV --> EX["6. Export & Connect\n(ReviewExportView -> PKZIP)\n[Direct SAP Deploy: ON HOLD]"]
```

---

## 3. Security & Trust Boundary Architecture

1. **Identity & Authentication (`authMiddleware.js`, `authProviderFactory.js`):**
   - Production enforces XSUAA JWT validation (`xsuaaProvider.js`) or local scrypt-hashed sessions (`localProvider.js`), with HttpOnly session cookies and token revocation lists.
   - Development supports explicit dev impersonation headers **only** when `NODE_ENV !== 'production'` and a valid dev admin secret is supplied. Unauthenticated requests fall back to `VIEWER` on `DEV-SANDBOX-TENANT` (never `ADMIN`).
2. **Tenant Isolation (`008_postgresql_rls_policies.sql`, `008_hana_tenant_isolation.sql`):**
   - Multi-tenant isolation enforced both at API route level (cross-tenant query parameters rejected unless `ADMIN`) and database RLS/schema level.
3. **SAP Write Boundary (`sapHttpClient.js`):**
   - Outgoing SAP HTTP calls are allowlisted by host pattern and endpoint prefix (`/sap/opu/odata/`, `/sap/opu/odata4/`, `/sap/bc/adt/`, `/sap/public/ping`), and **any method other than `GET`, `HEAD`, or `OPTIONS` throws `WRITE_OPERATION_BLOCKED`**.
4. **Cryptographic Approval Integrity (`cryptographicSignatureService.js`):**
   - Approvals and deployment plans are signed with keyed HMAC-SHA256 (`sig:v1:<hex>`), verified via `crypto.timingSafeEqual`, with fail-closed startup in production if `FIORIFY_SIGNING_SECRET` is missing.
