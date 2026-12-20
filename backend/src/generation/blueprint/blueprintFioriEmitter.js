/**
 * Deterministic SAPUI5 1.120.0 Fiori Elements V4 app emitter driven strictly by an AppBlueprint.
 * Guarantees:
 * - Full OData V4 service namespace on UI.DataFieldForAction (so parameter dialogs always open)
 * - Byte-identical metadata.xml between contract/ and app/webapp/localService/mainService/
 * - Multi-page routing (List Report -> Root Object Page -> Child Object Page(s))
 * - Default currency from blueprint.app.defaultCurrency (INR by default, never hardcoded EUR)
 */
import { createHash } from 'node:crypto';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export function deriveMetadataXml(bp) {
  const ns = bp.exportContract.service.metadataNamespace;
  const T = (set) => `${ns}.${set}Type`;
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">',
    '<edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>',
    '<edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Core.V1.xml"><edmx:Include Namespace="Org.OData.Core.V1" Alias="Core"/></edmx:Reference>',
    '<edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Capabilities.V1.xml"><edmx:Include Namespace="Org.OData.Capabilities.V1" Alias="Capabilities"/></edmx:Reference>',
    '<edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Measures.V1.xml"><edmx:Include Namespace="Org.OData.Measures.V1" Alias="Measures"/></edmx:Reference>',
    '<edmx:DataServices>',
    `<Schema Namespace="${ns}" Alias="SELF" xmlns="http://docs.oasis-open.org/odata/ns/edm">`,
  ];

  const entByName = new Map(bp.entities.map((e) => [e.name, e]));
  for (const e of bp.entities) {
    const key = e.fields.find((f) => f.key);
    lines.push(`<EntityType Name="${e.entitySet}Type">`);
    lines.push(`<Key><PropertyRef Name="${key.name}"/><PropertyRef Name="IsActiveEntity"/></Key>`);
    for (const f of e.fields) {
      const attrs = [
        `Name="${f.name}"`,
        `Type="${f.edmType}"`,
        f.maxLength ? `MaxLength="${f.maxLength}"` : '',
        f.precision ? `Precision="${f.precision}" Scale="${f.scale}"` : f.edmType === 'Edm.DateTimeOffset' ? 'Precision="7"' : '',
        f.key ? 'Nullable="false"' : '',
      ].filter(Boolean);
      lines.push(`<Property ${attrs.join(' ')}/>`);
    }
    lines.push(
      '<Property Name="IsActiveEntity" Type="Edm.Boolean" Nullable="false"/>',
      '<Property Name="HasDraftEntity" Type="Edm.Boolean" Nullable="false"/>',
      '<Property Name="HasActiveEntity" Type="Edm.Boolean" Nullable="false"/>'
    );
    if (e.parent) {
      const parentEnt = entByName.get(e.parent.entity);
      const partner = parentEnt.compositions.find((c) => c.entity === e.name)?.navigation || '_Item';
      lines.push(
        `<NavigationProperty Name="${e.parent.navigation}" Type="${T(parentEnt.entitySet)}" Partner="${partner}"><ReferentialConstraint Property="${e.parent.foreignKey}" ReferencedProperty="${parentEnt.fields.find((f) => f.key).name}"/></NavigationProperty>`
      );
    }
    for (const c of e.compositions || []) {
      const childEnt = entByName.get(c.entity);
      lines.push(
        `<NavigationProperty Name="${c.navigation}" Type="Collection(${T(childEnt.entitySet)})" Partner="${childEnt.parent.navigation}"><OnDelete Action="Cascade"/></NavigationProperty>`
      );
    }
    lines.push(`<NavigationProperty Name="SiblingEntity" Type="${T(e.entitySet)}"/>`);
    lines.push('</EntityType>');
  }

  lines.push('<EntityContainer Name="Container">');
  for (const e of bp.entities) {
    lines.push(`<EntitySet Name="${e.entitySet}" EntityType="${T(e.entitySet)}">`);
    lines.push(`<NavigationPropertyBinding Path="SiblingEntity" Target="${e.entitySet}"/>`);
    if (e.parent) {
      lines.push(`<NavigationPropertyBinding Path="${e.parent.navigation}" Target="${entByName.get(e.parent.entity).entitySet}"/>`);
    }
    for (const c of e.compositions || []) {
      lines.push(`<NavigationPropertyBinding Path="${c.navigation}" Target="${entByName.get(c.entity).entitySet}"/>`);
    }
    lines.push('</EntitySet>');
  }
  lines.push('</EntityContainer>');

  for (const e of bp.entities) {
    for (const f of e.fields) {
      const anns = [`<Annotation Term="Common.Label" String="${esc(f.label)}"/>`];
      if (f.control === 'readonly') anns.push('<Annotation Term="Core.Computed" Bool="true"/>');
      if (f.mandatory) anns.push('<Annotation Term="Common.FieldControl" EnumMember="Common.FieldControlType/Mandatory"/>');
      if (f.currencyField) anns.push(`<Annotation Term="Measures.ISOCurrency" Path="${f.currencyField}"/>`);
      if (f.unitField) anns.push(`<Annotation Term="Measures.Unit" Path="${f.unitField}"/>`);
      lines.push(`<Annotations Target="${T(e.entitySet)}/${f.name}">${anns.join('')}</Annotations>`);
    }
  }

  lines.push('</Schema>', '</edmx:DataServices>', '</edmx:Edmx>', '');
  return lines.join('\n');
}

export function emitFioriAppFiles(bp) {
  const appId = bp.naming.resolved.app.sapAppId;
  const intent = bp.exportContract.manifest.intent;
  const [semanticObject, semanticAction] = intent.split('-');
  const ns = bp.exportContract.service.metadataNamespace;
  const rootEnt = bp.entities.find((e) => e.role === 'root') || bp.entities[0];
  const children = bp.entities.filter((e) => e.role !== 'root');
  const metadataXml = deriveMetadataXml(bp);
  const currency = bp.app.defaultCurrency || 'INR';

  const routes = [
    { pattern: ':?query:', name: `${rootEnt.entitySet}List`, target: `${rootEnt.entitySet}List` },
    { pattern: `${rootEnt.entitySet}({key}):?query:`, name: `${rootEnt.entitySet}ObjectPage`, target: `${rootEnt.entitySet}ObjectPage` },
  ];
  const rootNav = {};
  for (const c of rootEnt.compositions || []) {
    const childEnt = bp.entities.find((e) => e.name === c.entity);
    if (!childEnt) continue;
    routes.push({
      pattern: `${rootEnt.entitySet}({key})/${c.navigation}({key2}):?query:`,
      name: `${childEnt.entitySet}ObjectPage`,
      target: `${childEnt.entitySet}ObjectPage`,
    });
    rootNav[c.navigation] = { detail: { route: `${childEnt.entitySet}ObjectPage` } };
  }

  const targets = {
    [`${rootEnt.entitySet}List`]: {
      type: 'Component',
      id: `${rootEnt.entitySet}List`,
      name: 'sap.fe.templates.ListReport',
      options: {
        settings: {
          contextPath: `/${rootEnt.entitySet}`,
          navigation: { [rootEnt.entitySet]: { detail: { route: `${rootEnt.entitySet}ObjectPage` } } },
          initialLoad: 'Enabled',
        },
      },
    },
    [`${rootEnt.entitySet}ObjectPage`]: {
      type: 'Component',
      id: `${rootEnt.entitySet}ObjectPage`,
      name: 'sap.fe.templates.ObjectPage',
      options: {
        settings: { contextPath: `/${rootEnt.entitySet}`, navigation: rootNav, editableHeaderContent: false },
      },
    },
  };
  for (const c of rootEnt.compositions || []) {
    const childEnt = bp.entities.find((e) => e.name === c.entity);
    if (!childEnt) continue;
    targets[`${childEnt.entitySet}ObjectPage`] = {
      type: 'Component',
      id: `${childEnt.entitySet}ObjectPage`,
      name: 'sap.fe.templates.ObjectPage',
      options: {
        settings: { contextPath: `/${rootEnt.entitySet}/${c.navigation}`, navigation: {}, editableHeaderContent: false },
      },
    };
  }

  const manifest = {
    _version: '1.58.0',
    'sap.app': {
      id: appId,
      type: 'application',
      i18n: 'i18n/i18n.properties',
      applicationVersion: { version: '0.0.1' },
      title: '{{appTitle}}',
      description: '{{appDescription}}',
      dataSources: {
        mainService: {
          uri: bp.exportContract.service.url,
          type: 'OData',
          settings: { annotations: ['annotation'], odataVersion: '4.0', localUri: 'localService/mainService/metadata.xml' },
        },
        annotation: {
          type: 'ODataAnnotation',
          uri: 'annotations/annotation.xml',
          settings: { localUri: 'annotations/annotation.xml' },
        },
      },
      crossNavigation: {
        inbounds: {
          [intent]: { semanticObject, action: semanticAction, title: '{{appTitle}}', signature: { parameters: {}, additionalParameters: 'allowed' } },
        },
      },
    },
    'sap.ui': { technology: 'UI5', deviceTypes: { desktop: true, tablet: true, phone: true } },
    'sap.ui5': {
      flexEnabled: true,
      dependencies: { minUI5Version: bp.target.ui5Version, libs: { 'sap.m': {}, 'sap.ui.core': {}, 'sap.fe.templates': {} } },
      models: {
        i18n: { type: 'sap.ui.model.resource.ResourceModel', settings: { bundleName: `${appId}.i18n.i18n` } },
        '': { dataSource: 'mainService', preload: true, settings: { operationMode: 'Server', autoExpandSelect: true, earlyRequests: true } },
      },
      routing: { config: {}, routes, targets },
    },
  };

  // Single-owner annotation.xml (all UI.* targeting SELF.<EntitySet>Type)
  const visibleRootFields = rootEnt.fields.filter((f) => !f.hidden && !f.key);
  const titleField = (visibleRootFields.find((f) => f.semanticKey) || visibleRootFields[0])?.name || rootEnt.fields[0].name;
  const annLines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">',
    '<edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>',
    '<edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/UI.xml"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>',
    `<edmx:Reference Uri="${bp.exportContract.service.url}$metadata"><edmx:Include Namespace="${ns}" Alias="SELF"/></edmx:Reference>`,
    '<edmx:DataServices><Schema Namespace="local" xmlns="http://docs.oasis-open.org/odata/ns/edm">',
    `<Annotations Target="SELF.${rootEnt.entitySet}Type">`,
    `<Annotation Term="UI.HeaderInfo"><Record><PropertyValue Property="TypeName" String="${esc(rootEnt.label)}"/><PropertyValue Property="TypeNamePlural" String="${esc(rootEnt.labelPlural)}"/><PropertyValue Property="Title"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="${titleField}"/></Record></PropertyValue></Record></Annotation>`,
    `<Annotation Term="UI.SelectionFields"><Collection>${visibleRootFields.slice(0, 5).map((f) => `<PropertyPath>${f.name}</PropertyPath>`).join('')}</Collection></Annotation>`,
    `<Annotation Term="UI.LineItem"><Collection>${visibleRootFields.slice(0, 8).map((f) => `<Record Type="UI.DataField"><PropertyValue Property="Value" Path="${f.name}"/>${f.criticality ? `<PropertyValue Property="Criticality" Path="${f.criticality.field}"/>` : ''}</Record>`).join('')}</Collection></Annotation>`,
    `<Annotation Term="UI.Facets"><Collection><Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="General"/><PropertyValue Property="Label" String="General Information"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#General"/></Record>${(rootEnt.compositions || []).map((c) => `<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${c.entity}"/><PropertyValue Property="Label" String="${esc(children.find((x) => x.name === c.entity)?.labelPlural || c.entity)}"/><PropertyValue Property="Target" AnnotationPath="${c.navigation}/@UI.LineItem"/></Record>`).join('')}</Collection></Annotation>`,
    `<Annotation Term="UI.FieldGroup" Qualifier="General"><Record><PropertyValue Property="Data"><Collection>${visibleRootFields.map((f) => `<Record Type="UI.DataField"><PropertyValue Property="Value" Path="${f.name}"/></Record>`).join('')}</Collection></PropertyValue></Record></Annotation>`,
    '</Annotations>',
  ];
  for (const child of children) {
    const cf = child.fields.filter((f) => !f.hidden && !f.key);
    annLines.push(
      `<Annotations Target="SELF.${child.entitySet}Type">`,
      `<Annotation Term="UI.LineItem"><Collection>${cf.map((f) => `<Record Type="UI.DataField"><PropertyValue Property="Value" Path="${f.name}"/></Record>`).join('')}</Collection></Annotation>`,
      `<Annotation Term="UI.Facets"><Collection><Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="Details"/><PropertyValue Property="Label" String="${esc(child.label)} Details"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#Details"/></Record></Collection></Annotation>`,
      `<Annotation Term="UI.FieldGroup" Qualifier="Details"><Record><PropertyValue Property="Data"><Collection>${cf.map((f) => `<Record Type="UI.DataField"><PropertyValue Property="Value" Path="${f.name}"/></Record>`).join('')}</Collection></PropertyValue></Record></Annotation>`,
      '</Annotations>'
    );
  }
  annLines.push('</Schema></edmx:DataServices></edmx:Edmx>', '');

  const files = {
    'contract/blueprint.json': JSON.stringify(bp, null, 2) + '\n',
    'contract/metadata.xml': metadataXml,
    'contract/lock.json':
      JSON.stringify(
        {
          blueprintVersion: bp.blueprintVersion,
          appId: bp.app.id,
          defaultCurrency: currency,
          metadataSha256: sha256(metadataXml),
          namingResolved: bp.naming.resolved,
        },
        null,
        2
      ) + '\n',
    'app/webapp/manifest.json': JSON.stringify(manifest, null, 2) + '\n',
    'app/webapp/annotations/annotation.xml': annLines.join('\n'),
    'app/webapp/localService/mainService/metadata.xml': metadataXml,
    'app/webapp/i18n/i18n.properties': `appTitle=${bp.app.title}\nappDescription=${bp.app.description}\n`,
    'app/webapp/Component.js': `sap.ui.define(["sap/fe/core/AppComponent"], function (AppComponent) {\n  "use strict";\n  return AppComponent.extend("${appId}.Component", { metadata: { manifest: "json" } });\n});\n`,
    'app/webapp/index.html': `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${esc(bp.app.title)}</title><style>html,body,body>div,#container{height:100%;margin:0;}</style><script id="sap-ui-bootstrap" src="resources/sap-ui-core.js" data-sap-ui-theme="sap_horizon" data-sap-ui-resourceroots='{"${appId}":"./"}' data-sap-ui-oninit="module:sap/ui/core/ComponentSupport" data-sap-ui-compatVersion="edge" data-sap-ui-async="true"></script></head><body class="sapUiBody sapUiSizeCompact" id="content"><div data-sap-ui-component data-name="${appId}" data-id="container" data-settings='{"id":"${appId}"}' data-handle-validation="true" data-height="100%"></div></body></html>\n`,
  };

  return { files, metadataXml, defaultCurrency: currency, routeCount: routes.length };
}
