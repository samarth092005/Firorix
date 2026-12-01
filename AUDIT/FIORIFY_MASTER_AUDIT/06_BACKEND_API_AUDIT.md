# 06 — Backend & API Audit

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix\backend`  
**Runtime:** Node.js 20/22 LTS Native `node:http` (Zero Express/CAP framework overhead)  

---

## 1. Backend Architecture & Middleware Stack

`backend/src/server.js` wires a modular request pipeline (`backend/src/api/index.js` & `router.js`):
- **Middleware:** `cors.js`, `securityHeaders.js`, `rateLimiter.js`, `requestContext.js`, `bodyParser.js`, `errorHandler.js`, `authMiddleware.js`, `securityFieldSanitizer.js`.
- **Static SPA Serving:** `staticSpaHandler.js` serves `frontend/dist/` when present, allowing single-process Cloud Foundry hosting.
- **API Documentation:** `backend/src/docs/openapi.json` served at `GET /api/v1/openapi.json`.
- **Syntax Verification:** `node backend/scripts/check-syntax.js` **PASSED** across all 244 backend `.js` files.

---

## 2. Complete Route & Endpoint Inventory

| Route Module | Prefix / Endpoints | Auth & RBAC | Persistence | Status |
|---|---|---|---|---|
| `healthRoutes.js` | `GET /api/v1/health`, `/health/ready`, `/health/live` | Public (redacted in prod) | DB pool ping | `IMPLEMENTED AND VERIFIED` |
| `authRoutes.js` | `POST /api/v1/auth/login`, `/logout`, `/refresh`, `GET /me`, `/users` | Public login / Authenticated session | PostgreSQL / HANA (`users`, `sessions`, `revoked_tokens`) | `IMPLEMENTED AND VERIFIED` |
| `systemRoutes.js` | `GET/POST /api/v1/systems`, `/systems/:id/test` | Authenticated (`ADMIN` for mutations) | `sap_systems` table / Registry | `IMPLEMENTED AND VERIFIED` |
| `catalogueRoutes.js` | `GET /api/v1/catalogue/apps`, `/apps/:id`, `/status`, `POST /ingest` | Authenticated (`ADMIN` for ingest) | `fiori_app_catalog_cache.json` + DB | `IMPLEMENTED AND VERIFIED` |
| `discoveryRoutes.js` | `POST /api/v1/tcode-search`, `GET /api/v1/discovery/*` | Authenticated | `transactionMasterIndex` + S21 Read-Only + DB | `IMPLEMENTED AND VERIFIED` (Local) / `BLOCKED BY EXTERNAL DEPENDENCY` (Live S21) |
| `fitGapRoutes.js` | `POST /api/v1/fitgap/assess`, `POST /api/v1/recommendations` | Authenticated | Stateless engines + AssessmentStore | `IMPLEMENTED AND VERIFIED` |
| `assessmentRoutes.js` | `GET/POST/PATCH /api/v1/assessments/*`, `/approve` | Authenticated + SoD (`LEAD_ARCHITECT`/`ADMIN`) | `AssessmentStore` (PG / HANA / JSON in dev) | `IMPLEMENTED AND VERIFIED` |
| `handoffRoutes.js` | `POST /api/v1/generation/handoff`, `GET /handoff/:id` | Authenticated + Tenant Isolation | `GenerationHandoffStore` | `IMPLEMENTED AND VERIFIED` |
| `generationProjectRoutes.js` | `GET/POST/PATCH/DELETE /api/v1/generation/projects/*`, `/requirements`, `/data-model`, `/architecture`, `/readiness`, `/versions`, `/approve` | `PERMISSIONS.GENERATION_MANAGE` + Tenant check | `GenerationProjectStore` | `IMPLEMENTED AND VERIFIED` |
| `generationRoutes.js` | `POST .../generate/abap`, `.../generate/fiori`, `.../validate`, `.../preview/*`, `.../export`, `.../deployment/*` | `GENERATION_MANAGE` + `ADMIN`/`APPROVER` for export | `ArtifactRegistry` + `PreviewSessionStore` + `ExportManager` | `IMPLEMENTED AND VERIFIED` |
| `mcpRoutes.js` | `GET/POST /api/v1/mcp/*` | `checkAdminAuth` | In-memory MCP lifecycle | `IMPLEMENTED AND VERIFIED` |

---

## 3. Key Business Logic Findings

1. **Server-Authoritative Governance (`generationProjectService.js`):**
   - `validateAssessmentForBuildHandoff()` never trusts client-supplied approval flags; it re-reads the assessment and handoff stores, verifies `BUILD` outcome, checks Separation of Duties, and validates HMAC signatures.
   - `generationProjectLifecycle.js` rejects illegal state jumps (e.g., jumping straight to `EXPORTED` without `isEngineOperation = true` or archived-project edits).
2. **Mock / Fallback Behavior:**
   - In test/dev mode (`isTestRunnerActive()`), `server.js` safely isolates `AssessmentStore` and `GenerationHandoffStore` into temporary `os.tmpdir()` directories so tests never corrupt `backend/data/`.
   - Live SAP S21 discovery gracefully degrades with explicit status codes (`LIVE_CONNECTION_FAILED`, `PENDING_VERIFICATION`, `PARTIALLY_AVAILABLE`) rather than fabricating SAP metadata.
3. **API Gap:**
   - No dedicated `POST /api/v1/import/excel` or multipart file upload endpoint exists for bulk customer T-Code/Requirement spreadsheets.
