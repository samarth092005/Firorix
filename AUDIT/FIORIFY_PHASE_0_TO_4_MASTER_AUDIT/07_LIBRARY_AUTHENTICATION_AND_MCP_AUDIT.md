# 07 — Library Authentication and MCP Capability Audit (Phase 1)

**Repository:** `c:\Users\samarth\firorix`  
**Scope:** Authentication feasibility for the SAP Fiori Apps Reference Library and verification of MCP server identity, schemas, and capabilities.

---

## 1. Authentication Investigation

### Table 1B — Authentication

| Authentication requirement | Available? | Existing implementation | Security limitation | Required changes |
|---|---|---|---|---|
| **Library URL** | Yes (Legacy OData) | `https://fioriappslibrary.hana.ondemand.com/sap/fix/externalViewer/services/SingleApp.xsodata/...` (`officialFioriCatalogueAdapter.js:66`) | Unauthenticated public endpoint only; does not cover authenticated new SAP Fiori Library portal | Verify official new library URL & API terms |
| **SAP Universal ID / S-user / P-user** | **NO** | None in codebase | No credential vault or interactive/service S-user flow for FAL | Implement authorized credential/token provider if SAP API supports service auth |
| **Username/Password / SSO / MFA** | **NO** | None for FAL (XSUAA is only for Fiorify app login) | Automated MFA/interactive SSO cannot be bypassed; scraping prohibited without permission | Use official API/OData/bulk export with authorized service credentials or manual export upload |
| **Session Lifecycle / Token / Cookie** | **NO** (for FAL) | `fiorify_session` cookie & XSUAA JWT exist only for Fiorify app users (`authService.js`, `sessionCookie.js`) | No FAL cookie jar, token refresh, or session expiry handling | Add session/token manager only if official FAL API requires bearer/session tokens |
| **BTP Destination Auth (to S/4HANA)** | Yes (Code) / **NOT VERIFIED** (Live) | `BtpDestinationAdapter` (`btpDestinationAdapter.js:447-668`) | OAuth2 `client_credentials` to BTP Destination service; no live VCAP in local env | Verify in BTP Cloud Foundry staging |

---

## 2. MCP Capability Report

### Verified MCP Package & Configuration
- **Package:** `@sap-ux/fiori-mcp-server@1.15.24` (installed under `backend/node_modules/@sap-ux/fiori-mcp-server/dist/index.js`) with `@modelcontextprotocol/sdk@1.32.2`.
- **Transport:** `stdio` only (`backend/src/mcp/config/mcpConfig.js:77-79` rejects non-`stdio` transports).
- **Lifecycle & Policy:** `McpConnectionManager` (`mcpConnectionManager.js`) + `McpToolPolicy` (`mcpToolPolicy.js`).

### Table 1C — MCP Tools (Verified from `@sap-ux/fiori-mcp-server@1.15.24`)

| MCP capability | Actual tool name | Verified schema? | Available functionality | Limitation |
|---|---|---|---|---|
| **Documentation Search** | `search_docs` | Yes | Local Xenova/ONNX embedding search over Fiori Elements / UI5 / OPA5 docs | **Does NOT query SAP Fiori Apps Reference Library (FAL)**; `McpCandidateCollector` regexes `F\d{4}[A-Z]?` from doc snippets |
| **Local Workspace Apps** | `list_fiori_apps` | Yes | Scans local filesystem directory for existing UI5/Fiori `manifest.json` projects | Local workspace only; not SAP FAL |
| **SAP Systems Store** | `list_sap_systems` | Yes | Lists SAP systems from local `@sap-ux/store` | Local dev store only; not BTP/FAL |
| **App Functionality Inspection** | `list_functionality`, `get_functionality_details` | Yes | Inspects Fiori Elements app modification capabilities | Local project editing only; read-only allowed by `McpToolPolicy` |
| **Metadata / Scaffolding / Mutation** | `download_odata_service_metadata`, `generate_fiori_app_odata`, `generate_fiori_app_cap`, `execute_functionality` | Yes | Downloads EDMX or scaffolds/modifies UI5/CAP projects | **Explicitly BLOCKED** by `McpToolPolicy` (`mcpToolPolicy.js`) |
| **ADP Tools** | `generate_adaptation_project`, `open_adaptation_editor`, `adp_controller_extension`, etc. | Yes (env-gated) | Adaptation Project workflows (`SAP_FIORI_MCP_ADP_TOOLS=true`) | Blocked by `McpToolPolicy` unless read-only |
| **Official SAP Fiori Apps Library MCP** | **NOT VERIFIED / NONE** | N/A | None exists in repository or `@sap-ux/fiori-mcp-server` | **CRITICAL:** `@sap-ux/fiori-mcp-server` cannot search FAL, retrieve App IDs, prerequisites, or release matrices |

### Code Defect Found in MCP Discovery
- `backend/src/mcp/discovery/mcpCandidateCollector.js:91-96`: Calls `canonicalApp = await this.catalogueAdapter.getAppById(mcpCand.appId)`, which returns `{ success, app, ... }` rather than the app object directly. Because `{ success: false, app: null }` is truthy, `if (canonicalApp)` always succeeds and corrupts merged candidates instead of falling back to the `else` branch (`L111`).
