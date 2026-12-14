/**
 * Fiorify — GEN-06: Enterprise Multi-Page SAPUI5 Horizon Generator (v1)
 *
 * Generates a full SAP Fiori Horizon multi-page application using:
 *   - sap.m.routing.Router (#/ and #/detail/{key})
 *   - sap.f.DynamicPage (FilterBar + KPI Strip + ProgressIndicator + Worklist Table)
 *   - sap.uxap.ObjectPageLayout (Snapping Header + Anchor Sections + Child Items + Audit)
 *   - Smart controls (DatePicker, Select, conditional validation, auto Pass/Fail)
 */

import { createFioriArtifact, FIORI_ARTIFACT_TYPES, TARGET_UI5_VERSION_S4HANA2023 } from './fioriArtifactContract.js';
import { formatCdsViewName } from '../abap/cdsViewEntityGenerator.js';

export function generateFreestyleUi5Artifacts(project, architecture, uiConfig = {}) {
  const entities = project.dataModelSpec?.entities || [];
  const relationships = project.dataModelSpec?.relationships || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return [];

  const childEntity = entities.find((e) => e.entityId !== rootEntity.entityId) || null;
  const childRel = childEntity
    ? relationships.find((r) => r.sourceEntityId === rootEntity.entityId && r.targetEntityId === childEntity.entityId)
    : null;
  const childNavName = childRel
    ? (childRel.name.startsWith('_') ? childRel.name : `_${childRel.name}`)
    : (childEntity ? `_${childEntity.name}` : '');

  const cleanName = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const prefix = cleanName.toLowerCase();
  const appId = uiConfig.appId || `com.fiorify.freestyle.${prefix}`;
  const serviceName = formatCdsViewName('ZUI_', cleanName).toUpperCase();
  const serviceUri = `/sap/opu/odata4/sap/${serviceName.toLowerCase()}/srvd/sap/${serviceName.toLowerCase()}/0001/`;
  const fields = rootEntity.fields || [];
  const childFields = childEntity ? (childEntity.fields || []) : [];

  const uiPrefs = {
    ...(project.requirementsSpec?.uiPreferences || {}),
    ...(uiConfig || {})
  };
  const renamedLabels = uiPrefs.renamedLabels || {};
  const resolveLabel = (f) => renamedLabels[f.name] || f.label || f.name;
  const escapeXml = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const cleanEntityLabel = (raw) =>
    String(raw || 'Record')
      .replace(/^Z_[IRC]_/i, '')
      .replace(/^Z[IRC]_/i, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim();

  const nonUuidFields = fields.filter((f) => !/uuid$/i.test(f.name || '') && f.type !== 'sysuuid_x16');
  const visibleCols = Array.isArray(uiPrefs.visibleColumns) && uiPrefs.visibleColumns.length > 0
    ? nonUuidFields.filter((f) => uiPrefs.visibleColumns.includes(f.name) || uiPrefs.visibleColumns.includes(f.label))
    : [];
  const displayFields = (visibleCols.length > 0 ? visibleCols : nonUuidFields).slice(0, 8);
  const keyField = fields.find((f) => f.isKey)?.name || fields[0]?.name || 'ID';
  const titleField =
    nonUuidFields.find((f) => f.semanticRole === 'DOCUMENT_NUMBER' || /number|code|name|title/i.test(f.name || ''))?.name ||
    displayFields[0]?.name ||
    keyField;
  const subtitleField =
    nonUuidFields.find((f) => f.name !== titleField && /vendor|material|plant|desc|supplier/i.test(f.name || ''))?.name ||
    displayFields[1]?.name ||
    '';
  const statusField =
    fields.find((f) => f.semanticRole === 'STATUS' || /status|result|decision|state/i.test(f.name || ''))?.name || '';
  const plantField = nonUuidFields.find((f) => /plant|werks/i.test(f.name || ''))?.name || '';

  const appTitle = escapeXml(uiConfig.pageTitle || project.projectName || rootEntity.businessName || cleanEntityLabel(rootEntity.name));
  const entityLabel = escapeXml(rootEntity.businessName || cleanEntityLabel(rootEntity.name));
  const childLabel = childEntity ? escapeXml(childEntity.businessName || cleanEntityLabel(childEntity.name)) : 'Line Items';
  const exportPrefix = cleanName.replace(/^Z_I_/i, '').replace(/^ZI_/i, '');

  const effectiveFloorplan = String(uiPrefs.floorplan || architecture?.uiPattern || 'LIST_REPORT_OBJECT_PAGE').toUpperCase();
  const isAnalytical = effectiveFloorplan === 'ANALYTICAL_LIST_PAGE';
  const isOverview = effectiveFloorplan === 'OVERVIEW_PAGE';
  const floorplanExtraHeaderXml = isAnalytical
    ? `\n          <Panel headerText="Analytical Breakdown" expandable="true" expanded="true" class="sapUiTinyMarginTop">\n            <HBox wrap="Wrap" alignItems="Center">\n              <VBox width="16rem" class="sapUiSmallMarginEnd"><Label text="Completion Distribution" /><ProgressIndicator percentValue="{kpi>/completionPct}" displayValue="{kpi>/approved} of {kpi>/total} Completed" state="Success" /></VBox>\n              <VBox width="16rem" class="sapUiSmallMarginEnd"><Label text="Active Queue Ratio" /><ProgressIndicator percentValue="{= \${kpi>/total} > 0 ? Math.round((\${kpi>/pending} / \${kpi>/total}) * 100) : 0 }" displayValue="{kpi>/pending} Open / In Progress" state="Warning" /></VBox>\n            </HBox>\n          </Panel>`
    : isOverview
      ? `\n          <MessageStrip text="Executive Overview Cockpit — Click any KPI tile below to filter records or launch quick actions." type="Information" showIcon="true" class="sapUiTinyMarginTop" />`
      : '';
  const customActionsList = Array.isArray(uiPrefs.customActions) ? uiPrefs.customActions : [];
  const isApprovalApp =
    /approve|reject|approval|inspection|qa32|qa01/i.test(`${project.sourceTransactionCode || ''} ${appTitle} ${customActionsList.map((a) => a?.label || a || '').join(' ')}`) &&
    !/workplace|production order|gl data|ledger|stock|inventory/i.test(`${appTitle}`);
  const sampleRows = Array.isArray(project.dataModelSpec?.sampleMockRows) ? project.dataModelSpec.sampleMockRows : [];
  const dynamicPlants = Array.from(new Set(
    sampleRows.map((r) => plantField && r?.[plantField]).filter(Boolean).map(String)
  ));
  const plantFilterItems = (dynamicPlants.length > 0 ? dynamicPlants : ['1000', '1010', '1100', '1710', '2000'])
    .slice(0, 8)
    .map((p) => `                <core:Item key="${escapeXml(p)}" text="${escapeXml(p)}" />`)
    .join('\n');
  const rowActionsXml = isApprovalApp
    ? `                  <Button text="Approve" type="Accept" press=".onApproveRow" class="sapUiTinyMarginEnd" />\n                  <Button text="Reject" type="Reject" press=".onRejectRow" />`
    : customActionsList.length > 0
      ? `                  <Button text="${escapeXml(typeof customActionsList[0] === 'string' ? customActionsList[0] : (customActionsList[0]?.label || customActionsList[0]?.title || 'Details'))}" type="Emphasized" press=".onCustomAction_0" />`
      : `                  <Button text="Details" type="Transparent" icon="sap-icon://detail-view" press=".onItemPress" />`;
  const kpiCompletedLabel = isApprovalApp ? 'Approved / OK' : 'Active / Completed';
  const kpiPendingLabel = isApprovalApp ? 'Pending Action' : 'Open / In Progress';
  const kpiRejectedLabel = isApprovalApp ? 'Rejected / NOK' : 'Exceptions';
  const kpiProgressLabel = isApprovalApp ? 'Approval Completion' : 'Completion Rate';
  const tabCompletedLabel = isApprovalApp ? 'Approved' : 'Completed';
  const tabPendingLabel = isApprovalApp ? 'Pending' : 'In Progress';
  const tabRejectedLabel = isApprovalApp ? 'Rejected' : 'Exceptions';
  const customActionButtonsXml = customActionsList
    .map((act, idx) => {
      const label = typeof act === 'string' ? act : (act?.label || act?.title || `Action ${idx + 1}`);
      return `                  <Button text="${escapeXml(label)}" type="Emphasized" press=".onCustomAction_${idx}" />`;
    })
    .join('\n');
  const customActionHandlersJs = customActionsList
    .map((act, idx) => {
      const label = typeof act === 'string' ? act : (act?.label || act?.title || `Action ${idx + 1}`);
      return `    onCustomAction_${idx}: function () {\n      this._triggerBoundAction("${label.replace(/"/g, '\\"')}");\n    },`;
    })
    .join('\n\n');

  const columnsXml = displayFields
    .map((f, idx) =>
      idx < 5
        ? `                <Column><Text text="${escapeXml(resolveLabel(f))}" /></Column>`
        : `                <Column minScreenWidth="Desktop" demandPopin="true"><Text text="${escapeXml(resolveLabel(f))}" /></Column>`
    )
    .join('\n');

  const cellsXml = displayFields
    .map((f) => {
      const isStatus = f.semanticRole === 'STATUS' || /status|result|decision|state/i.test(f.name || '');
      if (isStatus) {
        return `                  <ObjectStatus text="{${f.name}}" state="{= \${${f.name}} === 'APPROVED' || \${${f.name}} === 'COMPLETED' || \${${f.name}} === 'OK' || \${${f.name}} === 'PASS' || \${${f.name}} === 'REL' || \${${f.name}} === 'RELEASED' || \${${f.name}} === 'TECO' || \${${f.name}} === 'CNF' || \${${f.name}} === 'ACTIVE' || \${${f.name}} === 'PROCESSED' ? 'Success' : (\${${f.name}} === 'REJECTED' || \${${f.name}} === 'NOK' || \${${f.name}} === 'FAIL' || \${${f.name}} === 'ERROR' || \${${f.name}} === 'BLOCKED' || \${${f.name}} === 'CANCELLED' ? 'Error' : (\${${f.name}} === 'DRAFT' || \${${f.name}} === 'CRTD' ? 'None' : 'Warning')) }" />`;
      }
      return `                  <Text text="{${f.name}}" />`;
    })
    .join('\n');

  const detailFormRowsXml = nonUuidFields
    .map((f) => {
      const label = escapeXml(resolveLabel(f));
      const lower = String(f.name || '').toLowerCase();
      const isStatus = f.semanticRole === 'STATUS' || /status|result|decision|state/i.test(lower);
      const isDate = String(f.type || '').toLowerCase() === 'abap.dats' || lower.includes('date');
      const isDeviation = /deviation|rejection/i.test(lower);
      const reqAttr = f.isMandatory ? ' required="{detailView>/editMode}"' : '';
      if (isStatus) {
        const dynamicStatusChoices = Array.from(new Set([
          ...sampleRows.map((r) => r?.[f.name]).filter(Boolean).map((v) => String(v).toUpperCase()),
          'DRAFT', 'CRTD', 'REL', 'PCNF', 'CNF', 'TECO', 'PENDING_REVIEW', 'IN_PROCESS', 'ACTIVE', 'PROCESSED', 'OK', 'NOK', 'APPROVED', 'REJECTED'
        ]));
        const statusSelectItemsXml = dynamicStatusChoices
          .map((st) => `                    <core:Item key="${escapeXml(st)}" text="${escapeXml(st)}" />`)
          .join('\n');
        return `                  <Label text="${label}"${reqAttr} />
                  <ObjectStatus text="{detail>/${f.name}}" state="{= \${detail>/${f.name}} === 'APPROVED' || \${detail>/${f.name}} === 'COMPLETED' || \${detail>/${f.name}} === 'OK' || \${detail>/${f.name}} === 'PASS' || \${detail>/${f.name}} === 'REL' || \${detail>/${f.name}} === 'RELEASED' || \${detail>/${f.name}} === 'TECO' || \${detail>/${f.name}} === 'CNF' || \${detail>/${f.name}} === 'ACTIVE' || \${detail>/${f.name}} === 'PROCESSED' ? 'Success' : (\${detail>/${f.name}} === 'REJECTED' || \${detail>/${f.name}} === 'NOK' || \${detail>/${f.name}} === 'FAIL' || \${detail>/${f.name}} === 'ERROR' || \${detail>/${f.name}} === 'BLOCKED' || \${detail>/${f.name}} === 'CANCELLED' ? 'Error' : (\${detail>/${f.name}} === 'DRAFT' || \${detail>/${f.name}} === 'CRTD' ? 'None' : 'Warning')) }" visible="{= !\${detailView>/editMode} }" />
                  <Select selectedKey="{detail>/${f.name}}" visible="{detailView>/editMode}" change=".onDetailFieldChange">
${statusSelectItemsXml}
                  </Select>`;
      }
      if (isDate) {
        return `                  <Label text="${label}"${reqAttr} />
                  <Text text="{detail>/${f.name}}" visible="{= !\${detailView>/editMode} }" />
                  <DatePicker value="{detail>/${f.name}}" valueFormat="yyyy-MM-dd" displayFormat="medium" visible="{detailView>/editMode}" change=".onDetailFieldChange" />`;
      }
      if (isDeviation) {
        return `                  <Label text="${label}" />
                  <Text text="{detail>/${f.name}}" visible="{= !\${detailView>/editMode} }" />
                  <Input value="{detail>/${f.name}}" visible="{detailView>/editMode}" valueState="{= \${detailView>/requireDeviation} &amp;&amp; !\${detail>/${f.name}} ? 'Warning' : 'None' }" valueStateText="Recommended when result is NOK / Rejected" liveChange=".onDetailFieldChange" />`;
      }
      return `                  <Label text="${label}"${reqAttr} />
                  <Text text="{detail>/${f.name}}" visible="{= !\${detailView>/editMode} }" />
                  <Input value="{detail>/${f.name}}" visible="{detailView>/editMode}" />`;
    })
    .join('\n');

  const childDisplayFields = childFields.filter((f) => !/uuid$/i.test(f.name || '') && f.type !== 'sysuuid_x16').slice(0, 8);
  const childColumnsXml = childDisplayFields
    .map((cf, idx) =>
      idx < 5
        ? `                  <Column><Text text="${escapeXml(cf.label || cf.name)}" /></Column>`
        : `                  <Column minScreenWidth="Desktop" demandPopin="true"><Text text="${escapeXml(cf.label || cf.name)}" /></Column>`
    )
    .join('\n') + (isApprovalApp ? '\n                  <Column><Text text="Spec Eval" /></Column>' : '');

  const childCellsXml = childDisplayFields
    .map((cf) => {
      const isStatus = cf.semanticRole === 'STATUS' || /status|result|pass|fail|decision/i.test(cf.name || '');
      if (isStatus) {
        return `                    <ObjectStatus text="{detailView>${cf.name}}" state="{= \${detailView>${cf.name}} === 'OK' || \${detailView>${cf.name}} === 'PASS' || \${detailView>${cf.name}} === 'APPROVED' || \${detailView>${cf.name}} === 'REL' || \${detailView>${cf.name}} === 'ACTIVE' ? 'Success' : (\${detailView>${cf.name}} === 'NOK' || \${detailView>${cf.name}} === 'FAIL' || \${detailView>${cf.name}} === 'REJECTED' ? 'Error' : 'Warning') }" />`;
      }
      return `                    <Text text="{detailView>${cf.name}}" />`;
    })
    .join('\n') + (isApprovalApp ? `\n                    <ObjectStatus text="{detailView>_evalStatus}" state="{= \${detailView>_evalStatus} === 'In Spec' ? 'Success' : (\${detailView>_evalStatus} === 'Out of Spec' ? 'Error' : 'None') }" />` : '');

  // 1. Router Shell View (Main.view.xml)
  const mainViewXml = `<mvc:View
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  displayBlock="true"
  height="100%">
  <App id="app" />
</mvc:View>
`;

  // 2. Page 1: sap.f.DynamicPage List / Dashboard View
  const listViewXml = `<mvc:View
  controllerName="${appId}.controller.List"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  xmlns:f="sap.f"
  xmlns:core="sap.ui.core"
  displayBlock="true"
  height="100%">
  <f:DynamicPage id="listDynamicPage" headerExpanded="true" showFooter="false">
    <f:title>
      <f:DynamicPageTitle>
        <f:heading>
          <Title text="${appTitle}" level="H2" />
        </f:heading>
        <f:snappedContent>
          <HBox alignItems="Center" class="sapUiTinyMarginEnd">
            <ObjectStatus title="Total" text="{kpi>/total}" state="Information" class="sapUiSmallMarginEnd" />
            <ObjectStatus title="${tabCompletedLabel}" text="{kpi>/approved}" state="Success" class="sapUiSmallMarginEnd" />
            <ObjectStatus title="${tabPendingLabel}" text="{kpi>/pending}" state="Warning" />
          </HBox>
        </f:snappedContent>
        <f:actions>
          <Button text="Create ${entityLabel}" type="Emphasized" icon="sap-icon://add" press=".onCreateOpen" />
          <Button text="Refresh" icon="sap-icon://refresh" press=".onRefresh" />
        </f:actions>
      </f:DynamicPageTitle>
    </f:title>

    <f:header>
      <f:DynamicPageHeader pinnable="true">
        <VBox class="sapUiTinyMarginBottom">
          <HBox wrap="Wrap" alignItems="End" class="sapUiSmallMarginBottom">
            <VBox class="sapUiSmallMarginEnd sapUiTinyMarginBottom">
              <Label text="Search" />
              <SearchField id="searchField" width="16rem" placeholder="Search ${entityLabel}..." search=".onSearch" liveChange=".onSearch" />
            </VBox>
            <VBox class="sapUiSmallMarginEnd sapUiTinyMarginBottom">
              <Label text="Status" />
              <Select id="statusFilterSelect" selectedKey="all" change=".onFilterBarChange" width="11rem">
                <core:Item key="all" text="All Statuses" />
                <core:Item key="pending" text="${tabPendingLabel}" />
                <core:Item key="approved" text="${tabCompletedLabel}" />
                <core:Item key="rejected" text="${tabRejectedLabel}" />
              </Select>
            </VBox>
${plantField ? `            <VBox class="sapUiSmallMarginEnd sapUiTinyMarginBottom">
              <Label text="Plant" />
              <Select id="plantFilterSelect" selectedKey="all" change=".onFilterBarChange" width="9rem">
                <core:Item key="all" text="All Plants" />
${plantFilterItems}
              </Select>
            </VBox>` : ''}
            <HBox class="sapUiTinyMarginBottom">
              <Button text="Go" type="Emphasized" press=".onFilterBarChange" class="sapUiTinyMarginEnd" />
              <Button text="Clear" press=".onClearFilters" />
            </HBox>
          </HBox>

          <HBox wrap="Wrap" alignItems="Center">
            <GenericTile header="Total Records" subheader="${entityLabel}" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onFilterQuickAll">
              <TileContent><NumericContent value="{kpi>/total}" valueColor="Neutral" /></TileContent>
            </GenericTile>
            <GenericTile header="${kpiCompletedLabel}" subheader="Completed" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onFilterQuickApproved">
              <TileContent><NumericContent value="{kpi>/approved}" indicator="Up" valueColor="Good" /></TileContent>
            </GenericTile>
            <GenericTile header="${kpiPendingLabel}" subheader="Active Queue" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onFilterQuickPending">
              <TileContent><NumericContent value="{kpi>/pending}" valueColor="Critical" /></TileContent>
            </GenericTile>
            <GenericTile header="${kpiRejectedLabel}" subheader="Attention" class="sapUiTinyMarginEnd sapUiTinyMarginBottom" press=".onFilterQuickRejected">
              <TileContent><NumericContent value="{kpi>/rejected}" valueColor="Error" /></TileContent>
            </GenericTile>
            <VBox width="14rem" class="sapUiSmallMarginBegin sapUiTinyMarginBottom">
              <Label text="${kpiProgressLabel} ({kpi>/completionPct}%)" />
              <ProgressIndicator percentValue="{kpi>/completionPct}" displayValue="{kpi>/completionPct}% ${tabCompletedLabel}" state="{= \${kpi>/completionPct} >= 60 ? 'Success' : 'Warning' }" />
            </VBox>
          </HBox>${floorplanExtraHeaderXml}
        </VBox>
      </f:DynamicPageHeader>
    </f:header>

    <f:content>
      <VBox>
        <IconTabBar id="worklistTabs" select=".onFilterWorklist" expandable="false" class="sapUiNoContentPadding">
          <items>
            <IconTabFilter key="all" text="All ({kpi>/total})" icon="sap-icon://list" />
            <IconTabFilter key="pending" text="${tabPendingLabel} ({kpi>/pending})" icon="sap-icon://pending" iconColor="Critical" />
            <IconTabFilter key="approved" text="${tabCompletedLabel} ({kpi>/approved})" icon="sap-icon://accept" iconColor="Positive" />
            <IconTabFilter key="rejected" text="${tabRejectedLabel} ({kpi>/rejected})" icon="sap-icon://decline" iconColor="Negative" />
          </items>
        </IconTabBar>

        <Table id="itemsTable" mode="MultiSelect" selectionChange=".onSelectionChange" items="{/${rootEntity.name}}" growing="true" growingThreshold="25">
          <headerToolbar>
            <OverflowToolbar>
              <Title text="${entityLabel} ({kpi>/total})" level="H3" />
              <ToolbarSpacer />
${customActionButtonsXml ? `${customActionButtonsXml}\n` : ''}${isApprovalApp ? `              <Button id="bulkApproveBtn" text="Bulk Approve" type="Accept" icon="sap-icon://accept" enabled="false" press=".onBulkApprove" />\n` : ''}              <Button id="bulkDeleteBtn" text="Delete" type="Reject" icon="sap-icon://delete" enabled="false" press=".onDeleteSelected" />
              <Button text="Export CSV" icon="sap-icon://excel-attachment" press=".onExportCsv" />
            </OverflowToolbar>
          </headerToolbar>
          <columns>
${columnsXml}
            <Column hAlign="End"><Text text="Actions" /></Column>
          </columns>
          <items>
            <ColumnListItem type="Navigation" press=".onItemPress">
              <cells>
${cellsXml}
                <HBox justifyContent="End">
${rowActionsXml}
                </HBox>
              </cells>
            </ColumnListItem>
          </items>
        </Table>
      </VBox>
    </f:content>
  </f:DynamicPage>
</mvc:View>
`;

  // 3. Page 2: sap.uxap.ObjectPageLayout Detail View
  const detailViewXml = `<mvc:View
  controllerName="${appId}.controller.Detail"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  xmlns:uxap="sap.uxap"
  xmlns:core="sap.ui.core"
  xmlns:form="sap.ui.layout.form"
  displayBlock="true"
  height="100%">
  <uxap:ObjectPageLayout
    id="objectPageLayout"
    showTitleInHeaderContent="true"
    showFooter="true"
    upperCaseAnchorBar="false">
    <uxap:headerTitle>
      <uxap:ObjectPageDynamicHeaderTitle>
        <uxap:navigationActions>
          <OverflowToolbarButton icon="sap-icon://nav-back" text="Back" tooltip="Back to List" press=".onNavBack" />
        </uxap:navigationActions>
        <uxap:expandedHeading>
          <Title text="{detail>/${titleField}}" wrapping="true" />
        </uxap:expandedHeading>
        <uxap:snappedHeading>
          <Title text="{detail>/${titleField}}" wrapping="true" />
        </uxap:snappedHeading>
        <uxap:expandedContent>
          <Text text="${subtitleField ? `{detail>/${subtitleField}}` : entityLabel}" />
        </uxap:expandedContent>
        <uxap:snappedContent>
          <Text text="${subtitleField ? `{detail>/${subtitleField}}` : entityLabel}" />
        </uxap:snappedContent>
        <uxap:actions>
          <Button text="Edit" icon="sap-icon://edit" type="Emphasized" press=".onToggleEdit" visible="{= !\${detailView>/editMode} }" />
          <Button text="Delete" icon="sap-icon://delete" type="Transparent" press=".onDeleteDetail" />
        </uxap:actions>
      </uxap:ObjectPageDynamicHeaderTitle>
    </uxap:headerTitle>

    <uxap:headerContent>
      <HBox wrap="Wrap" alignItems="Center">
${plantField ? `        <ObjectAttribute title="Plant" text="{detail>/${plantField}}" class="sapUiMediumMarginEnd sapUiTinyMarginBottom" />` : ''}
${subtitleField ? `        <ObjectAttribute title="Reference" text="{detail>/${subtitleField}}" class="sapUiMediumMarginEnd sapUiTinyMarginBottom" />` : ''}
${statusField ? `        <ObjectStatus title="Status" text="{detail>/${statusField}}" state="{= \${detail>/${statusField}} === 'APPROVED' || \${detail>/${statusField}} === 'COMPLETED' || \${detail>/${statusField}} === 'OK' || \${detail>/${statusField}} === 'REL' || \${detail>/${statusField}} === 'RELEASED' || \${detail>/${statusField}} === 'TECO' || \${detail>/${statusField}} === 'CNF' || \${detail>/${statusField}} === 'ACTIVE' || \${detail>/${statusField}} === 'PROCESSED' ? 'Success' : (\${detail>/${statusField}} === 'REJECTED' || \${detail>/${statusField}} === 'NOK' || \${detail>/${statusField}} === 'BLOCKED' || \${detail>/${statusField}} === 'CANCELLED' ? 'Error' : (\${detail>/${statusField}} === 'DRAFT' || \${detail>/${statusField}} === 'CRTD' ? 'None' : 'Warning')) }" class="sapUiMediumMarginEnd sapUiTinyMarginBottom" />` : ''}
${childEntity ? `        <ObjectStatus title="${childLabel}" text="${isApprovalApp ? '{detailView>/specSummary}' : '{detailView>/childCount} Items'}" state="{= ${isApprovalApp ? '${detailView>/outOfSpecCount} > 0' : 'false'} ? 'Error' : 'Success' }" class="sapUiTinyMarginBottom" />` : ''}
      </HBox>
    </uxap:headerContent>

    <uxap:sections>
      <uxap:ObjectPageSection title="Overview &amp; Business Data">
        <uxap:subSections>
          <uxap:ObjectPageSubSection>
            <uxap:blocks>
              <VBox width="100%">
                <MessageStrip
                  text="{detailView>/validationHint}"
                  type="Warning"
                  showIcon="true"
                  visible="{= Boolean(\${detailView>/validationHint}) }"
                  class="sapUiSmallMarginBottom" />
                <form:SimpleForm
                  editable="{detailView>/editMode}"
                  layout="ResponsiveGridLayout"
                  labelSpanXL="4" labelSpanL="4" labelSpanM="4" labelSpanS="12"
                  columnsXL="2" columnsL="2" columnsM="1">
                  <form:content>
${detailFormRowsXml}
                  </form:content>
                </form:SimpleForm>
              </VBox>
            </uxap:blocks>
          </uxap:ObjectPageSubSection>
        </uxap:subSections>
      </uxap:ObjectPageSection>

${childEntity ? `      <uxap:ObjectPageSection title="${childLabel} ({detailView>/childCount})">
        <uxap:subSections>
          <uxap:ObjectPageSubSection>
            <uxap:blocks>
              <Table id="childItemsTable" items="{detailView>/childItems}" noDataText="No line items found for this record.">
                <headerToolbar>
                  <OverflowToolbar>
                    <Title text="${childLabel} ({detailView>/childCount})" level="H3" />
                    <ToolbarSpacer />
${isApprovalApp ? `                    <ObjectStatus text="{detailView>/specSummary}" state="{= \${detailView>/outOfSpecCount} > 0 ? 'Error' : 'Success' }" class="sapUiSmallMarginEnd" />\n` : ''}                    <Button text="Add Item" type="Emphasized" icon="sap-icon://add" press=".onAddChildItem" />
                    <Button text="Reload" icon="sap-icon://refresh" press=".onReloadChildItems" />
                  </OverflowToolbar>
                </headerToolbar>
                <columns>
${childColumnsXml}
                </columns>
                <items>
                  <ColumnListItem>
                    <cells>
${childCellsXml}
                    </cells>
                  </ColumnListItem>
                </items>
              </Table>
            </uxap:blocks>
          </uxap:ObjectPageSubSection>
        </uxap:subSections>
      </uxap:ObjectPageSection>` : ''}

      <uxap:ObjectPageSection title="Governance &amp; Audit">
        <uxap:subSections>
          <uxap:ObjectPageSubSection>
            <uxap:blocks>
              <VBox width="100%">
                <form:SimpleForm layout="ResponsiveGridLayout" editable="false" columnsL="2" columnsM="1">
                  <form:content>
                    <Label text="Created By" /><Text text="{detail>/CreatedBy}" />
                    <Label text="Created At" /><Text text="{detail>/CreatedAt}" />
                    <Label text="Last Changed By" /><Text text="{detail>/LastChangedBy}" />
                    <Label text="Last Changed At" /><Text text="{detail>/LastChangedAt}" />
                  </form:content>
                </form:SimpleForm>
                <List headerText="Session Activity Log" items="{detailView>/auditLog}" noDataText="No actions recorded in this session yet.">
                  <StandardListItem title="{detailView>action}" description="{detailView>details}" info="{detailView>timestamp}" />
                </List>
              </VBox>
            </uxap:blocks>
          </uxap:ObjectPageSubSection>
        </uxap:subSections>
      </uxap:ObjectPageSection>
    </uxap:sections>

    <uxap:footer>
      <OverflowToolbar>
        <ToolbarSpacer />
        <Button text="Save" icon="sap-icon://save" type="Emphasized" press=".onSaveDetail" visible="{detailView>/editMode}" />
        <Button text="Cancel" icon="sap-icon://sys-cancel" press=".onCancelEdit" visible="{detailView>/editMode}" />
${isApprovalApp ? `        <Button text="Approve" icon="sap-icon://accept" type="Accept" press=".onApproveDetail" />
        <Button text="Reject" icon="sap-icon://decline" type="Reject" press=".onRejectDetail" />` : customActionsList.map((act, idx) => {
  const label = typeof act === 'string' ? act : (act?.label || act?.title || `Action ${idx + 1}`);
  return `        <Button text="${escapeXml(label)}" type="Emphasized" press=".onDetailCustomAction_${idx}" />`;
}).join('\n')}
      </OverflowToolbar>
    </uxap:footer>
  </uxap:ObjectPageLayout>
</mvc:View>
`;

  const fieldMetaJson = JSON.stringify(
    nonUuidFields.map((f) => ({
      name: f.name,
      label: resolveLabel(f),
      type: String(f.type || 'abap.char'),
      isMandatory: Boolean(f.isMandatory),
      isKey: Boolean(f.isKey),
      semanticRole: f.semanticRole || ''
    })),
    null,
    2
  );

  const childMetaJson = JSON.stringify(
    childDisplayFields.map((f) => ({
      name: f.name,
      label: f.label || f.name,
      type: String(f.type || 'abap.char'),
      isMandatory: Boolean(f.isMandatory)
    })),
    null,
    2
  );

  // 4. List Controller (List.controller.js)
  const listControllerJs = `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator",
  "sap/m/MessageToast",
  "sap/m/MessageBox",
  "sap/m/Dialog",
  "sap/m/Button",
  "sap/m/Input",
  "sap/m/Label",
  "sap/m/Select",
  "sap/m/TextArea",
  "sap/m/VBox",
  "sap/m/DatePicker",
  "sap/m/ScrollContainer",
  "sap/ui/core/Item"
], function (
  Controller, JSONModel, Filter, FilterOperator,
  MessageToast, MessageBox, Dialog, Button, Input, Label, Select, TextArea, VBox, DatePicker, ScrollContainer, CoreItem
) {
  "use strict";

  var SERVICE_URI = "${serviceUri}";
  var ROOT_ENTITY = "${rootEntity.name}";
  var KEY_FIELD = "${keyField}";
  var STATUS_FIELD = "${statusField}";
  var PLANT_FIELD = "${plantField}";
  var FIELD_META = ${fieldMetaJson};

  return Controller.extend("${appId}.controller.List", {
    onInit: function () {
      this._activeSearch = "";
      this._activeTab = "all";
      this._activePlant = "all";
      this.getView().setModel(new JSONModel({ total: 0, approved: 0, pending: 0, rejected: 0, completionPct: 0 }), "kpi");
      this.getOwnerComponent().getRouter().getRoute("RouteList").attachPatternMatched(this._onRouteMatched, this);
    },

    _onRouteMatched: function () {
      this._reloadListAndKpis();
    },

    _extractErrorMsg: function (body, fallback) {
      if (body && body.error) {
        if (typeof body.error === "string") return body.error;
        if (body.error.message) return body.error.message;
      }
      return fallback || "Request failed";
    },

    _refreshKpis: function () {
      var that = this;
      fetch(SERVICE_URI + ROOT_ENTITY)
        .then(function (r) {
          if (!r.ok) throw new Error("OData service unavailable (HTTP " + r.status + ")");
          return r.json();
        })
        .then(function (data) {
          var rows = Array.isArray(data && data.value) ? data.value : [];
          var approved = 0, pending = 0, rejected = 0;
          rows.forEach(function (row) {
            var st = String(STATUS_FIELD ? (row[STATUS_FIELD] || "") : (row.Status || row.ApprovalStatus || row.OverallResult || "")).toUpperCase();
            if (st === "APPROVED" || st === "COMPLETED" || st === "OK" || st === "PASS" || st === "REL" || st === "RELEASED" || st === "TECO" || st === "CNF" || st === "ACTIVE" || st === "PROCESSED") {
              approved++;
            } else if (st === "REJECTED" || st === "NOK" || st === "FAIL" || st === "ERROR" || st === "BLOCKED" || st === "CANCELLED" || st === "CLSD") {
              rejected++;
            } else {
              pending++;
            }
          });
          var pct = rows.length > 0 ? Math.round((approved / rows.length) * 100) : 0;
          that.getView().getModel("kpi").setData({
            total: rows.length,
            approved: approved,
            pending: pending,
            rejected: rejected,
            completionPct: pct
          });
        })
        .catch(function (err) {
          MessageToast.show(err.message || "Unable to reach OData service");
        });
    },

    _reloadListAndKpis: function () {
      var oModel = this.getView().getModel();
      if (oModel && oModel.refresh) oModel.refresh();
      this._refreshKpis();
    },

    onSelectionChange: function () {
      var oTable = this.byId("itemsTable");
      var bHasSel = Boolean(oTable && oTable.getSelectedItems().length > 0);
      var oBtnApp = this.byId("bulkApproveBtn");
      var oBtnDel = this.byId("bulkDeleteBtn");
      if (oBtnApp) oBtnApp.setEnabled(bHasSel);
      if (oBtnDel) oBtnDel.setEnabled(bHasSel);
    },

    onSearch: function (oEvent) {
      this._activeSearch = (oEvent.getParameter("query") !== undefined ? oEvent.getParameter("query") : (oEvent.getParameter("newValue") || "")).trim();
      this._applyCombinedFilters();
    },

    onFilterBarChange: function () {
      var oStatusSel = this.byId("statusFilterSelect");
      var oPlantSel = this.byId("plantFilterSelect");
      if (oStatusSel) this._activeTab = oStatusSel.getSelectedKey() || "all";
      if (oPlantSel) this._activePlant = oPlantSel.getSelectedKey() || "all";
      var oTabBar = this.byId("worklistTabs");
      if (oTabBar && oTabBar.getSelectedKey() !== this._activeTab) {
        oTabBar.setSelectedKey(this._activeTab);
      }
      this._applyCombinedFilters();
    },

    onClearFilters: function () {
      this._activeSearch = "";
      this._activeTab = "all";
      this._activePlant = "all";
      var oSf = this.byId("searchField");
      if (oSf) oSf.setValue("");
      var oStatusSel = this.byId("statusFilterSelect");
      if (oStatusSel) oStatusSel.setSelectedKey("all");
      var oPlantSel = this.byId("plantFilterSelect");
      if (oPlantSel) oPlantSel.setSelectedKey("all");
      var oTabBar = this.byId("worklistTabs");
      if (oTabBar) oTabBar.setSelectedKey("all");
      this._applyCombinedFilters();
    },

    onRefresh: function () {
      this._reloadListAndKpis();
      MessageToast.show("Data refreshed");
    },

    onFilterQuickAll: function () { this._applyTabFilter("all"); },
    onFilterQuickApproved: function () { this._applyTabFilter("approved"); },
    onFilterQuickPending: function () { this._applyTabFilter("pending"); },
    onFilterQuickRejected: function () { this._applyTabFilter("rejected"); },

    onFilterWorklist: function (oEvent) {
      this._applyTabFilter(oEvent.getParameter("key") || "all");
    },

    _applyTabFilter: function (sKey) {
      this._activeTab = sKey || "all";
      var oTabBar = this.byId("worklistTabs");
      if (oTabBar && oTabBar.getSelectedKey() !== this._activeTab) oTabBar.setSelectedKey(this._activeTab);
      var oStatusSel = this.byId("statusFilterSelect");
      if (oStatusSel && oStatusSel.getSelectedKey() !== this._activeTab) oStatusSel.setSelectedKey(this._activeTab);
      this._applyCombinedFilters();
    },

    _applyCombinedFilters: function () {
      var oTable = this.byId("itemsTable");
      var oBinding = oTable && oTable.getBinding("items");
      if (!oBinding) return;
      var aAndFilters = [];
      if (STATUS_FIELD && this._activeTab !== "all") {
        if (this._activeTab === "pending") {
          aAndFilters.push(new Filter({
            filters: [
              new Filter(STATUS_FIELD, FilterOperator.EQ, "PENDING_REVIEW"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "PENDING"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "IN_PROCESS"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "DRAFT"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "CRTD"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "PCNF"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "OPEN")
            ],
            and: false
          }));
        } else if (this._activeTab === "approved") {
          aAndFilters.push(new Filter({
            filters: [
              new Filter(STATUS_FIELD, FilterOperator.EQ, "APPROVED"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "OK"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "COMPLETED"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "REL"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "RELEASED"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "TECO"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "CNF"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "ACTIVE"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "PROCESSED")
            ],
            and: false
          }));
        } else if (this._activeTab === "rejected") {
          aAndFilters.push(new Filter({
            filters: [
              new Filter(STATUS_FIELD, FilterOperator.EQ, "REJECTED"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "NOK"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "ERROR"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "BLOCKED"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "CANCELLED"),
              new Filter(STATUS_FIELD, FilterOperator.EQ, "CLSD")
            ],
            and: false
          }));
        }
      }
      if (PLANT_FIELD && this._activePlant && this._activePlant !== "all") {
        aAndFilters.push(new Filter(PLANT_FIELD, FilterOperator.EQ, this._activePlant));
      }
      if (this._activeSearch) {
        var aSearchFilters = FIELD_META.map(function (f) {
          return new Filter(f.name, FilterOperator.Contains, this._activeSearch);
        }.bind(this));
        if (aSearchFilters.length > 0) {
          aAndFilters.push(new Filter({ filters: aSearchFilters, and: false }));
        }
      }
      oBinding.filter(aAndFilters.length > 0 ? [new Filter({ filters: aAndFilters, and: true })] : []);
    },

    _patchRecord: function (sKeyVal, oPatch, sSuccessMsg) {
      var that = this;
      return fetch(SERVICE_URI + ROOT_ENTITY + "('" + encodeURIComponent(sKeyVal) + "')", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(oPatch)
      }).then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error(that._extractErrorMsg(body, "Update failed"));
          that._reloadListAndKpis();
          if (sSuccessMsg) MessageToast.show(sSuccessMsg);
          return body;
        });
      }).catch(function (err) {
        MessageBox.error(err.message || "Operation failed");
        return null;
      });
    },

${customActionHandlersJs ? `${customActionHandlersJs}\n\n` : ''}    _triggerBoundAction: function (sLabel) {
      var oTable = this.byId("itemsTable");
      var aSel = oTable ? oTable.getSelectedItems() : [];
      if (aSel.length === 0) {
        MessageToast.show("Select at least one row to run: " + sLabel);
        return;
      }
      var that = this;
      var sStatusVal = /reject|cancel/i.test(sLabel) ? "REJECTED" : "APPROVED";
      Promise.all(aSel.map(function (oItem) {
        var oObj = oItem.getBindingContext().getObject();
        var oPatch = {};
        if (STATUS_FIELD) oPatch[STATUS_FIELD] = sStatusVal;
        return that._patchRecord(oObj[KEY_FIELD], oPatch);
      })).then(function () {
        MessageToast.show(sLabel + " executed for " + aSel.length + " record(s)");
      });
    },

    onApproveRow: function (oEvent) {
      var oObj = oEvent.getSource().getBindingContext().getObject();
      var oPatch = {};
      if (STATUS_FIELD) oPatch[STATUS_FIELD] = "APPROVED";
      this._patchRecord(oObj[KEY_FIELD], oPatch, "Record approved");
    },

    onRejectRow: function (oEvent) {
      var oObj = oEvent.getSource().getBindingContext().getObject();
      var that = this;
      var oReason = new TextArea({ width: "100%", rows: 3, placeholder: "Enter rejection / deviation reason..." });
      var oDlg = new Dialog({
        title: "Reject / Record Deviation",
        contentWidth: "420px",
        content: [new VBox({ items: [new Label({ text: "Reason (Mandatory)", required: true }), oReason] }).addStyleClass("sapUiSmallMargin")],
        beginButton: new Button({
          text: "Confirm Reject",
          type: "Reject",
          press: function () {
            var sTxt = oReason.getValue().trim();
            if (!sTxt) {
              oReason.setValueState("Error");
              MessageToast.show("Reason is required.");
              return;
            }
            var oPatch = { DeviationReason: sTxt, RejectionReason: sTxt };
            if (STATUS_FIELD) oPatch[STATUS_FIELD] = "REJECTED";
            that._patchRecord(oObj[KEY_FIELD], oPatch, "Record rejected").then(function () { oDlg.close(); });
          }
        }),
        endButton: new Button({ text: "Cancel", press: function () { oDlg.close(); } }),
        afterClose: function () { oDlg.destroy(); }
      });
      oDlg.open();
    },

    onBulkApprove: function () {
      var oTable = this.byId("itemsTable");
      var aSel = oTable ? oTable.getSelectedItems() : [];
      if (aSel.length === 0) return;
      var that = this;
      Promise.all(aSel.map(function (oItem) {
        var oObj = oItem.getBindingContext().getObject();
        var oPatch = {};
        if (STATUS_FIELD) oPatch[STATUS_FIELD] = "APPROVED";
        return that._patchRecord(oObj[KEY_FIELD], oPatch);
      })).then(function () {
        oTable.removeSelections(true);
        that.onSelectionChange();
        MessageToast.show("Approved " + aSel.length + " record(s)");
      });
    },

    onDeleteSelected: function () {
      var oTable = this.byId("itemsTable");
      var aSel = oTable ? oTable.getSelectedItems() : [];
      if (aSel.length === 0) return;
      var that = this;
      MessageBox.confirm("Delete " + aSel.length + " selected record(s)?", {
        onClose: function (sAct) {
          if (sAct !== MessageBox.Action.OK) return;
          Promise.all(aSel.map(function (oItem) {
            var oObj = oItem.getBindingContext().getObject();
            return fetch(SERVICE_URI + ROOT_ENTITY + "('" + encodeURIComponent(oObj[KEY_FIELD]) + "')", { method: "DELETE" })
              .then(function (res) { if (!res.ok) throw new Error("Delete failed (HTTP " + res.status + ")"); });
          })).then(function () {
            oTable.removeSelections(true);
            that.onSelectionChange();
            that._reloadListAndKpis();
            MessageToast.show("Deleted " + aSel.length + " record(s)");
          }).catch(function (err) {
            MessageBox.error(err.message || "Failed to delete selected records");
          });
        }
      });
    },

    onCreateOpen: function () {
      var that = this;
      var oControls = {};
      var oBox = new VBox({ width: "100%" }).addStyleClass("sapUiSmallMargin");
      var aCreateFields = FIELD_META.filter(function (f) { return f.isMandatory; }).concat(
        FIELD_META.filter(function (f) { return !f.isMandatory; })
      ).slice(0, 16);

      aCreateFields.forEach(function (f) {
        oBox.addItem(new Label({ text: f.label, required: f.isMandatory }));
        var lower = f.name.toLowerCase();
        if (f.semanticRole === "STATUS" || lower.indexOf("status") >= 0 || lower.indexOf("result") >= 0) {
          var oSel = new Select({
            width: "100%",
            items: [
              new CoreItem({ key: "DRAFT", text: "DRAFT" }),
              new CoreItem({ key: "PENDING_REVIEW", text: "PENDING_REVIEW" }),
              new CoreItem({ key: "OK", text: "OK" }),
              new CoreItem({ key: "NOK", text: "NOK" }),
              new CoreItem({ key: "APPROVED", text: "APPROVED" })
            ]
          });
          oControls[f.name] = { ctrl: oSel, isSelect: true, meta: f };
          oBox.addItem(oSel);
        } else if (f.type.toLowerCase() === "abap.cuky" || lower.indexOf("currency") >= 0) {
          var oCurr = new Select({
            width: "100%",
            items: [
              new CoreItem({ key: "INR", text: "INR" }),
              new CoreItem({ key: "USD", text: "USD" }),
              new CoreItem({ key: "EUR", text: "EUR" })
            ]
          });
          oControls[f.name] = { ctrl: oCurr, isSelect: true, meta: f };
          oBox.addItem(oCurr);
        } else if (f.type.toLowerCase() === "abap.dats" || lower.indexOf("date") >= 0) {
          var oDp = new DatePicker({ width: "100%", valueFormat: "yyyy-MM-dd", displayFormat: "medium", placeholder: "Select " + f.label });
          oControls[f.name] = { ctrl: oDp, isSelect: false, meta: f };
          oBox.addItem(oDp);
        } else {
          var oInput = new Input({ width: "100%", placeholder: "Enter " + f.label });
          oControls[f.name] = { ctrl: oInput, isSelect: false, meta: f };
          oBox.addItem(oInput);
        }
      });

      var oScroll = new ScrollContainer({ height: "420px", vertical: true, horizontal: false, content: [oBox] });
      var oDialog = new Dialog({
        title: "Create ${entityLabel}",
        contentWidth: "540px",
        content: [oScroll],
        beginButton: new Button({
          text: "Create Record",
          type: "Emphasized",
          press: function () {
            var oPayload = {};
            var aMissing = [];
            for (var key in oControls) {
              var entry = oControls[key];
              var val = entry.isSelect ? entry.ctrl.getSelectedKey() : entry.ctrl.getValue().trim();
              if (entry.meta.isMandatory && !val) {
                if (!entry.isSelect) entry.ctrl.setValueState("Error");
                aMissing.push(entry.meta.label);
              } else {
                if (!entry.isSelect) entry.ctrl.setValueState("None");
                if (val !== "") oPayload[key] = val;
              }
            }
            if (aMissing.length > 0) {
              MessageToast.show("Required: " + aMissing.slice(0, 3).join(", ") + (aMissing.length > 3 ? " (+" + (aMissing.length - 3) + " more)" : ""));
              return;
            }
            fetch(SERVICE_URI + ROOT_ENTITY, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(oPayload)
            }).then(function (res) {
              return res.json().then(function (body) {
                if (!res.ok) throw new Error(that._extractErrorMsg(body, "Create failed"));
                that._reloadListAndKpis();
                MessageToast.show("Record created successfully");
                oDialog.close();
              });
            }).catch(function (err) {
              MessageBox.error(err.message || "Failed to create record");
            });
          }
        }),
        endButton: new Button({ text: "Cancel", press: function () { oDialog.close(); } }),
        afterClose: function () { oDialog.destroy(); }
      });
      oDialog.open();
    },

    onItemPress: function (oEvent) {
      var oCtx = oEvent.getSource().getBindingContext();
      if (!oCtx) return;
      var oObj = oCtx.getObject() || {};
      var sKey = oObj[KEY_FIELD];
      this.getOwnerComponent().getRouter().navTo("RouteDetail", { key: encodeURIComponent(sKey) });
    },

    onExportCsv: function () {
      var oTable = this.byId("itemsTable");
      var aItems = oTable ? oTable.getItems() : [];
      if (aItems.length === 0) {
        MessageToast.show("No rows available to export.");
        return;
      }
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
      oLink.download = "${exportPrefix}_export.csv";
      oLink.click();
      MessageToast.show("Exported CSV (" + aItems.length + " rows)");
    }
  });
});
`;

  // 5. Detail Controller (Detail.controller.js)
  const detailControllerJs = `sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageToast",
  "sap/m/MessageBox",
  "sap/m/Dialog",
  "sap/m/Button",
  "sap/m/Input",
  "sap/m/Label",
  "sap/m/TextArea",
  "sap/m/VBox"
], function (
  Controller, JSONModel, MessageToast, MessageBox, Dialog, Button, Input, Label, TextArea, VBox
) {
  "use strict";

  var SERVICE_URI = "${serviceUri}";
  var ROOT_ENTITY = "${rootEntity.name}";
  var KEY_FIELD = "${keyField}";
  var STATUS_FIELD = "${statusField}";
  var CHILD_ENTITY = "${childEntity ? childEntity.name : ''}";
  var CHILD_NAV = "${childNavName}";
  var CHILD_META = ${childMetaJson};

  return Controller.extend("${appId}.controller.Detail", {
    onInit: function () {
      this.getView().setModel(new JSONModel({}), "detail");
      this.getView().setModel(new JSONModel({
        editMode: false,
        childItems: [],
        childCount: 0,
        outOfSpecCount: 0,
        specSummary: "All In Spec",
        requireDeviation: false,
        validationHint: "",
        auditLog: []
      }), "detailView");
      this.getOwnerComponent().getRouter().getRoute("RouteDetail").attachPatternMatched(this._onRouteMatched, this);
    },

    _onRouteMatched: function (oEvent) {
      var sKey = decodeURIComponent(oEvent.getParameter("arguments").key || "");
      this._currentKey = sKey;
      this.getView().getModel("detailView").setProperty("/editMode", false);
      this._loadDetail(sKey);
      this._loadChildItems(sKey);
    },

    _extractErrorMsg: function (body, fallback) {
      if (body && body.error) {
        if (typeof body.error === "string") return body.error;
        if (body.error.message) return body.error.message;
      }
      return fallback || "Request failed";
    },

    _appendAudit: function (sAction, sDetails) {
      var oDv = this.getView().getModel("detailView");
      var aLog = oDv.getProperty("/auditLog") || [];
      aLog.unshift({ action: sAction, details: sDetails || "", timestamp: new Date().toLocaleTimeString() });
      oDv.setProperty("/auditLog", aLog);
    },

    _evaluateRules: function () {
      var oData = this.getView().getModel("detail").getData() || {};
      var oDv = this.getView().getModel("detailView");
      var st = String(STATUS_FIELD ? (oData[STATUS_FIELD] || "") : (oData.OverallResult || oData.Status || "")).toUpperCase();
      var bRequireDev = st === "NOK" || st === "REJECTED";
      oDv.setProperty("/requireDeviation", bRequireDev);
      var hints = [];
      if (bRequireDev && !oData.DeviationReason) {
        hints.push("Deviation Reason is recommended when overall result is NOK / Rejected.");
      }
      if (oData.TCDate && oData.GRDate && String(oData.TCDate) > String(oData.GRDate)) {
        hints.push("TC Date should not be later than Goods Receipt Date.");
      }
      oDv.setProperty("/validationHint", hints.join(" "));
    },

    _loadDetail: function (sKey) {
      var that = this;
      fetch(SERVICE_URI + ROOT_ENTITY + "('" + encodeURIComponent(sKey) + "')")
        .then(function (r) { return r.json(); })
        .then(function (data) {
          that._originalDetail = Object.assign({}, data);
          that.getView().getModel("detail").setData(data);
          that._evaluateRules();
          that._appendAudit("Opened Detail", "Loaded record");
        })
        .catch(function () {});
    },

    _loadChildItems: function (sKeyVal) {
      if (!CHILD_ENTITY) return;
      var that = this;
      var sUrl = CHILD_NAV
        ? SERVICE_URI + ROOT_ENTITY + "('" + encodeURIComponent(sKeyVal) + "')/" + CHILD_NAV
        : SERVICE_URI + CHILD_ENTITY;
      fetch(sUrl)
        .then(function (r) { return r.json(); })
        .then(function (data) {
          var aRows = Array.isArray(data && data.value) ? data.value : [];
          var outOfSpec = 0;
          aRows.forEach(function (row) {
            var lab = Number(row.LabValue !== undefined ? row.LabValue : row.ActualValue);
            var min = Number(row.LowerLimit !== undefined ? row.LowerLimit : row.MinLimit);
            var max = Number(row.UpperLimit !== undefined ? row.UpperLimit : row.MaxLimit);
            if (!isNaN(lab) && !isNaN(min) && !isNaN(max) && max > min) {
              if (lab < min || lab > max) {
                row._evalStatus = "Out of Spec";
                outOfSpec++;
              } else {
                row._evalStatus = "In Spec";
              }
            } else {
              row._evalStatus = "N/A";
            }
          });
          var oDv = that.getView().getModel("detailView");
          oDv.setProperty("/childItems", aRows);
          oDv.setProperty("/childCount", aRows.length);
          oDv.setProperty("/outOfSpecCount", outOfSpec);
          oDv.setProperty("/specSummary", outOfSpec > 0 ? (outOfSpec + " of " + aRows.length + " Out of Spec") : (aRows.length + " In Spec"));
        })
        .catch(function () {
          var oDv = that.getView().getModel("detailView");
          oDv.setProperty("/childItems", []);
          oDv.setProperty("/childCount", 0);
        });
    },

    onDetailFieldChange: function () {
      this._evaluateRules();
    },

    onNavBack: function () {
      this.getView().getModel("detailView").setProperty("/editMode", false);
      this.getOwnerComponent().getRouter().navTo("RouteList");
    },

    onToggleEdit: function () {
      this._originalDetail = Object.assign({}, this.getView().getModel("detail").getData() || {});
      this.getView().getModel("detailView").setProperty("/editMode", true);
    },

    onCancelEdit: function () {
      if (this._originalDetail) {
        this.getView().getModel("detail").setData(Object.assign({}, this._originalDetail));
      }
      this.getView().getModel("detailView").setProperty("/editMode", false);
      this._evaluateRules();
    },

    _patchDetail: function (oPatch, sMsg) {
      var that = this;
      return fetch(SERVICE_URI + ROOT_ENTITY + "('" + encodeURIComponent(this._currentKey) + "')", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(oPatch)
      }).then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error(that._extractErrorMsg(body, "Save failed"));
          that.getView().getModel("detail").setData(body);
          that._originalDetail = Object.assign({}, body);
          that._evaluateRules();
          if (sMsg) MessageToast.show(sMsg);
          return body;
        });
      }).catch(function (err) {
        MessageBox.error(err.message || "Update failed");
        return null;
      });
    },

    onSaveDetail: function () {
      var that = this;
      var oData = Object.assign({}, this.getView().getModel("detail").getData() || {});
      delete oData.CreatedBy;
      delete oData.CreatedAt;
      delete oData.LastChangedBy;
      delete oData.LastChangedAt;
      delete oData.LocalLastChangedAt;
      this._patchDetail(oData, "Changes saved").then(function (updated) {
        if (updated) {
          that._appendAudit("Saved Changes", "Updated fields");
          that.getView().getModel("detailView").setProperty("/editMode", false);
        }
      });
    },

    onApproveDetail: function () {
      var that = this;
      var oPatch = {};
      if (STATUS_FIELD) oPatch[STATUS_FIELD] = "APPROVED";
      this._patchDetail(oPatch, "Record approved").then(function (updated) {
        if (updated) that._appendAudit("Approved", "Status set to APPROVED");
      });
    },

${customActionsList.map((act, idx) => {
  const label = typeof act === 'string' ? act : (act?.label || act?.title || `Action ${idx + 1}`);
  const safeLabel = label.replace(/"/g, '\\"');
  return `    onDetailCustomAction_${idx}: function () {
      var that = this;
      var oPatch = {};
      if (STATUS_FIELD) oPatch[STATUS_FIELD] = /release/i.test("${safeLabel}") ? "REL" : (/confirm/i.test("${safeLabel}") ? "CNF" : "PROCESSED");
      this._patchDetail(oPatch, "${safeLabel} completed").then(function (updated) {
        if (updated) that._appendAudit("${safeLabel}", "Executed action on record");
      });
    },`;
}).join('\n\n')}

    onRejectDetail: function () {
      var that = this;
      var oReason = new TextArea({ width: "100%", rows: 3, placeholder: "Enter rejection / deviation reason..." });
      var oDlg = new Dialog({
        title: "Reject / Record Deviation",
        contentWidth: "420px",
        content: [new VBox({ items: [new Label({ text: "Reason (Mandatory)", required: true }), oReason] }).addStyleClass("sapUiSmallMargin")],
        beginButton: new Button({
          text: "Confirm Reject",
          type: "Reject",
          press: function () {
            var sTxt = oReason.getValue().trim();
            if (!sTxt) { oReason.setValueState("Error"); MessageToast.show("Reason is required."); return; }
            var oPatch = { DeviationReason: sTxt, RejectionReason: sTxt };
            if (STATUS_FIELD) oPatch[STATUS_FIELD] = "REJECTED";
            that._patchDetail(oPatch, "Record rejected").then(function (updated) {
              if (updated) that._appendAudit("Rejected", "Reason: " + sTxt);
              oDlg.close();
            });
          }
        }),
        endButton: new Button({ text: "Cancel", press: function () { oDlg.close(); } }),
        afterClose: function () { oDlg.destroy(); }
      });
      oDlg.open();
    },

    onDeleteDetail: function () {
      var that = this;
      MessageBox.confirm("Delete this record?", {
        onClose: function (sAct) {
          if (sAct !== MessageBox.Action.OK) return;
          fetch(SERVICE_URI + ROOT_ENTITY + "('" + encodeURIComponent(that._currentKey) + "')", { method: "DELETE" })
            .then(function (res) {
              if (!res.ok) throw new Error("Delete failed (HTTP " + res.status + ")");
              MessageToast.show("Record deleted");
              that.onNavBack();
            })
            .catch(function (err) { MessageBox.error(err.message || "Failed to delete record"); });
        }
      });
    },

    onReloadChildItems: function () {
      this._loadChildItems(this._currentKey);
      MessageToast.show("Line items reloaded");
    },

    onAddChildItem: function () {
      if (!CHILD_ENTITY) return;
      var that = this;
      var oControls = {};
      var oBox = new VBox({ width: "100%" }).addStyleClass("sapUiSmallMargin");
      CHILD_META.forEach(function (cf) {
        oBox.addItem(new Label({ text: cf.label, required: cf.isMandatory }));
        var oInp = new Input({ width: "100%", placeholder: "Enter " + cf.label });
        oControls[cf.name] = oInp;
        oBox.addItem(oInp);
      });
      var oDlg = new Dialog({
        title: "Add ${childLabel}",
        contentWidth: "460px",
        content: [oBox],
        beginButton: new Button({
          text: "Add Item",
          type: "Emphasized",
          press: function () {
            var oPayload = {};
            oPayload[KEY_FIELD] = that._currentKey;
            for (var k in oControls) {
              var v = oControls[k].getValue().trim();
              if (v !== "") oPayload[k] = v;
            }
            fetch(SERVICE_URI + CHILD_ENTITY, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(oPayload)
            }).then(function (res) {
              return res.json().then(function (body) {
                if (!res.ok) throw new Error(that._extractErrorMsg(body, "Failed to add item"));
                that._loadChildItems(that._currentKey);
                that._appendAudit("Added Line Item", "Added new ${childLabel} item");
                MessageToast.show("Line item added");
                oDlg.close();
              });
            }).catch(function (err) { MessageBox.error(err.message || "Failed to add line item"); });
          }
        }),
        endButton: new Button({ text: "Cancel", press: function () { oDlg.close(); } }),
        afterClose: function () { oDlg.destroy(); }
      });
      oDlg.open();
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
      title: uiConfig.pageTitle || project.projectName || cleanEntityLabel(rootEntity.name),
      dataSources: {
        mainService: {
          uri: serviceUri,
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
        libs: { 'sap.m': {}, 'sap.ui.core': {}, 'sap.ui.layout': {}, 'sap.f': {}, 'sap.uxap': {} }
      },
      models: {
        i18n: { type: 'sap.ui.model.resource.ResourceModel', settings: { bundleName: `${appId}.i18n.i18n` } },
        '': { dataSource: 'mainService', preload: true, settings: { operationMode: 'Server' } }
      },
      routing: {
        config: {
          routerClass: 'sap.m.routing.Router',
          type: 'View',
          viewType: 'XML',
          path: `${appId}.view`,
          controlId: 'app',
          controlAggregation: 'pages',
          async: true
        },
        routes: [
          { name: 'RouteList', pattern: '', target: ['TargetList'] },
          { name: 'RouteDetail', pattern: 'detail/{key}', target: ['TargetDetail'] }
        ],
        targets: {
          TargetList: { viewName: 'List', viewId: 'listPage', viewLevel: 1 },
          TargetDetail: { viewName: 'Detail', viewId: 'detailPage', viewLevel: 2 }
        }
      }
    }
  };

  const confirmedReqIds = (project.requirementsSpec?.items || [])
    .filter((r) => !r.isSuperseded && (r.status === 'CONFIRMED' || r.status === 'APPROVED'))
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
      objectName: 'List.view.xml',
      filePath: 'webapp/view/List.view.xml',
      content: listViewXml,
      language: 'XML',
      sourceEntityIds: [rootEntity.entityId],
      sourceRequirementIds: confirmedReqIds
    }),
    createFioriArtifact({
      projectId: project.projectId,
      artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
      objectName: 'Detail.view.xml',
      filePath: 'webapp/view/Detail.view.xml',
      content: detailViewXml,
      language: 'XML',
      sourceEntityIds: [rootEntity.entityId],
      sourceRequirementIds: confirmedReqIds
    }),
    createFioriArtifact({
      projectId: project.projectId,
      artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
      objectName: 'List.controller.js',
      filePath: 'webapp/controller/List.controller.js',
      content: listControllerJs,
      language: 'JAVASCRIPT',
      sourceEntityIds: [rootEntity.entityId],
      sourceRequirementIds: confirmedReqIds
    }),
    createFioriArtifact({
      projectId: project.projectId,
      artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
      objectName: 'Detail.controller.js',
      filePath: 'webapp/controller/Detail.controller.js',
      content: detailControllerJs,
      language: 'JAVASCRIPT',
      sourceEntityIds: [rootEntity.entityId],
      sourceRequirementIds: confirmedReqIds
    })
  ];
}
