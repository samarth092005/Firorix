/**
 * Fiorify — GEN-06: Freestyle SAPUI5 Generator (Optional Alternative to Fiori Elements)
 *
 * Generates XML View, Controller, and Manifest for complex T-code replacements
 * requiring custom split-screen, tree tables, or bespoke UI5 logic.
 */

import { createFioriArtifact, FIORI_ARTIFACT_TYPES, TARGET_UI5_VERSION_S4HANA2023 } from './fioriArtifactContract.js';
import { formatCdsViewName } from '../abap/cdsViewEntityGenerator.js';

export function generateFreestyleUi5Artifacts(project, architecture, uiConfig = {}) {
  const rootEntity = project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
  if (!rootEntity) return [];

  const cleanName = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const prefix = cleanName.toLowerCase();
  const appId = uiConfig.appId || `com.fiorify.freestyle.${prefix}`;
  const serviceName = formatCdsViewName('ZUI_', cleanName).toUpperCase();
  const fields = rootEntity.fields || [];

  const uiPrefs = {
    ...(project.requirementsSpec?.uiPreferences || {}),
    ...(uiConfig || {})
  };
  const floorplan = String(uiPrefs.floorplan || '').toUpperCase();
  const isWorklist = floorplan === 'WORKLIST';
  const isAnalytical = floorplan === 'ANALYTICAL_LIST_PAGE';
  const isOverviewPage = floorplan === 'OVERVIEW_PAGE';
  const isWizard = floorplan === 'FREESTYLE_WIZARD';
  const renamedLabels = uiPrefs.renamedLabels || {};
  const resolveLabel = (f) => renamedLabels[f.name] || f.label || f.name;
  const escapeXml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const visibleCols = Array.isArray(uiPrefs.visibleColumns) && uiPrefs.visibleColumns.length > 0
    ? fields.filter((f) => uiPrefs.visibleColumns.includes(f.name))
    : fields.slice(0, 9);
  const displayFields = visibleCols.length > 0 ? visibleCols : fields.slice(0, 9);

  const tableModeAttr = uiPrefs.bulkActions || isWorklist ? ' mode="MultiSelect"' : '';
  const customActionsList = Array.isArray(uiPrefs.customActions) ? uiPrefs.customActions : [];
  const customActionButtonsXml = customActionsList
    .map((act, idx) => {
      const label = typeof act === 'string' ? act : (act?.label || act?.title || `Action ${idx + 1}`);
      return `                <Button text="${escapeXml(label)}" type="Emphasized" press=".onCustomAction_${idx}" />`;
    })
    .join('\n');
  const customActionHandlersJs = customActionsList
    .map((act, idx) => {
      const label = typeof act === 'string' ? act : (act?.label || act?.title || `Action ${idx + 1}`);
      return `    onCustomAction_${idx}: function () {\n      MessageToast.show("Action triggered: ${label.replace(/"/g, '\\"')}");\n    },`;
    })
    .join('\n\n');

  const columnsXml = displayFields.map((f) =>
    `          <Column><Text text="${escapeXml(resolveLabel(f))}" /></Column>`
  ).join('\n');
  const cellsXml = displayFields.map((f) => {
    const isStatus = f.semanticRole === 'STATUS' || String(f.name || '').toLowerCase().includes('status');
    if (isStatus) {
      return `            <ObjectStatus text="{${f.name}}" state="{= \${${f.name}} === 'APPROVED' || \${${f.name}} === 'COMPLETED' ? 'Success' : (\${${f.name}} === 'REJECTED' ? 'Error' : (\${${f.name}} === 'DRAFT' ? 'None' : 'Warning')) }" />`;
    }
    return `            <Text text="{${f.name}}" />`;
  }).join('\n');

  const formInputsXml = displayFields.map((f) => {
    const label = escapeXml(resolveLabel(f));
    const lower = String(f.name || '').toLowerCase();
    const reqAttr = f.isMandatory ? ' required="true"' : '';
    if (f.semanticRole === 'STATUS' || lower.includes('status')) {
      return `              <Label text="${label}"${reqAttr} />\n              <Select selectedKey="{draft>/${f.name}}">\n                <core:Item key="DRAFT" text="Draft" xmlns:core="sap.ui.core" />\n                <core:Item key="PENDING_REVIEW" text="Pending Review" xmlns:core="sap.ui.core" />\n                <core:Item key="APPROVED" text="Approved" xmlns:core="sap.ui.core" />\n              </Select>`;
    }
    if (String(f.type || '').toLowerCase() === 'abap.cuky' || lower.includes('currency')) {
      return `              <Label text="${label}"${reqAttr} />\n              <Select selectedKey="{draft>/${f.name}}">\n                <core:Item key="USD" text="USD" xmlns:core="sap.ui.core" />\n                <core:Item key="EUR" text="EUR" xmlns:core="sap.ui.core" />\n                <core:Item key="GBP" text="GBP" xmlns:core="sap.ui.core" />\n                <core:Item key="CHF" text="CHF" xmlns:core="sap.ui.core" />\n              </Select>`;
    }
    return `              <Label text="${label}"${reqAttr} />\n              <Input value="{draft>/${f.name}}" placeholder="Enter ${label}" />`;
  }).join('\n');

  let mainViewXml;
  if (isWorklist) {
    mainViewXml = `<mvc:View
  controllerName="${appId}.controller.Main"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  displayBlock="true"
  height="100%">
  <Page id="mainPage" title="${escapeXml(uiConfig.pageTitle || project.projectName || rootEntity.name)} — Action Worklist">
    <content>
      <HBox wrap="Wrap" class="sapUiSmallMarginBegin sapUiSmallMarginTop">
        <GenericTile header="Total Records" subheader="Live OData V4" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onRefresh">
          <TileContent><NumericContent value="5" valueColor="Neutral" /></TileContent>
        </GenericTile>
        <GenericTile header="Active / Completed" subheader="Approved Items" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onRefresh">
          <TileContent><NumericContent value="1" indicator="Up" valueColor="Good" /></TileContent>
        </GenericTile>
        <GenericTile header="Pending / Processing" subheader="Requires Review" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onRefresh">
          <TileContent><NumericContent value="4" valueColor="Critical" /></TileContent>
        </GenericTile>
        <GenericTile header="Floorplan Pattern" subheader="Clean Core RAP" class="sapUiTinyMarginBottom">
          <TileContent><NumericContent value="Worklist" valueColor="Neutral" /></TileContent>
        </GenericTile>
      </HBox>
      <IconTabBar id="worklistTabs" select=".onFilterWorklist" class="sapUiResponsiveContentPadding">
        <items>
          <IconTabFilter key="all" text="All Items (5)" icon="sap-icon://list" />
          <IconTabFilter key="pending" text="Pending Action" icon="sap-icon://pending" iconColor="Critical" />
          <IconTabFilter key="approved" text="Approved" icon="sap-icon://accept" iconColor="Positive" />
          <IconTabFilter key="draft" text="Drafts" icon="sap-icon://document" />
        </items>
        <content>
          <Table id="itemsTable" mode="MultiSelect" items="{/${rootEntity.name}}" growing="true" growingThreshold="25">
            <headerToolbar>
              <OverflowToolbar>
                <Title text="${escapeXml(project.projectName || rootEntity.businessName || rootEntity.name)} Items" level="H2" />
                <ToolbarSpacer />
                <SearchField width="16rem" search=".onSearch" />
${customActionButtonsXml ? `${customActionButtonsXml}\n` : ''}                <Button text="Bulk Approve" type="Emphasized" icon="sap-icon://accept" press=".onRefresh" />
                <Button text="Create" type="Emphasized" icon="sap-icon://add" press=".onCreateOpen" />
                <Button text="Export CSV" icon="sap-icon://excel-attachment" press=".onExportCsv" />
                <Button text="Refresh" icon="sap-icon://refresh" press=".onRefresh" />
              </OverflowToolbar>
            </headerToolbar>
            <columns>
${columnsXml}
              <Column hAlign="End"><Text text="Decision" /></Column>
            </columns>
            <items>
              <ColumnListItem type="Navigation" press=".onItemPress">
                <cells>
${cellsXml}
                  <HBox justifyContent="End">
                    <Button text="Approve" type="Accept" press=".onApproveRow" class="sapUiTinyMarginEnd" />
                    <Button text="Reject" type="Reject" press=".onRejectRow" />
                  </HBox>
                </cells>
              </ColumnListItem>
            </items>
          </Table>
        </content>
      </IconTabBar>
    </content>
  </Page>
</mvc:View>
`;
  } else if (isAnalytical) {
    mainViewXml = `<mvc:View
  controllerName="${appId}.controller.Main"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  displayBlock="true"
  height="100%">
  <Page id="mainPage" title="${uiConfig.pageTitle || project.projectName || rootEntity.name} — KPI &amp; Analytics">
    <content>
      <VBox class="sapUiSmallMargin">
        <HBox wrap="Wrap" class="sapUiSmallMarginBottom">
          <GenericTile header="Total ${rootEntity.businessName || rootEntity.name}s" subheader="Period Volume" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onRefresh">
            <TileContent><NumericContent value="4" indicator="Up" valueColor="Good" /></TileContent>
          </GenericTile>
          <GenericTile header="Open / Pending" subheader="Action Required" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onRefresh">
            <TileContent><NumericContent value="2" valueColor="Critical" /></TileContent>
          </GenericTile>
          <GenericTile header="SLA Compliance" subheader="Clean Core Target" class="sapUiTinyMarginBottom">
            <TileContent><NumericContent value="96%" valueColor="Good" /></TileContent>
          </GenericTile>
        </HBox>
        <Panel headerText="Status Distribution Breakdown" expandable="true" expanded="true" class="sapUiSmallMarginBottom">
          <VBox class="sapUiSmallMargin">
            <Label text="Completed / Released (68%)" />
            <ProgressIndicator percentValue="68" displayValue="68% Released" state="Success" class="sapUiTinyMarginBottom" />
            <Label text="Pending Approval (24%)" />
            <ProgressIndicator percentValue="24" displayValue="24% Pending" state="Warning" class="sapUiTinyMarginBottom" />
            <Label text="Blocked / Exception (8%)" />
            <ProgressIndicator percentValue="8" displayValue="8% Blocked" state="Error" />
          </VBox>
        </Panel>
        <Table id="itemsTable"${tableModeAttr} items="{/${rootEntity.name}}" growing="true" growingThreshold="25">
          <headerToolbar>
            <OverflowToolbar>
              <Title text="Analytical Drill-Down" level="H2" />
              <ToolbarSpacer />
              <SearchField width="16rem" search=".onSearch" />
${customActionButtonsXml ? `${customActionButtonsXml}\n` : ''}              <Button text="Create" type="Emphasized" icon="sap-icon://add" press=".onCreateOpen" />
            <Button text="Export CSV" icon="sap-icon://excel-attachment" press=".onExportCsv" />
            <Button text="Refresh" icon="sap-icon://refresh" press=".onRefresh" />
            </OverflowToolbar>
          </headerToolbar>
          <columns>
${columnsXml}
          </columns>
          <items>
            <ColumnListItem type="Navigation" press=".onItemPress">
              <cells>
${cellsXml}
              </cells>
            </ColumnListItem>
          </items>
        </Table>
      </VBox>
    </content>
  </Page>
</mvc:View>
`;
  } else if (isOverviewPage) {
    mainViewXml = `<mvc:View
  controllerName="${appId}.controller.Main"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  displayBlock="true"
  height="100%">
  <Page id="mainPage" title="${uiConfig.pageTitle || project.projectName || rootEntity.name} — Overview Cockpit">
    <content>
      <HBox wrap="Wrap" class="sapUiSmallMargin">
        <GenericTile header="Total ${rootEntity.businessName || rootEntity.name}s" subheader="Active Records" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onRefresh">
          <TileContent><NumericContent value="4" indicator="Up" valueColor="Good" /></TileContent>
        </GenericTile>
        <GenericTile header="Pending Action" subheader="Requires Review" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onRefresh">
          <TileContent><NumericContent value="2" valueColor="Critical" /></TileContent>
        </GenericTile>
        <GenericTile header="Clean Core Compliance" subheader="OData V4 Ready" class="sapUiTinyMarginBottom">
          <TileContent><NumericContent value="100%" valueColor="Good" /></TileContent>
        </GenericTile>
      </HBox>
      <Table id="itemsTable"${tableModeAttr} items="{/${rootEntity.name}}" growing="true" growingThreshold="25" class="sapUiSmallMarginTop">
        <headerToolbar>
          <OverflowToolbar>
            <Title text="${rootEntity.businessName || rootEntity.name} Quick Queue" level="H2" />
            <ToolbarSpacer />
            <SearchField width="18rem" search=".onSearch" />
${customActionButtonsXml ? `${customActionButtonsXml}\n` : ''}            <Button text="Create" type="Emphasized" icon="sap-icon://add" press=".onCreateOpen" />
            <Button text="Export CSV" icon="sap-icon://excel-attachment" press=".onExportCsv" />
            <Button text="Refresh" icon="sap-icon://refresh" press=".onRefresh" />
          </OverflowToolbar>
        </headerToolbar>
        <columns>
${columnsXml}
        </columns>
        <items>
          <ColumnListItem type="Navigation" press=".onItemPress">
            <cells>
${cellsXml}
            </cells>
          </ColumnListItem>
        </items>
      </Table>
    </content>
  </Page>
</mvc:View>
`;
  } else if (isWizard) {
    mainViewXml = `<mvc:View
  controllerName="${appId}.controller.Main"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  xmlns:f="sap.ui.layout.form"
  displayBlock="true"
  height="100%">
  <Page id="mainPage" title="${uiConfig.pageTitle || project.projectName || rootEntity.name} — Guided Entry">
    <content>
      <Wizard id="guidedWizard" complete=".onRefresh">
        <WizardStep id="stepGeneral" title="Step 1: ${rootEntity.businessName || rootEntity.name} Details" validated="true">
          <f:SimpleForm editable="true" layout="ResponsiveGridLayout">
            <f:content>
${formInputsXml}
            </f:content>
          </f:SimpleForm>
        </WizardStep>
        <WizardStep id="stepReview" title="Step 2: Review Records" validated="true">
          <Table id="itemsTable"${tableModeAttr} items="{/${rootEntity.name}}" growing="true" growingThreshold="25">
            <headerToolbar>
              <OverflowToolbar>
                <Title text="Existing ${rootEntity.businessName || rootEntity.name} Records" level="H2" />
                <ToolbarSpacer />
                <SearchField width="16rem" search=".onSearch" />
${customActionButtonsXml ? `${customActionButtonsXml}\n` : ''}              </OverflowToolbar>
            </headerToolbar>
            <columns>
${columnsXml}
            </columns>
            <items>
              <ColumnListItem type="Navigation" press=".onItemPress">
                <cells>
${cellsXml}
                </cells>
              </ColumnListItem>
            </items>
          </Table>
        </WizardStep>
        <WizardStep id="stepConfirm" title="Step 3: Submit &amp; Confirm" validated="true">
          <VBox class="sapUiSmallMargin">
            <MessageStrip text="Review your entries above and click Complete to submit." type="Information" showIcon="true" />
          </VBox>
        </WizardStep>
      </Wizard>
    </content>
  </Page>
</mvc:View>
`;
  } else {
    mainViewXml = `<mvc:View
  controllerName="${appId}.controller.Main"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  displayBlock="true"
  height="100%">
  <Page id="mainPage" title="${uiConfig.pageTitle || project.projectName || rootEntity.name}">
    <content>
      <Table id="itemsTable"${tableModeAttr} items="{/${rootEntity.name}}" growing="true" growingThreshold="25">
        <headerToolbar>
          <OverflowToolbar>
            <Title text="${rootEntity.businessName || rootEntity.name}" level="H2" />
            <ToolbarSpacer />
            <SearchField width="18rem" search=".onSearch" />
${customActionButtonsXml ? `${customActionButtonsXml}\n` : ''}            <Button text="Create" type="Emphasized" icon="sap-icon://add" press=".onCreateOpen" />
            <Button text="Export CSV" icon="sap-icon://excel-attachment" press=".onExportCsv" />
            <Button text="Refresh" icon="sap-icon://refresh" press=".onRefresh" />
          </OverflowToolbar>
        </headerToolbar>
        <columns>
${columnsXml}
        </columns>
        <items>
          <ColumnListItem type="Navigation" press=".onItemPress">
            <cells>
${cellsXml}
            </cells>
          </ColumnListItem>
        </items>
      </Table>
    </content>
  </Page>
</mvc:View>
`;
  }

  const mainControllerJs = `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "sap/m/MessageToast",
  "sap/m/Dialog",
  "sap/m/Button",
  "sap/m/Label",
  "sap/m/Input",
  "sap/m/Text",
  "sap/m/VBox",
  "sap/m/Select",
  "sap/ui/core/Item"
], function (Controller, JSONModel, Filter, FilterOperator, MessageToast, Dialog, Button, Label, Input, Text, VBox, Select, CoreItem) {
  "use strict";

  var FIELD_META = ${JSON.stringify(displayFields.map((f) => ({ name: f.name, label: resolveLabel(f), isMandatory: Boolean(f.isMandatory), type: f.type || '', semanticRole: f.semanticRole || '' })))};

  return Controller.extend("${appId}.controller.Main", {
    onInit: function () {
      var oDraft = {};
      FIELD_META.forEach(function (f) {
        if (f.semanticRole === "STATUS" || f.name.toLowerCase().indexOf("status") >= 0) oDraft[f.name] = "DRAFT";
        else if (String(f.type || "").toLowerCase() === "abap.cuky" || f.name.toLowerCase().indexOf("currency") >= 0) oDraft[f.name] = "USD";
        else oDraft[f.name] = "";
      });
      this.getView().setModel(new JSONModel(oDraft), "draft");
    },

    onSearch: function (oEvent) {
      var sQuery = oEvent.getParameter("query") || "";
      var oTable = this.byId("itemsTable");
      var oBinding = oTable && oTable.getBinding("items");
      if (!oBinding) return;
      var sKeyField = "${fields[0]?.name || 'ID'}";
      oBinding.filter(sQuery ? [new Filter(sKeyField, FilterOperator.Contains, sQuery)] : []);
    },

    onRefresh: function () {
      var oModel = this.getView().getModel();
      if (oModel && oModel.refresh) oModel.refresh();
      MessageToast.show("Data refreshed");
    },

    onFilterWorklist: function (oEvent) {
      var sKey = oEvent.getParameter("key") || "all";
      var oTable = this.byId("itemsTable");
      var oBinding = oTable && oTable.getBinding("items");
      if (!oBinding) return;
      var oStatusField = FIELD_META.find(function (f) { return f.semanticRole === "STATUS" || f.name.toLowerCase().indexOf("status") >= 0; });
      if (!oStatusField) return;
      if (sKey === "pending") {
        oBinding.filter([new Filter({ filters: [new Filter(oStatusField.name, FilterOperator.EQ, "PENDING_REVIEW"), new Filter(oStatusField.name, FilterOperator.EQ, "IN_PROCESS")], and: false })]);
      } else if (sKey === "approved") {
        oBinding.filter([new Filter(oStatusField.name, FilterOperator.EQ, "APPROVED")]);
      } else if (sKey === "draft") {
        oBinding.filter([new Filter(oStatusField.name, FilterOperator.EQ, "DRAFT")]);
      } else {
        oBinding.filter([]);
      }
    },

${customActionHandlersJs ? `${customActionHandlersJs}\n\n` : ''}    onApproveRow: function (oEvent) {
      var oCtx = oEvent.getSource().getBindingContext();
      var oStatusField = FIELD_META.find(function (f) { return f.semanticRole === "STATUS" || f.name.toLowerCase().indexOf("status") >= 0; });
      if (oCtx && oStatusField) {
        oCtx.setProperty(oStatusField.name, "APPROVED");
      }
      MessageToast.show("Record approved");
    },

    onRejectRow: function (oEvent) {
      var oCtx = oEvent.getSource().getBindingContext();
      var oStatusField = FIELD_META.find(function (f) { return f.semanticRole === "STATUS" || f.name.toLowerCase().indexOf("status") >= 0; });
      if (oCtx && oStatusField) {
        oCtx.setProperty(oStatusField.name, "REJECTED");
      }
      MessageToast.show("Record rejected");
    },

    onCreateOpen: function () {
      var oTable = this.byId("itemsTable");
      var oBinding = oTable && oTable.getBinding("items");
      var oControls = {};
      var oBox = new VBox({ width: "100%" }).addStyleClass("sapUiSmallMargin");

      FIELD_META.forEach(function (f) {
        oBox.addItem(new Label({ text: f.label, required: f.isMandatory }));
        var lower = f.name.toLowerCase();
        if (f.semanticRole === "STATUS" || lower.indexOf("status") >= 0) {
          var oSel = new Select({
            width: "100%",
            items: [
              new CoreItem({ key: "DRAFT", text: "Draft" }),
              new CoreItem({ key: "PENDING_REVIEW", text: "Pending Review" }),
              new CoreItem({ key: "APPROVED", text: "Approved" })
            ]
          });
          oControls[f.name] = { ctrl: oSel, isSelect: true, meta: f };
          oBox.addItem(oSel);
        } else if (f.type.toLowerCase() === "abap.cuky" || lower.indexOf("currency") >= 0) {
          var oCurr = new Select({
            width: "100%",
            items: [
              new CoreItem({ key: "USD", text: "USD" }),
              new CoreItem({ key: "EUR", text: "EUR" }),
              new CoreItem({ key: "GBP", text: "GBP" }),
              new CoreItem({ key: "CHF", text: "CHF" })
            ]
          });
          oControls[f.name] = { ctrl: oCurr, isSelect: true, meta: f };
          oBox.addItem(oCurr);
        } else {
          var oInput = new Input({ width: "100%", placeholder: "Enter " + f.label });
          oControls[f.name] = { ctrl: oInput, isSelect: false, meta: f };
          oBox.addItem(oInput);
        }
      });

      var oDialog = new Dialog({
        title: "Create ${escapeXml(rootEntity.businessName || rootEntity.name)}",
        contentWidth: "460px",
        content: [oBox],
        beginButton: new Button({
          text: "Save",
          type: "Emphasized",
          press: function () {
            var oPayload = {};
            for (var key in oControls) {
              var entry = oControls[key];
              var val = entry.isSelect ? entry.ctrl.getSelectedKey() : entry.ctrl.getValue().trim();
              if (entry.meta.isMandatory && !val) {
                if (!entry.isSelect) entry.ctrl.setValueState("Error");
                MessageToast.show(entry.meta.label + " is required");
                return;
              }
              if (!entry.isSelect) entry.ctrl.setValueState("None");
              oPayload[key] = val;
            }
            if (oBinding && oBinding.create) {
              oBinding.create(oPayload);
            }
            MessageToast.show("Record created");
            oDialog.close();
          }
        }),
        endButton: new Button({
          text: "Cancel",
          press: function () { oDialog.close(); }
        }),
        afterClose: function () { oDialog.destroy(); }
      });
      oDialog.open();
    },

    onExportCsv: function () {
      var oTable = this.byId("itemsTable");
      var aItems = oTable ? oTable.getItems() : [];
      var aHeaders = FIELD_META.map(function (f) { return '"' + f.label.replace(/"/g, '""') + '"'; });
      var aLines = [aHeaders.join(",")];
      aItems.forEach(function (oItem) {
        var oCtx = oItem.getBindingContext();
        if (!oCtx) return;
        var oObj = oCtx.getObject() || {};
        aLines.push(FIELD_META.map(function (f) {
          return '"' + String(oObj[f.name] !== undefined ? oObj[f.name] : "").replace(/"/g, '""') + '"';
        }).join(","));
      });
      var oBlob = new Blob([aLines.join("\\n")], { type: "text/csv;charset=utf-8;" });
      var oLink = document.createElement("a");
      oLink.href = URL.createObjectURL(oBlob);
      oLink.download = "${rootEntity.name}_export.csv";
      oLink.click();
      MessageToast.show("Exported CSV (" + aItems.length + " rows)");
    },

    onItemPress: function (oEvent) {
      var oCtx = oEvent.getSource().getBindingContext();
      if (!oCtx) return;
      var oObj = oCtx.getObject() || {};
      var oBox = new VBox({ width: "100%" }).addStyleClass("sapUiSmallMargin");
      FIELD_META.forEach(function (f) {
        oBox.addItem(new Label({ text: f.label }).addStyleClass("sapUiTinyMarginTop"));
        oBox.addItem(new Text({ text: String(oObj[f.name] !== undefined && oObj[f.name] !== null ? oObj[f.name] : "--") }));
      });
      var oDialog = new Dialog({
        title: "${escapeXml(rootEntity.businessName || rootEntity.name)} Details",
        contentWidth: "460px",
        content: [oBox],
        endButton: new Button({
          text: "Close",
          press: function () { oDialog.close(); }
        }),
        afterClose: function () { oDialog.destroy(); }
      });
      oDialog.open();
    }
  });
});
`;

  const manifest = {
    _version: '1.58.0',
    'sap.app': {
      id: appId,
      type: 'application',
      i18n: 'i18n/i18n.properties',
      applicationVersion: { version: '1.0.0' },
      title: uiConfig.pageTitle || project.projectName || rootEntity.name,
      dataSources: {
        mainService: {
          uri: `/sap/opu/odata4/sap/${serviceName.toLowerCase()}/srvd/sap/${serviceName.toLowerCase()}/0001/`,
          type: 'OData',
          settings: { odataVersion: '4.0' }
        }
      }
    },
    'sap.ui': { technology: 'UI5', deviceTypes: { desktop: true, tablet: true, phone: true } },
    'sap.ui5': {
      rootView: { viewName: `${appId}.view.Main`, type: 'XML', async: true, id: 'app' },
      dependencies: {
        minUI5Version: TARGET_UI5_VERSION_S4HANA2023,
        libs: { 'sap.m': {}, 'sap.ui.core': {} }
      },
      models: {
        '': { dataSource: 'mainService', preload: true, settings: { operationMode: 'Server' } }
      }
    }
  };

  const confirmedReqIds = (project.requirementsSpec?.items || [])
    .filter((r) => r.status === 'CONFIRMED')
    .map((r) => r.requirementId);

  return [
    createFioriArtifact({
      projectId: project.projectId,
      artifactType: FIORI_ARTIFACT_TYPES.FIORI_MANIFEST,
      objectName: 'manifest.json',
      filePath: 'webapp/manifest.json',
      content: JSON.stringify(manifest, null, 2),
      language: 'JSON',
      sourceEntityIds: [rootEntity.entityId],
      sourceRequirementIds: confirmedReqIds,
      dependencies: [serviceName]
    }),
    createFioriArtifact({
      projectId: project.projectId,
      artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
      objectName: 'Main.view.xml',
      filePath: 'webapp/view/Main.view.xml',
      content: mainViewXml,
      language: 'XML',
      sourceEntityIds: [rootEntity.entityId],
      sourceRequirementIds: confirmedReqIds
    }),
    createFioriArtifact({
      projectId: project.projectId,
      artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
      objectName: 'Main.controller.js',
      filePath: 'webapp/controller/Main.controller.js',
      content: mainControllerJs,
      language: 'JAVASCRIPT',
      sourceEntityIds: [rootEntity.entityId],
      sourceRequirementIds: confirmedReqIds
    })
  ];
}
