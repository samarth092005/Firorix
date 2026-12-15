/**
 * Fiorify — GEN-06: SAP Fiori Application Project Scaffolding
 *
 * Synthesizes Component.js, index.html, i18n.properties, package.json,
 * and ui5.yaml for the SAP Fiori Elements project.
 */

import { createFioriArtifact, FIORI_ARTIFACT_TYPES, TARGET_UI5_VERSION_S4HANA2023 } from './fioriArtifactContract.js';
import { buildODataMetadataXml } from '../preview/mockODataMetadata.js';
import { buildInteractiveFioriPreviewHtml } from '../preview/fioriHorizonTemplate.js';
import { formatCdsViewName } from '../abap/cdsViewEntityGenerator.js';
import { buildProjectMockDataMap } from '../preview/domainMockDataBuilder.js';
import { resolveProjectRuleSpecs, resolveActionLifecycleRules } from '../requirements/ruleSpecEngine.js';
import { buildAppSpec } from '../spec/appSpecBuilder.js';

function buildSampleMockRows(entity, count = 5) {
  const rows = [];
  const fields = entity.fields || [];
  const statuses = ['PENDING_REVIEW', 'IN_PROCESS', 'DRAFT', 'APPROVED', 'PENDING_REVIEW'];
  const suppliers = ['Acme Industrial Parts GmbH', 'Apex Logistics Corp', 'Titan Components SE', 'Precision Tools Ltd'];
  const requesters = ['Sarah Jenkins', 'David Mueller', 'Elena Rostova', 'Kenji Sato', 'Maria Garcia'];
  const departments = ['Sales Operations', 'Global Procurement', 'Supply Chain Ops', 'Finance & Controlling', 'Enterprise IT'];
  const priorities = ['HIGH', 'MEDIUM', 'LOW', 'CRITICAL', 'HIGH'];
  const currencies = ['INR', 'EUR', 'GBP', 'USD', 'INR'];
  const plants = ['1000', '1100', '2000', '3000'];
  const companies = ['1010', '1710', '2010', '3010'];
  for (let i = 1; i <= count; i++) {
    const row = {};
    for (const f of fields) {
      const name = f.name;
      const lower = name.toLowerCase();
      const t = String(f.type || '').toLowerCase();
      if (t === 'sysuuid_x16') {
        row[name] = `MOCK-${1000 + i}`;
      } else if (t === 'abap.boolean') {
        row[name] = i % 2 === 1;
      } else if (f.semanticRole === 'STATUS' || lower.includes('status')) {
        row[name] = statuses[(i - 1) % statuses.length];
      } else if (lower.includes('requester') || lower.includes('createdby') || lower.includes('owner')) {
        row[name] = requesters[(i - 1) % requesters.length];
      } else if (lower.includes('department') || lower.includes('orgunit') || lower.includes('costcenter')) {
        row[name] = departments[(i - 1) % departments.length];
      } else if (lower.includes('priority')) {
        row[name] = priorities[(i - 1) % priorities.length];
      } else if (lower.includes('suppliername') || lower.includes('vendorname')) {
        row[name] = suppliers[(i - 1) % suppliers.length];
      } else if (lower.includes('supplier') || lower.includes('vendor') || lower.includes('lifnr')) {
        row[name] = String(100000 + i);
      } else if (lower.includes('company') || lower.includes('bukrs')) {
        row[name] = companies[(i - 1) % companies.length];
      } else if (lower.includes('plant') || lower.includes('werks')) {
        row[name] = plants[(i - 1) % plants.length];
      } else if (t === 'abap.int4' || t === 'abap.int8') {
        row[name] = i * 10;
      } else if (t === 'abap.dec' || t === 'abap.curr' || t === 'abap.quan') {
        row[name] = Number((i * 1250.5).toFixed(2));
      } else if (t === 'abap.dats' || lower.includes('date')) {
        row[name] = `2026-11-${String(10 + i).padStart(2, '0')}`;
      } else if (t === 'abap.cuky' || lower.includes('currency') || lower.includes('waers')) {
        row[name] = currencies[(i - 1) % currencies.length];
      } else if (t === 'abap.unit' || lower.includes('unit') || lower.includes('meins')) {
        row[name] = 'EA';
      } else if (f.isKey || lower.includes('docnumber') || lower.includes('documentnumber')) {
        row[name] = `DOC-${202600 + i}`;
      } else {
        row[name] = `${f.label || name} #${i}`;
      }
    }
    rows.push(row);
  }
  return rows;
}

export function generateFioriProjectScaffolding(project, architecture, uiConfig = {}) {
  const rootEntity = project.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
  if (!rootEntity) return [];

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
  const appId = uiConfig.appId || `com.fiorify.custom.${prefix}`;
  const appTitle = uiConfig.pageTitle || project.projectName || `${rootEntity.businessName || rootEntity.name} Application`;
  const uiPrefs = {
    ...(project.requirementsSpec?.uiPreferences || {}),
    ...(uiConfig || {})
  };
  const floorplan = String(uiPrefs.floorplan || '').toUpperCase();
  const explicitFreestyle =
    String(uiPrefs.uiType || '').toUpperCase() === 'FREESTYLE' ||
    floorplan === 'WORKLIST' ||
    floorplan === 'ANALYTICAL_LIST_PAGE' ||
    floorplan === 'OVERVIEW_PAGE' ||
    floorplan === 'FREESTYLE_WIZARD';
  const isFreestylePattern = explicitFreestyle;
  const artifacts = [];

  // 1. webapp/Component.js
  const componentJs = isFreestylePattern
    ? `sap.ui.define(["sap/ui/core/UIComponent"], function (UIComponent) {
  "use strict";

  return UIComponent.extend("${appId}.Component", {
    metadata: {
      manifest: "json"
    },
    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      if (this.getRouter) {
        this.getRouter().initialize();
      }
    }
  });
});
`
    : `sap.ui.define(["sap/fe/core/AppComponent"], function (AppComponent) {
  "use strict";

  return AppComponent.extend("${appId}.Component", {
    metadata: {
      manifest: "json"
    }
  });
});
`;

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_COMPONENT,
    objectName: 'Component.js',
    filePath: 'webapp/Component.js',
    content: componentJs,
    language: 'JAVASCRIPT',
    sourceEntityIds: [rootEntity.entityId]
  }));

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'Component-preload.js',
    filePath: 'webapp/Component-preload.js',
    content: `sap.ui.predefine("${appId}/Component-preload", [], function () { return {}; });\n`,
    language: 'JAVASCRIPT',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 2. webapp/index.html
  const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${appTitle}</title>
  <style>
    html, body, #content, .sapUiView, [data-sap-ui-component], [id$="-uiarea"] {
      height: 100% !important;
      width: 100% !important;
      margin: 0;
      padding: 0;
    }
    .sapUiView, .sapMPage {
      height: 100vh !important;
    }
  </style>
  <script
    id="sap-ui-bootstrap"
    src="resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-resourceroots='{ "${appId}": "./" }'
    data-sap-ui-oninit="module:sap/ui/core/ComponentSupport"
    data-sap-ui-compatVersion="edge"
    data-sap-ui-async="true"
    data-sap-ui-preload="async"
    onerror="window.handleUi5BootstrapError && window.handleUi5BootstrapError()"
  ></script>
  <script>
    window.__fiorifyCdnTried = false;
    window.handleUi5BootstrapError = function() {
      if (!window.__fiorifyCdnTried) {
        window.__fiorifyCdnTried = true;
        var s = document.createElement('script');
        s.id = 'sap-ui-bootstrap-cdn';
        s.src = 'https://ui5.sap.com/1.120.0/resources/sap-ui-core.js';
        s.setAttribute('data-sap-ui-theme', 'sap_horizon');
        s.setAttribute('data-sap-ui-resourceroots', '{ "${appId}": "./" }');
        s.setAttribute('data-sap-ui-oninit', 'module:sap/ui/core/ComponentSupport');
        s.setAttribute('data-sap-ui-compatVersion', 'edge');
        s.setAttribute('data-sap-ui-async', 'true');
        s.setAttribute('data-sap-ui-preload', 'async');
        s.onerror = function() { setTimeout(showCdnFallback, 100); };
        document.head.appendChild(s);
        return;
      }
      setTimeout(showCdnFallback, 100);
    };
    setTimeout(function() {
      if (!window.sap || !window.sap.ui) {
        window.handleUi5BootstrapError();
      }
    }, 5000);
    function showCdnFallback() {
      if (!window.__fiorifyFallbackLoaded) {
        window.__fiorifyFallbackLoaded = true;
        window.location.replace('./preview.html');
      }
    }
    window.addEventListener('error', function(ev) {
      var msg = (ev && ev.message) || '';
      if (msg.indexOf('sap/fe/') !== -1 || msg.indexOf('ModuleError') !== -1 || msg.indexOf('failed to load') !== -1) {
        showCdnFallback();
      }
    });
    window.addEventListener('unhandledrejection', function(ev) {
      var msg = String((ev && ev.reason && ev.reason.message) || (ev && ev.reason) || '');
      if (msg.indexOf('sap/fe/') !== -1 || msg.indexOf('ModuleError') !== -1) {
        showCdnFallback();
      }
    });
  </script>
</head>
<body class="sapUiBody" id="content">
  <div
    data-sap-ui-component
    data-name="${appId}"
    data-id="rootComponent"
    data-settings='{ "id": "${appId}" }'
  ></div>
</body>
</html>
`;

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_INDEX_HTML,
    objectName: 'index.html',
    filePath: 'webapp/index.html',
    content: indexHtml,
    language: 'HTML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 2b. Self-contained offline/proxy-safe Horizon preview fallback
  const previewServiceBase = `/sap/opu/odata4/sap/${formatCdsViewName('ZUI_', (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '')).toLowerCase()}/srvd/sap/${formatCdsViewName('ZUI_', (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '')).toLowerCase()}/0001`;
  const previewFallbackHtml = buildInteractiveFioriPreviewHtml(project, previewServiceBase);
  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'preview.html',
    filePath: 'webapp/preview.html',
    content: previewFallbackHtml,
    language: 'HTML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 3. webapp/i18n/i18n.properties
  let i18n = `# Fiorify Generated i18n Bundle for ${project.projectName}\n`;
  i18n += `appTitle=${appTitle}\n`;
  i18n += `appDescription=${project.description || 'SAP S/4HANA 2023 Modernization Application'}\n`;
  i18n += `T_NEW_OBJECT|${rootEntity.name}=New ${rootEntity.businessName || rootEntity.name}\n`;
  i18n += `\n# Entity Labels\n`;
  for (const ent of project.dataModelSpec?.entities || []) {
    i18n += `entity.${ent.name}=${ent.businessName || ent.name}\n`;
    for (const f of ent.fields || []) {
      i18n += `field.${ent.name}.${f.name}=${f.label || f.name}\n`;
    }
  }

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_I18N,
    objectName: 'i18n.properties',
    filePath: 'webapp/i18n/i18n.properties',
    content: i18n,
    language: 'PROPERTIES',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 4. package.json (zero-bloat local runner; no heavy @sap/ux-ui5-tooling install required)
  const packageJson = {
    name: `fiorify-${prefix}-ui`,
    version: '1.0.0',
    description: project.description || `SAP Fiori Elements Application for ${project.projectName}`,
    scripts: {
      start: 'node start.js',
      'start:fast': 'node start.js',
      'start:ui5': 'ui5 serve --config ui5-mock.yaml --port 8080 --open index.html',
      'start:sap': 'ui5 serve --port 8080 --open test/flpSandbox.html',
      build: 'ui5 build --clean-dest'
    },
    dependencies: {},
    devDependencies: {
      '@ui5/cli': '^3.0.0',
      '@sap/ux-ui5-tooling': '^1.15.0',
      '@sap-ux/ui5-middleware-fe-mockserver': '^2.1.0'
    }
  };

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_PACKAGE_JSON,
    objectName: 'package.json',
    filePath: 'package.json',
    content: JSON.stringify(packageJson, null, 2),
    language: 'JSON',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 5. ui5.yaml (with fiori-tools-proxy for SAP S/4HANA OData backend)
  const ui5Yaml = `specVersion: "3.0"
metadata:
  name: fiorify-${prefix}-ui
type: application
framework:
  name: SAPUI5
  version: "${TARGET_UI5_VERSION_S4HANA2023}"
  libraries:
    - name: sap.m
    - name: sap.ui.core
    - name: sap.ui.layout
    - name: sap.f
    - name: sap.uxap
    - name: sap.fe.templates
    - name: themelib_sap_horizon
server:
  customMiddleware:
    - name: fiori-tools-proxy
      afterMiddleware: compression
      configuration:
        ignoreCertError: false
        backend:
          - path: /sap
            url: http://localhost:8000
            destination: ${project.targetDestination || 'S21_FIORI'}
`;

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_UI5_YAML,
    objectName: 'ui5.yaml',
    filePath: 'ui5.yaml',
    content: ui5Yaml,
    language: 'YAML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 5a-mock. ui5-mock.yaml & webapp/localService/* (Enables zero-backend local `npm start` without blank screen)
  const serviceName = formatCdsViewName('ZUI_', (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '')).toUpperCase();
  const mainServiceUri = `/sap/opu/odata4/sap/${serviceName.toLowerCase()}/srvd/sap/${serviceName.toLowerCase()}/0001/`;
  const ui5MockYaml = `specVersion: "3.0"
metadata:
  name: fiorify-${prefix}-ui
type: application
framework:
  name: SAPUI5
  version: "${TARGET_UI5_VERSION_S4HANA2023}"
  libraries:
    - name: sap.m
    - name: sap.ui.core
    - name: sap.ui.layout
    - name: sap.f
    - name: sap.uxap
    - name: sap.fe.templates
    - name: themelib_sap_horizon
server:
  customMiddleware:
    - name: sap-fe-mockserver
      beforeMiddleware: csp
      configuration:
        mountPath: /
        services:
          - urlPath: ${mainServiceUri}
            metadataPath: ./webapp/localService/metadata.xml
            mockdataPath: ./webapp/localService/mockdata
            generateMockData: true
        annotations: []
`;

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'ui5-mock.yaml',
    filePath: 'ui5-mock.yaml',
    content: ui5MockYaml,
    language: 'YAML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  const metadataXml = buildODataMetadataXml(project, architecture);
  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'metadata.xml',
    filePath: 'webapp/localService/metadata.xml',
    content: metadataXml,
    language: 'XML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  const correlatedMockMap = buildProjectMockDataMap(project, 15, 4);
  const rootKeyField = (rootEntity.fields || []).find((f) => f.isKey) || rootEntity.fields?.[0];
  const rawRootFallback = correlatedMockMap[rootEntity.name] || buildSampleMockRows(rootEntity, 15);
  const aiRootRows = Array.isArray(project.dataModelSpec?.sampleMockRows) && project.dataModelSpec.sampleMockRows.length > 0
    ? project.dataModelSpec.sampleMockRows
    : null;
  const resolvedRootRows = aiRootRows
    ? aiRootRows.map((aiRow, idx) => {
        const base = rawRootFallback[idx % rawRootFallback.length] || {};
        const aligned = {};
        for (const f of rootEntity.fields || []) {
          aligned[f.name] = aiRow?.[f.name] !== undefined && aiRow[f.name] !== null && aiRow[f.name] !== ''
            ? aiRow[f.name]
            : base[f.name];
        }
        aligned.CreatedBy = aiRow?.CreatedBy || base.CreatedBy || 'DEMO_ADMIN';
        aligned.CreatedAt = aiRow?.CreatedAt || base.CreatedAt || new Date().toISOString();
        aligned.LastChangedBy = aiRow?.LastChangedBy || base.LastChangedBy || 'DEMO_ADMIN';
        aligned.LastChangedAt = aiRow?.LastChangedAt || base.LastChangedAt || aligned.CreatedAt;
        aligned.LocalLastChangedAt = aiRow?.LocalLastChangedAt || base.LocalLastChangedAt || aligned.CreatedAt;
        return aligned;
      })
    : rawRootFallback;

  for (const ent of project.dataModelSpec?.entities || []) {
    const isRootEnt = ent.entityId === rootEntity.entityId && ent.name === rootEntity.name;
    let mockRows = isRootEnt ? resolvedRootRows : (correlatedMockMap[ent.name] || buildSampleMockRows(ent, 15));
    if (!isRootEnt && resolvedRootRows.length > 0 && mockRows.length > 0) {
      const rel = (project.dataModelSpec?.relationships || []).find((r) => r.targetEntityId === ent.entityId || r.targetEntity === ent.name);
      const childKeyField = (ent.fields || []).find((f) => f.isKey)?.name || ent.fields?.[0]?.name;
      const parentFkField =
        (ent.fields || []).find((f) => String(f.semanticRole || '').toUpperCase() === 'PARENT_KEY')?.name ||
        (rel?.mapping?.[0]?.targetField && rel.mapping[0].targetField !== childKeyField ? rel.mapping[0].targetField : null) ||
        (rootKeyField?.name && rootKeyField.name !== childKeyField && (ent.fields || []).some((f) => f.name === rootKeyField.name) ? rootKeyField.name : null);
      const sourceKeyField = rel?.mapping?.[0]?.sourceField || rootKeyField?.name;
      mockRows = resolvedRootRows.flatMap((rRow, rIdx) => {
        const pVal = sourceKeyField ? rRow[sourceKeyField] : null;
        return [0, 1].map((cOffset) => {
          const baseChild = { ...mockRows[(rIdx * 2 + cOffset) % mockRows.length] };
          if (parentFkField && parentFkField !== childKeyField && pVal !== undefined && pVal !== null) {
            baseChild[parentFkField] = pVal;
          }
          if (childKeyField) {
            baseChild[childKeyField] = `00000000-0000-4000-8000-${String(rIdx * 2 + cOffset + 1).padStart(12, '0')}`;
          }
          baseChild.CreatedBy = baseChild.CreatedBy || 'DEMO_ADMIN';
          baseChild.CreatedAt = baseChild.CreatedAt || new Date().toISOString();
          baseChild.LastChangedBy = baseChild.LastChangedBy || 'DEMO_ADMIN';
          baseChild.LastChangedAt = baseChild.LastChangedAt || baseChild.CreatedAt;
          baseChild.LocalLastChangedAt = baseChild.LocalLastChangedAt || baseChild.CreatedAt;
          return baseChild;
        });
      });
    }
    artifacts.push(createFioriArtifact({
      projectId: project.projectId,
      artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
      objectName: `${ent.name}.json`,
      filePath: `webapp/localService/mockdata/${ent.name}.json`,
      content: JSON.stringify(mockRows, null, 2),
      language: 'JSON',
      sourceEntityIds: [ent.entityId]
    }));
  }

  // 5b. xs-app.json (BTP Managed AppRouter / HTML5 App Repository)
  const xsAppJson = {
    welcomeFile: '/index.html',
    authenticationMethod: 'route',
    routes: [
      {
        source: '^/sap/(.*)$',
        target: '/sap/$1',
        destination: project.targetDestination || 'S21_FIORI',
        authenticationType: 'xsuaa',
        csrfProtection: true
      },
      {
        source: '^/(.*)$',
        target: '$1',
        service: 'html5-apps-repo-rt',
        authenticationType: 'xsuaa'
      }
    ]
  };
  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'xs-app.json',
    filePath: 'xs-app.json',
    content: JSON.stringify(xsAppJson, null, 2),
    language: 'JSON',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 5c. webapp/test/flpSandbox.html (Local Fiori Launchpad Sandbox)
  const flpSandboxHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${appTitle} — FLP Sandbox</title>
  <style>
    html, body, [data-sap-ui-component] {
      height: 100% !important;
      width: 100% !important;
      margin: 0;
      padding: 0;
    }
  </style>
  <script id="sap-ui-bootstrap"
    src="../resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-resourceroots='{ "${appId}": "../" }'
    data-sap-ui-oninit="module:sap/ui/core/ComponentSupport"
    data-sap-ui-compatVersion="edge"
    data-sap-ui-async="true">
  </script>
</head>
<body class="sapUiBody">
  <div data-sap-ui-component data-name="${appId}" data-id="flpComponent" data-settings='{"id":"${appId}"}'></div>
</body>
</html>
`;

  // 5d. Zero-dependency Local OData V4 Mock Server (mockserver.js) + Integrated Runner (start.js)
  const entityNames = (project.dataModelSpec?.entities || []).map((e) => e.name);
  const rootEntityForRules = (project.dataModelSpec?.entities || []).find((e) => e.entityType === 'ROOT' || e.isRoot) || project.dataModelSpec?.entities?.[0];
  const resolvedSpec = resolveProjectRuleSpecs(project);
  const ruleSpecs = Array.isArray(resolvedSpec) ? resolvedSpec : (Array.isArray(resolvedSpec?.rules) ? resolvedSpec.rules : []);
  const actionRules = Array.isArray(resolvedSpec?.actionRules) ? resolvedSpec.actionRules : resolveActionLifecycleRules(project, rootEntityForRules?.fields || []);
  const mockServerJs = `const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.MOCK_PORT || 8000);
const SERVICE_URI = '${mainServiceUri}';
const METADATA_PATH = path.join(__dirname, 'webapp', 'localService', 'metadata.xml');
const MOCKDATA_DIR = path.join(__dirname, 'webapp', 'localService', 'mockdata');
const ENTITIES = ${JSON.stringify(entityNames)};
const RULE_SPECS = ${JSON.stringify(ruleSpecs)};
const ACTION_RULES = ${JSON.stringify(actionRules)};

function applyAndValidateRules(row) {
  const rulesList = Array.isArray(RULE_SPECS) ? RULE_SPECS : (Array.isArray(RULE_SPECS && RULE_SPECS.rules) ? RULE_SPECS.rules : []);
  for (const r of rulesList) {
    if (r.type === 'FORMULA' && r.targetField && r.leftField && r.rightField) {
      const lv = Number(row[r.leftField]);
      const rv = Number(row[r.rightField]);
      if (!Number.isNaN(lv) && !Number.isNaN(rv)) {
        row[r.targetField] = r.operator === '+' ? Number((lv + rv).toFixed(3)) : Number((lv - rv).toFixed(3));
      }
    }
  }
  for (const r of rulesList) {
    if (r.type === 'REQUIRED' && r.field) {
      const val = row[r.field];
      if (val === undefined || val === null || String(val).trim() === '') {
        return r.message || (r.field + ' is required.');
      }
    }
    if (r.type === 'COMPARE_FIELDS' && r.leftField && r.rightField) {
      const lv = Number(row[r.leftField]);
      const rv = Number(row[r.rightField]);
      if (!Number.isNaN(lv) && !Number.isNaN(rv)) {
        if (r.operator === '>' && lv > rv) return r.message || (r.leftField + ' cannot exceed ' + r.rightField);
        if (r.operator === '>=' && lv >= rv) return r.message || (r.leftField + ' must be less than ' + r.rightField);
        if (r.operator === '<' && lv < rv) return r.message || (r.leftField + ' cannot be less than ' + r.rightField);
      }
    }
    if (r.type === 'RANGE' && r.field) {
      const nv = Number(row[r.field]);
      if (!Number.isNaN(nv)) {
        if (r.min !== undefined && nv < r.min) return r.message || (r.field + ' must be >= ' + r.min);
        if (r.max !== undefined && nv > r.max) return r.message || (r.field + ' must be <= ' + r.max);
      }
    }
  }
  return null;
}

const MOCK_STORE = {};

function readMockRows(entityName) {
  if (MOCK_STORE[entityName]) return MOCK_STORE[entityName];
  const file = path.join(MOCKDATA_DIR, entityName + '.json');
  if (!fs.existsSync(file)) { MOCK_STORE[entityName] = []; return MOCK_STORE[entityName]; }
  try { MOCK_STORE[entityName] = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { MOCK_STORE[entityName] = []; }
  return MOCK_STORE[entityName];
}

function writeMockRows(entityName, rows) {
  MOCK_STORE[entityName] = rows;
  try {
    const file = path.join(MOCKDATA_DIR, entityName + '.json');
    fs.writeFileSync(file, JSON.stringify(rows, null, 2), 'utf8');
  } catch {}
}

function makeUuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function applyODataQuery(rows, queryStr) {
  if (!queryStr) return rows;
  const params = new URLSearchParams(queryStr);
  let out = [...rows];
  const search = (params.get('$search') || '').replace(/^"|"$/g, '').trim().toLowerCase();
  if (search) {
    out = out.filter((r) => Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(search)));
  }
  const filter = (params.get('$filter') || '').trim();
  if (filter) {
    // Support OData V4 grouped OR/AND filter clauses like: (Status eq 'OK' or Status eq 'APPROVED') and (contains(Plant,'1000'))
    const stripOuterParens = (s) => {
      let t = s.trim();
      while (t.startsWith('(') && t.endsWith(')')) {
        let depth = 0, wrapsAll = true;
        for (let idx = 0; idx < t.length; idx++) {
          if (t[idx] === '(') depth++;
          else if (t[idx] === ')') depth--;
          if (depth === 0 && idx < t.length - 1) { wrapsAll = false; break; }
        }
        if (!wrapsAll) break;
        t = t.slice(1, -1).trim();
      }
      return t;
    };
    const splitTopLevel = (expr, opWord) => {
      const parts = [];
      let depth = 0, inStr = false, last = 0;
      const re = new RegExp('\\\\s+' + opWord + '\\\\s+', 'gi');
      for (let idx = 0; idx < expr.length; idx++) {
        const ch = expr[idx];
        if (ch === "'") inStr = !inStr;
        else if (!inStr && ch === '(') depth++;
        else if (!inStr && ch === ')') depth--;
        if (!inStr && depth === 0) {
          re.lastIndex = idx;
          const m = re.exec(expr);
          if (m && m.index === idx) {
            parts.push(expr.slice(last, idx));
            idx += m[0].length - 1;
            last = idx + 1;
          }
        }
      }
      parts.push(expr.slice(last));
      return parts.map((p) => p.trim()).filter(Boolean);
    };
    const evalFilter = (row, expr) => {
      const clean = stripOuterParens(expr);
      const orParts = splitTopLevel(clean, 'or');
      if (orParts.length > 1) return orParts.some((p) => evalFilter(row, p));
      const andParts = splitTopLevel(clean, 'and');
      if (andParts.length > 1) return andParts.every((p) => evalFilter(row, p));
      const eqM = clean.match(/^(\\w+)\\s+eq\\s+'([^']*)'$/i);
      if (eqM) return String(row[eqM[1]] ?? '').toLowerCase() === eqM[2].toLowerCase();
      const neM = clean.match(/^(\\w+)\\s+ne\\s+'([^']*)'$/i);
      if (neM) return String(row[neM[1]] ?? '').toLowerCase() !== neM[2].toLowerCase();
      const cM = clean.match(/^contains\\(\\s*(\\w+)\\s*,\\s*'([^']*)'\\s*\\)$/i);
      if (cM) return String(row[cM[1]] ?? '').toLowerCase().includes(cM[2].toLowerCase());
      return true;
    };
    out = out.filter((r) => evalFilter(r, filter));
  }
  const orderby = (params.get('$orderby') || '').trim();
  if (orderby) {
    const [field, dir] = orderby.split(/\\s+/);
    const desc = String(dir || '').toLowerCase() === 'desc';
    out.sort((a, b) => {
      const av = String(a[field] ?? '');
      const bv = String(b[field] ?? '');
      return desc ? bv.localeCompare(av) : av.localeCompare(bv);
    });
  }
  const skip = Number(params.get('$skip') || 0);
  const top = params.has('$top') ? Number(params.get('$top')) : out.length;
  return out.slice(skip, skip + top);
}

function matchKey(row, keyExpr) {
  if (!keyExpr) return false;
  const clean = keyExpr.replace(/^['"]|['"]$/g, '');
  const kv = clean.match(/^(\\w+)=(.+)$/);
  const targetVal = kv ? kv[2].replace(/^['"]|['"]$/g, '') : clean;
  if (kv && row[kv[1]] !== undefined) return String(row[kv[1]]) === targetVal;
  return Object.values(row).some((v) => String(v) === targetVal);
}

function handleSubRequest(method, rawUrl, rawBody) {
  const m = String(method || 'GET').toUpperCase();
  const [cleanUrl, queryStr = ''] = rawUrl.split('?');
  const rel = cleanUrl.startsWith(SERVICE_URI) ? cleanUrl.slice(SERVICE_URI.length) : cleanUrl.replace(/^\\/+/, '');
  if (rel === '$metadata') {
    const xml = fs.existsSync(METADATA_PATH) ? fs.readFileSync(METADATA_PATH, 'utf8') : '';
    return { status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8' }, body: xml };
  }
  if (rel === '' || rel === '/') {
    const doc = { '@odata.context': '$metadata', value: ENTITIES.map((n) => ({ name: n, kind: 'EntitySet', url: n })) };
    return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(doc) };
  }
  const entityName = ENTITIES.find((n) => rel === n || rel.startsWith(n + '('));
  if (entityName) {
    const rows = readMockRows(entityName);
    let parsed = {};
    if (rawBody) { try { parsed = JSON.parse(rawBody); } catch { parsed = {}; } }
    const keyMatch = rel.match(/\\(([^)]+)\\)(.*)$/);
    const tail = keyMatch ? (keyMatch[2] || '').replace(/^\\//, '') : '';
    if (m === 'POST' && !keyMatch) {
      const sample = rows[0] || {};
      const uuidKey = Object.keys(sample).find((k) => /uuid$/i.test(k));
      const id = makeUuid();
      const nowIso = new Date().toISOString();
      const created = {
        ...(uuidKey ? { [uuidKey]: id } : { ID: id }),
        CreatedBy: 'DEMO_ADMIN',
        CreatedAt: nowIso,
        LastChangedBy: 'DEMO_ADMIN',
        LastChangedAt: nowIso,
        ...parsed
      };
      const ruleErr = applyAndValidateRules(created);
      if (ruleErr) {
        return { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: ruleErr } }) };
      }
      rows.unshift(created);
      writeMockRows(entityName, rows);
      return { status: 201, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ '@odata.context': '$metadata#' + entityName + '/$entity', ...created }) };
    }
    if (keyMatch) {
      const idx = rows.findIndex((r) => matchKey(r, keyMatch[1]));
      const targetIdx = idx >= 0 ? idx : 0;
      if (tail) {
        // Bound action (e.g. draftEdit, draftActivate, executeApprove)
        if (m === 'POST') {
          const targetRow = rows[targetIdx] || {};
          const actionRule = ACTION_RULES.find((ar) => {
            const cleanAct = String(ar.actionLabel || '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
            return tail.toLowerCase().includes(cleanAct) || cleanAct.includes(tail.replace(/^execute/i, '').toLowerCase());
          });
          if (actionRule) {
            const statusFieldKey = Object.keys(targetRow).find((k) => /status|state/i.test(k));
            const curStatus = String(statusFieldKey ? targetRow[statusFieldKey] : (targetRow.OverallStatus || '')).toUpperCase();
            if (actionRule.blockedFrom && actionRule.blockedFrom.some((s) => String(s).toUpperCase() === curStatus)) {
              return { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: { code: 'INVALID_TRANSITION', message: 'Action not allowed in status ' + curStatus } }) };
            }
            if (actionRule.allowedFrom && actionRule.allowedFrom.length > 0 && curStatus && !actionRule.allowedFrom.some((s) => String(s).toUpperCase() === curStatus)) {
              return { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: { code: 'INVALID_TRANSITION', message: 'Action requires status: ' + actionRule.allowedFrom.join(', ') } }) };
            }
            for (const p of (actionRule.parameters || [])) {
              if (p.mandatory !== false && (parsed[p.name] === undefined || String(parsed[p.name]).trim() === '')) {
                return { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: { code: 'PARAM_REQUIRED', message: (p.label || p.name) + ' is required.' } }) };
              }
              if (parsed[p.name] !== undefined && Object.prototype.hasOwnProperty.call(targetRow, p.name)) {
                targetRow[p.name] = parsed[p.name];
              }
            }
          }
          const nextStatus = actionRule?.targetStatus && actionRule.targetStatus !== 'Processed'
            ? actionRule.targetStatus
            : (
                /release/i.test(tail)
                  ? 'RELEASED'
                  : /confirm/i.test(tail)
                    ? 'CONFIRMED'
                    : /approve|accept/i.test(tail)
                      ? 'APPROVED'
                      : /reject|cancel|decline/i.test(tail)
                        ? 'REJECTED'
                        : /submit/i.test(tail)
                          ? 'SUBMITTED'
                          : /close/i.test(tail)
                            ? 'CLOSED'
                            : 'PROCESSED'
              );
          if (actionRule?.formula === 'PERCENT_REDUCE' || actionRule?.formula === 'PERCENT_INCREASE') {
            if (actionRule.targetField && targetRow[actionRule.targetField] !== undefined) {
              const pct = Number(parsed.Percent ?? Object.values(parsed)[0] ?? 0);
              const cur = Number(targetRow[actionRule.targetField] || 0);
              const factor = actionRule.formula === 'PERCENT_INCREASE' ? (100 + pct) / 100 : (100 - pct) / 100;
              targetRow[actionRule.targetField] = Number((cur * factor).toFixed(2));
            }
          } else if (actionRule?.flagField && actionRule?.flagValue !== undefined) {
            targetRow[actionRule.flagField] = actionRule.flagValue === 'abap_true' ? true : actionRule.flagValue;
          } else if (nextStatus) {
            for (const k of Object.keys(targetRow)) {
              if (/status|state/i.test(k)) targetRow[k] = nextStatus;
            }
            if (!Object.keys(targetRow).some((k) => /status|state/i.test(k))) {
              targetRow.OverallStatus = nextStatus;
            }
          } else if (/activate/i.test(tail) && targetRow.IsActiveEntity !== undefined) {
            targetRow.IsActiveEntity = true;
          }
          writeMockRows(entityName, rows);
          return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ '@odata.context': '../$metadata#' + entityName + '/$entity', ...targetRow }) };
        }
        // Child navigation (e.g. Entity(...)/_LineItems)
        const cleanTail = tail.replace(/^_/, '').replace(/s$/i, '').toLowerCase();
        const childMatch = ENTITIES.find((c) => c !== entityName && (cleanTail.includes(c.toLowerCase()) || c.toLowerCase().includes(cleanTail)))
          || (tail.startsWith('_') ? ENTITIES.find((c) => c !== entityName) : null);
        if (childMatch) {
          const childRows = applyODataQuery(readMockRows(childMatch), queryStr);
          return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ '@odata.context': '../$metadata#' + childMatch, '@odata.count': childRows.length, value: childRows }) };
        }
      }
      if (m === 'DELETE') {
        if (rows.length > 0 && idx >= 0) { rows.splice(idx, 1); writeMockRows(entityName, rows); }
        return { status: 204, headers: { 'Content-Type': 'application/json' }, body: '' };
      }
      if (m === 'PATCH' || m === 'PUT') {
        if (rows[targetIdx]) {
          const candidate = { ...rows[targetIdx], ...parsed, LastChangedBy: 'DEMO_ADMIN', LastChangedAt: new Date().toISOString() };
          const ruleErr = applyAndValidateRules(candidate);
          if (ruleErr) {
            return { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: ruleErr } }) };
          }
          Object.assign(rows[targetIdx], candidate);
          writeMockRows(entityName, rows);
        }
        const updated = rows[targetIdx] || parsed;
        return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ '@odata.context': '../$metadata#' + entityName + '/$entity', ...updated }) };
      }
      const payload = { '@odata.context': '../$metadata#' + entityName + '/$entity', ...(rows[targetIdx] || {}) };
      return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) };
    }
    const filtered = applyODataQuery(rows, queryStr);
    const payload = { '@odata.context': '$metadata#' + entityName, '@odata.count': filtered.length, value: filtered };
    return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) };
  }
  return { status: 404, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Unknown OData resource: ' + rel } }) };
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  res.setHeader('OData-Version', '4.0');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method === 'HEAD') {
    res.writeHead(200, { 'OData-Version': '4.0', 'x-csrf-token': 'fiorify-mock-csrf' });
    res.end();
    return;
  }

  if (urlPath.startsWith('/sap/bc/lrep/')) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ changes: [], contexts: [], variantSection: {} }));
    return;
  }

  if (urlPath.startsWith('/sap/bc/ui2/flp')) {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'POST' && urlPath.endsWith('/$batch')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const ct = req.headers['content-type'] || '';
      const m = ct.match(/boundary=([^;\\s]+)/i);
      const boundary = m ? m[1].replace(/^"|"$/g, '') : 'batch_mock';
      const parts = body.split('--' + boundary).filter((p) => p.includes('HTTP/1.1'));
      const out = parts.map((part) => {
        const lineMatch = part.match(/(GET|POST|PATCH|PUT|DELETE)\\s+([^\\s]+)\\s+HTTP\\/1\\.1/);
        const subMethod = lineMatch ? lineMatch[1] : 'GET';
        const subUrl = lineMatch ? lineMatch[2] : SERVICE_URI;
        const bodyIdx = part.search(/\\r?\\n\\r?\\n\\{/);
        const subBody = bodyIdx >= 0 ? part.slice(bodyIdx).trim() : '';
        const r = handleSubRequest(subMethod, subUrl, subBody);
        return '--' + boundary + '\\r\\nContent-Type: application/http\\r\\nContent-Transfer-Encoding: binary\\r\\n\\r\\nHTTP/1.1 ' + r.status + ' OK\\r\\nContent-Type: ' + r.headers['Content-Type'] + '\\r\\nOData-Version: 4.0\\r\\n\\r\\n' + r.body + '\\r\\n';
      }).join('') + '--' + boundary + '--\\r\\n';
      res.writeHead(200, { 'Content-Type': 'multipart/mixed; boundary=' + boundary });
      res.end(out);
    });
    return;
  }

  if (urlPath.startsWith(SERVICE_URI)) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const r = handleSubRequest(req.method, req.url, body);
      res.writeHead(r.status, r.headers);
      res.end(r.body);
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not Found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('[Fiorify Mock OData V4] Listening on http://127.0.0.1:' + PORT + SERVICE_URI);
});
`;

  const startJs = `const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const WEBAPP_DIR = path.join(__dirname, 'webapp');
const UI_PORT = Number(process.env.PORT || 8080);
const UI5_CDN_BASE = 'https://ui5.sap.com';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.properties': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function findFreePort(preferredPort = 0) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, '127.0.0.1', () => {
        const port = fallback.address().port;
        fallback.close(() => resolve(port));
      });
    });
    probe.listen(preferredPort, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

(async () => {
  const HOST = process.env.VCAP_APPLICATION ? '0.0.0.0' : '127.0.0.1';
  const ACTUAL_UI_PORT = process.env.VCAP_APPLICATION ? UI_PORT : await findFreePort(UI_PORT);
  const DEST_NAME = (process.env.SAP_DESTINATION_NAME || '').trim();
  const IS_PLACEHOLDER_DEST = !DEST_NAME || DEST_NAME === '<YOUR_SAP_DESTINATION>';
  const BACKEND_URL_ENV = (process.env.SAP_URL || process.env.SAP_BACKEND_URL || '').trim();
  const SAP_CLIENT = (process.env.SAP_CLIENT || '${project.sourceClient || '200'}').trim();

  let vcapServices = {};
  try {
    vcapServices = process.env.VCAP_SERVICES ? JSON.parse(process.env.VCAP_SERVICES) : {};
  } catch {}
  const destService = (vcapServices.destination && vcapServices.destination[0] && vcapServices.destination[0].credentials) || null;
  const connService = (vcapServices.connectivity && vcapServices.connectivity[0] && vcapServices.connectivity[0].credentials) || null;

  const LIVE_SAP_MODE = Boolean(BACKEND_URL_ENV || (process.env.VCAP_APPLICATION && !IS_PLACEHOLDER_DEST && destService));

  let MOCK_PORT = 0;
  let mock = null;
  if (!LIVE_SAP_MODE) {
    MOCK_PORT = await findFreePort(Number(process.env.MOCK_PORT || 0));
    mock = spawn(process.execPath, [path.join(__dirname, 'mockserver.js')], {
      stdio: 'inherit',
      env: { ...process.env, MOCK_PORT: String(MOCK_PORT) }
    });
  }

  const tokenCache = {};
  function httpJsonRequest(targetUrl, options = {}, bodyStr = null) {
    return new Promise((resolve, reject) => {
      const parsed = new URL(targetUrl);
      const transport = parsed.protocol === 'https:' ? https : http;
      const req = transport.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method: options.method || 'GET',
          headers: options.headers || {}
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode >= 400) {
              return reject(new Error('HTTP ' + res.statusCode + ': ' + raw.slice(0, 300)));
            }
            try { resolve(JSON.parse(raw)); } catch { resolve(raw); }
          });
        }
      );
      req.on('error', reject);
      if (bodyStr) req.write(bodyStr);
      req.end();
    });
  }

  async function getOAuthToken(cacheKey, tokenBaseUrl, clientId, clientSecret) {
    const cached = tokenCache[cacheKey];
    if (cached && cached.expiresAt > Date.now() + 30000) return cached.token;
    const base = tokenBaseUrl.replace(/\\/+$/, '');
    const tokenUrl = base.endsWith('/oauth/token') ? base : base + '/oauth/token';
    const auth = Buffer.from(clientId + ':' + clientSecret).toString('base64');
    const data = await httpJsonRequest(
      tokenUrl + '?grant_type=client_credentials',
      {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + auth,
          'Content-Type': 'application/x-www-form-urlencoded'
        }
      },
      'grant_type=client_credentials'
    );
    tokenCache[cacheKey] = {
      token: data.access_token,
      expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000
    };
    return data.access_token;
  }

  async function resolveSapTarget() {
    if (BACKEND_URL_ENV) {
      return {
        url: BACKEND_URL_ENV.replace(/\\/+$/, ''),
        sapClient: SAP_CLIENT,
        proxyType: 'Internet',
        authHeader: process.env.SAP_AUTH_HEADER || ''
      };
    }
    const destToken = await getOAuthToken('dest', destService.url, destService.clientid, destService.clientsecret);
    const destRes = await httpJsonRequest(
      destService.uri.replace(/\\/+$/, '') + '/destination-configuration/v1/destinations/' + encodeURIComponent(DEST_NAME),
      { headers: { Authorization: 'Bearer ' + destToken } }
    );
    const cfg = destRes.destinationConfiguration || {};
    let authHeader = '';
    if (destRes.authTokens && destRes.authTokens[0] && destRes.authTokens[0].http_header) {
      authHeader = destRes.authTokens[0].http_header.value;
    } else if (cfg.User && cfg.Password) {
      authHeader = 'Basic ' + Buffer.from(cfg.User + ':' + cfg.Password).toString('base64');
    }
    let connToken = '';
    if (cfg.ProxyType === 'OnPremise' && connService) {
      const connUrl = connService.token_service_url || connService.url;
      connToken = await getOAuthToken('conn', connUrl, connService.clientid, connService.clientsecret);
    }
    return {
      url: String(cfg.URL || '').replace(/\\/+$/, ''),
      sapClient: cfg['sap-client'] || SAP_CLIENT,
      proxyType: cfg.ProxyType || 'Internet',
      locationId: cfg.CloudConnectorLocationId || '',
      authHeader,
      connToken
    };
  }

  function proxyToLiveSap(req, res) {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      try {
        const target = await resolveSapTarget();
        const targetUrl = new URL(target.url + req.url);
        if (target.sapClient && !targetUrl.searchParams.has('sap-client')) {
          targetUrl.searchParams.set('sap-client', target.sapClient);
        }
        const headers = { ...req.headers };
        delete headers.host;
        if (target.authHeader) headers.authorization = target.authHeader;
        if (target.sapClient) headers['sap-client'] = target.sapClient;

        let reqOptions;
        let transport;
        if (target.proxyType === 'OnPremise' && connService) {
          headers['Proxy-Authorization'] = 'Bearer ' + target.connToken;
          if (target.locationId) headers['SAP-Connectivity-SCC-Location_ID'] = target.locationId;
          transport = http;
          reqOptions = {
            hostname: connService.onpremise_proxy_host,
            port: Number(connService.onpremise_proxy_http_port || 20003),
            path: targetUrl.toString(),
            method: req.method,
            headers
          };
        } else {
          transport = targetUrl.protocol === 'https:' ? https : http;
          reqOptions = {
            hostname: targetUrl.hostname,
            port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
            path: targetUrl.pathname + targetUrl.search,
            method: req.method,
            headers
          };
        }

        const proxyReq = transport.request(reqOptions, (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
          proxyRes.pipe(res);
        });
        proxyReq.on('error', (err) => {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'SAP Gateway proxy error: ' + err.message }));
        });
        if (chunks.length) proxyReq.write(Buffer.concat(chunks));
        proxyReq.end();
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Failed to resolve SAP destination: ' + err.message }));
      }
    });
  }

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    // 1. Proxy OData & LREP calls to Live SAP S/4HANA (CF) or local mockserver.js
    if (urlPath.startsWith('/sap/')) {
      if (LIVE_SAP_MODE) {
        proxyToLiveSap(req, res);
        return;
      }
      const proxyReq = http.request(
        { hostname: '127.0.0.1', port: MOCK_PORT, path: req.url, method: req.method, headers: req.headers },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', (err) => {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Mock server unavailable: ' + err.message }));
      });
      req.pipe(proxyReq);
      return;
    }

    // 2. Serve local webapp file if it exists
    const cleanRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\\/+/, '');
    const localFile = path.resolve(WEBAPP_DIR, cleanRel);
    if (localFile.startsWith(WEBAPP_DIR) && fs.existsSync(localFile) && fs.statSync(localFile).isFile()) {
      const ext = path.extname(localFile).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(localFile).pipe(res);
      return;
    }

    // 3. Proxy /resources/* and /test-resources/* to SAPUI5 CDN (following redirects)
    if (urlPath.startsWith('/resources/') || urlPath.startsWith('/test-resources/')) {
      const fetchWithRedirect = (targetUrl, depth = 0) => {
        if (depth > 4) {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end('Too many redirects from UI5 CDN');
          return;
        }
        https.get(targetUrl, (cdnRes) => {
          if ([301, 302, 307, 308].includes(cdnRes.statusCode) && cdnRes.headers.location) {
            const nextUrl = cdnRes.headers.location.startsWith('http')
              ? cdnRes.headers.location
              : new URL(cdnRes.headers.location, targetUrl).toString();
            cdnRes.resume();
            fetchWithRedirect(nextUrl, depth + 1);
            return;
          }
          res.writeHead(cdnRes.statusCode || 200, cdnRes.headers);
          cdnRes.pipe(res);
        }).on('error', (err) => {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end('Failed to load UI5 resource from CDN: ' + err.message);
        });
      };
      fetchWithRedirect(UI5_CDN_BASE + req.url);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found: ' + urlPath);
  });

  server.listen(ACTUAL_UI_PORT, HOST, () => {
    const url = 'http://127.0.0.1:' + ACTUAL_UI_PORT + '/index.html';
    const modeLabel = LIVE_SAP_MODE
      ? 'Live SAP S/4HANA Mode (Destination: ' + (DEST_NAME || BACKEND_URL_ENV) + ')'
      : 'Local Mock Mode (OData on :' + MOCK_PORT + ')';
    console.log('[Fiorify App] ' + modeLabel + ' — Ready at ' + url);
    if (!process.env.NO_OPEN && !process.env.VCAP_APPLICATION) {
      try {
        const { exec } = require('child_process');
        const cmd = process.platform === 'win32'
          ? 'start "" "' + url + '"'
          : process.platform === 'darwin'
            ? 'open "' + url + '"'
            : 'xdg-open "' + url + '"';
        exec(cmd, () => {});
      } catch {}
    }
  });

  const cleanup = () => { try { if (mock) mock.kill(); } catch {} try { server.close(); } catch {} process.exit(0); };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
})();
`;

  const localSetupMd = `# Local Setup & Hosting Guide (${appTitle})

## Prerequisites
- **Node.js:** v20 LTS or v22 LTS (no global SAP CLI or Java required)
- **Ports Required:** \`8080\` (Fiori UI) and \`4004\` (Local OData V4 Mock Server)
- **Runtime Dependencies:** **0** external runtime dependencies required for instant preview

## Option 1: Instant Start (< 5 Seconds — Recommended)
Run directly with Node.js (no \`npm install\` wait):
\`\`\`bash
node start.js
\`\`\`
Then open **http://127.0.0.1:8080/index.html** in your browser.
- \`mockserver.js\` serves \`$metadata\`, \`$batch\`, mock entity data, and \`/sap/bc/lrep/*\`.
- \`start.js\` serves \`webapp/\` and streams SAPUI5 ${TARGET_UI5_VERSION_S4HANA2023} resources cleanly.

## Option 2: Full UI5 CLI Offline Build (< 4-5 Minutes)
If you want to run with \`@ui5/cli\` or build a deployable \`dist/\` bundle:
\`\`\`bash
npm install
npm run start:ui5
\`\`\`
### DevDependencies Manifest
- \`@ui5/cli\` (\`^3.0.0\`) — SAPUI5 local server & \`ui5 build\` bundler
`;

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'LOCAL_SETUP.md',
    filePath: 'LOCAL_SETUP.md',
    content: localSetupMd,
    language: 'MARKDOWN',
    sourceEntityIds: [rootEntity.entityId]
  }));

  const cfManifestYml = `---
applications:
  - name: fiorify-${prefix}-ui
    memory: 256M
    disk_quota: 512M
    buildpacks:
      - nodejs_buildpack
    command: node start.js
    random-route: true
    env:
      NODE_ENV: production
      # Replace <YOUR_SAP_DESTINATION> with your SAP BTP Destination name for live S/4HANA data.
      # Leave as <YOUR_SAP_DESTINATION> to run in built-in Local/Demo Mock Mode.
      SAP_DESTINATION_NAME: <YOUR_SAP_DESTINATION>
      SAP_CLIENT: "${project.sourceClient || '200'}"
    # Bind your BTP Destination & Connectivity service instances before switching to Live Mode:
    # services:
    #   - <YOUR_DESTINATION_SERVICE_INSTANCE>
    #   - <YOUR_CONNECTIVITY_SERVICE_INSTANCE>
`;

  const ui5DeployYaml = `# yaml-language-server: $schema=https://sap.github.io/ui5-tooling/schema/ui5.yaml.json
specVersion: "3.1"
metadata:
  name: ${appId}
type: application
builder:
  resources:
    excludes:
      - /test/**
      - /localService/**
  customTasks:
    - name: deploy-to-abap
      afterTask: generateCachebusterInfo
      configuration:
        target:
          url: <YOUR_SAP_S4HANA_HTTPS_URL>
          client: "${project.sourceClient || '200'}"
        app:
          name: Z${prefix.toUpperCase().slice(0, 14)}
          description: ${appTitle}
          package: <YOUR_ABAP_PACKAGE>
          transport: <YOUR_TRANSPORT_REQUEST>
`;

  const sapLiveDeploymentGuideMd = `# SAP S/4HANA Live Connection & Deployment Guide — ${appTitle}

This ZIP package is built for **Dual-Mode Execution**:
1. **Local Mock Mode** (Zero-install, instant preview on your laptop)
2. **SAP BTP Cloud Foundry Live Mode** (\`cf push\` + BTP Destination -> Live SAP S/4HANA)
3. **Direct SAP S/4HANA ABAP Repository Deployment** (BSP / Fiori Launchpad)

---

## Step 1: Test Locally First (< 5 Seconds)
- **Windows:** Double-click \`START_APP.bat\` (inside \`fiori/\`)
- **Mac / Linux:** Run \`cd fiori && node start.js\`
- **Direct Direct SAP Test (Optional, No CF needed):**
  \`\`\`bash
  SAP_BACKEND_URL=https://<your-s4hana-host>:<port> SAP_CLIENT=${project.sourceClient || '200'} node start.js
  \`\`\`

---

## Step 2: Deploy to SAP BTP Cloud Foundry (\`cf push\`)
\`fiori/manifest.yml\` is pre-configured with \`nodejs_buildpack\` and \`node start.js\`.

### 2A. Quick Demo Push (Mock Mode on CF)
\`\`\`bash
cf login -a <YOUR_CF_API_ENDPOINT>
cd fiori
cf push
\`\`\`
If \`SAP_DESTINATION_NAME\` is left as \`<YOUR_SAP_DESTINATION>\`, the app boots in Mock Mode on Cloud Foundry so stakeholders can test the UI immediately.

### 2B. Connect Cloud Foundry App to Live SAP S/4HANA
1. **Create BTP Destination** in SAP BTP Cockpit (\`Connectivity -> Destinations\`):
   - **Name:** \`${project.targetDestination || '<YOUR_SAP_DESTINATION>'}\` (your chosen destination name)
   - **Type:** \`HTTP\`
   - **URL:** \`https://<your-s4hana-virtual-or-public-host>:<port>\`
   - **Proxy Type:** \`OnPremise\` (via SAP Cloud Connector) or \`Internet\`
   - **Authentication:** \`BasicAuthentication\` or \`PrincipalPropagation\`
   - **Additional Properties:** \`sap-client = ${project.sourceClient || '200'}\`, \`HTML5.DynamicDestination = true\`
2. **Ensure BTP Service Instances Exist** in your CF Space:
   \`\`\`bash
   cf create-service destination lite <YOUR_DESTINATION_SERVICE_INSTANCE>
   cf create-service connectivity lite <YOUR_CONNECTIVITY_SERVICE_INSTANCE>
   \`\`\`
3. **Update \`fiori/manifest.yml\`** with your customer values:
   - Set \`SAP_DESTINATION_NAME\` to your BTP Destination name
   - Uncomment \`services:\` and add your Destination & Connectivity instance names
4. **Push to Cloud Foundry:**
   \`\`\`bash
   cd fiori
   cf push
   \`\`\`
   Or bind & set env without editing \`manifest.yml\`:
   \`\`\`bash
   cf bind-service fiorify-${prefix}-ui <YOUR_DESTINATION_SERVICE_INSTANCE>
   cf bind-service fiorify-${prefix}-ui <YOUR_CONNECTIVITY_SERVICE_INSTANCE>
   cf set-env fiorify-${prefix}-ui SAP_DESTINATION_NAME <YOUR_SAP_DESTINATION>
   cf restage fiorify-${prefix}-ui
   \`\`\`

---

## Step 3: Direct SAP S/4HANA On-Premise ABAP Deployment (Optional)
If deploying directly into SAP S/4HANA Gateway (instead of BTP Cloud Foundry):
1. Open \`fiori/ui5-deploy.yaml\` and replace:
   - \`<YOUR_SAP_S4HANA_HTTPS_URL>\`
   - \`<YOUR_ABAP_PACKAGE>\`
   - \`<YOUR_TRANSPORT_REQUEST>\`
2. Run:
   \`\`\`bash
   cd fiori
   npm install
   npx ui5 build --all
   npx fiori deploy --config ui5-deploy.yaml
   \`\`\`
   *(Alternative: upload \`dist/\` via SAP report \`/UI5/UI5_REPOSITORY_LOAD\` in SE38).*

---

## Step 4: Verify SAP Backend OData V4 Service
Ensure the RAP OData V4 Service Binding is published & active in SAP S/4HANA (${project.sourceSystemId || 'S21'} Client ${project.sourceClient || '200'}):
- **Service Binding:** \`ZUI_${prefix.toUpperCase()}\`
- **Service Path:** \`/sap/opu/odata4/sap/zui_${prefix}/srvd/sap/zui_${prefix}/0001/\`
- **Quick Health Check:** \`GET <S4_HOST>/sap/opu/odata4/sap/zui_${prefix}/srvd/sap/zui_${prefix}/0001/$metadata?sap-client=${project.sourceClient || '200'}\`
`;

  const runbookMd = `# Fiorify Deployment & Hosting Runbook — ${appTitle}

This package is self-contained and ready for **Local Testing (< 5s)**, **UI5 CLI Build**, **Cloud Foundry (\`cf push\`)**, or **Live SAP S/4HANA Integration**.

---

## 1. Local Laptop Testing (< 5 Seconds — Zero Install)
\`\`\`bash
cd fiori
node start.js
\`\`\`
Open **http://127.0.0.1:8080/index.html**.

---

## 2. Host on SAP BTP Cloud Foundry (\`cf push\`)
A pre-configured \`manifest.yml\` is included in \`fiori/\`:
\`\`\`bash
cf login -a <YOUR_CF_API_ENDPOINT>
cd fiori
cf push
\`\`\`

---

## 3. Full Offline UI5 CLI Build (< 4–5 Minutes)
\`\`\`bash
cd fiori
npm install
npm run build
\`\`\`

---

## 4. Connect to Live SAP S/4HANA (${project.sourceSystemId || 'S21'} Client ${project.sourceClient || '200'})
- **BTP Destination:** \`${project.targetDestination || 'S21_FIORI'}\`
- **OData V4 Service:** \`ZUI_${prefix.toUpperCase()}\` (\`/sap/opu/odata4/sap/zui_${prefix}/srvd/sap/zui_${prefix}/0001/\`)
- **Proxy Files:** \`ui5.yaml\` (local proxy) & \`xs-app.json\` (BTP AppRouter)
`;

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'manifest.yml',
    filePath: 'manifest.yml',
    content: cfManifestYml,
    language: 'YAML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'ui5-deploy.yaml',
    filePath: 'ui5-deploy.yaml',
    content: ui5DeployYaml,
    language: 'YAML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'SAP_LIVE_DEPLOYMENT_GUIDE.md',
    filePath: 'SAP_LIVE_DEPLOYMENT_GUIDE.md',
    content: sapLiveDeploymentGuideMd,
    language: 'MARKDOWN',
    sourceEntityIds: [rootEntity.entityId]
  }));

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'RUNBOOK.md',
    filePath: 'RUNBOOK.md',
    content: runbookMd,
    language: 'MARKDOWN',
    sourceEntityIds: [rootEntity.entityId]
  }));

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'mockserver.js',
    filePath: 'mockserver.js',
    content: mockServerJs,
    language: 'JAVASCRIPT',
    sourceEntityIds: [rootEntity.entityId]
  }));

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'start.js',
    filePath: 'start.js',
    content: startJs,
    language: 'JAVASCRIPT',
    sourceEntityIds: [rootEntity.entityId]
  }));
  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'flpSandbox.html',
    filePath: 'webapp/test/flpSandbox.html',
    content: flpSandboxHtml,
    language: 'HTML',
    sourceEntityIds: [rootEntity.entityId]
  }));

  // 6. README.md
  let readme = `# SAP Fiori Elements Application — ${appTitle}\n\n`;
  readme += `**Application ID:** \`${appId}\`  \n`;
  readme += `**Target System:** \`${project.targetRelease || 'SAP S/4HANA 2023'}\`  \n`;
  readme += `**UI5 Framework Baseline:** \`${TARGET_UI5_VERSION_S4HANA2023}\`  \n`;
  readme += `**Floorplan Pattern:** List Report Page + Object Page (SAP Fiori Elements OData V4)  \n\n`;
  readme += `## Directory Structure\n\n`;
  readme += `\`\`\`\n`;
  readme += `webapp/\n`;
  readme += `├── Component.js\n`;
  readme += `├── index.html\n`;
  readme += `├── manifest.json\n`;
  readme += `├── i18n/\n`;
  readme += `│   └── i18n.properties\n`;
  readme += `└── annotations/\n`;
  readme += `    └── annotations.xml\n`;
  readme += `package.json\n`;
  readme += `ui5.yaml\n`;
  readme += `\`\`\`\n\n`;
  readme += `## Development & Review Guide\n\n`;
  readme += `1. **SAP Business Application Studio (BAS):** Import this folder into a BAS workspace or VS Code with SAP Fiori Tools.\n`;
  readme += `2. **Local Preview:** Run \`npm start\` with UI5 CLI to serve the standalone application with horizon theme.\n`;
  readme += `3. **OData Binding:** Ensure backend service \`${`ZUI_${prefix.toUpperCase()}`}\` is published on SAP S/4HANA 2023.\n`;

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'README_FIORI',
    filePath: 'README_FIORI.md',
    content: readme,
    language: 'MARKDOWN',
    sourceEntityIds: [rootEntity.entityId]
  }));

  const appSpec = buildAppSpec(project);
  const specLines = [
    `# Functional & Technical Specification — ${appSpec.tcode}`,
    '',
    `- **Project ID:** ${appSpec.projectId}`,
    `- **Floorplan:** ${appSpec.ui?.floorplan || 'LIST_REPORT_OBJECT_PAGE'}`,
    `- **App Title:** ${appSpec.ui?.pageTitle || appTitle}`,
    '',
    '## 1. Data Model Entities',
    ...appSpec.entities.flatMap((e) => [
      `### ${e.name} (${e.entityType || (e.isRoot ? 'ROOT' : 'CHILD')})`,
      '| Field | Label | ABAP Type | Key | Mandatory |',
      '|---|---|---|---|---|',
      ...(e.fields || []).map((f) => `| ${f.name} | ${f.label || f.name} | ${f.type || 'abap.char'} | ${f.isKey ? 'Yes' : 'No'} | ${f.isMandatory ? 'Yes' : 'No'} |`),
      ''
    ]),
    '## 2. Business Rules & Validations',
    ...(appSpec.rules.length > 0
      ? appSpec.rules.map((r) => `- **${r.ruleType}** (${r.requirementId || 'RULE'}): ${r.errorMessage || r.title || ''}`)
      : ['- No structured validation rules defined.']),
    '',
    '## 3. Actions & Status Transitions',
    ...(appSpec.actions.length > 0
      ? appSpec.actions.map((a) => `- **${a.label}** (${a.methodName})${a.parameters?.length ? ` · Params: ${a.parameters.map((p) => p.label || p.name).join(', ')}` : ''}${a.targetStatus ? ` → ${a.targetStatus}` : ''}`)
      : ['- Standard CRUD actions only.']),
    '',
    '## 4. Object Page Sections',
    ...(appSpec.sections.length > 0
      ? appSpec.sections.map((s) => `- **${s.label}:** ${(s.fields || []).join(', ')}`)
      : ['- Default Header & Audit sections.'])
  ];

  artifacts.push(createFioriArtifact({
    projectId: project.projectId,
    artifactType: FIORI_ARTIFACT_TYPES.FIORI_DOCUMENTATION,
    objectName: 'FUNCTIONAL_TECHNICAL_SPEC',
    filePath: 'docs/FUNCTIONAL_TECHNICAL_SPEC.md',
    content: specLines.join('\n'),
    language: 'MARKDOWN',
    sourceEntityIds: [rootEntity.entityId]
  }));

  return artifacts;
}
