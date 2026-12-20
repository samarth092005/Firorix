#!/usr/bin/env node
// Deterministic generator: reads ONLY zmm_stock_adj.blueprint.json and contract/metadata.xml.
// Produces app/ (SAPUI5 1.120.0 Fiori Elements V4), contract/lock.json, and VERIFY_ON_S21.md.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";

const rootDir = process.argv[2] || "vertical-slice/ZMM_STOCK_ADJ";
const bpPath = join(rootDir, "contract", "zmm_stock_adj.blueprint.json");
const metaPath = join(rootDir, "contract", "metadata.xml");
const bpRaw = readFileSync(bpPath);
const metaRaw = readFileSync(metaPath);
const bp = JSON.parse(bpRaw.toString("utf8"));

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const write = (rel, content) => {
  const full = join(rootDir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
};
const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const A = bp.naming.resolved.app;
const ns = bp.exportContract.service.metadataNamespace;
const appId = A.sapAppId;
const rootEnt = bp.entities.find((e) => e.role === "root");
const entByName = new Map(bp.entities.map((e) => [e.name, e]));
const vhById = new Map(bp.valueHelps.map((v) => [v.id, v]));
const fieldOf = (ent, name) => ent.fields.find((f) => f.name === name);
const typeRef = (entitySet) => `SELF.${entitySet}Type`;

// ---------- 1. contract/lock.json & VERIFY_ON_S21.md ----------
write(
  "contract/lock.json",
  JSON.stringify(
    {
      blueprintVersion: bp.blueprintVersion,
      appId: bp.app.id,
      blueprintSha256: sha256(bpRaw),
      metadataSha256: sha256(metaRaw),
      namingResolved: bp.naming.resolved,
    },
    null,
    2
  ) + "\n"
);

const openVerify = bp.verification.filter((v) => v.status === "VERIFY_ON_S21");
write(
  "VERIFY_ON_S21.md",
  [
    `# VERIFY_ON_S21 — ${bp.app.id}`,
    "",
    `Blueprint version \`${bp.blueprintVersion}\`. Total open items: **${openVerify.length}**.`,
    "",
    "None of the items below have been verified on live SAP system S21. Do not claim S21 compatibility until confirmed.",
    "",
    "| ID | Blocks | Question | Assumed in mock/preview | How to check |",
    "|---|---|---|---|---|",
    ...openVerify.map(
      (v) =>
        `| ${v.id} | \`${v.blocks}\` | ${v.question} | ${v.assumed} | ${v.howToCheck} |`
    ),
    "",
  ].join("\n")
);

// ---------- 2. Copy byte-identical metadata.xml ----------
const appMetaDest = join(
  rootDir,
  "app",
  "webapp",
  "localService",
  "mainService",
  "metadata.xml"
);
mkdirSync(dirname(appMetaDest), { recursive: true });
copyFileSync(metaPath, appMetaDest);

// ---------- 3. app/package.json ----------
const intent = bp.exportContract.manifest.intent;
const ui5PkgName = appId.replace(/[^a-z0-9]/g, "");
write(
  "app/package.json",
  JSON.stringify(
    {
      name: ui5PkgName,
      version: "0.0.1",
      private: true,
      description: bp.app.description,
      scripts: {
        start: `fiori run --config ./ui5.yaml --open "test/flpSandbox.html#${intent}"`,
        "start-mock": `ui5 serve --config ./ui5-mock.yaml --open "test/flpSandbox.html#${intent}"`,
        build: "ui5 build --config=ui5.yaml --clean-dest --dest dist",
      },
      devDependencies: {
        "@ui5/cli": "^3.11.0",
        "@sap-ux/ui5-middleware-fe-mockserver": "^2.2.0",
      },
    },
    null,
    2
  ) + "\n"
);

// ---------- 4. ui5.yaml & ui5-mock.yaml ----------
const svcPathNoTrailing = bp.exportContract.service.url.replace(/\/$/, "");
write(
  "app/ui5.yaml",
  `specVersion: "3.1"
metadata:
  name: ${appId}
type: application
framework:
  name: SAPUI5
  version: "${bp.target.ui5Version}"
  libraries:
    - name: sap.m
    - name: sap.ui.core
    - name: sap.fe.templates
    - name: sap.ushell
    - name: themelib_${bp.target.theme}
`
);

write(
  "app/ui5-mock.yaml",
  `specVersion: "3.1"
metadata:
  name: ${appId}
type: application
framework:
  name: SAPUI5
  version: "${bp.target.ui5Version}"
  libraries:
    - name: sap.m
    - name: sap.ui.core
    - name: sap.fe.templates
    - name: sap.ushell
    - name: themelib_${bp.target.theme}
server:
  customMiddleware:
    - name: sap-fe-mockserver
      beforeMiddleware: csp
      configuration:
        services:
          - urlPath: ${svcPathNoTrailing}
            metadataPath: ./webapp/localService/mainService/metadata.xml
            mockdataPath: ./webapp/localService/mainService/data
            generateMockData: false
        annotations: []
`
);

// ---------- 5. Component.js, index.html, flpSandbox.html, i18n ----------
write(
  "app/webapp/Component.js",
  `sap.ui.define(["sap/fe/core/AppComponent"], function (AppComponent) {
  "use strict";
  return AppComponent.extend("${appId}.Component", {
    metadata: { manifest: "json" }
  });
});
`
);

write(
  "app/webapp/index.html",
  `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(bp.app.title)}</title>
  <style>html, body, body > div, #container, #container-uiarea { height: 100%; margin: 0; }</style>
  <script id="sap-ui-bootstrap"
    src="resources/sap-ui-core.js"
    data-sap-ui-theme="${bp.target.theme}"
    data-sap-ui-resourceroots='{"${appId}": "./"}'
    data-sap-ui-oninit="module:sap/ui/core/ComponentSupport"
    data-sap-ui-compatVersion="edge"
    data-sap-ui-async="true"
    data-sap-ui-frameOptions="trusted"></script>
</head>
<body class="sapUiBody sapUiSizeCompact" id="content">
  <div data-sap-ui-component data-name="${appId}" data-id="container" data-settings='{"id": "${appId}"}' data-handle-validation="true" data-height="100%"></div>
</body>
</html>
`
);

write(
  "app/webapp/test/flpSandbox.html",
  `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(bp.app.title)}</title>
  <script>
    window["sap-ushell-config"] = {
      defaultRenderer: "fiori2",
      applications: {
        "${intent}": {
          title: ${JSON.stringify(bp.app.title)},
          description: ${JSON.stringify(bp.app.description)},
          additionalInformation: "SAPUI5.Component=${appId}",
          applicationType: "URL",
          url: "../",
          navigationMode: "embedded"
        }
      }
    };
  </script>
  <script src="../test-resources/sap/ushell/bootstrap/sandbox.js" id="sap-ushell-bootstrap"></script>
  <script id="sap-ui-bootstrap"
    src="../resources/sap-ui-core.js"
    data-sap-ui-libs="sap.m,sap.ui.core,sap.fe.templates,sap.ushell"
    data-sap-ui-async="true"
    data-sap-ui-preload="async"
    data-sap-ui-theme="${bp.target.theme}"
    data-sap-ui-compatVersion="edge"
    data-sap-ui-resourceroots='{"${appId}": "../"}'
    data-sap-ui-frameOptions="allow"></script>
  <script>
    sap.ui.getCore().attachInit(function () {
      sap.ushell.Container.createRenderer(null, true).then(function (oRenderer) {
        oRenderer.placeAt("content");
      });
    });
  </script>
</head>
<body class="sapUiBody" id="content"></body>
</html>
`
);

write(
  "app/webapp/i18n/i18n.properties",
  `appTitle=${bp.app.title}
appDescription=${bp.app.description}
`
);

// ---------- 6. manifest.json (multi-page routes & views) ----------
const [semanticObject, semanticAction] = intent.split("-");
const pages = bp.ux.objectPages;
const pageByEntity = new Map(pages.map((p) => [p.entity, p]));

const routes = [
  {
    pattern: ":?query:",
    name: `${rootEnt.entitySet}List`,
    target: `${rootEnt.entitySet}List`,
  },
];
const targets = {
  [`${rootEnt.entitySet}List`]: {
    type: "Component",
    id: `${rootEnt.entitySet}List`,
    name: "sap.fe.templates.ListReport",
    options: {
      settings: {
        contextPath: `/${rootEnt.entitySet}`,
        navigation: {
          [rootEnt.entitySet]: {
            detail: { route: `${rootEnt.entitySet}ObjectPage` },
          },
        },
        initialLoad: "Enabled",
        views: {
          paths: bp.ux.listReport.views.map((v) => ({
            key: v.key,
            annotationPath: `com.sap.vocabularies.UI.v1.SelectionPresentationVariant#${v.key}`,
          })),
        },
        controlConfiguration: {
          "@com.sap.vocabularies.UI.v1.LineItem": {
            tableSettings: {
              type: "ResponsiveTable",
              selectionMode: "Multi",
            },
          },
        },
      },
    },
  },
};

for (const p of pages) {
  const ent = entByName.get(p.entity);
  const segs = p.route.split("/");
  const patternParts = [segs[0] + "({key})"];
  for (let i = 1; i < segs.length; i++) {
    patternParts.push(`${segs[i]}({key${i + 1}})`);
  }
  const routeName = `${ent.entitySet}ObjectPage`;
  routes.push({
    pattern: `${patternParts.join("/")}:?query:`,
    name: routeName,
    target: routeName,
  });

  const navMap = {};
  for (const c of ent.compositions) {
    if (pageByEntity.has(c.entity)) {
      const childEnt = entByName.get(c.entity);
      navMap[c.navigation] = {
        detail: { route: `${childEnt.entitySet}ObjectPage` },
      };
    }
  }

  const controlConfiguration = {};
  for (const s of p.sections) {
    if (s.table) {
      controlConfiguration[`${s.table.navigation}/@com.sap.vocabularies.UI.v1.LineItem`] = {
        tableSettings: {
          type: "ResponsiveTable",
          creationMode: {
            name: s.table.creationMode === "NewPage" ? "NewPage" : s.table.creationMode === "Inline" ? "Inline" : "Inline",
          },
        },
      };
    }
  }

  targets[routeName] = {
    type: "Component",
    id: routeName,
    name: "sap.fe.templates.ObjectPage",
    options: {
      settings: {
        contextPath: `/${p.route}`,
        navigation: navMap,
        editableHeaderContent: false,
        controlConfiguration,
      },
    },
  };
}

write(
  "app/webapp/manifest.json",
  JSON.stringify(
    {
      _version: "1.58.0",
      "sap.app": {
        id: appId,
        type: "application",
        i18n: "i18n/i18n.properties",
        applicationVersion: { version: "0.0.1" },
        title: "{{appTitle}}",
        description: "{{appDescription}}",
        ach: bp.app.module,
        resources: "resources.json",
        dataSources: {
          mainService: {
            uri: bp.exportContract.service.url,
            type: "OData",
            settings: {
              annotations: ["annotation"],
              odataVersion: "4.0",
              localUri: "localService/mainService/metadata.xml",
            },
          },
          annotation: {
            type: "ODataAnnotation",
            uri: "annotations/annotation.xml",
            settings: { localUri: "annotations/annotation.xml" },
          },
        },
        crossNavigation: {
          inbounds: {
            [intent]: {
              semanticObject,
              action: semanticAction,
              title: "{{appTitle}}",
              signature: { parameters: {}, additionalParameters: "allowed" },
            },
          },
        },
      },
      "sap.ui": {
        technology: "UI5",
        icons: { icon: "sap-icon://inventory" },
        deviceTypes: { desktop: true, tablet: true, phone: true },
      },
      "sap.ui5": {
        flexEnabled: true,
        dependencies: {
          minUI5Version: bp.target.ui5Version,
          libs: { "sap.m": {}, "sap.ui.core": {}, "sap.fe.templates": {} },
        },
        contentDensities: { compact: true, cozy: true },
        models: {
          i18n: {
            type: "sap.ui.model.resource.ResourceModel",
            settings: {
              bundleName: `${appId}.i18n.i18n`,
              fallbackLocale: "",
              supportedLocales: [""],
            },
          },
          "@i18n": {
            type: "sap.ui.model.resource.ResourceModel",
            settings: {
              bundleName: `${appId}.i18n.i18n`,
              fallbackLocale: "",
              supportedLocales: [""],
            },
          },
          "": {
            dataSource: "mainService",
            preload: true,
            settings: {
              operationMode: "Server",
              autoExpandSelect: true,
              earlyRequests: true,
            },
          },
        },
        routing: { config: {}, routes, targets },
      },
      "sap.fiori": { registrationIds: [], archeType: "transactional" },
    },
    null,
    2
  ) + "\n"
);

// ---------- 7. annotations/annotation.xml (app-owned UI.* terms ONLY) ----------
const lines = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">',
  '  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>',
  '  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/UI.xml"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>',
  '  <edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Core.V1.xml"><edmx:Include Namespace="Org.OData.Core.V1" Alias="Core"/></edmx:Reference>',
  `  <edmx:Reference Uri="${bp.exportContract.service.url}$metadata"><edmx:Include Namespace="${ns}" Alias="SELF"/></edmx:Reference>`,
  "  <edmx:DataServices>",
  '    <Schema Namespace="local" xmlns="http://docs.oasis-open.org/odata/ns/edm">',
];

const dataFieldXml = (ent, fieldName, importance = null) => {
  const f = fieldOf(ent, fieldName);
  const critAttr = f?.criticality
    ? `<PropertyValue Property="Criticality" Path="${f.criticality.field}"/>`
    : "";
  const impAttr = importance
    ? `<Annotation Term="UI.Importance" EnumMember="UI.ImportanceType/${importance}"/>`
    : "";
  return `<Record Type="UI.DataField"><PropertyValue Property="Value" Path="${fieldName}"/>${critAttr}${impAttr}</Record>`;
};

// Field-level annotations: UI.Hidden, UI.MultiLineText, Common.Text, ValueList
for (const ent of bp.entities) {
  const t = typeRef(ent.entitySet);
  const semKeys = ent.fields.filter((f) => f.semanticKey).map((f) => f.name);
  if (semKeys.length) {
    lines.push(
      `      <Annotations Target="${t}">`,
      `        <Annotation Term="Common.SemanticKey"><Collection>${semKeys
        .map((k) => `<PropertyPath>${k}</PropertyPath>`)
        .join("")}</Collection></Annotation>`,
      `      </Annotations>`
    );
  }
  for (const f of ent.fields) {
    const items = [];
    if (f.hidden) items.push(`<Annotation Term="UI.Hidden"/>`);
    if (f.multiline) items.push(`<Annotation Term="UI.MultiLineText"/>`);
    if (f.textField) {
      const arr = f.textArrangement
        ? `<Annotation Term="UI.TextArrangement" EnumMember="UI.TextArrangementType/${f.textArrangement}"/>`
        : "";
      items.push(
        `<Annotation Term="Common.Text" Path="${f.textField}">${arr}</Annotation>`
      );
    }
    if (items.length) {
      lines.push(
        `      <Annotations Target="${t}/${f.name}">${items.join("")}</Annotations>`
      );
    }
  }
  // Hide draft technical flags
  for (const df of ["IsActiveEntity", "HasActiveEntity", "HasDraftEntity"]) {
    lines.push(
      `      <Annotations Target="${t}/${df}"><Annotation Term="UI.Hidden"/></Annotations>`
    );
  }
}

// ValueList annotations
for (const vh of bp.valueHelps) {
  for (const u of vh.usedBy) {
    const ent = entByName.get(u.entity);
    const params = [
      `<Record Type="Common.ValueListParameterInOut"><PropertyValue Property="LocalDataProperty" PropertyPath="${u.field}"/><PropertyValue Property="ValueListProperty" String="${vh.keyField}"/></Record>`,
    ];
    for (const m of u.in ?? []) {
      params.push(
        `<Record Type="Common.ValueListParameterIn"><PropertyValue Property="LocalDataProperty" PropertyPath="${m.local}"/><PropertyValue Property="ValueListProperty" String="${m.help}"/></Record>`
      );
    }
    for (const m of u.out ?? []) {
      params.push(
        `<Record Type="Common.ValueListParameterOut"><PropertyValue Property="LocalDataProperty" PropertyPath="${m.local}"/><PropertyValue Property="ValueListProperty" String="${m.help}"/></Record>`
      );
    }
    for (const vf of vh.fields) {
      if (vf.name !== vh.keyField && !(u.in ?? []).some((m) => m.help === vf.name) && !(u.out ?? []).some((m) => m.help === vf.name)) {
        params.push(
          `<Record Type="Common.ValueListParameterDisplayOnly"><PropertyValue Property="ValueListProperty" String="${vf.name}"/></Record>`
        );
      }
    }
    const fixedXml = vh.fixedValues
      ? `<Annotation Term="Common.ValueListWithFixedValues" Bool="true"/>`
      : "";
    lines.push(
      `      <Annotations Target="${typeRef(ent.entitySet)}/${u.field}">`,
      fixedXml ? `        ${fixedXml}` : "",
      `        <Annotation Term="Common.ValueList"><Record Type="Common.ValueListType"><PropertyValue Property="Label" String="${esc(vh.label)}"/><PropertyValue Property="CollectionPath" String="${vh.entitySet}"/><PropertyValue Property="Parameters"><Collection>${params.join("")}</Collection></PropertyValue></Record></Annotation>`,
      `      </Annotations>`
    );
  }
}

// ValueHelp text arrangements
for (const vh of bp.valueHelps) {
  if (vh.textField) {
    lines.push(
      `      <Annotations Target="${typeRef(vh.entitySet)}/${vh.keyField}"><Annotation Term="Common.Text" Path="${vh.textField}"><Annotation Term="UI.TextArrangement" EnumMember="UI.TextArrangementType/TextFirst"/></Annotation></Annotations>`
    );
  }
}

// Action annotations: Common.IsActionCritical, Common.SideEffects, UI.ParameterDefaultValue
for (const act of bp.actions) {
  const ent = entByName.get(act.entity);
  const sig = `SELF.${act.name}(${typeRef(ent.entitySet)})`;
  const items = [];
  if (act.critical) items.push(`<Annotation Term="Common.IsActionCritical" Bool="true"/>`);
  if (act.sideEffects?.length) {
    const props = act.sideEffects.filter((s) => !s.startsWith("_"));
    const navs = act.sideEffects.filter((s) => s.startsWith("_"));
    items.push(
      `<Annotation Term="Common.SideEffects" Qualifier="${act.name}"><Record>` +
        (props.length
          ? `<PropertyValue Property="TargetProperties"><Collection>${props
              .map((p) => `<String>_it/${p}</String>`)
              .join("")}</Collection></PropertyValue>`
          : "") +
        (navs.length
          ? `<PropertyValue Property="TargetEntities"><Collection>${navs
              .map((n) => `<NavigationPropertyPath>_it/${n}</NavigationPropertyPath>`)
              .join("")}</Collection></PropertyValue>`
          : "") +
        `</Record></Annotation>`
    );
  }
  if (items.length) {
    lines.push(`      <Annotations Target="${sig}">${items.join("")}</Annotations>`);
  }
  for (const param of act.parameters ?? []) {
    const pItems = [];
    if (param.multiline) pItems.push(`<Annotation Term="UI.MultiLineText"/>`);
    if (param.defaultFrom && param.defaultFrom !== "$today") {
      pItems.push(
        `<Annotation Term="UI.ParameterDefaultValue" Path="_it/${param.defaultFrom}"/>`
      );
    }
    if (pItems.length) {
      lines.push(
        `      <Annotations Target="${sig}/${param.name}">${pItems.join("")}</Annotations>`
      );
    }
  }
}

// List Report entity annotations
const lr = bp.ux.listReport;
const lrEnt = entByName.get(lr.entity);
const lrItems = [];
lrItems.push(
  `<Annotation Term="UI.SelectionFields"><Collection>${lr.selectionFields
    .map((f) => `<PropertyPath>${f}</PropertyPath>`)
    .join("")}</Collection></Annotation>`
);
const lrActionBtns = lr.actions.map((aName) => {
  const a = bp.actions.find((x) => x.name === aName);
  return `<Record Type="UI.DataFieldForAction"><PropertyValue Property="Label" String="${esc(a.label)}"/><PropertyValue Property="Action" String="${ns}.${a.name}"/></Record>`;
});
lrItems.push(
  `<Annotation Term="UI.LineItem"><Collection>${lrActionBtns.join("")}${lr.columns
    .map((c) => dataFieldXml(lrEnt, c.field, c.importance))
    .join("")}</Collection></Annotation>`
);

// SelectionPresentationVariant for each of the 5 List Report views
for (const v of lr.views) {
  const selOpts = v.filters
    .map(
      (flt) =>
        `<Record Type="UI.SelectOptionType"><PropertyValue Property="PropertyName" PropertyPath="${flt.field}"/><PropertyValue Property="Ranges"><Collection>${flt.values
          .map(
            (val) =>
              `<Record Type="UI.SelectionRangeType"><PropertyValue Property="Sign" EnumMember="UI.SelectionRangeSignType/I"/><PropertyValue Property="Option" EnumMember="UI.SelectionRangeOptionType/EQ"/><PropertyValue Property="Low" String="${esc(val)}"/></Record>`
          )
          .join("")}</Collection></PropertyValue></Record>`
    )
    .join("");
  lines.push(
    `      <Annotations Target="${typeRef(lrEnt.entitySet)}">`,
    `        <Annotation Term="UI.SelectionVariant" Qualifier="${v.key}"><Record><PropertyValue Property="Text" String="${esc(v.label)}"/><PropertyValue Property="SelectOptions"><Collection>${selOpts}</Collection></PropertyValue></Record></Annotation>`,
    `        <Annotation Term="UI.PresentationVariant" Qualifier="${v.key}"><Record><PropertyValue Property="Text" String="${esc(v.label)}"/><PropertyValue Property="SortOrder"><Collection><Record Type="Common.SortOrderType"><PropertyValue Property="Property" PropertyPath="${lr.defaultSort.field}"/><PropertyValue Property="Descending" Bool="${lr.defaultSort.descending}"/></Record></Collection></PropertyValue><PropertyValue Property="Visualizations"><Collection><AnnotationPath>@UI.LineItem</AnnotationPath></Collection></PropertyValue></Record></Annotation>`,
    `        <Annotation Term="UI.SelectionPresentationVariant" Qualifier="${v.key}"><Record><PropertyValue Property="Text" String="${esc(v.label)}"/><PropertyValue Property="SelectionVariant" Path="@UI.SelectionVariant#${v.key}"/><PropertyValue Property="PresentationVariant" Path="@UI.PresentationVariant#${v.key}"/></Record></Annotation>`,
    `      </Annotations>`
  );
}
lines.push(
  `      <Annotations Target="${typeRef(lrEnt.entitySet)}">${lrItems.join("")}</Annotations>`
);

// Object Page annotations (Header, Item, CountRound)
for (const p of pages) {
  const ent = entByName.get(p.entity);
  const t = typeRef(ent.entitySet);
  const descXml = p.descriptionField
    ? `<PropertyValue Property="Description"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="${p.descriptionField}"/></Record></PropertyValue>`
    : "";
  lines.push(`      <Annotations Target="${t}">`);
  lines.push(
    `        <Annotation Term="UI.HeaderInfo"><Record><PropertyValue Property="TypeName" String="${esc(ent.label)}"/><PropertyValue Property="TypeNamePlural" String="${esc(ent.labelPlural)}"/><PropertyValue Property="Title"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="${p.titleField}"/></Record></PropertyValue>${descXml}</Record></Annotation>`
  );

  // Header actions
  if (p.headerActions.length) {
    const idRecs = p.headerActions.map((aName) => {
      const a = bp.actions.find((x) => x.name === aName);
      const crit =
        a.emphasis === "positive"
          ? `<PropertyValue Property="Criticality" EnumMember="UI.CriticalityType/Positive"/>`
          : a.emphasis === "negative"
          ? `<PropertyValue Property="Criticality" EnumMember="UI.CriticalityType/Negative"/>`
          : "";
      return `<Record Type="UI.DataFieldForAction"><PropertyValue Property="Label" String="${esc(a.label)}"/><PropertyValue Property="Action" String="${ns}.${a.name}"/>${crit}</Record>`;
    });
    lines.push(
      `        <Annotation Term="UI.Identification"><Collection>${idRecs.join("")}</Collection></Annotation>`
    );
  }

  // Header facets
  const hfRecs = [];
  for (const hf of p.headerFacets) {
    if (hf.kind === "dataPoint") {
      const f = fieldOf(ent, hf.fields[0]);
      const critXml = f.criticality
        ? `<PropertyValue Property="Criticality" Path="${f.criticality.field}"/>`
        : "";
      lines.push(
        `        <Annotation Term="UI.DataPoint" Qualifier="${hf.id}"><Record><PropertyValue Property="Value" Path="${f.name}"/><PropertyValue Property="Title" String="${esc(hf.label)}"/>${critXml}</Record></Annotation>`
      );
      hfRecs.push(
        `<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${hf.id}"/><PropertyValue Property="Label" String="${esc(hf.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.DataPoint#${hf.id}"/></Record>`
      );
    } else {
      lines.push(
        `        <Annotation Term="UI.FieldGroup" Qualifier="${hf.id}"><Record><PropertyValue Property="Data"><Collection>${hf.fields
          .map((fn) => dataFieldXml(ent, fn))
          .join("")}</Collection></PropertyValue></Record></Annotation>`
      );
      hfRecs.push(
        `<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${hf.id}"/><PropertyValue Property="Label" String="${esc(hf.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#${hf.id}"/></Record>`
      );
    }
  }
  lines.push(
    `        <Annotation Term="UI.HeaderFacets"><Collection>${hfRecs.join("")}</Collection></Annotation>`
  );

  // Sections (UI.Facets)
  const facetRecs = [];
  for (const s of p.sections) {
    if (s.groups) {
      if (s.groups.length === 1) {
        const g = s.groups[0];
        lines.push(
          `        <Annotation Term="UI.FieldGroup" Qualifier="${g.id}"><Record><PropertyValue Property="Label" String="${esc(g.label)}"/><PropertyValue Property="Data"><Collection>${g.fields
            .map((fn) => dataFieldXml(ent, fn))
            .join("")}</Collection></PropertyValue></Record></Annotation>`
        );
        facetRecs.push(
          `<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${s.id}"/><PropertyValue Property="Label" String="${esc(s.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#${g.id}"/></Record>`
        );
      } else {
        const sub = [];
        for (const g of s.groups) {
          lines.push(
            `        <Annotation Term="UI.FieldGroup" Qualifier="${g.id}"><Record><PropertyValue Property="Label" String="${esc(g.label)}"/><PropertyValue Property="Data"><Collection>${g.fields
              .map((fn) => dataFieldXml(ent, fn))
              .join("")}</Collection></PropertyValue></Record></Annotation>`
          );
          sub.push(
            `<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${g.id}"/><PropertyValue Property="Label" String="${esc(g.label)}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#${g.id}"/></Record>`
          );
        }
        facetRecs.push(
          `<Record Type="UI.CollectionFacet"><PropertyValue Property="ID" String="${s.id}"/><PropertyValue Property="Label" String="${esc(s.label)}"/><PropertyValue Property="Facets"><Collection>${sub.join("")}</Collection></PropertyValue></Record>`
        );
      }
    } else if (s.table) {
      const comp = ent.compositions.find((c) => c.navigation === s.table.navigation);
      const childEnt = entByName.get(comp.entity);
      const pvTarget = s.table.sort
        ? `${s.table.navigation}/@UI.PresentationVariant#${s.id}`
        : `${s.table.navigation}/@UI.LineItem`;
      facetRecs.push(
        `<Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="${s.id}"/><PropertyValue Property="Label" String="${esc(s.label)}"/><PropertyValue Property="Target" AnnotationPath="${pvTarget}"/></Record>`
      );
      // Emit child's LineItem & PresentationVariant below (outside current <Annotations>)
      const childBlocks = [
        `<Annotation Term="UI.LineItem"><Collection>${s.table.columns
          .map((c) => dataFieldXml(childEnt, c.field, c.importance))
          .join("")}</Collection></Annotation>`,
      ];
      if (s.table.sort) {
        childBlocks.push(
          `<Annotation Term="UI.PresentationVariant" Qualifier="${s.id}"><Record><PropertyValue Property="SortOrder"><Collection><Record Type="Common.SortOrderType"><PropertyValue Property="Property" PropertyPath="${s.table.sort.field}"/><PropertyValue Property="Descending" Bool="${s.table.sort.descending}"/></Record></Collection></PropertyValue><PropertyValue Property="Visualizations"><Collection><AnnotationPath>@UI.LineItem</AnnotationPath></Collection></PropertyValue></Record></Annotation>`
        );
      }
      // Queue after closing current block
      lines.push(`        <!-- child table ${childEnt.entitySet} queued -->`);
      ent._childQueue = ent._childQueue || [];
      ent._childQueue.push({ target: typeRef(childEnt.entitySet), xml: childBlocks.join("") });
    }
  }
  lines.push(
    `        <Annotation Term="UI.Facets"><Collection>${facetRecs.join("")}</Collection></Annotation>`
  );
  lines.push(`      </Annotations>`);

  for (const q of ent._childQueue || []) {
    lines.push(`      <Annotations Target="${q.target}">${q.xml}</Annotations>`);
  }
  delete ent._childQueue;
}

lines.push("    </Schema>", "  </edmx:DataServices>", "</edmx:Edmx>", "");
write("app/webapp/annotations/annotation.xml", lines.join("\n"));

console.log(
  `Generated app at ${rootDir}/app (${routes.length} routes, ${bp.entities.length} entities, ${bp.valueHelps.length} value helps, ${openVerify.length} open VERIFY_ON_S21)`
);
