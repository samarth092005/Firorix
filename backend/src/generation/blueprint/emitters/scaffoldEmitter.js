/**
 * Modular scaffold emitter for AppBlueprint v2.
 * Emits package.json, ui5.yaml, ui5-mock.yaml, ui5-deploy.yaml, Component.js,
 * index.html (data-height="100%"), test/flpSandbox.html (async renderer),
 * i18n.properties, VERIFY_ON_S21.md, and TODO.md.
 */

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function emitScaffoldFiles(bp) {
  const appId = bp.naming.resolved.app.sapAppId;
  const intent = bp.exportContract.manifest.intent;
  const pkgName = appId.replace(/[^a-z0-9]/g, '');
  const svcPathNoTrailing = bp.exportContract.service.url.replace(/\/$/, '');
  const openVerify = (bp.verification || []).filter((v) => v.status === 'VERIFY_ON_S21');

  const files = {
    'app/package.json': JSON.stringify(
      {
        name: pkgName,
        version: '0.0.1',
        private: true,
        description: bp.app.description,
        scripts: {
          start: `fiori run --config ./ui5.yaml --open "test/flpSandbox.html#${intent}"`,
          'start-mock': `ui5 serve --config ./ui5-mock.yaml --open "test/flpSandbox.html#${intent}"`,
          build: 'ui5 build --config=ui5.yaml --clean-dest --dest dist',
        },
        devDependencies: {
          '@ui5/cli': '^3.11.0',
          '@sap-ux/ui5-middleware-fe-mockserver': '^2.2.0',
        },
      },
      null,
      2
    ) + '\n',

    'app/ui5.yaml': `specVersion: "3.1"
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
`,

    'app/ui5-mock.yaml': `specVersion: "3.1"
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
`,

    'app/ui5-deploy.yaml': `# Manual configuration required before deploying to SAP S/4HANA (VERIFY_ON_S21)
specVersion: "3.1"
metadata:
  name: ${appId}
type: application
builder:
  customTasks:
    - name: deploy-to-abap
      afterTask: generateCachebusterInfo
      configuration:
        target:
          url: https://<YOUR-S4HANA-HOST>:<PORT>
          client: "200"
        app:
          name: ${bp.naming.resolved.app.bspApplication}
          description: ${bp.app.title}
          package: ${bp.naming.resolved.app.package}
          transport: <TRKORR>
`,

    'app/webapp/Component.js': `sap.ui.define(["sap/fe/core/AppComponent"], function (AppComponent) {
  "use strict";
  return AppComponent.extend("${appId}.Component", {
    metadata: { manifest: "json" }
  });
});
`,

    'app/webapp/index.html': `<!DOCTYPE html>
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
`,

    'app/webapp/test/flpSandbox.html': `<!DOCTYPE html>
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
`,

    'app/webapp/i18n/i18n.properties': `appTitle=${bp.app.title}\nappDescription=${bp.app.description}\n`,

    'VERIFY_ON_S21.md': [
      `# VERIFY_ON_S21 — ${bp.app.id}`,
      '',
      `Blueprint v\`${bp.blueprintVersion}\` | Floorplan: \`${bp.target.floorplan}\` | Currency: \`${bp.app.defaultCurrency}\`.`,
      '',
      'Open verification checkpoints (read-only assumptions — NOT confirmed on live S21):',
      '',
      '| ID | Blocks | Question | Assumed | How to check |',
      '|---|---|---|---|---|',
      ...openVerify.map((v) => `| ${v.id} | \`${v.blocks}\` | ${v.question} | ${v.assumed} | ${v.howToCheck} |`),
      '',
    ].join('\n'),

    'TODO.md': [
      `# TODO — ${bp.app.id}`,
      '',
      '> **Scope note (#27):** This bundle provides a runnable **local Fiori Elements V4 mock scaffold** (`npm ci && npm run start-mock`) plus ABAP RAP starter artifacts. Live SAP S21 activation, posting logic, workflow, and security remain manual developer tasks.',
      '',
      '- [ ] Publish OData V4 service binding `' + bp.naming.resolved.app.serviceBinding + '` in `/IWFND/V4_ADMIN` on S21.',
      '- [ ] Verify all items in `VERIFY_ON_S21.md` before activating or deploying.',
      '- [ ] Configure SAP business catalog / space & page / target mapping / IAM app / PFCG role for intent `' + intent + '` (#41).',
      '- [ ] Implement SNRO number range determination (#21) and T100 message class texts (#23).',
      '- [ ] Implement standard document posting API (e.g. `I_MaterialDocumentTP` / BAPI) in save sequence (#36).',
      '- [ ] Configure SAP Flexible Workflow / My Inbox (#37), Change Documents (#38), Output/Print (#39), and Attachments (#40) if required.',
      '- [ ] Run ATC / Clean Core check on S21, UAT, user training, and legacy Z-table data migration (#42).',
      '',
    ].join('\n'),
  };

  return files;
}
