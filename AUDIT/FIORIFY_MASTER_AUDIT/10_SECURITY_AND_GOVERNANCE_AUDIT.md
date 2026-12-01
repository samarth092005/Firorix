# 10 — Security & Governance Audit

**Audit Date:** 2026-11-29  
**Repository:** `C:\Users\samarth\firorix`  

---

## 1. Authentication & Identity (`authMiddleware.js`, `authProviderFactory.js`)

- **Deny-by-Default in Production:** When `NODE_ENV=production` or `FIORIFY_ENFORCE_AUTH=true`, unauthenticated API calls are rejected with `401 Unauthorized`.
- **Dev Impersonation Guardrails:** Custom headers (`x-fiorify-admin-secret`, `x-fiorify-dev-role`) are **strictly rejected in production** (`DEV_IMPERSONATION_FORBIDDEN_IN_PRODUCTION`). In dev, unauthenticated fallback receives `VIEWER` on `DEV-SANDBOX-TENANT`, never `ADMIN`.
- **XSUAA & Local Auth:** `xsuaaProvider.js` validates XSUAA JWTs (signature, expiry, audience) and maps scopes defined in `xs-security.json` (`FiorifyAdmin`, `FiorifyArchitect`, `FiorifyViewer`). `localProvider.js` uses `scrypt` password hashing and revocable sessions.

---

## 2. Authorization, Separation of Duties & Approval Integrity

1. **RBAC Enforcement:**
   - Routes enforce `requirePermission(...)` (e.g., `PERMISSIONS.GENERATION_MANAGE` for studio projects, `ADMIN`/`APPROVER`/`SAP_CONSULTANT` for `ExportManager`).
2. **Separation of Duties (`REM-SEC-01`):**
   - Verified in `generationProjectService.js` and `handoffRoutes.js`: assessment creators cannot self-approve their own `BUILD` handoff; an independent `LEAD_ARCHITECT`, `APPROVER`, or `ADMIN` must sign off.
3. **Keyed HMAC-SHA256 Signatures (`cryptographicSignatureService.js`):**
   - Deployment plans and architect approvals are signed with `sig:v1:<hmac_hex>` and verified via `crypto.timingSafeEqual`.
   - Production startup fails closed if `FIORIFY_SIGNING_SECRET` is missing.
4. **Tamper-Evident Audit Logging (`securityAuditLogger.js`):**
   - Logs security events, tenant access denials (`TENANT_ACCESS_VIOLATION`), and approval decisions with secret redaction and SHA-256 hash chaining.

---

## 3. SAP S21 Zero-Write Boundary & Secret Hygiene

- **SAP S21 Compensating Controls:** Even though technical user `int_samarth` has `SAP_ALL` on S21, `SapHttpClient` (`sapHttpClient.js`) enforces:
  - HTTP `GET` / `HEAD` / `OPTIONS` only (`WRITE_OPERATION_BLOCKED` on any mutation).
  - Endpoint prefix allowlist (`/sap/opu/odata/`, `/sap/opu/odata4/`, `/sap/bc/adt/`).
  - Host allowlist + production TLS enforcement.
- **Secret Hygiene:** `.github/workflows/ci.yml` runs automated checks ensuring no `.env` or `BEGIN PRIVATE KEY` files are tracked in Git. `ExportManager` strips credentials and private tokens from exported ZIPs.

---

## 4. Security Observations

- **Verified:** Auth integration, tenant isolation, RLS policies, password hashing, legacy approval rejection, and secret scanning all have dedicated passing backend test suites (`authIntegrationSuite.test.js`, `tenantIsolationSecurity.test.js`, `s13CryptographicApproval.test.js`, `s14Sec01PasswordHashing.test.js`, `s14Sec02LegacyApprovalRejection.test.js`, `secretScanningRegression.test.js`).
- **Residual Operational Note:** Because `DeploymentWorkspaceView.tsx` is currently held on hold, no live SAP write path is exposed to end users.
