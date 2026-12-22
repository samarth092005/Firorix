/**
 * FioriX — Design-driven SAPUI5 application generator (Sprint 11).
 *
 * @deprecated Legacy freestyle/CAP UI5 emitter (#15). Canonical Fiori Elements V4
 * generation lives in `backend/src/generation/blueprint/blueprintFioriEmitter.js` (AppBlueprint v2).
 * Retained temporarily for Sprint 11 compatibility tests; do not add new features here.
 *
 * Generates a runnable freestyle SAPUI5 application (OpenUI5 LTS: sap.m,
 * sap.f, sap.uxap, sap.tnt) under app/<appSlug>/ from:
 *   - the APPROVED canonical application specification (labels, types,
 *     validations, status model, actions, roles, authorizations),
 *   - the application design derived from it (floorplans, pages, columns,
 *     filter fields, sections, field controls, value helps, routes),
 *   - the compiled CDS service (entity sets, keys, navigation, action names).
 *
 * The application talks to the generated CAP OData V4 service through a
 * relative data-source URI, so the same source runs standalone
 * (http://host/app/<slug>/) and behind the FioriX preview proxy.
 *
 * Only controls the specification supports are generated: create/edit/delete
 * appear only for roles with the matching grant, lifecycle actions only for
 * their roles and allowed source statuses. The backend enforces every rule
 * again; the UI never relies on hiding controls for security.
 */

import { computeSha256 } from '../abap/abapArtifactContract.js';

export const OPENUI5_VERSION = '1.136.22';
export const UI5_CLI_VERSION = '^4.1.0';
export const PLAYWRIGHT_CORE_VERSION = '^1.56.1';
export const DESIGN_DRIVEN_UI_GENERATOR = 'FioriX design-driven SAPUI5 generator 1.0';

const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const i18nValue = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const kebab = (s) => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
const plural = (s) => (/s$/i.test(s) ? s : /y$/i.test(s) && !/[aeiou]y$/i.test(s) ? `${s.slice(0, -1)}ies` : `${s}s`);
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);

/** Presentation-only colour for a lifecycle status code (no business meaning is derived from it). */
export function statusStateFor(code) {
  const c = String(code || '').toUpperCase();
  if (/(APPROV|COMPLET|RELEAS|POSTED|PAID|CLOSED|DONE|ACTIVE|CONFIRM)/.test(c)) return 'Success';
  if (/(REJECT|CANCEL|ERROR|BLOCK|FAIL|DENIED|VOID)/.test(c)) return 'Error';
  if (/(SUBMIT|PENDING|REVIEW|WAIT|PROGRESS|OPEN|REQUEST)/.test(c)) return 'Information';
  if (/(HOLD|WARN|ESCALAT|OVERDUE)/.test(c)) return 'Warning';
  return 'None';
}

const EDM_BY_TYPE = { UUID: 'Edm.Guid', String: 'Edm.String', LargeString: 'Edm.String', Integer: 'Edm.Int32', Int64: 'Edm.Int64', Decimal: 'Edm.Decimal', Double: 'Edm.Double', Boolean: 'Edm.Boolean', Date: 'Edm.Date', DateTime: 'Edm.DateTimeOffset', Timestamp: 'Edm.DateTimeOffset', Time: 'Edm.TimeOfDay' };

/**
 * Builds the UI model consumed by the templates. `contract` comes from
 * CapFioriContractExtractor.extractFromDesign().
 */
export function buildUiModel(contract) {
  const { spec, design, entitySets, serviceName, servicePath } = contract;
  const specEntities = new Map(spec.entities.map((e) => [e.name, e]));
  const fieldControl = (entity, field) => (design.fieldControls || []).find((c) => c.entity === entity && c.field === field) || {};
  const valueHelp = (entity, field) => (design.valueHelps || []).find((v) => v.entity === entity && v.field === field) || null;
  const inRule = (entity, field) => (spec.validations || []).find((v) => v.entity === entity && v.field === field && v.operator === 'IN' && Array.isArray(v.values));

  const entities = {};
  for (const es of entitySets) {
    const se = specEntities.get(es.entityName);
    if (!se) continue;
    const statusModel = (spec.statusModels || []).find((s) => s.entity === es.entityName) || null;
    const fields = se.fields.map((f) => {
      const csnProp = es.properties.find((p) => p.name === f.name) || {};
      const fc = fieldControl(es.entityName, f.name);
      const vh = valueHelp(es.entityName, f.name);
      const rule = inRule(es.entityName, f.name);
      const isStatus = Boolean(statusModel && statusModel.field === f.name);
      const values = isStatus
        ? (vh?.values || statusModel.values.map((v) => ({ code: v.code || v, label: v.label || v })))
        : vh?.values || (rule ? rule.values.map((v) => ({ code: String(v), label: String(v) })) : null);
      return {
        name: f.name,
        label: f.label || f.name,
        type: f.type,
        edmType: csnProp.edmType || EDM_BY_TYPE[f.type] || 'Edm.String',
        length: f.length || null,
        mandatory: Boolean(f.mandatory),
        readOnly: Boolean(f.readOnly || fc.readOnly || isStatus),
        hidden: Boolean(fc.hidden),
        isKey: es.keys.includes(f.name),
        isStatus,
        control: isStatus ? 'ObjectStatus' : values ? 'Select' : fc.control || 'Input',
        values,
        valuesSource: isStatus ? 'STATUS_MODEL' : vh ? 'VALUE_HELP' : rule ? `VALIDATION:${rule.ruleId}` : null
      };
    });
    const grants = {};
    for (const a of spec.authorizations || []) {
      if (a.entity === es.entityName) grants[a.role] = [...new Set([...(grants[a.role] || []), ...a.grants])];
    }
    entities[es.entityName] = {
      name: es.entityName,
      label: se.label || es.entityName,
      labelPlural: plural(se.label || es.entityName),
      keys: es.keys,
      keyType: (fields.find((f) => f.name === es.keys[0]) || {}).edmType || 'Edm.Guid',
      fields,
      navigations: es.navigations,
      grants,
      status: statusModel ? { field: statusModel.field, initial: statusModel.initial || null, values: fields.find((f) => f.isStatus)?.values || [] } : null,
      parent: se.parent || null
    };
  }

  const pages = design.pages || [];
  const listPages = pages.filter((p) => p.type === 'LIST_REPORT' && entities[p.entity]);
  const rootPages = pages.filter((p) => p.type === 'OBJECT_PAGE' && !p.parentPage && entities[p.entity]);
  const childPages = pages.filter((p) => p.type === 'OBJECT_PAGE' && p.parentPage && entities[p.entity]);
  const actions = (spec.actions || []).filter((a) => entities[a.entity]).map((a) => {
    const designed = rootPages.flatMap((p) => p.actions || []).find((x) => x.name === a.name);
    return {
      name: a.name,
      label: a.label || cap(a.name),
      entity: a.entity,
      fromStatuses: a.fromStatuses || [],
      toStatus: a.toStatus || null,
      roles: a.roles || [],
      parameters: (a.parameters || []).map((p) => ({ ...p, label: p.label || cap(p.name) })),
      designed: Boolean(designed)
    };
  });
  const roles = (spec.roles || []).map((r) => ({ roleId: r.roleId, name: r.name || r.roleId }));
  const appSlug = contract.appSlug;
  return {
    appId: contract.appId,
    appSlug,
    appTitle: spec.identity?.title || contract.title || serviceName,
    tcode: spec.identity?.transactionCode || contract.tcode,
    serviceName,
    servicePath,
    dataSourceUri: `../../${servicePath.replace(/^\/+/, '').replace(/\/?$/, '/')}`,
    entities,
    listPages,
    rootPages,
    childPages,
    actions,
    roles,
    specRef: { specId: spec.specId, version: spec.version, contentHash: spec.contentHash },
    designRef: { version: design.version || null, contentHash: design.contentHash || null }
  };
}

// ---------------------------------------------------------------------------
// XML helpers

function displayControl(ent, f, bindingPrefix = '') {
  const p = `${bindingPrefix}${f.name}`;
  if (f.isStatus) return `<ObjectStatus text="{path: '${p}', formatter: '.formatter.statusText${ent.name}'}" state="{path: '${p}', formatter: '.formatter.statusState'}" />`;
  return `<Text text="{${p}}" />`;
}

function editControl(ent, f, id) {
  const common = `id="${id}" ariaLabelledBy="${id}Label"`;
  if (f.control === 'Select' && f.values) {
    const items = f.values.map((v) => `<core:Item key="${xml(v.code)}" text="${xml(v.label || v.code)}" />`).join('');
    return `<Select ${common} selectedKey="{${f.name}}" forceSelection="false" width="100%" required="${f.mandatory}">${items}</Select>`;
  }
  if (f.edmType === 'Edm.Date') return `<DatePicker ${common} value="{${f.name}}" required="${f.mandatory}" />`;
  if (f.edmType === 'Edm.DateTimeOffset') return `<DateTimePicker ${common} value="{${f.name}}" required="${f.mandatory}" />`;
  if (f.edmType === 'Edm.Boolean') return `<CheckBox ${common} selected="{${f.name}}" />`;
  const numeric = /Edm\.(Decimal|Double|Int)/.test(f.edmType);
  return `<Input ${common} value="{${f.name}}" required="${f.mandatory}"${numeric ? ' textAlign="End"' : ''}${f.length && !numeric ? ` maxLength="${f.length}"` : ''} />`;
}

function cellEditControl(f) {
  if (f.control === 'Select' && f.values) {
    const items = f.values.map((v) => `<core:Item key="${xml(v.code)}" text="${xml(v.label || v.code)}" />`).join('');
    return `<Select selectedKey="{${f.name}}" forceSelection="false" width="100%">${items}</Select>`;
  }
  if (f.edmType === 'Edm.Date') return `<DatePicker value="{${f.name}}" />`;
  const numeric = /Edm\.(Decimal|Double|Int)/.test(f.edmType);
  return `<Input value="{${f.name}}" required="${f.mandatory}"${numeric ? ' textAlign="End"' : ''}${f.length && !numeric ? ` maxLength="${f.length}"` : ''} />`;
}

const STYLE_CSS = `/* Generated by FioriX. The shell header stays fixed; pages scroll inside the app. */
html, body, #content, #content > .sapUiComponentContainer { height: 100%; overflow: hidden; }
.fiorixShellHeader .sapMObjStatus { margin-left: 0.5rem; }
`;

const NS = 'xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:core="sap.ui.core" xmlns:f="sap.f" xmlns:form="sap.ui.layout.form" xmlns:uxap="sap.uxap" xmlns:tnt="sap.tnt"';

// ---------------------------------------------------------------------------
// Generators per file

function appView(m) {
  return `<mvc:View controllerName="${m.appId}.controller.App" ${NS} displayBlock="true" height="100%">
  <tnt:ToolPage id="shellPage">
    <tnt:header>
      <tnt:ToolHeader id="shellHeader" class="fiorixShellHeader">
        <Title id="shellTitle" text="{i18n>appTitle}" level="H1" wrapping="false" />
        <ToolbarSpacer />
        <ObjectStatus id="modeBadge" visible="{= !!\${ui>/modeKnown} }" text="{= \${ui>/mode} === 'mock' ? \${i18n>modeMock} : \${i18n>modeConnected} }"
          state="{= \${ui>/mode} === 'mock' ? 'Warning' : 'Information' }" inverted="true" icon="{= \${ui>/mode} === 'mock' ? 'sap-icon://lab' : 'sap-icon://connected' }" />
        <ObjectStatus id="connectionState" visible="{= !!\${ui>/modeKnown} }" text="{i18n>sapConnection}: {ui>/connection/state}"
          state="{= \${ui>/connection/state} === 'VERIFIED' || \${ui>/connection/state} === 'CONNECTED' ? 'Success' : \${ui>/connection/state} === 'NOT_CONFIGURED' || \${ui>/connection/state} === 'DISCONNECTED' ? 'None' : 'Error' }" />
        <Label id="personaLabel" text="{i18n>demoUser}" labelFor="personaSelect" visible="{= \${ui>/demoUsers}.length > 0 }" />
        <Select id="personaSelect" visible="{= \${ui>/demoUsers}.length > 0 }" selectedKey="{ui>/currentUser}" change=".onPersonaChange"
          items="{ui>/demoUsers}" width="16rem" ariaLabelledBy="personaLabel">
          <core:Item key="{ui>id}" text="{ui>label}" />
        </Select>
      </tnt:ToolHeader>
    </tnt:header>
    <tnt:mainContents>
      <MessageStrip id="statusError" visible="{= !!\${ui>/statusError} }" type="Error" showIcon="true" text="{ui>/statusError}" class="sapUiTinyMargin" />
      <App id="app" busy="{ui>/busy}" busyIndicatorDelay="0" height="100%" />
    </tnt:mainContents>
  </tnt:ToolPage>
</mvc:View>
`;
}

function listView(m, page) {
  const ent = m.entities[page.entity];
  const byName = (n) => ent.fields.find((f) => f.name === n);
  const columns = page.columns.map(byName).filter(Boolean);
  const filters = (page.filterFields || []).map(byName).filter(Boolean);
  const canCreate = Object.keys(ent.grants).length === 0 || Object.values(ent.grants).some((g) => g.includes('CREATE'));
  const filterControls = filters.map((f) => {
    const id = `filter${f.name}`;
    let ctl;
    if (f.values) ctl = `<MultiComboBox id="${id}" width="100%" ariaLabelledBy="${id}Label">${f.values.map((v) => `<core:Item key="${xml(v.code)}" text="${xml(v.label || v.code)}" />`).join('')}</MultiComboBox>`;
    else if (f.edmType === 'Edm.Date') ctl = `<DateRangeSelection id="${id}" width="100%" ariaLabelledBy="${id}Label" />`;
    else ctl = `<Input id="${id}" width="100%" submit=".onApplyFilters" ariaLabelledBy="${id}Label" />`;
    return `            <VBox class="sapUiSmallMarginEnd sapUiTinyMarginBottom" width="14rem">
              <Label id="${id}Label" text="{i18n>${ent.name}.${f.name}}" labelFor="${id}" />
              ${ctl}
            </VBox>`;
  }).join('\n');
  const cols = columns.map((f, i) => `          <Column id="col${f.name}"${i > 1 ? ' minScreenWidth="Tablet" demandPopin="true"' : ''}${/Edm\.(Decimal|Double|Int)/.test(f.edmType) ? ' hAlign="End"' : ''}><Text text="{i18n>${ent.name}.${f.name}}" /></Column>`).join('\n');
  const cells = columns.map((f, i) => {
    if (i === 0) return `              <ObjectIdentifier title="{${f.name}}" />`;
    if (f.isStatus) return `              ${displayControl(ent, f)}`;
    return `              <Text text="{${f.name}}" />`;
  }).join('\n');
  const orderBy = columns[0] ? columns[0].name : ent.keys[0];
  return `<mvc:View controllerName="${m.appId}.controller.${page.pageId}" ${NS} height="100%">
  <f:DynamicPage id="listPage" headerExpanded="true" toggleHeaderOnTitleClick="true" fitContent="true">
    <f:title>
      <f:DynamicPageTitle>
        <f:heading><Title text="{i18n>${ent.name}.titlePlural}" level="H2" /></f:heading>
        <f:snappedContent><Text id="filterSummary" text="{ui>/filterSummary}" /></f:snappedContent>
      </f:DynamicPageTitle>
    </f:title>
    <f:header>
      <f:DynamicPageHeader pinnable="true">
        <VBox>
          <SearchField id="searchField" width="24rem" search=".onSearch" placeholder="{i18n>searchPlaceholder}" ariaLabelledBy="searchLabel" class="sapUiTinyMarginBottom" />
          <core:InvisibleText id="searchLabel" text="{i18n>searchPlaceholder}" />
          <FlexBox wrap="Wrap" alignItems="End">
${filterControls}
            <HBox class="sapUiTinyMarginBottom">
              <Button id="goButton" text="{i18n>go}" type="Emphasized" press=".onApplyFilters" class="sapUiTinyMarginEnd" />
              <Button id="clearButton" text="{i18n>clear}" press=".onClearFilters" />
            </HBox>
          </FlexBox>
        </VBox>
      </f:DynamicPageHeader>
    </f:header>
    <f:content>
      <VBox fitContainer="true">
        <MessageStrip id="loadError" visible="{= !!\${ui>/listError} }" type="Error" showIcon="true" text="{ui>/listError}" class="sapUiSmallMarginBottom">
          <link><Link text="{i18n>retry}" press=".onRetry" /></link>
        </MessageStrip>
        <Table id="table" inset="false" growing="true" growingThreshold="20" growingScrollToLoad="false" sticky="ColumnHeaders,HeaderToolbar"
          busyIndicatorDelay="0" noDataText="{i18n>${ent.name}.noData}" updateFinished=".onUpdateFinished"
          items="{path: '/${ent.name}', parameters: {$count: true, $orderby: '${orderBy}'}, events: {dataRequested: '.onDataRequested', dataReceived: '.onDataReceived'}}">
          <headerToolbar>
            <OverflowToolbar>
              <Title id="tableTitle" text="{ui>/tableTitle}" level="H3" />
              <ToolbarSpacer />
              <Button id="sortButton" icon="sap-icon://sort" tooltip="{i18n>sort}" press=".onOpenSort" />
              ${canCreate ? `<Button id="createButton" text="{i18n>create}" type="Transparent" icon="sap-icon://add" press=".onCreate" visible="{ui>/can/${ent.name}/CREATE}" />` : ''}
            </OverflowToolbar>
          </headerToolbar>
          <columns>
${cols}
          </columns>
          <items>
            <ColumnListItem type="Navigation" press=".onPress">
              <cells>
${cells}
              </cells>
            </ColumnListItem>
          </items>
        </Table>
      </VBox>
    </f:content>
  </f:DynamicPage>
</mvc:View>
`;
}

function listController(m, page) {
  const ent = m.entities[page.entity];
  const byName = (n) => ent.fields.find((f) => f.name === n);
  const columns = page.columns.map(byName).filter(Boolean);
  const filters = (page.filterFields || []).map(byName).filter(Boolean);
  const filterDefs = filters.map((f) => ({ name: f.name, kind: f.values ? 'multi' : f.edmType === 'Edm.Date' ? 'dateRange' : /Edm\.(Decimal|Double|Int)/.test(f.edmType) ? 'number' : 'text' }));
  const objectRoute = `${ent.name}ObjectPage`;
  return `/**
 * ${page.pageId} — list report for ${ent.label} (generated by FioriX from design page ${page.pageId}).
 */
sap.ui.define([
  "./BaseController",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "sap/ui/model/Sorter",
  "sap/m/ViewSettingsDialog",
  "sap/m/ViewSettingsItem",
  "../model/formatter"
], function (BaseController, Filter, FilterOperator, Sorter, ViewSettingsDialog, ViewSettingsItem, formatter) {
  "use strict";

  var FILTERS = ${JSON.stringify(filterDefs)};
  var SORTABLE = ${JSON.stringify(columns.map((c) => c.name))};

  return BaseController.extend("${m.appId}.controller.${page.pageId}", {
    formatter: formatter,

    onInit: function () {
      this._search = "";
      this.getRouter().getRoute("${page.pageId}").attachPatternMatched(this._onMatched, this);
    },

    _onMatched: function () {
      var oBinding = this.byId("table").getBinding("items");
      if (oBinding && this._seen) { oBinding.refresh(); }
      this._seen = true;
    },

    onDataRequested: function () {
      this.getUiModel().setProperty("/listError", "");
    },

    onDataReceived: function (oEvent) {
      var oError = oEvent.getParameter("error");
      if (oError && !oError.canceled) {
        this.getUiModel().setProperty("/listError", this.getText("loadFailed", [oError.message]));
      }
    },

    onRetry: function () {
      this.byId("table").getBinding("items").refresh();
    },

    onUpdateFinished: function (oEvent) {
      var iTotal = oEvent.getParameter("total");
      var oBinding = this.byId("table").getBinding("items");
      var bCountKnown = oBinding && oBinding.isLengthFinal();
      this.getUiModel().setProperty("/tableTitle", bCountKnown
        ? this.getText("${ent.name}.titleCount", [iTotal])
        : this.getText("${ent.name}.titlePlural"));
    },

    onSearch: function (oEvent) {
      this._search = (oEvent.getParameter("query") || "").trim();
      this.onApplyFilters();
    },

    _readFilters: function () {
      var aFilters = [];
      var aSummary = [];
      FILTERS.forEach(function (def) {
        var oControl = this.byId("filter" + def.name);
        if (!oControl) { return; }
        if (def.kind === "multi") {
          var aKeys = oControl.getSelectedKeys();
          if (aKeys.length) {
            aFilters.push(new Filter({ filters: aKeys.map(function (k) { return new Filter(def.name, FilterOperator.EQ, k); }), and: false }));
            aSummary.push(def.name + ": " + aKeys.join(", "));
          }
        } else if (def.kind === "dateRange") {
          var dFrom = oControl.getDateValue();
          var dTo = oControl.getSecondDateValue();
          if (dFrom && dTo) {
            aFilters.push(new Filter(def.name, FilterOperator.BT, this._isoDate(dFrom), this._isoDate(dTo)));
            aSummary.push(def.name + ": " + oControl.getValue());
          }
        } else {
          var sValue = (oControl.getValue() || "").trim();
          if (sValue) {
            aFilters.push(def.kind === "number"
              ? new Filter(def.name, FilterOperator.EQ, sValue)
              : new Filter({ path: def.name, operator: FilterOperator.Contains, value1: sValue, caseSensitive: false }));
            aSummary.push(def.name + ": " + sValue);
          }
        }
      }, this);
      return { filters: aFilters, summary: aSummary };
    },

    _isoDate: function (d) {
      var pad = function (n) { return (n < 10 ? "0" : "") + n; };
      return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    },

    onApplyFilters: function () {
      var oBinding = this.byId("table").getBinding("items");
      var oResult = this._readFilters();
      oBinding.changeParameters({ $search: this._search || undefined });
      oBinding.filter(oResult.filters.length ? new Filter({ filters: oResult.filters, and: true }) : []);
      if (this._search) { oResult.summary.unshift(this.getText("searchSummary", [this._search])); }
      this.getUiModel().setProperty("/filterSummary", oResult.summary.length ? oResult.summary.join(" · ") : this.getText("noFilters"));
    },

    onClearFilters: function () {
      FILTERS.forEach(function (def) {
        var oControl = this.byId("filter" + def.name);
        if (!oControl) { return; }
        if (def.kind === "multi") { oControl.setSelectedKeys([]); } else { oControl.setValue(""); }
      }, this);
      this.byId("searchField").setValue("");
      this._search = "";
      this.onApplyFilters();
    },

    onOpenSort: function () {
      if (!this._oSortDialog) {
        this._oSortDialog = new ViewSettingsDialog({
          sortItems: SORTABLE.map(function (name) {
            return new ViewSettingsItem({ key: name, text: this.getText("${ent.name}." + name) });
          }, this),
          confirm: this.onSortConfirm.bind(this)
        });
        this.getView().addDependent(this._oSortDialog);
      }
      this._oSortDialog.open();
    },

    onSortConfirm: function (oEvent) {
      var oItem = oEvent.getParameter("sortItem");
      if (!oItem) { return; }
      this.byId("table").getBinding("items").sort(new Sorter(oItem.getKey(), oEvent.getParameter("sortDescending")));
    },

    onPress: function (oEvent) {
      var oCtx = oEvent.getSource().getBindingContext();
      this.getRouter().navTo("${objectRoute}", { key: this.keyOf(oCtx.getProperty("${ent.keys[0]}")) });
    },

    onCreate: function () {
      this.getRouter().navTo("${ent.name}Create");
    }
  });
});
`;
}

function formSection(m, ent, fieldNames) {
  const fields = fieldNames.map((n) => ent.fields.find((f) => f.name === n)).filter((f) => f && !f.hidden);
  return fields.map((f) => {
    const id = `field${f.name}`;
    const label = `<Label id="${id}Label" text="{i18n>${ent.name}.${f.name}}" labelFor="${f.readOnly ? `${id}Display` : id}" required="{= \${ui>/editMode} &amp;&amp; ${f.mandatory && !f.readOnly} }" />`;
    const display = f.isStatus
      ? `<ObjectStatus id="${id}Display" text="{path: '${f.name}', formatter: '.formatter.statusText${ent.name}'}" state="{path: '${f.name}', formatter: '.formatter.statusState'}" />`
      : `<Text id="${id}Display" text="{${f.name}}"${f.readOnly ? '' : ` visible="{= !\${ui>/editMode} }"`} />`;
    const edit = f.readOnly ? '' : `\n                ${editControl(ent, f, id).replace(/^<(\w+) /, `<$1 visible="{ui>/editMode}" `)}`;
    return `                ${label}\n                ${display}${edit}`;
  }).join('\n');
}

function objectView(m, page) {
  const ent = m.entities[page.entity];
  const header = page.header || {};
  const titleField = header.title || ent.fields.find((f) => !f.isKey)?.name;
  const statusField = header.status;
  const canUpdate = Object.keys(ent.grants).length === 0 || Object.values(ent.grants).some((g) => g.includes('UPDATE'));
  const canDelete = Object.keys(ent.grants).length === 0 || Object.values(ent.grants).some((g) => g.includes('DELETE'));
  const actions = m.actions.filter((a) => a.entity === ent.name && a.designed);
  const amountField = ent.fields.find((f) => /amount|total|value|price/i.test(f.name) && /Edm\.(Decimal|Double)/.test(f.edmType));
  const currencyField = ent.fields.find((f) => /^(currency|currencycode|waers)$/i.test(f.name));
  const sections = (page.sections || []).map((s) => {
    if (s.fields) {
      return `      <uxap:ObjectPageSection id="section${s.id}" title="${xml(s.title)}" titleUppercase="false">
        <uxap:subSections>
          <uxap:ObjectPageSubSection id="subSection${s.id}" title="${xml(s.title)}" showTitle="false">
            <form:SimpleForm id="form${s.id}" editable="{ui>/editMode}" layout="ColumnLayout" columnsM="2" columnsL="2" columnsXL="3">
              <form:content>
${formSection(m, ent, s.fields)}
              </form:content>
            </form:SimpleForm>
          </uxap:ObjectPageSubSection>
        </uxap:subSections>
      </uxap:ObjectPageSection>`;
    }
    const child = m.entities[s.table.entity];
    if (!child) return '';
    const cf = s.table.columns.map((n) => child.fields.find((f) => f.name === n)).filter(Boolean);
    const childCreate = Object.keys(child.grants).length === 0 || Object.values(child.grants).some((g) => g.includes('CREATE'));
    const childDelete = Object.keys(child.grants).length === 0 || Object.values(child.grants).some((g) => g.includes('DELETE'));
    const childPage = m.childPages.find((p) => p.entity === child.name);
    return `      <uxap:ObjectPageSection id="section${s.id}" title="${xml(s.title)}" titleUppercase="false">
        <uxap:subSections>
          <uxap:ObjectPageSubSection id="subSection${s.id}" title="${xml(s.title)}" showTitle="false">
            <Table id="${s.table.navigation}Table" items="{path: '${s.table.navigation}', parameters: {$orderby: '${cf[0] ? cf[0].name : child.keys[0]}'}}" noDataText="{i18n>${child.name}.noData}"
              mode="{= \${ui>/editMode} &amp;&amp; \${ui>/can/${child.name}/DELETE} ? 'Delete' : 'None' }" delete=".onDeleteChild" growing="true" growingThreshold="20" busyIndicatorDelay="0">
              <headerToolbar>
                <OverflowToolbar>
                  <Title text="{i18n>${child.name}.titlePlural}" level="H3" />
                  <ToolbarSpacer />
                  ${childCreate ? `<Button id="add${child.name}Button" text="{i18n>${child.name}.add}" icon="sap-icon://add" press=".onAddChild" visible="{= \${ui>/editMode} &amp;&amp; !!\${ui>/can/${child.name}/CREATE} }" />` : ''}
                </OverflowToolbar>
              </headerToolbar>
              <columns>
${cf.map((f, i) => `                <Column${i > 1 ? ' minScreenWidth="Tablet" demandPopin="true"' : ''}${/Edm\.(Decimal|Double|Int)/.test(f.edmType) ? ' hAlign="End"' : ''}><Text text="{i18n>${child.name}.${f.name}}" /></Column>`).join('\n')}
              </columns>
              <items>
                <ColumnListItem type="{= \${ui>/editMode} ? 'Inactive' : '${childPage ? 'Navigation' : 'Inactive'}' }" press=".onPressChild">
                  <cells>
${cf.map((f) => (f.readOnly ? `                    <Text text="{${f.name}}" />` : `                    <HBox renderType="Bare"${/Edm\.(Decimal|Double|Int)/.test(f.edmType) ? ' justifyContent="End"' : ''}><Text text="{${f.name}}" visible="{= !\${ui>/editMode} }" />${cellEditControl(f).replace(/^<(\w+) /, '<$1 visible="{ui>/editMode}" ')}</HBox>`)).join('\n')}
                  </cells>
                </ColumnListItem>
              </items>
            </Table>
          </uxap:ObjectPageSubSection>
        </uxap:subSections>
      </uxap:ObjectPageSection>`;
  }).join('\n');

  const actionButtons = actions.map((a) => {
    const statuses = JSON.stringify(a.fromStatuses).replace(/"/g, "'");
    const statusCheck = statusField && a.fromStatuses.length ? ` &amp;&amp; ${statuses}.indexOf(%{${statusField}}) >= 0` : '';
    const type = /approv|release|confirm|post/i.test(a.name) ? 'Accept' : /reject|cancel|deny/i.test(a.name) ? 'Reject' : 'Emphasized';
    return `            <Button id="action${cap(a.name)}" text="{i18n>action.${a.name}}" type="${type}" press=".onAction${cap(a.name)}"
              visible="{= \${ui>/objectMode} !== 'create' &amp;&amp; !\${ui>/editMode} &amp;&amp; !!\${ui>/can/action/${a.name}}${statusCheck} }" />`;
  }).join('\n');

  return `<mvc:View controllerName="${m.appId}.controller.${page.pageId}" ${NS} height="100%">
  <uxap:ObjectPageLayout id="objectPage" showFooter="{ui>/editMode}" showTitleInHeaderContent="true" upperCaseAnchorBar="false" useIconTabBar="false" busyIndicatorDelay="0" headerContentPinnable="true">
    <uxap:headerTitle>
      <uxap:ObjectPageDynamicHeaderTitle id="headerTitle">
        <uxap:breadcrumbs>
          <Breadcrumbs id="breadcrumbs" currentLocationText="{= \${ui>/objectMode} === 'create' ? \${i18n>${ent.name}.new} : \${${titleField}} }">
            <Link id="breadcrumbList" text="{i18n>${ent.name}.titlePlural}" press=".onNavBack" />
          </Breadcrumbs>
        </uxap:breadcrumbs>
        <uxap:expandedHeading>
          <Title id="objectTitle" text="{= \${ui>/objectMode} === 'create' ? \${i18n>${ent.name}.new} : \${${titleField}} }" wrapping="true" level="H2" />
        </uxap:expandedHeading>
        <uxap:snappedHeading>
          <Title text="{= \${ui>/objectMode} === 'create' ? \${i18n>${ent.name}.new} : \${${titleField}} }" level="H2" />
        </uxap:snappedHeading>
        <uxap:expandedContent>
          ${statusField ? `<ObjectStatus id="headerStatus" visible="{= \${ui>/objectMode} !== 'create' }" text="{path: '${statusField}', formatter: '.formatter.statusText${ent.name}'}" state="{path: '${statusField}', formatter: '.formatter.statusState'}" />` : '<Text text="" />'}
        </uxap:expandedContent>
        <uxap:snappedContent>
          ${statusField ? `<ObjectStatus visible="{= \${ui>/objectMode} !== 'create' }" text="{path: '${statusField}', formatter: '.formatter.statusText${ent.name}'}" state="{path: '${statusField}', formatter: '.formatter.statusState'}" />` : '<Text text="" />'}
        </uxap:snappedContent>
        <uxap:actions>
${actionButtons}
            ${canUpdate ? `<Button id="editButton" text="{i18n>edit}" type="Default" press=".onEdit" visible="{= \${ui>/objectMode} !== 'create' &amp;&amp; !\${ui>/editMode} &amp;&amp; !!\${ui>/can/${ent.name}/UPDATE} }" />` : ''}
            ${canDelete ? `<Button id="deleteButton" text="{i18n>delete}" press=".onDelete" visible="{= \${ui>/objectMode} !== 'create' &amp;&amp; !\${ui>/editMode} &amp;&amp; !!\${ui>/can/${ent.name}/DELETE} }" />` : ''}
        </uxap:actions>
      </uxap:ObjectPageDynamicHeaderTitle>
    </uxap:headerTitle>
    <uxap:headerContent>
      <FlexBox wrap="Wrap" visible="{= \${ui>/objectMode} !== 'create' }">
        ${amountField ? `<ObjectNumber id="headerAmount" class="sapUiMediumMarginEnd" number="{${amountField.name}}"${currencyField ? ` unit="{${currencyField.name}}"` : ''} emphasized="true" />` : ''}
        ${ent.fields.filter((f) => !f.isKey && !f.hidden && f.name !== titleField && !f.isStatus && f !== amountField && f !== currencyField).slice(0, 2).map((f) => `<ObjectAttribute class="sapUiMediumMarginEnd" title="{i18n>${ent.name}.${f.name}}" text="{${f.name}}" />`).join('\n        ')}
      </FlexBox>
    </uxap:headerContent>
    <uxap:sections>
${sections}
    </uxap:sections>
    <uxap:footer>
      <OverflowToolbar id="footer" visible="{ui>/editMode}">
        <Button id="messagesButton" icon="sap-icon://message-error" type="Negative" text="{= \${message>/}.length }" visible="{= \${message>/}.length > 0 }" press=".onShowMessages" ariaLabelledBy="messagesLabel" />
        <core:InvisibleText id="messagesLabel" text="{i18n>messages}" />
        <ToolbarSpacer />
        <Button id="saveButton" text="{= \${ui>/objectMode} === 'create' ? \${i18n>create} : \${i18n>save}}" type="Emphasized" press=".onSave" />
        <Button id="cancelButton" text="{i18n>cancel}" press=".onCancel" />
      </OverflowToolbar>
    </uxap:footer>
  </uxap:ObjectPageLayout>
</mvc:View>
`;
}

function objectController(m, page) {
  const ent = m.entities[page.entity];
  const actions = m.actions.filter((a) => a.entity === ent.name && a.designed);
  const childSections = (page.sections || []).filter((s) => s.table && m.entities[s.table.entity]);
  const mandatory = {};
  for (const e of [ent, ...childSections.map((s) => m.entities[s.table.entity])]) {
    mandatory[e.name] = e.fields.filter((f) => f.mandatory && !f.readOnly && !f.isKey).map((f) => f.name);
  }
  const childDefaults = {};
  for (const s of childSections) {
    const child = m.entities[s.table.entity];
    const seq = child.fields.find((f) => f.mandatory && /no$|number$|position$|^item/i.test(f.name) && /Edm\.Int/.test(f.edmType));
    childDefaults[s.table.navigation] = { entity: child.name, sequenceField: seq ? seq.name : null };
  }
  const actionHandlers = actions.map((a) => {
    const params = a.parameters;
    return `
    onAction${cap(a.name)}: function () {
      this._runAction(${JSON.stringify({ name: a.name, label: a.label, parameters: params.map((p) => ({ name: p.name, label: p.label, mandatory: Boolean(p.mandatory), length: p.length || null })) })});
    },`;
  }).join('\n');
  const childPage = m.childPages.find((p) => childSections.some((s) => s.table.entity === p.entity));
  return `/**
 * ${page.pageId} — object page for ${ent.label} (generated by FioriX from design page ${page.pageId}).
 * Display, edit (deferred group "editGroup"), create with child rows (deep create,
 * group "createGroup"), lifecycle actions with role/status visibility.
 */
sap.ui.define([
  "./BaseController",
  "sap/m/MessageBox",
  "sap/m/MessageToast",
  "sap/m/Dialog",
  "sap/m/Button",
  "sap/m/Label",
  "sap/m/TextArea",
  "sap/m/MessagePopover",
  "sap/m/MessageItem",
  "sap/ui/core/Messaging",
  "sap/ui/layout/form/SimpleForm",
  "../model/formatter"
], function (BaseController, MessageBox, MessageToast, Dialog, Button, Label, TextArea, MessagePopover, MessageItem, Messaging, SimpleForm, formatter) {
  "use strict";

  var ENTITY_SET = "/${ent.name}";
  var MANDATORY = ${JSON.stringify(mandatory)};
  var CHILDREN = ${JSON.stringify(childDefaults)};

  return BaseController.extend("${m.appId}.controller.${page.pageId}", {
    formatter: formatter,

    onInit: function () {
      this.getRouter().getRoute("${page.pageId}").attachPatternMatched(this._onObjectMatched, this);
      this.getRouter().getRoute("${ent.name}Create").attachPatternMatched(this._onCreateMatched, this);
      this.getView().setModel(Messaging.getMessageModel(), "message");
      Messaging.registerObject(this.getView(), true);
    },

    _setMode: function (sMode, bEdit) {
      this.getUiModel().setProperty("/objectMode", sMode);
      this.getUiModel().setProperty("/editMode", bEdit);
    },

    _onObjectMatched: function (oEvent) {
      Messaging.removeAllMessages();
      this._discardTransient();
      this._setMode("display", false);
      var sPath = ENTITY_SET + "(" + this.keyPredicate(oEvent.getParameter("arguments").key) + ")";
      this.getView().setBindingContext(null);
      this.getView().bindElement({
        path: sPath,
        parameters: { $$updateGroupId: "editGroup" },
        events: {
          dataRequested: function () { this.byId("objectPage").setBusy(true); }.bind(this),
          dataReceived: function (oEv) {
            this.byId("objectPage").setBusy(false);
            var oError = oEv.getParameter("error");
            if (oError && !oError.canceled) {
              MessageBox.error(this.getText("objectLoadFailed", [oError.message]), { onClose: this.onNavBack.bind(this) });
            }
          }.bind(this)
        }
      });
    },

    _onCreateMatched: function () {
      Messaging.removeAllMessages();
      this._discardTransient();
      this.getView().unbindElement();
      this._oCreateBinding = this.getModel().bindList(ENTITY_SET, null, [], [], { $$updateGroupId: "createGroup" });
      this._oCreateContext = this._oCreateBinding.create({}, true);
      this._oCreateContext.created().catch(function () { /* discarded or failed; handled in onSave/onCancel */ });
      this.getView().setBindingContext(this._oCreateContext);
      this._setMode("create", true);
    },

    _discardTransient: function () {
      if (this._oCreateContext && this._oCreateContext.isTransient && this._oCreateContext.isTransient()) {
        this._oCreateContext.delete().catch(function () { /* already gone */ });
      }
      this._oCreateContext = null;
    },

    onEdit: function () {
      Messaging.removeAllMessages();
      this._setMode("display", true);
    },

    _checkMandatory: function () {
      var aMissing = [];
      var oCtx = this.getView().getBindingContext();
      MANDATORY["${ent.name}"].forEach(function (sField) {
        var v = oCtx.getProperty(sField);
        var oControl = this.byId("field" + sField);
        if (oControl && oControl.setValueState && oControl.getValueStateText() === this.getText("fieldRequired")) {
          oControl.setValueState("None");
        }
        if (v === undefined || v === null || v === "") {
          aMissing.push(this.getText("${ent.name}." + sField));
          if (oControl && oControl.setValueState) {
            oControl.setValueState("Error");
            oControl.setValueStateText(this.getText("fieldRequired"));
          }
        }
      }, this);
      Object.keys(CHILDREN).forEach(function (sNav) {
        var oTable = this.byId(sNav + "Table");
        var sEntity = CHILDREN[sNav].entity;
        (oTable ? oTable.getItems() : []).forEach(function (oItem, i) {
          var oRow = oItem.getBindingContext();
          MANDATORY[sEntity].forEach(function (sField) {
            var v = oRow.getProperty(sField);
            if (v === undefined || v === null || v === "") {
              aMissing.push(this.getText(sEntity + ".title") + " " + (i + 1) + ": " + this.getText(sEntity + "." + sField));
            }
          }, this);
        }, this);
      }, this);
      return aMissing;
    },

    onSave: function () {
      var aMissing = this._checkMandatory();
      if (aMissing.length) {
        MessageBox.error(this.getText("missingFields", [aMissing.join(", ")]));
        return;
      }
      var oModel = this.getModel();
      var bCreate = this.getUiModel().getProperty("/objectMode") === "create";
      var sGroup = bCreate ? "createGroup" : "editGroup";
      Messaging.removeAllMessages();
      this.byId("objectPage").setBusy(true);
      var oCreated = bCreate ? this._oCreateContext.created() : null;
      oModel.submitBatch(sGroup).then(function () {
        this.byId("objectPage").setBusy(false);
        if (oModel.hasPendingChanges(sGroup)) {
          var aErrors = Messaging.getMessageModel().getData().filter(function (m) { return m.getType() === "Error"; });
          MessageBox.error(aErrors.length ? aErrors.map(function (m) { return m.getMessage(); }).join("\\n") : this.getText("saveFailed"));
          return;
        }
        if (bCreate) {
          oCreated.then(function () {
            var oCtx = this._oCreateContext;
            this._oCreateContext = null;
            MessageToast.show(this.getText("${ent.name}.created"));
            this.getRouter().navTo("${ent.name}ObjectPage", { key: this.keyOf(oCtx.getProperty("${ent.keys[0]}")) }, true);
          }.bind(this));
        } else {
          this._setMode("display", false);
          MessageToast.show(this.getText("saved"));
          this.getView().getElementBinding().refresh();
        }
      }.bind(this)).catch(function (oError) {
        this.byId("objectPage").setBusy(false);
        MessageBox.error(oError.message);
      }.bind(this));
    },

    onCancel: function () {
      Messaging.removeAllMessages();
      if (this.getUiModel().getProperty("/objectMode") === "create") {
        this._discardTransient();
        this.onNavBack();
        return;
      }
      this.getModel().resetChanges("editGroup");
      this._setMode("display", false);
    },

    onAddChild: function (oEvent) {
      var oTable = oEvent.getSource().getParent().getParent();
      var sNav = oTable.getBindingInfo("items").path;
      var oBinding = oTable.getBinding("items");
      var oDef = CHILDREN[sNav] || {};
      var oInitial = {};
      if (oDef.sequenceField) {
        var iMax = 0;
        oBinding.getAllCurrentContexts().forEach(function (c) { iMax = Math.max(iMax, Number(c.getProperty(oDef.sequenceField)) || 0); });
        oInitial[oDef.sequenceField] = iMax + 10;
      }
      oBinding.create(oInitial, true, true);
    },

    onDeleteChild: function (oEvent) {
      var oCtx = oEvent.getParameter("listItem").getBindingContext();
      var bCreate = this.getUiModel().getProperty("/objectMode") === "create";
      oCtx.delete(bCreate ? "createGroup" : "editGroup").catch(function (oError) {
        if (!oError.canceled) { MessageBox.error(oError.message); }
      });
    },

    onPressChild: function (oEvent) {
      ${childPage ? `if (this.getUiModel().getProperty("/editMode")) { return; }
      var oCtx = oEvent.getSource().getBindingContext();
      var oParent = this.getView().getBindingContext();
      this.getRouter().navTo("${childPage.pageId}", {
        key: this.keyOf(oParent.getProperty("${ent.keys[0]}")),
        key2: this.keyOf(oCtx.getProperty("${m.entities[childPage.entity].keys[0]}"))
      });` : 'return oEvent;'}
    },

    onDelete: function () {
      var oCtx = this.getView().getBindingContext();
      MessageBox.confirm(this.getText("${ent.name}.confirmDelete"), {
        onClose: function (sAction) {
          if (sAction !== MessageBox.Action.OK) { return; }
          oCtx.delete("$auto").then(function () {
            MessageToast.show(this.getText("deleted"));
            this.onNavBack();
          }.bind(this)).catch(function (oError) {
            if (!oError.canceled) { MessageBox.error(oError.message); }
          });
        }.bind(this)
      });
    },

    onShowMessages: function (oEvent) {
      if (!this._oMessagePopover) {
        this._oMessagePopover = new MessagePopover({
          items: { path: "message>/", template: new MessageItem({ type: "{message>type}", title: "{message>message}", subtitle: "{message>additionalText}" }) }
        });
        this.getView().addDependent(this._oMessagePopover);
      }
      this._oMessagePopover.toggle(oEvent.getSource());
    },
${actionHandlers}

    /** Runs a bound action; parameters are collected in a dialog, mandatory ones are enforced. */
    _runAction: function (oAction) {
      var that = this;
      var oCtx = this.getView().getBindingContext();
      var execute = function (mParams) {
        var oOperation = that.getModel().bindContext("${m.serviceName}." + oAction.name + "(...)", oCtx, { $$inheritExpandSelect: true });
        Object.keys(mParams).forEach(function (k) { oOperation.setParameter(k, mParams[k]); });
        that.byId("objectPage").setBusy(true);
        return oOperation.invoke().then(function () {
          that.byId("objectPage").setBusy(false);
          MessageToast.show(that.getText("actionDone", [that.getText("action." + oAction.name)]));
          that.getView().getElementBinding().refresh();
        }).catch(function (oError) {
          that.byId("objectPage").setBusy(false);
          if (!oError.canceled) {
            MessageBox.error(oError.message, { title: that.getText("actionFailed", [that.getText("action." + oAction.name)]) });
            that.getView().getElementBinding().refresh(); // show the record's current state (e.g. changed by someone else)
          }
        });
      };
      if (!oAction.parameters.length) {
        MessageBox.confirm(this.getText("confirmAction", [this.getText("action." + oAction.name)]), {
          onClose: function (sChoice) { if (sChoice === MessageBox.Action.OK) { execute({}); } }
        });
        return;
      }
      var aInputs = oAction.parameters.map(function (p) {
        return new TextArea({ id: that.createId("param_" + oAction.name + "_" + p.name), rows: 3, width: "100%", maxLength: p.length || 0, required: p.mandatory, growing: true });
      });
      var oForm = new SimpleForm({ editable: true, layout: "ResponsiveGridLayout", content: [] });
      oAction.parameters.forEach(function (p, i) {
        oForm.addContent(new Label({ text: that.getText("param." + oAction.name + "." + p.name), required: p.mandatory, labelFor: aInputs[i] }));
        oForm.addContent(aInputs[i]);
      });
      var oDialog = new Dialog({
        id: this.createId("dialog_" + oAction.name),
        title: this.getText("action." + oAction.name),
        type: "Message",
        content: [oForm],
        beginButton: new Button({
          id: this.createId("dialogConfirm_" + oAction.name),
          type: "Emphasized",
          text: this.getText("action." + oAction.name),
          press: function () {
            var mParams = {};
            var bOk = true;
            oAction.parameters.forEach(function (p, i) {
              var v = aInputs[i].getValue().trim();
              if (p.mandatory && !v) {
                aInputs[i].setValueState("Error");
                aInputs[i].setValueStateText(that.getText("fieldRequired"));
                bOk = false;
              } else {
                aInputs[i].setValueState("None");
              }
              if (v) { mParams[p.name] = v; }
            });
            if (!bOk) { return; }
            oDialog.close();
            execute(mParams);
          }
        }),
        endButton: new Button({ text: this.getText("cancel"), press: function () { oDialog.close(); } }),
        afterClose: function () { oDialog.destroy(); }
      });
      this.getView().addDependent(oDialog);
      oDialog.open();
    }
  });
});
`;
}

function childObjectView(m, page) {
  const ent = m.entities[page.entity];
  const parentPage = m.rootPages.find((p) => p.pageId === page.parentPage);
  const parent = parentPage ? m.entities[parentPage.entity] : null;
  const fields = (page.sections || []).flatMap((s) => s.fields || []);
  const titleField = fields[0];
  return `<mvc:View controllerName="${m.appId}.controller.${page.pageId}" ${NS} height="100%">
  <uxap:ObjectPageLayout id="childPage" showTitleInHeaderContent="false" upperCaseAnchorBar="false" busyIndicatorDelay="0">
    <uxap:headerTitle>
      <uxap:ObjectPageDynamicHeaderTitle>
        <uxap:breadcrumbs>
          <Breadcrumbs currentLocationText="{i18n>${ent.name}.title} {${titleField}}">
            ${parent ? `<Link text="{i18n>${parent.name}.titlePlural}" press=".onNavToList" />
            <Link text="{i18n>${parent.name}.title}" press=".onNavBack" />` : ''}
          </Breadcrumbs>
        </uxap:breadcrumbs>
        <uxap:expandedHeading><Title text="{i18n>${ent.name}.title} {${titleField}}" level="H2" /></uxap:expandedHeading>
        <uxap:snappedHeading><Title text="{i18n>${ent.name}.title} {${titleField}}" level="H2" /></uxap:snappedHeading>
      </uxap:ObjectPageDynamicHeaderTitle>
    </uxap:headerTitle>
    <uxap:sections>
      <uxap:ObjectPageSection title="{i18n>${ent.name}.title}" titleUppercase="false">
        <uxap:subSections>
          <uxap:ObjectPageSubSection showTitle="false">
            <form:SimpleForm editable="false" layout="ColumnLayout" columnsM="2" columnsL="2">
              <form:content>
${fields.map((n) => ent.fields.find((f) => f.name === n)).filter((f) => f && !f.hidden).map((f) => `                <Label text="{i18n>${ent.name}.${f.name}}" />\n                <Text text="{${f.name}}" />`).join('\n')}
              </form:content>
            </form:SimpleForm>
            <MessageStrip type="Information" showIcon="true" text="{i18n>${ent.name}.editHint}" class="sapUiSmallMarginTop" />
          </uxap:ObjectPageSubSection>
        </uxap:subSections>
      </uxap:ObjectPageSection>
    </uxap:sections>
  </uxap:ObjectPageLayout>
</mvc:View>
`;
}

function childObjectController(m, page) {
  const ent = m.entities[page.entity];
  const parentPage = m.rootPages.find((p) => p.pageId === page.parentPage);
  const parent = m.entities[parentPage.entity];
  const nav = (parentPage.sections || []).find((s) => s.table && s.table.entity === ent.name)?.table.navigation;
  return `/**
 * ${page.pageId} — read-only detail of one ${ent.label}; rows are edited on the ${parent.label} object page.
 */
sap.ui.define([
  "./BaseController",
  "sap/m/MessageBox"
], function (BaseController, MessageBox) {
  "use strict";

  return BaseController.extend("${m.appId}.controller.${page.pageId}", {
    onInit: function () {
      this.getRouter().getRoute("${page.pageId}").attachPatternMatched(this._onMatched, this);
    },

    _onMatched: function (oEvent) {
      var oArgs = oEvent.getParameter("arguments");
      this._parentKey = oArgs.key;
      this.getView().bindElement({
        path: "/${parent.name}(" + this.keyPredicate(oArgs.key) + ")/${nav}(" + this.keyPredicate(oArgs.key2) + ")",
        events: {
          dataReceived: function (oEv) {
            var oError = oEv.getParameter("error");
            if (oError && !oError.canceled) { MessageBox.error(this.getText("objectLoadFailed", [oError.message])); }
          }.bind(this)
        }
      });
    },

    onNavBack: function () {
      this.getRouter().navTo("${parent.name}ObjectPage", { key: this._parentKey }, true);
    },

    onNavToList: function () {
      this.getRouter().navTo("${parent.name}List", {}, true);
    }
  });
});
`;
}

function baseController(m, keyType) {
  return `/**
 * Shared controller helpers (generated by FioriX).
 */
sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/core/routing/History"
], function (Controller, History) {
  "use strict";

  return Controller.extend("${m.appId}.controller.BaseController", {
    getRouter: function () { return this.getOwnerComponent().getRouter(); },
    getModel: function (sName) { return this.getView().getModel(sName) || this.getOwnerComponent().getModel(sName); },
    getUiModel: function () { return this.getOwnerComponent().getModel("ui"); },
    getText: function (sKey, aArgs) { return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(sKey, aArgs); },

    /** Route-safe key value. */
    keyOf: function (vKey) { return encodeURIComponent(String(vKey)); },

    /** OData key predicate for the entity key type (${keyType}). */
    keyPredicate: function (sKey) {
      var v = decodeURIComponent(sKey);
      return ${keyType === 'Edm.String' ? `"'" + v.replace(/'/g, "''") + "'"` : 'v'};
    },

    onNavBack: function () {
      if (History.getInstance().getPreviousHash() !== undefined) {
        window.history.go(-1);
      } else {
        this.getRouter().navTo("${m.listPages[0] ? m.listPages[0].pageId : 'NotFound'}", {}, true);
      }
    }
  });
});
`;
}

function appController(m) {
  return `sap.ui.define([
  "./BaseController"
], function (BaseController) {
  "use strict";

  return BaseController.extend("${m.appId}.controller.App", {
    onPersonaChange: function (oEvent) {
      this.getOwnerComponent().setPersona(oEvent.getParameter("selectedItem").getKey());
    }
  });
});
`;
}

function componentJs(m) {
  return `/**
 * ${m.appTitle} — SAPUI5 component generated by FioriX.
 * Specification ${m.specRef.specId} v${m.specRef.version} · service ${m.serviceName}
 */
sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/model/json/JSONModel",
  "sap/ui/Device",
  "./model/appConfig"
], function (UIComponent, JSONModel, Device, appConfig) {
  "use strict";

  var PERSONA_KEY = "${m.appId}.persona";

  return UIComponent.extend("${m.appId}.Component", {
    metadata: {
      manifest: "json",
      interfaces: ["sap.ui.core.IAsyncContentCreation"]
    },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      this.setModel(new JSONModel(Device).setDefaultBindingMode("OneWay"), "device");
      var oUi = new JSONModel({
        busy: true, modeKnown: false, mode: "unknown", connection: { state: "UNKNOWN", services: [] },
        demoUsers: [], currentUser: null, roles: [], can: { action: {} },
        editMode: false, objectMode: "display", tableTitle: "", filterSummary: "", listError: "", statusError: ""
      });
      this.setModel(oUi, "ui");
      this._statusReady = this._loadStatus().then(function () {
        oUi.setProperty("/busy", false);
        this.getRouter().initialize();
      }.bind(this));
    },

    /** Reads /fiorix/status of the generated CAP server (mode, SAP connection, demo users). */
    _loadStatus: function () {
      var oUi = this.getModel("ui");
      var sUrl = this.getManifestObject().resolveUri("../../fiorix/status");
      return fetch(sUrl, { credentials: "same-origin", headers: { Accept: "application/json" } }).then(function (r) {
        if (!r.ok) { throw new Error("HTTP " + r.status); }
        return r.json();
      }).then(function (oStatus) {
        oUi.setProperty("/mode", oStatus.mode);
        oUi.setProperty("/modeKnown", true);
        oUi.setProperty("/connection", oStatus.connection || { state: "UNKNOWN", services: [] });
        oUi.setProperty("/generation", oStatus.generation || null);
        var bOpenAuth = Object.keys(appConfig.grants).every(function (k) { return !Object.keys(appConfig.grants[k] || {}).length; });
        var aUsers = (oStatus.demoUsers || []).map(function (u) {
          var aNames = u.roles.map(function (r) { return appConfig.roleNames[r] || r; });
          return { id: u.id, roles: u.roles, authorization: u.authorization, label: u.id + " — " + (aNames.length ? aNames.join(", ") : (bOpenAuth ? "full access" : "read only")) };
        });
        oUi.setProperty("/demoUsers", aUsers);
        if (aUsers.length) {
          var sStored = null;
          try { sStored = window.localStorage.getItem(PERSONA_KEY); } catch (e) { sStored = null; }
          var oDefault = aUsers.filter(function (u) { return u.id === sStored; })[0] || aUsers.filter(function (u) { return u.roles.length; })[0] || aUsers[0];
          this.setPersona(oDefault.id, true);
        } else {
          this._applyRoles(null);
        }
      }.bind(this)).catch(function (oError) {
        oUi.setProperty("/statusError", "Application status could not be read: " + oError.message);
        this._applyRoles(null);
      }.bind(this));
    },

    /** Mock/demo mode only: switch the mocked development user (sent as HTTP basic credentials). */
    setPersona: function (sUserId, bInitial) {
      var oUi = this.getModel("ui");
      var oUser = oUi.getProperty("/demoUsers").filter(function (u) { return u.id === sUserId; })[0];
      if (!oUser) { return; }
      var oModel = this.getModel();
      if (!bInitial) { oModel.resetChanges(); }
      oModel.changeHttpHeaders({ Authorization: oUser.authorization });
      oUi.setProperty("/currentUser", oUser.id);
      oUi.setProperty("/editMode", false);
      try { window.localStorage.setItem(PERSONA_KEY, oUser.id); } catch (e) { /* storage unavailable */ }
      this._applyRoles(oUser.roles);
      if (!bInitial) { oModel.refresh(); }
    },

    /**
     * UI visibility from the approved authorizations. aRoles === null means the
     * roles are not known to the UI (production login): controls are shown and
     * the backend decides (it enforces every grant regardless of the UI).
     */
    _applyRoles: function (aRoles) {
      var oCan = { action: {} };
      Object.keys(appConfig.grants).forEach(function (sEntity) {
        oCan[sEntity] = {};
        var aEntityRoles = Object.keys(appConfig.grants[sEntity] || {});
        ["CREATE", "UPDATE", "DELETE"].forEach(function (g) {
          oCan[sEntity][g] = aEntityRoles.length === 0
            ? true
            : aRoles === null
              ? aEntityRoles.some(function (r) { return appConfig.grants[sEntity][r].indexOf(g) >= 0; })
              : aRoles.some(function (r) { return (appConfig.grants[sEntity][r] || []).indexOf(g) >= 0; });
        });
      });
      appConfig.actions.forEach(function (a) {
        oCan.action[a.name] = aRoles === null || !a.roles.length || aRoles.some(function (r) { return a.roles.indexOf(r) >= 0; });
      });
      this.getModel("ui").setProperty("/roles", aRoles || []);
      this.getModel("ui").setProperty("/can", oCan);
    }
  });
});
`;
}

function appConfigJs(m) {
  const grants = {};
  for (const e of Object.values(m.entities)) grants[e.name] = e.grants;
  const cfg = {
    generatedBy: DESIGN_DRIVEN_UI_GENERATOR,
    specification: m.specRef,
    serviceName: m.serviceName,
    roleNames: Object.fromEntries(m.roles.map((r) => [r.roleId, r.name])),
    grants,
    actions: m.actions.map((a) => ({ name: a.name, entity: a.entity, roles: a.roles, fromStatuses: a.fromStatuses, toStatus: a.toStatus }))
  };
  return `/**
 * Authorization and lifecycle configuration generated from the APPROVED
 * specification ${m.specRef.specId} v${m.specRef.version}. Drives UI visibility only;
 * the CAP backend enforces the same rules (srv/lib/rules.json, srv/service.cds).
 */
sap.ui.define([], function () {
  "use strict";
  return Object.freeze(${JSON.stringify(cfg, null, 2).replace(/\n/g, '\n  ')});
});
`;
}

function formatterJs(m) {
  const states = {};
  const texts = {};
  for (const e of Object.values(m.entities)) {
    if (!e.status) continue;
    for (const v of e.status.values) states[v.code] = statusStateFor(v.code);
    texts[e.name] = Object.fromEntries(e.status.values.map((v) => [v.code, v.label || v.code]));
  }
  const fns = Object.keys(texts).map((ent) => `
    statusText${ent}: function (sCode) {
      return STATUS_TEXTS["${ent}"][sCode] || sCode || "";
    },`).join('');
  return `/**
 * Formatters (generated by FioriX). Status colours are presentation defaults
 * derived from the status code names; they carry no business meaning.
 */
sap.ui.define([], function () {
  "use strict";

  var STATUS_STATES = ${JSON.stringify(states)};
  var STATUS_TEXTS = ${JSON.stringify(texts)};

  return {${fns}
    statusState: function (sCode) {
      return STATUS_STATES[sCode] || "None";
    }
  };
});
`;
}

function i18n(m) {
  const lines = [
    `# ${m.appTitle} — generated by FioriX from specification ${m.specRef.specId} v${m.specRef.version}`,
    `appTitle=${i18nValue(m.appTitle)}`,
    `appDescription=${i18nValue(`${m.appTitle} (${m.tcode})`)}`,
    'modeMock=MOCK / DEMO DATA \\u2014 not connected to SAP',
    'modeConnected=CONNECTED MODE',
    'sapConnection=SAP connection',
    'demoUser=Demo user',
    'searchPlaceholder=Search',
    'searchSummary=Search: {0}',
    'noFilters=No filters active',
    'go=Go',
    'clear=Clear',
    'retry=Retry',
    'sort=Sort',
    'create=Create',
    'edit=Edit',
    'save=Save',
    'cancel=Cancel',
    'delete=Delete',
    'deleted=Deleted.',
    'saved=Changes saved.',
    'messages=Messages',
    'fieldRequired=Enter a value; this field is required.',
    'missingFields=Fill in the required fields: {0}',
    'saveFailed=The changes could not be saved.',
    'loadFailed=The data could not be loaded: {0}',
    'objectLoadFailed=The record could not be loaded: {0}',
    'confirmAction={0}: do you want to continue?',
    'actionDone={0}: done.',
    'actionFailed={0} failed',
    'notFoundTitle=Page not found',
    'notFoundText=The requested page does not exist.'
  ];
  for (const e of Object.values(m.entities)) {
    lines.push(
      `${e.name}.title=${i18nValue(e.label)}`,
      `${e.name}.titlePlural=${i18nValue(e.labelPlural)}`,
      `${e.name}.titleCount=${i18nValue(e.labelPlural)} ({0})`,
      `${e.name}.new=New ${i18nValue(e.label)}`,
      `${e.name}.created=${i18nValue(e.label)} created.`,
      `${e.name}.add=Add ${i18nValue(e.label)}`,
      `${e.name}.noData=No ${i18nValue(e.labelPlural.toLowerCase())} found.`,
      `${e.name}.confirmDelete=Delete this ${i18nValue(e.label.toLowerCase())}?`,
      `${e.name}.editHint=Edit ${i18nValue(e.labelPlural.toLowerCase())} on the parent record.`
    );
    for (const f of e.fields) lines.push(`${e.name}.${f.name}=${i18nValue(f.label)}`);
  }
  for (const a of m.actions) {
    lines.push(`action.${a.name}=${i18nValue(a.label)}`);
    for (const p of a.parameters) lines.push(`param.${a.name}.${p.name}=${i18nValue(p.label)}`);
  }
  return `${lines.join('\n')}\n`;
}

function manifestJson(m) {
  const routes = [];
  const targets = {};
  for (const p of m.listPages) {
    routes.push({ name: p.pageId, pattern: ':?query:', target: p.pageId });
    targets[p.pageId] = { id: p.pageId, name: p.pageId, viewLevel: 1 };
  }
  for (const p of m.rootPages) {
    const ent = m.entities[p.entity];
    if (Object.keys(ent.grants).length === 0 || Object.values(ent.grants).some((g) => g.includes('CREATE'))) routes.push({ name: `${ent.name}Create`, pattern: `${ent.name}/new`, target: p.pageId });
    routes.push({ name: p.pageId, pattern: `${ent.name}({key})`, target: p.pageId });
    targets[p.pageId] = { id: p.pageId, name: p.pageId, viewLevel: 2 };
  }
  for (const p of m.childPages) {
    const parentPage = m.rootPages.find((r) => r.pageId === p.parentPage);
    const nav = (parentPage.sections || []).find((s) => s.table && s.table.entity === p.entity)?.table.navigation;
    routes.push({ name: p.pageId, pattern: `${parentPage.entity}({key})/${nav}({key2})`, target: p.pageId });
    targets[p.pageId] = { id: p.pageId, name: p.pageId, viewLevel: 3 };
  }
  targets.NotFound = { id: 'NotFound', name: 'NotFound', transition: 'show' };
  return {
    _version: '1.60.0',
    'sap.app': {
      id: m.appId,
      type: 'application',
      i18n: { bundleUrl: 'i18n/i18n.properties', supportedLocales: [''], fallbackLocale: '' },
      applicationVersion: { version: '1.0.0' },
      title: '{{appTitle}}',
      description: '{{appDescription}}',
      dataSources: {
        mainService: { uri: m.dataSourceUri, type: 'OData', settings: { odataVersion: '4.0' } }
      },
      sourceTemplate: { id: 'fiorix.designDrivenUi5', version: '1.0.0' }
    },
    'sap.ui': { technology: 'UI5', deviceTypes: { desktop: true, tablet: true, phone: true } },
    'sap.ui5': {
      flexEnabled: false,
      handleValidation: true,
      dependencies: { minUI5Version: '1.136.0', libs: { 'sap.m': {}, 'sap.ui.core': {}, 'sap.f': {}, 'sap.uxap': {}, 'sap.ui.layout': {}, 'sap.tnt': {} } },
      contentDensities: { compact: true, cozy: true },
      resources: { css: [{ uri: 'css/style.css' }] },
      models: {
        i18n: { type: 'sap.ui.model.resource.ResourceModel', settings: { bundleName: `${m.appId}.i18n.i18n`, supportedLocales: [''], fallbackLocale: '' } },
        '': { dataSource: 'mainService', preload: false, settings: { operationMode: 'Server', autoExpandSelect: true, earlyRequests: false } }
      },
      rootView: { viewName: `${m.appId}.view.App`, type: 'XML', id: 'appRoot' },
      routing: {
        config: { routerClass: 'sap.m.routing.Router', type: 'View', viewType: 'XML', path: `${m.appId}.view`, controlId: 'app', controlAggregation: 'pages', transition: 'slide', bypassed: { target: 'NotFound' }, async: true },
        routes,
        targets
      }
    }
  };
}

function indexHtml(m) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${xml(m.appTitle)}</title>
  <script
    id="sap-ui-bootstrap"
    src="resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-compat-version="edge"
    data-sap-ui-async="true"
    data-sap-ui-resource-roots='{"${m.appId}": "./"}'
    data-sap-ui-on-init="module:sap/ui/core/ComponentSupport"
    data-sap-ui-frame-options="allow"
  ></script>
</head>
<body class="sapUiBody sapUiSizeCompact" id="content">
  <div data-sap-ui-component data-name="${m.appId}" data-id="container" data-height="100%" data-settings='{"id": "${m.appSlug}"}'></div>
</body>
</html>
`;
}

function notFoundView(m) {
  return `<mvc:View controllerName="${m.appId}.controller.NotFound" ${NS}>
  <MessagePage id="notFound" title="{i18n>notFoundTitle}" text="{i18n>notFoundText}" icon="sap-icon://document" showNavButton="true" navButtonPress=".onNavBack" />
</mvc:View>
`;
}

function notFoundController(m) {
  return `sap.ui.define(["./BaseController"], function (BaseController) {
  "use strict";
  return BaseController.extend("${m.appId}.controller.NotFound", {});
});
`;
}

function ui5Yaml(m) {
  return `# UI5 Tooling configuration (generated by FioriX).
# npm run build  →  self-contained build in dist/ (served by the CAP server at /app/${m.appSlug}/)
specVersion: "4.0"
metadata:
  name: ${m.appId}
type: application
framework:
  name: OpenUI5
  version: "${OPENUI5_VERSION}"
  libraries:
    - name: sap.m
    - name: sap.ui.core
    - name: sap.f
    - name: sap.uxap
    - name: sap.ui.layout
    - name: sap.ui.unified
    - name: sap.tnt
    - name: themelib_sap_horizon
`;
}

function appPackageJson(m) {
  return {
    name: `${m.appSlug}-ui`,
    version: '1.0.0',
    private: true,
    description: `SAPUI5 application for ${m.appTitle} (generated by FioriX)`,
    scripts: {
      build: 'ui5 build self-contained --all --clean-dest --dest dist',
      'test:ui': 'node --test test/ui.test.mjs'
    },
    devDependencies: { '@ui5/cli': UI5_CLI_VERSION, 'playwright-core': PLAYWRIGHT_CORE_VERSION },
    fiorix: { generator: DESIGN_DRIVEN_UI_GENERATOR, specification: m.specRef, design: m.designRef, ui5: { framework: 'OpenUI5', version: OPENUI5_VERSION } }
  };
}

function uiReadme(m) {
  return `# ${m.appTitle} — SAPUI5 application

Generated by FioriX from approved specification \`${m.specRef.specId}\` v${m.specRef.version}.
Freestyle SAPUI5 (OpenUI5 ${OPENUI5_VERSION}, theme sap_horizon) on the generated CAP OData V4 service \`${m.servicePath}\`.

| Page | Purpose |
|---|---|
${m.listPages.map((p) => `| ${p.pageId} | List report: search, filters (${(p.filterFields || []).join(', ')}), sorting, paging, create |`).join('\n')}
${m.rootPages.map((p) => `| ${p.pageId} | Object page: display, edit/save/cancel, child tables, lifecycle actions (${m.actions.filter((a) => a.entity === p.entity).map((a) => a.name).join(', ') || 'none'}) |`).join('\n')}
${m.childPages.map((p) => `| ${p.pageId} | Child detail (read-only) |`).join('\n')}

## Build and run (from the project root)

\`\`\`bash
npm ci
npm run build      # UI5 self-contained build → app/${m.appSlug}/dist
npm start          # http://localhost:4004/ opens this application
npm run test:ui    # browser test (needs Google Chrome/Chromium; set CHROME_PATH if not found)
\`\`\`

The OData data source is relative (\`${m.dataSourceUri}\`), so the app works at \`/app/${m.appSlug}/\` on the CAP server
and behind a reverse proxy. In mock mode a "Demo user" selector switches between the mocked development users;
in production the approuter/XSUAA session is used and the selector is hidden.
`;
}

/** Generated browser test: drives the real UI against a running or freshly started server. */
function uiTest(m) {
  const page = m.rootPages[0];
  const ent = m.entities[page.entity];
  const list = m.listPages.find((p) => p.entity === ent.name);
  return `/**
 * Browser test for the generated SAPUI5 application (generated by FioriX).
 * Starts the CAP server on a temporary database (or uses FIORIX_UI_BASE_URL),
 * opens the real UI in headless Chrome and checks: seeded list, navigation to
 * the object page, create with a child row through the UI, backend validation
 * message on an invalid save, and a lifecycle action.
 *
 *   npm run build && npm run test:ui
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures.json'), 'utf8'));
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const BUILT = fs.existsSync(path.join(ROOT, 'app/${m.appSlug}/dist/index.html'));
const skip = !CHROME ? 'no Chrome/Chromium found (set CHROME_PATH)' : !BUILT ? 'UI not built (run npm run build)' : false;

let server = null;
let base = process.env.FIORIX_UI_BASE_URL || null;
let browser = null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-ui-test-'));

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

before(async () => {
  if (skip) return;
  if (!base) {
    const port = await freePort();
    server = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), FIORIX_APP_MODE: 'mock', CDS_CONFIG: JSON.stringify({ requires: { db: { kind: 'sqlite', credentials: { url: path.join(tmp, 'ui.sqlite') } } } }) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    base = \`http://127.0.0.1:\${port}\`;
    for (let i = 0; i < 150; i += 1) {
      try { if ((await fetch(\`\${base}/health\`)).ok) break; } catch { /* starting */ }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const { chromium } = await import('playwright-core');
  browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
});

after(async () => {
  if (browser) await browser.close();
  if (server) server.kill('SIGTERM');
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function openApp(user) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (user) await context.addInitScript((u) => { window.localStorage.setItem('${m.appId}.persona', u); }, user);
  const page = await context.newPage();
  await page.goto(\`\${base}/app/${m.appSlug}/index.html\`);
  await page.waitForSelector('[id$="--${list ? list.pageId : ''}--table"] tbody tr', { timeout: 60000 });
  return page;
}

test('list report shows the seeded records from the CAP backend', { skip }, async () => {
  const page = await openApp(fx.users.writer.user);
  await page.waitForFunction((n) => document.querySelectorAll('[id$="--table-listUl"] tbody tr.sapMLIB').length >= n, Math.min(fx.seededCounts['${ent.name}'], 20));
  const rows = await page.locator('[id$="--table-listUl"] tbody tr.sapMLIB').count();
  assert.ok(rows >= Math.min(fx.seededCounts['${ent.name}'], 20), \`expected seeded rows, got \${rows}\`);
  await page.context().close();
});

test('opens the object page and creates a record with a child row through the UI', { skip }, async () => {
  const page = await openApp(fx.users.writer.user);
  await page.locator('[id$="--table-listUl"] tbody tr.sapMLIB').first().click();
  await page.waitForSelector('[id$="--objectTitle"]', { timeout: 30000 });
  await page.goBack();
  await page.click('[id$="--createButton"]');
  await page.waitForSelector('[id$="--saveButton"]:visible');
  const payload = fx.validPayload;
  for (const [k, v] of Object.entries(payload)) {
    if (Array.isArray(v) || v === null || typeof v === 'object') continue;
    const sel = \`[id$="--field\${k}"]\`;
    if (!(await page.locator(sel).count())) continue;
    const cls = await page.locator(sel).getAttribute('class');
    if (cls && cls.includes('sapMSlt')) {
      await page.click(sel);
      await page.locator(\`.sapMSelectList li:has-text("\${v}")\`).first().click();
    } else {
      const input = page.locator(\`[id$="--field\${k}-inner"]\`);
      await input.fill(String(typeof v === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(v) ? new Date(v + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : v));
      await input.press('Tab');
    }
  }
  await page.click('[id$="--saveButton"]');
  await page.waitForSelector('[id$="--editButton"]:visible, [id$="--objectTitle"]', { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('[id$="--saveButton"]') || document.querySelector('[id$="--saveButton"]').offsetParent === null, null, { timeout: 30000 });
  const auth = 'Basic ' + Buffer.from(\`\${fx.users.writer.user}:\${fx.users.writer.password}\`).toString('base64');
  const found = await (await fetch(\`\${base}\${fx.servicePath}/${ent.name}?$filter=\${encodeURIComponent(Object.keys(payload)[0])} eq '\${encodeURIComponent(payload[Object.keys(payload)[0]])}'\`, { headers: { Authorization: auth } })).json();
  assert.equal(found.value.length, 1, 'record created through the UI is stored by CAP');
  await page.context().close();
});
`;
}

/**
 * Generates the application files. Returns [{ filePath, content, artifactType, language }].
 */
export function generateDesignDrivenUi5App(contract) {
  const m = buildUiModel(contract);
  const base = `app/${m.appSlug}`;
  const web = `${base}/webapp`;
  const rootEntity = m.rootPages[0] ? m.entities[m.rootPages[0].entity] : Object.values(m.entities)[0];
  const files = [
    [`${base}/package.json`, `${JSON.stringify(appPackageJson(m), null, 2)}\n`, 'FIORI_PACKAGE_JSON', 'JSON'],
    [`${base}/ui5.yaml`, ui5Yaml(m), 'FIORI_UI5_YAML', 'YAML'],
    [`${base}/README.md`, uiReadme(m), 'FIORI_DOCUMENTATION', 'MARKDOWN'],
    [`${base}/test/ui.test.mjs`, uiTest(m), 'FIORI_UI_TEST', 'JAVASCRIPT'],
    [`${web}/index.html`, indexHtml(m), 'FIORI_INDEX_HTML', 'HTML'],
    [`${web}/manifest.json`, `${JSON.stringify(manifestJson(m), null, 2)}\n`, 'FIORI_MANIFEST', 'JSON'],
    [`${web}/Component.js`, componentJs(m), 'FIORI_COMPONENT', 'JAVASCRIPT'],
    [`${web}/i18n/i18n.properties`, i18n(m), 'FIORI_I18N', 'PROPERTIES'],
    [`${web}/css/style.css`, STYLE_CSS, 'FIORI_STYLE', 'CSS'],
    [`${web}/model/appConfig.js`, appConfigJs(m), 'FIORI_MODEL', 'JAVASCRIPT'],
    [`${web}/model/formatter.js`, formatterJs(m), 'FIORI_MODEL', 'JAVASCRIPT'],
    [`${web}/controller/BaseController.js`, baseController(m, rootEntity.keyType), 'FIORI_CONTROLLER', 'JAVASCRIPT'],
    [`${web}/controller/App.controller.js`, appController(m), 'FIORI_CONTROLLER', 'JAVASCRIPT'],
    [`${web}/view/App.view.xml`, appView(m), 'FIORI_XML_VIEW', 'XML'],
    [`${web}/controller/NotFound.controller.js`, notFoundController(m), 'FIORI_CONTROLLER', 'JAVASCRIPT'],
    [`${web}/view/NotFound.view.xml`, notFoundView(m), 'FIORI_XML_VIEW', 'XML']
  ];
  for (const p of m.listPages) {
    files.push([`${web}/view/${p.pageId}.view.xml`, listView(m, p), 'FIORI_XML_VIEW', 'XML']);
    files.push([`${web}/controller/${p.pageId}.controller.js`, listController(m, p), 'FIORI_CONTROLLER', 'JAVASCRIPT']);
  }
  for (const p of m.rootPages) {
    files.push([`${web}/view/${p.pageId}.view.xml`, objectView(m, p), 'FIORI_XML_VIEW', 'XML']);
    files.push([`${web}/controller/${p.pageId}.controller.js`, objectController(m, p), 'FIORI_CONTROLLER', 'JAVASCRIPT']);
  }
  for (const p of m.childPages) {
    if (!m.rootPages.find((r) => r.pageId === p.parentPage)) continue;
    files.push([`${web}/view/${p.pageId}.view.xml`, childObjectView(m, p), 'FIORI_XML_VIEW', 'XML']);
    files.push([`${web}/controller/${p.pageId}.controller.js`, childObjectController(m, p), 'FIORI_CONTROLLER', 'JAVASCRIPT']);
  }
  const report = {
    generator: DESIGN_DRIVEN_UI_GENERATOR,
    technology: 'SAPUI5_FREESTYLE',
    framework: { name: 'OpenUI5', version: OPENUI5_VERSION, theme: 'sap_horizon' },
    appId: m.appId,
    appSlug: m.appSlug,
    pages: [...m.listPages, ...m.rootPages, ...m.childPages].map((p) => ({ pageId: p.pageId, type: p.type, entity: p.entity })),
    actions: m.actions.map((a) => ({ name: a.name, entity: a.entity, roles: a.roles, onPage: a.designed })),
    valueLists: Object.values(m.entities).flatMap((e) => e.fields.filter((f) => f.values).map((f) => ({ entity: e.name, field: f.name, source: f.valuesSource }))),
    notGenerated: [
      ...m.actions.filter((a) => !a.designed).map((a) => `Action ${a.entity}.${a.name}: not placed on a designed page (see design deferrals).`),
      ...Object.values(m.entities).filter((e) => !Object.values(e.grants).some((g) => g.includes('DELETE'))).map((e) => `Delete ${e.name}: no role has a DELETE grant in the specification.`)
    ],
    presentationDefaults: ['Status colours are derived from status code names (presentation only).', 'Amount/currency pairing in the object page header is derived from field names (presentation only).']
  };
  return { files, report, model: m, kebab };
}

export function toArtifacts(files, { projectId, upstreamHashes, sourceRequirementIds = [], sourceEntityIds = [] }) {
  return files.map(([filePath, content, artifactType, language]) => {
    const checksum = computeSha256(content);
    return {
      artifactId: `UI5-SD-${projectId}-${filePath.replace(/[^A-Za-z0-9]/g, '_')}`,
      projectId,
      artifactType,
      objectName: filePath,
      filePath,
      language,
      content,
      templateContent: content,
      checksum,
      originalChecksum: checksum,
      manualEditStatus: 'ORIGINAL',
      validationStatus: 'PENDING_VALIDATION',
      version: 1,
      dependencies: ['srv/service.cds'],
      sourceRequirementIds,
      sourceEntityIds,
      upstreamHashes,
      generatedAt: new Date().toISOString()
    };
  });
}
