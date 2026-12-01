# 13 — Customer Product Readiness Evaluation

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix`  

---

## 1. Customer Journey Walkthrough (15 Questions)

1. **What does a customer see after login?**  
   A clean Fiori-inspired AppShell (`OverviewPage.tsx`) with sidebar navigation: Overview, Transaction Discovery, Fiori Catalogue, Assessment History, Generation Studio, plus System Configuration & Settings.
2. **How does a customer connect an SAP system?**  
   Via `/system-configuration` (`SystemConfigurationPage.tsx`) or BTP Destination bindings (`S21_FIORI` in `manifest.yml`).
3. **How does the customer discover existing applications?**  
   Via `/transaction-discovery` (`TransactionDiscoveryPage.tsx`), searching by T-Code (e.g., `ME21N`, `VA01`, `Z*`) which queries live S21 (when connected) and the local 18,000+ app Fiori Reference Library cache.
4. **What information is extracted?**  
   T-Code description, program (`PGMNA`), screen (`DYPNO`), package, software component, correlated Gateway OData services + `$metadata` EntitySets/EntityTypes, and matching Fiori apps.
5. **Where can the customer inspect discovered objects?**  
   In the Discovery verification modal, Technical Evidence panels (`TechnicalEvidencePanel.tsx`), and Fiori Catalogue (`/catalogue/:id`).
6. **How are modernization opportunities calculated?**  
   Deterministically via `fitGapAssessmentEngine.js` (10 weighted dimensions + gap severity) and `recommendationEngine.js` (9-point `BUILD` preconditions).
7. **How does the customer select an application for modernization?**  
   From Assessment Results (`/assessment-results/:id`), either following the `ADD_AND_CONFIGURE` activation plan or obtaining Lead Architect sign-off (`ArchitectSignOffSection.tsx`) for a `BUILD` handoff.
8. **How is a generation project created?**  
   Automatically from an approved `BUILD` handoff (`?handoffId=...`) or standalone via `CreateProjectModal.tsx` in `/generation-studio`.
9. **What happens inside each workspace?**  
   A guided 6-stage pipeline: Requirements → CDS Data Model → Architecture & 13-Gate Readiness → Build (ABAP RAP + Fiori UI5 cards + 1-click Full-Stack Build) → Live Mock OData V4 Preview → Review & ZIP Export.
10. **How does architect approval work?**  
    Enforced server-side with Separation of Duties (creator cannot self-approve) and keyed HMAC-SHA256 signatures (`sig:v1:...`), both at Assessment Handoff and 13-Gate Specification Lifecycle.
11. **What happens after approval?**  
    The project unlocks generation (`READY_FOR_GENERATION` → `GENERATED` → `VALIDATION_COMPLETED` → `EXPORTED`).
12. **What files and outputs does the customer receive?**  
    A cryptographically hashed PKZIP archive (`Fiorify_Project_Export.zip`) containing: full ABAP RAP stack (`.abapgit.xml`, tables, CDS views, BDEF, EML behavior pool scaffold, SRVD, SRVB proposal, DCL), full Fiori Elements V4 / Freestyle UI5 project (`webapp/`, `manifest.json`, `annotations.xml`, `ui5.yaml`, `ui5-mock.yaml`, `xs-app.json`), and a Requirements Traceability Matrix.
13. **Can the customer deploy the generated artifacts?**  
    - **UI5 Frontend:** Yes, runnable locally immediately via `ui5-mock.yaml` (`npm start`) and deployable to BTP HTML5 Repo (`xs-app.json`).
    - **ABAP RAP Backend:** Must be imported into S/4HANA via abapGit / Eclipse ADT, where an ABAP developer completes domain logic in the `BP_I_*` behavior pool and activates the `SRVB` binding.
14. **How are errors and failed operations communicated?**  
    Structured API error codes (`WRITE_OPERATION_BLOCKED`, `UNAUTHORIZED_BUILD_APPROVER`, `VALIDATION_BLOCKING_ERRORS`) surfaced via `MessageStrip`, `ErrorState`, and validation finding lists.
15. **Can the customer reproduce the same results?**  
    Yes — engines are deterministic, specifications are version-snapshotted (`specificationVersioningService.js`), and exports carry SHA-256 artifact manifests.

---

## 2. Where Customer Journey Depends on Developer Intervention

1. **ABAP Behavior Pool Domain Logic:** Generated `BP_I_*` classes contain EML scaffolding, not custom business rules; an ABAP developer must implement domain validations/actions in ADT.
2. **SAP Repository Import & Service Binding Activation:** Direct SAP deployment is on hold; Basis/ABAP developers must import via abapGit and activate `SRVB` in ADT/Gateway.
3. **Bulk Onboarding:** Without a bulk Excel/CSV import UI, onboarding 100+ legacy T-Codes is manual.
