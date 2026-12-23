/**
 * Modular annotation.xml emitter for AppBlueprint v2.
 * Single-owner UI.* annotations targeting SELF.<EntitySet>Type.
 * Uses FULL OData V4 service namespace on UI.DataFieldForAction so parameter dialogs always open.
 */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

export function emitAnnotationXml(bp) {
  const ns = bp.exportContract.service.metadataNamespace;
  const T = (set) => `SELF.${set}Type`;
  const entByName = new Map(bp.entities.map((e) => [e.name, e]));
  const fieldOf = (ent, name) => ent.fields.find((f) => f.name === name);

  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">',
    '  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>',
    '  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/UI.xml"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>',
    '  <edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Core.V1.xml"><edmx:Include Namespace="Org.OData.Core.V1" Alias="Core"/></edmx:Reference>',
    `  <edmx:Reference Uri="${bp.exportContract.service.url}$metadata"><edmx:Include Namespace="${ns}" Alias="SELF"/></edmx:Reference>`,
    '  <edmx:DataServices>',
    '    <Schema Namespace="local" xmlns="http://docs.oasis-open.org/odata/ns/edm">',
  ];

  const dataFieldXml = (ent, fieldName, importance = null) => {
    const f = fieldOf(ent, fieldName);
    const crit = f?.criticality?.field ? `<PropertyValue Property="Criticality" Path="${f.criticality.field}"/>` : '';
    const imp = importance ? `<Annotation Term="UI.Importance" EnumMember="UI.ImportanceType/${importance}"/>` : '';
    return `<Record Type="UI.DataField"><PropertyValue Property="Value" Path="${fieldName}"/>${crit}${imp}</Record>`;
  };

  // Field-level UI.* & Common.* annotations
  for (const ent of bp.entities) {
    const t = T(ent.entitySet);
    const explicitSemKeys = ent.fields.filter((f) => f.semanticKey).map((f) => f.name);
    const fallbackSemKey = explicitSemKeys.length === 0
      ? ent.fields.find((f) => !f.key && !f.hidden && !/uuid$/i.test(f.name) && f.edmType === 'Edm.String')?.name
      : null;
    const semKeys = explicitSemKeys.length ? explicitSemKeys : (fallbackSemKey ? [fallbackSemKey] : []);
    if (semKeys.length) {
      lines.push(`      <Annotations Target="${t}"><Annotation Term="Common.SemanticKey"><Collection>${semKeys.map((k) => `<PropertyPath>${k}</PropertyPath>`).join('')}</Collection></Annotation></Annotations>`);
    }
    for (const f of ent.fields) {
      const items = [];
      if (f.hidden) items.push('<Annotation Term="UI.Hidden"/>');
      if (f.multiline) items.push('<Annotation Term="UI.MultiLineText"/>');
      if (f.placeholder) items.push(`<Annotation Term="UI.Placeholder" String="${esc(f.placeholder)}"/>`);
      if (f.textField) {
        const arr = f.textArrangement ? `<Annotation Term="UI.TextArrangement" EnumMember="UI.TextArrangementType/${f.textArrangement}"/>` : '';
        items.push(`<Annotation Term="Common.Text" Path="${f.textField}">${arr}</Annotation>`);
      }
      if (items.length) lines.push(`      <Annotations Target="${t}/${f.name}">${items.join('')}</Annotations>`);
    }
    if (bp.ux.draft?.enabled) {
      for (const df of ['IsActiveEntity', 'HasActiveEntity', 'HasDraftEntity']) {
        lines.push(`      <Annotations Target="${t}/${df}"><Annotation Term="UI.Hidden"/></Annotations>`);
      }
    }
  }

  // Value Helps (Dialog + FixedValues + Dependent In + Out + Optional Validation) — Task 3.3 sanitized entity lookup
  const sanitizeEntKey = (s) => String(s || '').replace(/^Z_?[IC]_/i, '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  const rootEntFallback = bp.entities.find((e) => e.role === 'root') || bp.entities[0] || null;
  for (const vh of bp.valueHelps || []) {
    const usages = Array.isArray(vh.usedBy) && vh.usedBy.length > 0
      ? vh.usedBy
      : (rootEntFallback ? [{ entity: rootEntFallback.name, field: vh.keyField }] : []);
    for (const u of usages) {
      const targetKey = sanitizeEntKey(u.entity);
      const ent =
        entByName.get(u.entity) ||
        bp.entities.find((e) => sanitizeEntKey(e.name) === targetKey || sanitizeEntKey(e.entitySet) === targetKey) ||
        rootEntFallback;
      if (!ent) continue;
      const params = [
        `<Record Type="Common.ValueListParameterInOut"><PropertyValue Property="LocalDataProperty" PropertyPath="${u.field}"/><PropertyValue Property="ValueListProperty" String="${vh.keyField}"/></Record>`,
        ...(u.in || []).map((m) => `<Record Type="Common.ValueListParameterIn"><PropertyValue Property="LocalDataProperty" PropertyPath="${m.local}"/><PropertyValue Property="ValueListProperty" String="${m.help}"/></Record>`),
        ...(u.out || []).map((m) => `<Record Type="Common.ValueListParameterOut"><PropertyValue Property="LocalDataProperty" PropertyPath="${m.local}"/><PropertyValue Property="ValueListProperty" String="${m.help}"/></Record>`),
        ...vh.fields
          .filter((vf) => vf.name !== vh.keyField && !(u.in || []).some((m) => m.help === vf.name) && !(u.out || []).some((m) => m.help === vf.name))
          .map((vf) => `<Record Type="Common.ValueListParameterDisplayOnly"><PropertyValue Property="ValueListProperty" String="${vf.name}"/></Record>`),
      ];
      lines.push(
        `      <Annotations Target="${T(ent.entitySet)}/${u.field}">`,
        vh.fixedValues ? '        <Annotation Term="Common.ValueListWithFixedValues" Bool="true"/>' : '',
        vh.validateOnInput ? '        <Annotation Term="Common.ValueListForValidation" String=""/>' : '',
        `        <Annotation Term="Common.ValueList"><Record Type="Common.ValueListType"><PropertyValue Property="Label" String="${esc(vh.label)}"/><PropertyValue Property="CollectionPath" String="${vh.entitySet}"/><PropertyValue Property="Parameters"><Collection>${params.join('')}</Collection></PropertyValue></Record></Annotation>`,
        '      </Annotations>'
      );
    }
    if (vh.textField) {
      lines.push(`      <Annotations Target="${T(vh.entitySet)}/${vh.keyField}"><Annotation Term="Common.Text" Path="${vh.textField}"><Annotation Term="UI.TextArrangement" EnumMember="UI.TextArrangementType/TextFirst"/></Annotation></Annotations>`);
    }
  }

  // Action Annotations (full service namespace, SideEffects, IsActionCritical, ParameterDefaultValue)
  for (const act of bp.actions || []) {
    const ent = entByName.get(act.entity);
    if (!ent) continue;
    const sig = `${ns}.${act.name}(${T(ent.entitySet)})`;
    const items = [];
    if (act.critical) items.push('<Annotation Term="Common.IsActionCritical" Bool="true"/>');
    if (act.sideEffects?.length) {
      const props = act.sideEffects.filter((s) => !s.startsWith('_'));
      const navs = act.sideEffects.filter((s) => s.startsWith('_'));
      items.push(
        `<Annotation Term="Common.SideEffects" Qualifier="${act.name}"><Record>` +
          (props.length ? `<PropertyValue Property="TargetProperties"><Collection>${props.map((p) => `<String>_it/${p}</String>`).join('')}</Collection></PropertyValue>` : '') +
          (navs.length ? `<PropertyValue Property="TargetEntities"><Collection>${navs.map((n) => `<NavigationPropertyPath>_it/${n}</NavigationPropertyPath>`).join('')}</Collection></PropertyValue>` : '') +
          '</Record></Annotation>'
      );
    }
    if (items.length) lines.push(`      <Annotations Target="${sig}">${items.join('')}</Annotations>`);
    for (const p of act.parameters || []) {
      const pi = [];
      if (p.multiline) pi.push('<Annotation Term="UI.MultiLineText"/>');
      if (p.defaultFrom && p.defaultFrom !== '$today') {
        pi.push(`<Annotation Term="UI.ParameterDefaultValue" Path="_it/${p.defaultFrom}"/>`);
      }
      if (pi.length) lines.push(`      <Annotations Target="${sig}/${p.name}">${pi.join('')}</Annotations>`);
    }
  }

  // List Report / ALP Annotations
  const lr = bp.ux.listReport;
  const lrEnt = entByName.get(lr.entity);
  const lrActionBtns = (lr.actions || []).map((aName) => {
    const a = (bp.actions || []).find((x) => x.name === aName);
    if (!a) return '';
    return `<Record Type="UI.DataFieldForAction"><PropertyValue Property="Label" String="${esc(a.label)}"/><PropertyValue Property="Action" String="${ns}.${a.name}"/></Record>`;
  }).join('');

  lines.push(`      <Annotations Target="${T(lrEnt.entitySet)}">`);
  lines.push(`        <Annotation Term="UI.SelectionFields"><Collection>${lr.selectionFields.map((f) => `<PropertyPath>${f}</PropertyPath>`).join('')}</Collection></Annotation>`);
  lines.push(`        <Annotation Term="UI.LineItem"><Collection>${lrActionBtns}${lr.columns.map((c) => dataFieldXml(lrEnt, c.field, c.importance)).join('')}</Collection></Annotation>`);

  if (lr.chart?.enabled && lr.chart.dimension && lr.chart.measure) {
    lines.push(
      `        <Annotation Term="UI.Chart" Qualifier="DefaultChart"><Record Type="UI.ChartDefinitionType">` +
        `<PropertyValue Property="ChartType" EnumMember="UI.ChartType/${lr.chart.type || 'Column'}"/>` +
        `<PropertyValue Property="Dimensions"><Collection><PropertyPath>${lr.chart.dimension}</PropertyPath></Collection></PropertyValue>` +
        `<PropertyValue Property="Measures"><Collection><PropertyPath>${lr.chart.measure}</PropertyPath></Collection></PropertyValue>` +
        '</Record></Annotation>'
    );
  }

  for (const v of lr.views || []) {
    const selOpts = (v.filters || []).map((flt) =>
      `<Record Type="UI.SelectOptionType"><PropertyValue Property="PropertyName" PropertyPath="${flt.field}"/><PropertyValue Property="Ranges"><Collection>${flt.values.map((val) => `<Record Type="UI.SelectionRangeType"><PropertyValue Property="Sign" EnumMember="UI.SelectionRangeSignType/I"/><PropertyValue Property="Option" EnumMember="UI.SelectionRangeOptionType/EQ"/><PropertyValue Property="Low" String="${esc(val)}"/></Record>`).join('')}</Collection></PropertyValue></Record>`
    ).join('');
    const viz = lr.chart?.enabled
      ? '<AnnotationPath>@UI.Chart#DefaultChart</AnnotationPath><AnnotationPath>@UI.LineItem</AnnotationPath>'
      : '<AnnotationPath>@UI.LineItem</AnnotationPath>';
    lines.push(
      `        <Annotation Term="UI.SelectionVariant" Qualifier="${v.key}"><Record><PropertyValue Property="Text" String="${esc(v.label)}"/><PropertyValue Property="SelectOptions"><Collection>${selOpts}</Collection></PropertyValue></Record></Annotation>`,
      `        <Annotation Term="UI.PresentationVariant" Qualifier="${v.key}"><Record><PropertyValue Property="Text" String="${esc(v.label)}"/><PropertyValue Property="SortOrder"><Collection><Record Type="Common.SortOrderType"><PropertyValue Property="Property" PropertyPath="${lr.defaultSort.field}"/><PropertyValue Property="Descending" Bool="${lr.defaultSort.descending}"/></Record></Collection></PropertyValue><PropertyValue Property="Visualizations"><Collection>${viz}</Collection></PropertyValue></Record></Annotation>`,
      `        <Annotation Term="UI.SelectionPresentationVariant" Qualifier="${v.key}"><Record><PropertyValue Property="Text" String="${esc(v.label)}"/><PropertyValue Property="SelectionVariant" Path="@UI.SelectionVariant#${v.key}"/><PropertyValue Property="PresentationVariant" Path="@UI.PresentationVariant#${v.key}"/></Record></Annotation>`
    );
  }
  lines.push('      </Annotations>');

  // Object Page Annotations
  for (const p of bp.ux.objectPages || []) {
    const ent = entByName.get(p.entity);
    if (!ent) continue;
    const descXml = p.descriptionField
      ? `<PropertyValue Property="Description"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="${p.descriptionField}"/></Record></PropertyValue>`
      : '';
    lines.push(`      <Annotations Target="${T(ent.entitySet)}">`);
    lines.push(`        <Annotation Term="UI.HeaderInfo"><Record><PropertyValue Property="TypeName" String="${esc(ent.label)}"/><PropertyValue Property="TypeNamePlural" String="${esc(ent.labelPlural)}"/><PropertyValue Property="Title"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="${p.titleField}"/></Record></PropertyValue>${descXml}</Record></Annotation>`);

    if (p.headerActions?.length) {
      const idRecs = p.headerActions.map((aName) => {
        const a = (bp.actions || []).find((x) => x.name === aName);
        if (!a) return '';
        const crit = a.emphasis === 'positive'
          ? '<PropertyValue Property="Criticality" EnumMember="UI.CriticalityType/Positive"/>'
          : a.emphasis === 'negative'
          ? '<PropertyValue Property="Criticality" EnumMember="UI.CriticalityType/Negative"/>'
          : '';
        return `<Record Type="UI.DataFieldForAction"><PropertyValue Property="Label" String="${esc(a.label)}"/><PropertyValue Property="Action" String="${ns}.${a.name}"/>${crit}</Record>`;
      }).join('');
      lines.push(`        <Annotation Term="UI.Identification"><Collection>${idRecs}</Collection></Annotation>`);
    }

    const hfRecs = [];
    for (const hf of p.headerFacets || []) {
      if (hf.kind === 'dataPoint') {
        const f = fieldOf(ent, hf.fields[0]);
        if (!f) continue;
        const crit = f.criticality?.field ? `<PropertyValue Property="Criticality" Path="${f.criticality.field}"/>` : '';
        lines.push(`        <Annotation Term="UI.DataPoint" Qualifier="${hf.id}"><Record><PropertyValue Property="Value" Path="${f.name}"/><PropertyValue Property="Title" String="${esc(hf.label)}"/>${crit}</Record></Annotation>`);
        hfRecs.push(`<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${hf.id}"/><PropertyValue Property="Label" String="${esc(hf.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.DataPoint#${hf.id}"/></Record>`);
      } else {
        lines.push(`        <Annotation Term="UI.FieldGroup" Qualifier="${hf.id}"><Record><PropertyValue Property="Data"><Collection>${hf.fields.map((fn) => dataFieldXml(ent, fn)).join('')}</Collection></PropertyValue></Record></Annotation>`);
        hfRecs.push(`<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${hf.id}"/><PropertyValue Property="Label" String="${esc(hf.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#${hf.id}"/></Record>`);
      }
    }
    if (hfRecs.length) lines.push(`        <Annotation Term="UI.HeaderFacets"><Collection>${hfRecs.join('')}</Collection></Annotation>`);

    const facetRecs = [];
    const childQueue = [];
    for (const s of p.sections || []) {
      if (s.groups?.length === 1) {
        const g = s.groups[0];
        lines.push(`        <Annotation Term="UI.FieldGroup" Qualifier="${g.id}"><Record><PropertyValue Property="Label" String="${esc(g.label)}"/><PropertyValue Property="Data"><Collection>${g.fields.map((fn) => dataFieldXml(ent, fn)).join('')}</Collection></PropertyValue></Record></Annotation>`);
        facetRecs.push(`<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${s.id}"/><PropertyValue Property="Label" String="${esc(s.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#${g.id}"/></Record>`);
      } else if (s.groups?.length > 1) {
        const sub = [];
        for (const g of s.groups) {
          lines.push(`        <Annotation Term="UI.FieldGroup" Qualifier="${g.id}"><Record><PropertyValue Property="Label" String="${esc(g.label)}"/><PropertyValue Property="Data"><Collection>${g.fields.map((fn) => dataFieldXml(ent, fn)).join('')}</Collection></PropertyValue></Record></Annotation>`);
          sub.push(`<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${g.id}"/><PropertyValue Property="Label" String="${esc(g.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#${g.id}"/></Record>`);
        }
        facetRecs.push(`<Record Type="UI.CollectionFacet"><PropertyValue Property="ID" String="${s.id}"/><PropertyValue Property="Label" String="${esc(s.label)}"/><PropertyValue Property="Facets"><Collection>${sub.join('')}</Collection></PropertyValue></Record>`);
      } else if (s.table) {
        const comp = (ent.compositions || []).find((c) => c.navigation === s.table.navigation);
        const childEnt = comp ? entByName.get(comp.entity) : null;
        if (!childEnt) continue;
        facetRecs.push(`<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${s.id}"/><PropertyValue Property="Label" String="${esc(s.label)}"/><PropertyValue Property="Target" AnnotationPath="${s.table.navigation}/@UI.LineItem"/></Record>`);
        childQueue.push({
          target: T(childEnt.entitySet),
          xml: `<Annotation Term="UI.LineItem"><Collection>${s.table.columns.map((c) => dataFieldXml(childEnt, c.field, c.importance)).join('')}</Collection></Annotation>`,
        });
      }
    }
    lines.push(`        <Annotation Term="UI.Facets"><Collection>${facetRecs.join('')}</Collection></Annotation>`);
    lines.push('      </Annotations>');

    for (const q of childQueue) {
      lines.push(`      <Annotations Target="${q.target}">${q.xml}</Annotations>`);
    }
  }

  lines.push('    </Schema>', '  </edmx:DataServices>', '</edmx:Edmx>', '');
  return lines.filter((l) => l !== '').join('\n') + '\n';
}
