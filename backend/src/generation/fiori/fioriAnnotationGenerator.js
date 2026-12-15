/**
 * Fiorify — GEN-06: SAP Fiori Elements XML Annotation Generator
 *
 * Generates webapp/annotations/annotations.xml for OData V4 client-side
 * UI vocabulary enrichment matching GEN-05 CDS views.
 */

import { createFioriArtifact, FIORI_ARTIFACT_TYPES } from './fioriArtifactContract.js';
import { sanitizeActionName } from '../validation/inputGuardrails.js';
import { formatCdsViewName, formatChildCdsViewName } from '../abap/cdsViewEntityGenerator.js';
import { buildAppSpec } from '../spec/appSpecBuilder.js';
import { resolveActionLifecycleRules } from '../requirements/ruleSpecEngine.js';

export function generateFioriAnnotationsXml(project, architecture, uiConfig = {}) {
  const entities = project.dataModelSpec?.entities || [];
  const relationships = project.dataModelSpec?.relationships || [];
  const requirements = project.requirementsSpec?.items || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return null;

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const serviceName = formatCdsViewName('ZUI_', prefix).toUpperCase();
  const rootProjName = formatCdsViewName('ZC_', prefix);
  const fields = rootEntity.fields || [];
  const childEntities = entities.filter((e) => e.entityId !== rootEntity.entityId);
  const confirmedActions = requirements.filter((r) => r.status === 'CONFIRMED' && r.category === 'ACTION');

  const uiPrefs = {
    ...(project.requirementsSpec?.uiPreferences || {}),
    ...(uiConfig || {})
  };
  const floorplan = String(uiPrefs.floorplan || 'LIST_REPORT_OBJECT_PAGE').toUpperCase();
  const isWorklist = floorplan === 'WORKLIST';
  const isAnalytical = floorplan === 'ANALYTICAL_LIST_PAGE' || uiPrefs.viewMode === 'CHART_TABLE';
  const renamedLabels = uiPrefs.renamedLabels || {};
  const extraActions = Array.isArray(uiPrefs.customActions) ? uiPrefs.customActions : [];
  const resolveLabel = (f) => renamedLabels[f.name] || f.label || f.name;

  let xml = `<?xml version="1.0" encoding="utf-8"?>\n`;
  xml += `<edmx:Edmx xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx" Version="4.0">\n`;
  xml += `  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml">\n`;
  xml += `    <edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/>\n`;
  xml += `  </edmx:Reference>\n`;
  xml += `  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/UI.xml">\n`;
  xml += `    <edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/>\n`;
  xml += `  </edmx:Reference>\n`;
  xml += `  <edmx:DataServices>\n`;
  xml += `    <Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="${serviceName}.annotations">\n`;
  xml += `      <Annotations Target="${serviceName}.${rootEntity.name}">\n`;

  const cleanEntityTitle = (raw) => String(raw || 'Record').replace(/^Z_[IRC]_/i, '').replace(/^Z[IRC]_/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  const typeLabel = rootEntity.businessName || cleanEntityTitle(rootEntity.name);

  // UI.HeaderInfo
  xml += `        <Annotation Term="UI.HeaderInfo">\n`;
  xml += `          <Record Type="UI.HeaderInfoType">\n`;
  xml += `            <PropertyValue Property="TypeName" String="${typeLabel}"/>\n`;
  xml += `            <PropertyValue Property="TypeNamePlural" String="${/s$/i.test(typeLabel) ? typeLabel : `${typeLabel}s`}"/>\n`;
  const businessKeys = fields.filter((f) => f.isKey && !/uuid$/i.test(f.name || '') && f.type !== 'sysuuid_x16');
  const titleField = fields.find((f) => f.semanticRole === 'DOCUMENT_NUMBER')?.name
    || businessKeys[0]?.name
    || fields.find((f) => f.isKey)?.name
    || fields[0]?.name
    || 'ID';
  const descField = businessKeys[1]?.name
    || fields.find((f) => f.name !== titleField && !/uuid$/i.test(f.name || '') && f.type !== 'sysuuid_x16')?.name;
  xml += `            <PropertyValue Property="Title">\n`;
  xml += `              <Record Type="UI.DataField">\n`;
  xml += `                <PropertyValue Property="Value" Path="${titleField}"/>\n`;
  xml += `              </Record>\n`;
  xml += `            </PropertyValue>\n`;
  if (descField) {
    xml += `            <PropertyValue Property="Description">\n`;
    xml += `              <Record Type="UI.DataField">\n`;
    xml += `                <PropertyValue Property="Value" Path="${descField}"/>\n`;
    xml += `              </Record>\n`;
    xml += `            </PropertyValue>\n`;
  }
  xml += `          </Record>\n`;
  xml += `        </Annotation>\n\n`;

  // UI.SelectionFields (omitted for pure Worklist queues; exclude technical UUID keys)
  if (!isWorklist) {
    xml += `        <Annotation Term="UI.SelectionFields">\n`;
    xml += `          <Collection>\n`;
    const filterFields = fields
      .filter((f) => !/uuid$/i.test(f.name || '') && (
        f.semanticRole === 'DOCUMENT_NUMBER' ||
        f.semanticRole === 'STATUS' ||
        /company|fiscal|plant|org|status|type|date|year|number|code/i.test(f.name || '')
      ))
      .slice(0, 4);
    const fallbackFilters = fields.filter((f) => !/uuid$/i.test(f.name || '')).slice(0, 3);
    for (const ff of (filterFields.length > 0 ? filterFields : fallbackFilters)) {
      xml += `            <PropertyPath>${ff.name}</PropertyPath>\n`;
    }
    xml += `          </Collection>\n`;
    xml += `        </Annotation>\n\n`;
  }

  // Analytical Chart + KPI DataPoint + SelectionPresentationVariant for ALP
  if (isAnalytical || uiPrefs.kpiHeader) {
    const measureField = fields.find((f) => /DEC|CURR|INT|QUAN|NUM/i.test(String(f.abapType || f.edmType || '')))?.name || titleField;
    const dimField = fields.find((f) => f.semanticRole === 'STATUS' || f.name !== measureField)?.name || titleField;

    xml += `        <Annotation Term="UI.DataPoint" Qualifier="KPIPrimary">\n`;
    xml += `          <Record Type="UI.DataPointType">\n`;
    xml += `            <PropertyValue Property="Title" String="${rootEntity.businessName || rootEntity.name} Count"/>\n`;
    xml += `            <PropertyValue Property="Value" Path="${measureField}"/>\n`;
    xml += `            <PropertyValue Property="CriticalityCalculation">\n`;
    xml += `              <Record Type="UI.CriticalityCalculationType">\n`;
    xml += `                <PropertyValue Property="ImprovementDirection" EnumMember="UI.ImprovementDirectionType/Maximize"/>\n`;
    xml += `              </Record>\n`;
    xml += `            </PropertyValue>\n`;
    xml += `          </Record>\n`;
    xml += `        </Annotation>\n\n`;

    xml += `        <Annotation Term="UI.Chart" Qualifier="DefaultChart">\n`;
    xml += `          <Record Type="UI.ChartDefinitionType">\n`;
    xml += `            <PropertyValue Property="Title" String="${rootEntity.businessName || rootEntity.name} Analytics"/>\n`;
    xml += `            <PropertyValue Property="ChartType" EnumMember="UI.ChartType/Column"/>\n`;
    xml += `            <PropertyValue Property="Dimensions">\n`;
    xml += `              <Collection><PropertyPath>${dimField}</PropertyPath></Collection>\n`;
    xml += `            </PropertyValue>\n`;
    xml += `            <PropertyValue Property="Measures">\n`;
    xml += `              <Collection><PropertyPath>${measureField}</PropertyPath></Collection>\n`;
    xml += `            </PropertyValue>\n`;
    xml += `          </Record>\n`;
    xml += `        </Annotation>\n\n`;

    xml += `        <Annotation Term="UI.PresentationVariant" Qualifier="DefaultPV">\n`;
    xml += `          <Record Type="UI.PresentationVariantType">\n`;
    xml += `            <PropertyValue Property="Visualizations">\n`;
    xml += `              <Collection>\n`;
    xml += `                <AnnotationPath>@UI.Chart#DefaultChart</AnnotationPath>\n`;
    xml += `                <AnnotationPath>@UI.LineItem</AnnotationPath>\n`;
    xml += `              </Collection>\n`;
    xml += `            </PropertyValue>\n`;
    xml += `          </Record>\n`;
    xml += `        </Annotation>\n\n`;

    xml += `        <Annotation Term="UI.SelectionPresentationVariant" Qualifier="Default">\n`;
    xml += `          <Record Type="UI.SelectionPresentationVariantType">\n`;
    xml += `            <PropertyValue Property="PresentationVariant" Path="@UI.PresentationVariant#DefaultPV"/>\n`;
    xml += `          </Record>\n`;
    xml += `        </Annotation>\n\n`;
  }

  // UI.LineItem (includes confirmed RAP actions + Copilot actions)
  xml += `        <Annotation Term="UI.LineItem">\n`;
  xml += `          <Collection>\n`;
  const isCustomZ = project.generationMode === 'CUSTOM_EVIDENCE' || /^[ZY]/i.test(String(project.sourceTransactionCode || ''));
  const actionRules = resolveActionLifecycleRules(project, fields);
  const getActionTargetEntity = (title) => {
    const ar = actionRules.find((x) => String(x.actionLabel || '').toLowerCase() === String(title || '').toLowerCase());
    return ar?.targetEntity || rootEntity.name;
  };
  const resolvedActions = [];
  const childActionsMap = new Map();
  const seenActionNames = new Set();
  for (const act of [
    ...confirmedActions,
    ...extraActions.map((a) => ({
      title: typeof a === 'string' ? a : (a?.label || a?.title || a?.name || 'Action')
    }))
  ]) {
    const cleanTitle = String(act.title || 'Action').replace(/^(action|validation|determination)\s*:\s*/i, '').replace(/[^a-zA-Z0-9]/g, '');
    const actionName = isCustomZ ? sanitizeActionName(act.title) : `execute${cleanTitle}`.slice(0, 30);
    if (!actionName || seenActionNames.has(actionName.toUpperCase())) continue;
    seenActionNames.add(actionName.toUpperCase());
    const targetEnt = getActionTargetEntity(act.title);
    if (targetEnt !== rootEntity.name) {
      if (!childActionsMap.has(targetEnt)) childActionsMap.set(targetEnt, []);
      childActionsMap.get(targetEnt).push({ label: act.title, actionName });
      continue;
    }
    resolvedActions.push({ label: act.title, actionName });
    if (isWorklist) {
      xml += `            <Record Type="UI.DataFieldForAction">\n`;
      xml += `              <PropertyValue Property="Label" String="${act.title}"/>\n`;
      xml += `              <PropertyValue Property="Action" String="${serviceName}.${actionName}"/>\n`;
      xml += `              <PropertyValue Property="Determining" Bool="false"/>\n`;
      xml += `            </Record>\n`;
    }
  }
  const appSpec = buildAppSpec(project);
  const calcTargetFields = new Set(
    (appSpec?.rules || [])
      .filter((r) => r.type === 'FORMULA' && r.targetField)
      .map((r) => r.targetField)
  );
  const visibleCols = Array.isArray(uiPrefs.visibleColumns) && uiPrefs.visibleColumns.length > 0
    ? fields.filter((f) => uiPrefs.visibleColumns.includes(f.name) || calcTargetFields.has(f.name))
    : fields.filter((f) => !/uuid$/i.test(f.name || ''));
  const rawLineItemFields = visibleCols.length > 0 ? visibleCols : fields;
  const lineItemFields = rawLineItemFields;
  for (const f of lineItemFields) {
    xml += `            <Record Type="UI.DataField">\n`;
    xml += `              <PropertyValue Property="Value" Path="${f.name}"/>\n`;
    xml += `              <PropertyValue Property="Label" String="${resolveLabel(f)}"/>\n`;
    if (f.semanticRole === 'STATUS' || /status|state/i.test(f.name)) {
      xml += `              <PropertyValue Property="Criticality" Int="3"/>\n`;
    }
    xml += `            </Record>\n`;
  }
  xml += `          </Collection>\n`;
  xml += `        </Annotation>\n\n`;

  // UI.Identification (Object Page header actions for Fiori Elements)
  if (resolvedActions.length > 0) {
    xml += `        <Annotation Term="UI.Identification">\n`;
    xml += `          <Collection>\n`;
    for (const act of resolvedActions) {
      xml += `            <Record Type="UI.DataFieldForAction">\n`;
      xml += `              <PropertyValue Property="Label" String="${act.label}"/>\n`;
      xml += `              <PropertyValue Property="Action" String="${serviceName}.${act.actionName}"/>\n`;
      xml += `            </Record>\n`;
    }
    xml += `          </Collection>\n`;
    xml += `        </Annotation>\n\n`;
  }

  // Enterprise Object Page KPI DataPoints
  const amountKpiField = fields.find((f) => f.type === 'abap.curr' || f.semanticRole === 'AMOUNT' || /amount|total|value|price/i.test(f.name || ''));
  const statusKpiField = fields.find((f) => f.semanticRole === 'STATUS' || /status|state/i.test(f.name || ''));

  if (amountKpiField) {
    xml += `        <Annotation Term="UI.DataPoint" Qualifier="HeaderAmountKPI">\n`;
    xml += `          <Record Type="UI.DataPointType">\n`;
    xml += `            <PropertyValue Property="Title" String="${resolveLabel(amountKpiField)}"/>\n`;
    xml += `            <PropertyValue Property="Value" Path="${amountKpiField.name}"/>\n`;
    xml += `          </Record>\n`;
    xml += `        </Annotation>\n\n`;
  }
  if (statusKpiField) {
    xml += `        <Annotation Term="UI.DataPoint" Qualifier="HeaderStatusKPI">\n`;
    xml += `          <Record Type="UI.DataPointType">\n`;
    xml += `            <PropertyValue Property="Title" String="${resolveLabel(statusKpiField)}"/>\n`;
    xml += `            <PropertyValue Property="Value" Path="${statusKpiField.name}"/>\n`;
    xml += `            <PropertyValue Property="Criticality" Int="3"/>\n`;
    xml += `          </Record>\n`;
    xml += `        </Annotation>\n\n`;
  }

  // UI.HeaderFacets (KPI Header Cards + Summary)
  xml += `        <Annotation Term="UI.HeaderFacets">\n`;
  xml += `          <Collection>\n`;
  if (amountKpiField) {
    xml += `            <Record Type="UI.ReferenceFacet">\n`;
    xml += `              <PropertyValue Property="ID" String="HeaderAmountKPIFacet"/>\n`;
    xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.DataPoint#HeaderAmountKPI"/>\n`;
    xml += `            </Record>\n`;
  }
  if (statusKpiField) {
    xml += `            <Record Type="UI.ReferenceFacet">\n`;
    xml += `              <PropertyValue Property="ID" String="HeaderStatusKPIFacet"/>\n`;
    xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.DataPoint#HeaderStatusKPI"/>\n`;
    xml += `            </Record>\n`;
  }
  xml += `            <Record Type="UI.ReferenceFacet">\n`;
  xml += `              <PropertyValue Property="ID" String="HeaderSummaryFacet"/>\n`;
  xml += `              <PropertyValue Property="Label" String="Overview"/>\n`;
  xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#HeaderOrg"/>\n`;
  xml += `            </Record>\n`;
  xml += `          </Collection>\n`;
  xml += `        </Annotation>\n\n`;

  // Multi-Section Object Page UI.Facets (driven by appSpec.sections when available)
  const specSections = (appSpec?.sections || []).filter((s) => Array.isArray(s.fields) && s.fields.length > 0);
  const TECH_FIELD_NAMES = new Set(['CreatedBy', 'CreatedAt', 'LastChangedBy', 'LastChangedAt', 'LocalLastChangedAt']);
  const nonTechFields = fields.filter((f) => !TECH_FIELD_NAMES.has(f.name) && !/uuid$/i.test(f.name || '') && f.type !== 'sysuuid_x16');
  const finDateFields = nonTechFields.filter((f) =>
    f.type === 'abap.curr' || f.type === 'abap.cuky' || f.type === 'abap.quan' || f.type === 'abap.unit' ||
    f.type === 'abap.int4' || f.type === 'abap.int8' || f.type === 'abap.dec' || f.type === 'abap.dats' ||
    /amount|curr|date|price|qty|quantity|capacity|seats|occupied|free|pct|percent|fare/i.test(f.name || '')
  );
  const finSet = new Set(finDateFields.map((f) => f.name));
  const headerOrgFields = nonTechFields.filter((f) => !finSet.has(f.name));

  xml += `        <Annotation Term="UI.Facets">\n`;
  xml += `          <Collection>\n`;
  if (specSections.length > 1) {
    for (let sIdx = 0; sIdx < specSections.length; sIdx++) {
      const sec = specSections[sIdx];
      const qual = String(sec.id || `Section${sIdx + 1}`).replace(/[^A-Za-z0-9]/g, '') || `Section${sIdx + 1}`;
      const secLabel = String(sec.label || sec.id || `Section ${sIdx + 1}`).replace(/&/g, '&amp;');
      xml += `            <Record Type="UI.ReferenceFacet">\n`;
      xml += `              <PropertyValue Property="ID" String="${qual}Facet"/>\n`;
      xml += `              <PropertyValue Property="Label" String="${secLabel}"/>\n`;
      xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#${qual}"/>\n`;
      xml += `            </Record>\n`;
    }
  } else {
    xml += `            <Record Type="UI.ReferenceFacet">\n`;
    xml += `              <PropertyValue Property="ID" String="HeaderOrgFacet"/>\n`;
    xml += `              <PropertyValue Property="Label" String="General"/>\n`;
    xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#HeaderOrg"/>\n`;
    xml += `            </Record>\n`;
    if (finDateFields.length > 0) {
      xml += `            <Record Type="UI.ReferenceFacet">\n`;
      xml += `              <PropertyValue Property="ID" String="FinancialsDatesFacet"/>\n`;
      xml += `              <PropertyValue Property="Label" String="Capacity &amp; Amounts"/>\n`;
      xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#FinancialsDates"/>\n`;
      xml += `            </Record>\n`;
    }
  }
  for (const child of childEntities) {
    const compRel = relationships.find((r) => r.sourceEntityId === rootEntity.entityId && r.targetEntityId === child.entityId);
    const navProp = compRel ? (compRel.name.startsWith('_') ? compRel.name : `_${compRel.name}`) : `_${child.name}`;
    xml += `            <Record Type="UI.ReferenceFacet">\n`;
    xml += `              <PropertyValue Property="ID" String="${child.name}Facet"/>\n`;
    xml += `              <PropertyValue Property="Label" String="${child.businessName || child.name}"/>\n`;
    xml += `              <PropertyValue Property="Target" AnnotationPath="${navProp}/@UI.LineItem"/>\n`;
    xml += `            </Record>\n`;
  }
  xml += `            <Record Type="UI.ReferenceFacet">\n`;
  xml += `              <PropertyValue Property="ID" String="AdminAuditFacet"/>\n`;
  xml += `              <PropertyValue Property="Label" String="Audit Trail"/>\n`;
  xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#AdminAudit"/>\n`;
  xml += `            </Record>\n`;
  xml += `          </Collection>\n`;
  xml += `        </Annotation>\n\n`;

  const emitFieldGroup = (qualifier, grpFields) => {
    let fg = `        <Annotation Term="UI.FieldGroup" Qualifier="${qualifier}">\n`;
    fg += `          <Record Type="UI.FieldGroupType">\n`;
    fg += `            <PropertyValue Property="Data">\n`;
    fg += `              <Collection>\n`;
    for (const f of grpFields) {
      fg += `                <Record Type="UI.DataField">\n`;
      fg += `                  <PropertyValue Property="Value" Path="${f.name}"/>\n`;
      fg += `                  <PropertyValue Property="Label" String="${resolveLabel(f)}"/>\n`;
      fg += `                </Record>\n`;
    }
    fg += `              </Collection>\n`;
    fg += `            </PropertyValue>\n`;
    fg += `          </Record>\n`;
    fg += `        </Annotation>\n`;
    return fg;
  };

  xml += emitFieldGroup('HeaderOrg', headerOrgFields.length > 0 ? headerOrgFields : fields);
  if (specSections.length > 1) {
    const fieldByName = new Map(fields.map((f) => [f.name, f]));
    for (let sIdx = 0; sIdx < specSections.length; sIdx++) {
      const sec = specSections[sIdx];
      const qual = String(sec.id || `Section${sIdx + 1}`).replace(/[^A-Za-z0-9]/g, '') || `Section${sIdx + 1}`;
      if (qual === 'HeaderOrg') continue;
      const grpFields = sec.fields.map((fn) => fieldByName.get(fn) || { name: fn, label: fn });
      xml += emitFieldGroup(qual, grpFields);
    }
  } else if (finDateFields.length > 0) {
    xml += emitFieldGroup('FinancialsDates', finDateFields);
  }
  xml += emitFieldGroup('AdminAudit', [
    { name: 'CreatedBy', label: 'Created By' },
    { name: 'CreatedAt', label: 'Created At' },
    { name: 'LastChangedBy', label: 'Last Changed By' },
    { name: 'LastChangedAt', label: 'Last Changed At' }
  ]);

  xml += `      </Annotations>\n`;

  // Common.Label annotations for Filter Bar (SelectionFields) & Properties (+ read-only for calculated fields)
  for (const f of fields) {
    const lbl = resolveLabel(f);
    xml += `      <Annotations Target="${serviceName}.${rootEntity.name}/${f.name}">\n`;
    xml += `        <Annotation Term="Common.Label" String="${lbl}"/>\n`;
    if (f.type === 'sysuuid_x16' || /uuid$/i.test(f.name || '')) {
      xml += `        <Annotation Term="UI.Hidden" Bool="true"/>\n`;
    }
    if (calcTargetFields.has(f.name) || f.readOnly) {
      xml += `        <Annotation Term="Core.Computed" Bool="true"/>\n`;
    }
    xml += `      </Annotations>\n`;
  }

  // Child Entity Annotations (UI.HeaderInfo + UI.LineItem + UI.Facets + UI.FieldGroup for Object Page)
  for (const child of childEntities) {
    const childProjName = formatChildCdsViewName('ZC_', prefix, child.name);
    const childFields = child.fields || [];
    const childNonTechFields = childFields.filter((cf) => !TECH_FIELD_NAMES.has(cf.name) && !/uuid$/i.test(cf.name || '') && cf.type !== 'sysuuid_x16');
    const childTitle = childFields.find((f) => f.isKey)?.name || childFields[0]?.name || 'ID';

    xml += `      <Annotations Target="${serviceName}.${child.name}">\n`;
    xml += `        <Annotation Term="UI.HeaderInfo">\n`;
    xml += `          <Record Type="UI.HeaderInfoType">\n`;
    const childTitleLabel = child.businessName || child.name;
    xml += `            <PropertyValue Property="TypeName" String="${childTitleLabel}"/>\n`;
    xml += `            <PropertyValue Property="TypeNamePlural" String="${/s$/i.test(childTitleLabel) ? childTitleLabel : `${childTitleLabel}s`}"/>\n`;
    xml += `            <PropertyValue Property="Title">\n`;
    xml += `              <Record Type="UI.DataField"><PropertyValue Property="Value" Path="${childTitle}"/></Record>\n`;
    xml += `            </PropertyValue>\n`;
    xml += `          </Record>\n`;
    xml += `        </Annotation>\n`;
    xml += `        <Annotation Term="UI.LineItem">\n`;
    xml += `          <Collection>\n`;
    for (const cAct of (childActionsMap.get(child.name) || [])) {
      xml += `            <Record Type="UI.DataFieldForAction">\n`;
      xml += `              <PropertyValue Property="Label" String="${cAct.label}"/>\n`;
      xml += `              <PropertyValue Property="Action" String="${serviceName}.${cAct.actionName}"/>\n`;
      xml += `            </Record>\n`;
    }
    for (const cf of (childNonTechFields.length > 0 ? childNonTechFields : childFields)) {
      xml += `            <Record Type="UI.DataField">\n`;
      xml += `              <PropertyValue Property="Value" Path="${cf.name}"/>\n`;
      xml += `              <PropertyValue Property="Label" String="${cf.label || cf.name}"/>\n`;
      xml += `            </Record>\n`;
    }
    xml += `          </Collection>\n`;
    xml += `        </Annotation>\n`;
    xml += `        <Annotation Term="UI.Facets">\n`;
    xml += `          <Collection>\n`;
    xml += `            <Record Type="UI.ReferenceFacet">\n`;
    xml += `              <PropertyValue Property="ID" String="${child.name}GeneralFacet"/>\n`;
    xml += `              <PropertyValue Property="Label" String="General"/>\n`;
    xml += `              <PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#General"/>\n`;
    xml += `            </Record>\n`;
    xml += `          </Collection>\n`;
    xml += `        </Annotation>\n`;
    xml += emitFieldGroup('General', childNonTechFields.length > 0 ? childNonTechFields : childFields);
    xml += `      </Annotations>\n`;
  }

  xml += `    </Schema>\n`;
  xml += `  </edmx:DataServices>\n`;
  xml += `</edmx:Edmx>\n`;

  const confirmedReqIds = requirements
    .filter((r) => r.status === 'CONFIRMED')
    .map((r) => r.requirementId);

  return createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_ANNOTATIONS_XML,
    objectName: 'annotations.xml',
    filePath: 'webapp/annotations/annotations.xml',
    content: xml,
    language: 'XML',
    sourceEntityIds: entities.map((e) => e.entityId),
    sourceRequirementIds: confirmedReqIds,
    dependencies: [serviceName]
  });
}
