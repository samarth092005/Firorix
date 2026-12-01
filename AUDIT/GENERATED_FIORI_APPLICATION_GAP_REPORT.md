# FioriX — Generated Fiori Application Quality Investigation & Gap Report

**Branch:** `test-03`  
**Preview URL Inspected:** `/api/v1/generation/projects/{projectId}/preview/content/webapp/index.html`  
**Audit Mode:** Strictly read-only inspection (zero source, dependency, DB, git, or SAP changes)

---

## 1. Exact Generation Path

When the user opens **Live Preview** at `/api/v1/generation/projects/{projectId}/preview/content/webapp/index.html`, the request flows through:

1. **Same-Origin Reverse Proxy (`backend/src/generation/routes/generationRoutes.js:1161-1208`):**
   - Matches `/api/v1/generation/projects/:projectId/preview/content/*`.
   - Auto-starts an in-process HTTP server via `previewManager.startPreview()` on a loopback port (`127.0.0.1:4050-4099`) if not already running, and proxies the request to `http://127.0.0.1:${session.port}/webapp/index.html`.
2. **In-Process Preview Server (`backend/src/generation/preview/mockODataServer.js:106-110, 273-296`):**
   - `serveStaticFioriAsset()` looks up `webapp/index.html` in `project.artifactRegistry.artifacts`.
   - **Critical Override (`mockODataServer.js:283-288`):** Even when `webapp/index.html` exists in `artifactRegistry` (from `fioriProjectStructureGenerator.js`), it does **not** contain the marker `fiori-preview-runtime`. Therefore `serveStaticFioriAsset()` **discards the generated UI5 `webapp/index.html`**, ignores `manifest.json`, `annotations.xml`, `Component.js`, and `Main.view.xml`, and replaces the response with `buildInteractiveFioriPreviewHtml(project, extServiceBase)` from `backend/src/generation/preview/fioriHorizonTemplate.js:18`.
   - `PREVIEW_WATERMARK_HTML` (`mockODataServer.js:18`) is injected before `</body>`, adding the fixed blue footer: `Fiorify Sandbox — Clean Core S/4HANA Preview (Isolated Mock V4 Runtime)`.
3. **Origin of Title, Entity Name, Columns, and Actions:**
   - **App Title (`fioriHorizonTemplate.js:22`):** `project.projectName` (`OVXI — Distribution channels`).
   - **Entity Name (`fioriHorizonTemplate.js:19-21`, `semanticArchetypeEngine.js:1850-1852`):** Because `OVXI` has no dedicated domain archetype in `semanticArchetypeEngine.js`, `_buildUniversalArchetype()` creates the generic entity `Z_I_OVXIHeader` (and child `Z_I_OVXIItem`).
   - **Columns (`fioriHorizonTemplate.js:24-35`, `semanticArchetypeEngine.js:1926-1939`):** Derived from `rootEntity.fields` of `_buildUniversalArchetype()`: `DocumentUUID`, `DocumentNumber`, `TitleDescription`, `DocumentDate`, `RequesterName`, `Department`, `Priority`, `ApprovalStatus`, `TotalAmount`, `Currency`.
   - **Actions (`fioriHorizonTemplate.js:49-55, 886-904`):** Hardcoded `Create`, `Delete`, `Export`, `Refresh` buttons, plus optional `uiPreferences.customActions` which only call `showToast('Executed: ...')`.
4. **Origin of Mock Records (`previewManager.js:26-175`):**
   - `previewManager.generateSyntheticRecords(project)` populates `syntheticStore` in memory (`5` root records + `2` child items per parent). If `project.dataModelSpec.sampleMockRows` exists, it uses those; otherwise `_generateSyntheticFieldValue()` generates `MOCK-1001..1005`, `Mock Document Number 1..5`, etc.
5. **CDS Metadata & CAP Service Consumption:**
   - **Not consumed by the preview UI:** `fioriHorizonTemplate.js` never fetches or parses `$metadata`, `manifest.json`, `annotations.xml`, CAP `db/schema.cds`, or CAP `srv/service.cds`.
   - The mock server's `$metadata` (`mockODataMetadata.js:72-80`) is dynamically built from `project.dataModelSpec.entities`, **not** from CAP `.cds` or ABAP `.ddls` artifacts.

---

## 2. Current UI Architecture

| Question | Finding | Evidence |
|---|---|---|
| Is it a custom static HTML preview? | **Yes** | `fioriHorizonTemplate.js:64-1920` returns a single self-contained 1,922-line HTML + CSS + vanilla JS string (`<meta name="fiori-preview-runtime" content="v2.0-horizon">`). |
| Is it a React-based application? | **No** | Zero React/JSX in the previewed page; React is only the outer Generation Studio shell (`frontend/`) hosting the `<iframe>`. |
| Is it a SAPUI5 / Fiori Elements app? | **No** | Zero `sap-ui-core.js`, zero `sap.fe.*`, zero `sap.m.*`, zero `manifest.json`, zero `annotations.xml` execution. |

---

## 3. Requirements-to-UI Traceability

| Customer Requirement Dimension | Actually Driven by Approved Requirements? | Current Reality in Preview (`fioriHorizonTemplate.js`) |
|---|---|---|
| **Application Type / Floorplan** | **Partially** | Reads `uiPreferences.floorplan` (`fioriHorizonTemplate.js:26`) to show/hide extra blocks (Wizard card, OVP 4-card grid, Worklist queue tabs, ALP bars), but the underlying shell, header, and CRUD table are identical. |
| **Navigation Structure** | **No** | Fixed two-view toggle (`#listView` <-> `#objectView`) via `display: none/block` (`L1671-1709`). No `sap.f.FlexibleColumnLayout`, no hash routing, no multi-app Launchpad navigation. |
| **Page Types** | **No** | Hardcoded List Report + 4-tab Object Page (`General`, `Technical`, `Line Items`, `Governance`). |
| **Table Columns** | **Partially** | Reads `uiPreferences.visibleColumns` and `renamedLabels` (`L28-34`), but the columns themselves come from `_buildUniversalArchetype()` (`DocumentUUID`, `DocumentNumber`, etc.) unless manually edited in Step 2. |
| **Forms & Fields** | **No** | `openCreateDialog()` (`L1868-1880`) renders plain `<input type="text">` for every field (no date pickers, no dropdowns, no Value Helps, no required indicators). Object Page form (`L1686-1700`) is read-only `<span>` elements. |
| **Business Actions** | **No** | `uiPreferences.customActions` (`L49-55`) only trigger `showToast('Executed: ...')` — zero OData action calls (`POST .../approveRequest`), zero status transitions, zero BDEF/CAP execution. |
| **Validation Rules** | **No** | Approved `VALIDATION` requirements and `ruleSpec` are completely ignored in `submitCreate()` (`L1886-1911`) and Object Page `Save & Apply` (`L1194`). |
| **Object Page Sections** | **No** | Hardcoded 4 anchor tabs (`L1110-1113`), including static text like `100% ABAP Cloud Verified` and `Production Container (cfapps.eu30)` (`L1147, L1180`). |
| **Workflow & Approval Features** | **No** | `ApprovalStatus` badges are cosmetic; Object Page `Save & Apply` (`L1194`) only calls `showToast('Object saved successfully.'); backToList();` without any `PATCH` or workflow state transition. |

---

## 4. Mock vs. Real Data & Runtime Findings

- **OData V4 `$metadata` (`mockODataMetadata.js:72`):** Served dynamically from `project.dataModelSpec.entities` at `/api/v1/generation/projects/{id}/preview/content/odata/v4/service/$metadata` — **never** fetched or parsed by `fioriHorizonTemplate.js`.
- **CAP Service Endpoints:** Not active in the preview runtime. The preview server is `mockODataServer.js` (an in-memory Node `http.createServer` using `syntheticStore`), not `@sap/cds`.
- **Mock Runtime Activation:** Automatically started by `generationRoutes.js:1175-1178` -> `previewManager.startPreview()` -> `startMockODataServer()` on ports `4050-4099`.
- **CRUD & Actions:**
  - **Read / Search / Sort (`L1349-1366, L1759-1767`):** `GET .../{ROOT_ENTITY}?$count=true&$top=50` and `$filter=...` run against in-memory `syntheticStore`.
  - **Create (`L1886-1911`):** `POST .../{ROOT_ENTITY}` adds a row to in-memory `syntheticStore` (lost on server restart).
  - **Edit:** **Not implemented** in Object Page (`objFormGrid` renders read-only `<span>`s and `Save & Apply` at `L1194` is a no-op toast). Only Worklist inline `Approve`/`Reject` calls `PATCH` (`L1392`).
  - **Delete (`L1836-1865`):** `DELETE .../{ROOT_ENTITY}('key')` removes from in-memory `syntheticStore`.
  - **Refresh (`L900, L1349`):** Re-fetches `GET .../{ROOT_ENTITY}` from `syntheticStore`.
  - **Export (`L1776-1797`):** Client-side `Blob` CSV download in the browser (`${ROOT_ENTITY}_Export_YYYY-MM-DD.csv`).
- **Label Inconsistency ("Live OData V4" vs. "Isolated Mock V4 Runtime"):**
  - `fioriHorizonTemplate.js:913` hardcodes `<span class="fiori-kpi-trend">Live OData V4</span>` inside the `Total Records` KPI card, even though it is talking to the in-memory `mockODataServer.js` whose own injected footer (`mockODataServer.js:18`) states `Isolated Mock V4 Runtime` / `OData V4 Sandbox Active`. This directly misleads reviewers into thinking live SAP OData is connected.

---

## 5. SAP Fiori Implementation Assessment

- **Does it use SAPUI5 / Fiori Elements?** **No.** The live preview at `.../preview/content/webapp/index.html` is a **pure vanilla HTML/CSS/JS imitation** (`fioriHorizonTemplate.js`), **not** a SAPUI5 (`sap.ui.core`) or SAP Fiori Elements (`sap.fe.templates`) application.
- **Why?** `mockODataServer.js:283` explicitly bypasses the generated SAPUI5 `webapp/index.html` whenever `fiori-preview-runtime` is absent, because the real `webapp/index.html` + `manifest.json` + `annotations.xml` generated by `fioriGeneratorEngine.js` had CDN/runtime issues inside the iframe.
- **Compliance Verdict:** **Not SAP Fiori / SAPUI5 compliant.** It visually imitates SAP Horizon styling (`--sapBrandColor: #0070F2`), but lacks UI5 control lifecycle, `ODataModel` V4 metadata binding, `annotations.xml` interpretation, Value Helps (`Common.ValueList`), i18n resource bundles, and Fiori Elements floorplan templates.

---

## 6. Why the Current Application Is Generic

1. **Universal Fallback Data Model (`semanticArchetypeEngine.js:1850-1960`):** Any T-Code without a specialized archetype (including `OVXI — Distribution channels`) falls back to `_buildUniversalArchetype()`, producing `Z_I_{TCODE}Header` with generic document/approval fields (`DocumentUUID`, `DocumentNumber`, `TitleDescription`, `RequesterName`, `Department`, `TotalAmount`) instead of domain-specific fields (`VTWEG`, `VTEXT`, `VKORG`, `TVTW`).
2. **One-Size-Fits-All HTML Template (`fioriHorizonTemplate.js`):** All projects render the same monolithic HTML string with hardcoded `Clean Core RAP`, `Live OData V4`, `cfapps.eu30`, and 4 generic Object Page tabs.
3. **Preview Bypasses Real Generated Artifacts (`mockODataServer.js:283-288`):** The actual `manifest.json`, `annotations.xml`, `Main.view.xml`, and `i18n.properties` are never executed in Live Preview.
4. **Requirements Stop at Text/Toast Level:** Functional requirements, validations (`ruleSpec`), and workflow actions are not compiled into the preview's forms, validation handlers, or OData action endpoints.

---

## 7. Missing Application Capabilities

| Capability | Status | Notes |
|---|---|---|
| **Application Shell & Navigation** | Partially Implemented | Static `.fiori-shell` bar + 2-state list/detail toggle; no real FLP Shell, cross-app intents, or UI5 router. |
| **List Report** | Partially Implemented | Vanilla HTML table + search + status dropdown; not driven by `UI.SelectionFields` / `UI.LineItem` in `annotations.xml`. |
| **Object Page** | Partially Implemented | Read-only `<span>` display + 4 hardcoded tabs; **Edit/Save (`PATCH`) is missing** (`Save & Apply` is a toast). |
| **Forms & Value Helps** | Missing | Create modal uses raw `<input type="text">` for all fields; no date/select/boolean controls, no `@Consumption.valueHelpDefinition` / `Common.ValueList` F4 dialogs, no required-field enforcement. |
| **Analytical Pages (ALP)** | Partially Implemented | Renders simple HTML bar chart (`#alpChartBars`) without `UI.Chart` / `UI.SelectionPresentationVariant` or analytical dimensions/measures. |
| **Worklists** | Partially Implemented | Adds 4 filter buttons (`All`, `Pending`, `Approved`, `Drafts`) and inline `Approve`/`Reject`, but uses generic `Document` schema. |
| **Business-Specific Workflows** | Missing | Custom actions only fire `showToast()`; no bound OData V4 actions (`POST .../action`), no approval state machine, no validation error messages. |
| **Launchpad-Style Access** | Missing | Single-app preview only; no SAP Fiori Launchpad (`flpSandbox.html`) tile catalog or semantic-object routing. |

---

## 8. Prioritized Minimum Changes (Future Remediation Plan)

1. **P0 — Fix Misleading Runtime Labels & No-Op Save:**
   - Replace `Live OData V4` (`fioriHorizonTemplate.js:913`) with `Mock OData V4 Sandbox` and remove hardcoded `cfapps.eu30` / `Clean Core RAP` when architecture is `SAP_CAP`.
   - Implement real `PATCH` editing in Object Page (`Save & Apply`) instead of a no-op `showToast()`.
2. **P0 — Domain-Specific Schema Beyond `_buildUniversalArchetype()`:**
   - Map SAP customizing/SD/MM/FI T-Codes (`OVXI`, `OX09`, `OX10`, etc.) and customer `requirementsSpec` fields into domain-authentic entities (e.g., `DistributionChannel`, `ChannelName`, `SalesOrganization` for `OVXI`) instead of generic `DocumentNumber`/`RequesterName`.
3. **P1 — Wire Requirements (`ruleSpec`, `customActions`, `validations`) into Preview & Mock OData:**
   - Enforce `isMandatory` and `FIELD_VALIDATION` `ruleSpec` rules in `submitCreate()` / `PATCH` and in `mockODataMutation.js`.
   - Wire `customActions` and `WORKFLOW_ACTION` rules to real `POST /odata/v4/service/{Entity}('{key}')/{Action}` handlers in `mockODataServer.js`.
4. **P1 — Type-Aware Form Controls & Value Helps:**
   - Render `<input type="date">`, `<select>` (for Status/Currency/Domain values), numeric inputs, and F4 Value Help lookups in Create/Edit forms based on field `type` and `valueHelp`.
5. **P2 — Serve Genuine SAPUI5 / Fiori Elements in Live Preview (Optional / Strategic):**
   - Route `/preview/content/webapp/index.html` to the real SAPUI5 bootstrap (`fioriProjectStructureGenerator.js`) with `/resources/*` CDN proxy in `mockODataServer.js` so `manifest.json`, `annotations.xml`, and `Main.view.xml` execute natively in Live Preview just like the exported ZIP.

---

## 9. Exact Files Requiring Future Modification

1. `backend/src/generation/preview/fioriHorizonTemplate.js` — Fix `Live OData V4` / `cfapps.eu30` labels, implement real Object Page Edit/`PATCH`, type-aware form controls, client-side validation enforcement, and real OData action calls for `customActions`.
2. `backend/src/generation/preview/mockODataServer.js` — Add OData V4 bound action dispatch (`POST /{Entity}('{key}')/{Action}`), optional `/resources/*` UI5 CDN proxy, and remove silent override once genuine UI5 preview is stabilized.
3. `backend/src/generation/preview/mockODataMutation.js` — Enforce `requirementsSpec` validation rules (`isMandatory`, `ruleSpec`) during `POST`/`PATCH` mutations.
4. `backend/src/generation/preview/previewManager.js` — Generate domain-authentic synthetic records matching `OV*`/`OX*`/SD/MM/FI schemas instead of generic `Mock Document Number`.
5. `backend/src/generation/datamodel/semanticArchetypeEngine.js` — Add domain-specific archetypes / customizing table mappings (e.g., `OVXI` -> `TVTW` Distribution Channel fields) and derive fields from `requirementsSpec` before falling back to `_buildUniversalArchetype()`.
