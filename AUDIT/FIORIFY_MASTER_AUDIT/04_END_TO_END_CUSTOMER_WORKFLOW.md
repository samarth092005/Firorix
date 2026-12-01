# 04 — End-to-End Customer Workflow

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix`  

---

## 1. Customer Journey: Login to Delivery

```mermaid
sequenceDiagram
    actor User as Enterprise Architect / Consultant
    participant UI as Fiorify React UI
    participant API as Node.js Backend (/api/v1)
    participant SAP as SAP S21 (Read-Only)
    participant DB as PostgreSQL / HANA

    User->>UI: 1. Login (/login or BTP XSUAA)
    UI->>API: POST /api/v1/auth/login
    API-->>UI: HttpOnly Session Cookie / JWT + Role

    User->>UI: 2. Configure System (/system-configuration)
    UI->>API: GET /api/v1/systems / health check
    API->>SAP: GET /sap/public/ping & Gateway Catalog (Read-Only)

    User->>UI: 3. Discover T-Code (/transaction-discovery)
    UI->>API: POST /api/v1/tcode-search
    API->>SAP: Read-Only ADT + Gateway Lookup (or Local Master Index)
    API-->>UI: Matched Fiori Candidates + Technical Evidence

    User->>UI: 4. Run Fit-Gap Assessment (/assessment-results/:id)
    UI->>API: POST /api/v1/fitgap/assess
    API->>DB: Persist Assessment (10-Dim Score + Gaps + Outcome)
    Note over User,API: Outcome = ADD_AND_CONFIGURE or BUILD

    User->>UI: 5. Architect Sign-Off (Separation of Duties)
    UI->>API: POST /api/v1/generation/handoff
    API->>DB: Verify Different Approver + Sign HMAC-SHA256

    User->>UI: 6. Generation Studio (/generation-studio?handoffId=...)
    UI->>API: Create / Load GenerationProject
    User->>UI: 7. Requirements -> CDS Model -> Architecture & 13 Gates
    User->>UI: 8. 1-Click Full-Stack Build (ABAP RAP + Fiori UI5)
    UI->>API: POST .../generate/abap + .../generate/fiori + .../validate
    User->>UI: 9. Live Preview (Mock OData V4 on 127.0.0.1:4050)
    User->>UI: 10. Review & Export PKZIP Handover Bundle
    UI->>API: POST .../export (Admin/Approver Role Required)
    API-->>User: Fiorify_Project_Export.zip (UI5 + ABAP + SHA-256 Manifest)
```

---

## 2. Step-by-Step Workflow Verification

1. **Authentication & Landing:**
   - Unauthenticated users land on `/` (`LandingPage.tsx`) or `/login` (`LoginPage.tsx`).
   - `ProtectedRoute.tsx` guards all operational routes (`/overview`, `/transaction-discovery`, `/catalogue`, `/assessment-history`, `/generation-studio`, `/system-configuration`, `/settings`).
2. **System Connection:**
   - Customer inspects or configures SAP systems in `/system-configuration` (`SystemConfigurationPage.tsx`). In BTP, `btpDestinationAdapter.js` resolves `S21_FIORI` via `VCAP_SERVICES`; locally, `.env` or mock/demo mode is used.
3. **Transaction Discovery & Fiori Matching:**
   - In `/transaction-discovery`, the user enters a T-Code (e.g., `ME21N`, `VA01`, `FB50`, or a custom `Z*` T-Code).
   - Backend checks live S21 (if reachable) + `transactionMasterIndex.js` + `fiori_app_catalog_cache.json` (18,000+ apps).
4. **Fit-Gap Evaluation & Two-Outcome Decision:**
   - `fitGapAssessmentEngine.js` scores 10 weighted dimensions and `recommendationEngine.js` enforces either `ADD_AND_CONFIGURE` (activate standard Fiori app) or `BUILD` (9-point preconditions met for custom RAP development).
5. **Governed Handoff to Generation Studio:**
   - `ArchitectSignOffSection.tsx` triggers `POST /api/v1/generation/handoff`.
   - `generationProjectService.js` enforces **Separation of Duties** (assessment creator cannot self-approve) and validates the HMAC-SHA256 signature.
6. **6-Stage Generation Studio (`GenerationStudioPage.tsx`):**
   - **Stage 1 (Requirements):** Confirm/reject functional requirements and UI preferences (floorplan, theme, columns, custom actions).
   - **Stage 2 (CDS Model):** Define Root/Child entities, fields, ABAP types, associations, and C1 reuse objects.
   - **Stage 3 (Architecture & Gates):** Select RAP profile (Managed/Draft) and pass **13 deterministic readiness gates** + Lead Architect approval (`SpecificationLifecycleView.tsx`).
   - **Stage 4 (Build):** `BuildWorkspaceView.tsx` provides two expandable workspace cards (`ABAP Generator` & `Fiori UI Generator`) plus a **1-click Full-Stack Build** button that sequentially runs ABAP generation, Fiori generation, and Static Validation.
   - **Stage 5 (Live Preview):** Spins up `mockODataServer.js` on `127.0.0.1:4050–4099` with synthetic data and `PreviewCopilotDrawer.tsx`.
   - **Stage 6 (Export & Connect):** `ReviewExportView.tsx` runs pre-flight checks and downloads a PKZIP bundle (`ExportManager`). Direct SAP DEV deployment (`DeploymentWorkspaceView.tsx`) is intentionally held (`On Hold · Coming Soon`) to protect live SAP landscapes.
