# ZMM_STOCK_ADJ: interface contract and acceptance checklist

Blueprint version 1.0.0. Branch `test-05`. UI5 1.120.0.

## Files

| File | Role |
|---|---|
| `app-blueprint.schema.json` | Frozen schema |
| `zmm_stock_adj.blueprint.json` | Golden example |
| `metadata.xml` | Service `$metadata`, derived from the golden example |
| `blueprint-check.mjs` | Validates a blueprint and derives `metadata.xml` |

Run from a folder that has `ajv` installed:

```
node blueprint-check.mjs app-blueprint.schema.json zmm_stock_adj.blueprint.json --metadata metadata.xml
```

## Rules for every generator

1. Read the blueprint only. If a value is missing, fail with its path. Do not default it.
2. Take names from `naming.resolved`. Do not build a name in generator code.
3. If a rendered name is longer than its limit, stop. Do not cut it.
4. An item with a `verifyRef` is an assumption until that entry says `CONFIRMED`. Copy all open entries into `VERIFY_ON_S21.md` in the ZIP.
5. A schema change needs a new `blueprintVersion`. Do not add fields on the side.

## Service

| Item | Value |
|---|---|
| Service definition | `ZUI_STOCKADJ` |
| Service binding | `ZUI_STOCKADJ_O4`, OData V4 UI |
| URL | `/sap/opu/odata4/sap/zui_stockadj_o4/srvd/sap/zui_stockadj/0001/` |
| Metadata namespace | `com.sap.gateway.srvd.zui_stockadj.v0001` |
| Root entity set | `StockAdjustment` |
| UI5 app ID | `zmm.stockadj` |
| BSP application | `ZMM_STOCK_ADJ` |
| Intent | `ZStockAdj-manage` |

The service definition exposes exactly the 12 entries in `exportContract.service.exposures`, with those aliases.

## What must match between ABAP and Fiori

| Blueprint | ABAP | `$metadata` | Fiori app |
|---|---|---|---|
| `entity.entitySet` | `expose ... as` alias | Entity set; type is the same name plus `Type` | `contextPath` and routes |
| `field.name` | CDS element | Property | Annotation path |
| `field.dbField` | Table column | Not visible | Not used |
| `composition.navigation` | CDS composition | Navigation property | Table facet and sub-page route |
| `action.name` | BDEF action | Bound action | `UI.DataFieldForAction` |
| `action.parameters` | Abstract entity | Action parameters | Parameter dialog |
| `action.enabledIn` | Instance feature control | `__OperationControl/<action>` | Button enabled or disabled |
| `field.readonlyWhen` | Instance field control | `__FieldControl/<field>` | Field read-only |
| `lifecycle.editableIn`, `deletableIn` | Instance feature control | `__EntityControl` | Edit and Delete buttons |

### One owner per annotation

- **ABAP CDS and BDEF** own labels, units, currencies, field control, media types, draft and capabilities.
- **The app's `annotation.xml`** owns all `UI.*` terms, text arrangement, value lists, semantic keys and side effects.
- The generated CDS must therefore not contain `@UI`, `@ObjectModel.text.element`, `@ObjectModel.semanticKey` or `@Consumption.valueHelpDefinition`.

The same annotation file then runs unchanged in the mock, the preview and S21.

## ZIP layout

The root folder is `ZMM_STOCK_ADJ/`. `exportContract.layout` lists every required path.

```
ZMM_STOCK_ADJ/
  README.md              setup order, manual steps
  VERIFY_ON_S21.md       open verification entries
  contract/              blueprint.json, schema, metadata.xml, lock.json
  abap/                  .abapgit.xml, src/ in abapGit format
  app/                   package.json, ui5.yaml, ui5-mock.yaml, webapp/
```

- `contract/lock.json` holds the blueprint version, the SHA-256 of `blueprint.json` and `metadata.xml`, and `naming.resolved`.
- `app/webapp/localService/mainService/metadata.xml` is byte-identical to `contract/metadata.xml`.
- The number range object and authorization object are created by hand. `README.md` lists the steps.
- The export fails if a required file is missing, a hash differs, or an object name is not in `naming.resolved`.

## Mock server

Use `@sap-ux/ui5-middleware-fe-mockserver`. It handles draft create, nested create and activation by itself. It does not know the business rules, so `StockAdjustment.js` must supply:

- `__EntityControl`, `__OperationControl` and `__FieldControl` values. Without code they come back empty.
- The six actions and their status changes.
- Every validation and determination marked `"inMock": true`.

## Acceptance checklist: first vertical slice

Scope: blueprint, Fiori Elements V4 app, real mock server, real browser screenshots. ABAP activation on S21 is not part of this slice.

**1. Contract passes**
- `blueprint-check.mjs` exits with 0, and the derived `metadata.xml` equals the one in the app.
- Every path in `annotation.xml` and `manifest.json` exists in `metadata.xml`. Zero unresolved paths.

**2. The real stack runs**
- `npm ci && npm run start-mock` works from a clean copy of the ZIP.
- `sap.ui.version` is `1.120.0`, the pages come from `sap.fe.templates`, and data arrives through OData V4 requests to the mock server.
- Zero errors in the browser console. No hand-written HTML preview.

**3. The app is rich**
- Four pages open by clicking: list report, adjustment, item, count round.
- The list report has five views with different row counts, six filters and colored statuses.
- The adjustment page has four header facets and all seven sections, with data in each.

**4. One full process works in the browser**
- Create a draft with an empty Plant, save, and get message 001 on the Plant field.
- Fix it, add an item and two count rounds. Difference and header total are recalculated correctly.
- Submit, Approve as the second persona, then Post with the date dialog. Status, history and simulated document number update without a page reload.
- In every status, only the actions allowed by `enabledIn` are active.

**5. The evidence is honest**
- Eight Chrome screenshots at 1440 x 900, taken by a script in the repo: list report, adjustment display, adjustment edit with the validation message, item page, count round page, Post dialog, posted adjustment with history, Status value help.
- A `run.json` next to them with the commit, UI5 version, blueprint hash, console error count and pass or fail for points 1 to 4.
- All open `VERIFY_ON_S21` entries are listed. Nothing is described as working on S21.

**Stop rule:** the slice is done when all five points pass. Log other bugs found on the way, but fix only those that block one of these points.
