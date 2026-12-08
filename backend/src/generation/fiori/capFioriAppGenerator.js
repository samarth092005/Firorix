/**
 * FioriX — Sprint 5B: Enterprise CAP-Native SAP Fiori Application Generator
 *
 * Generates SAP Fiori Horizon (UI5 1.120+) applications under `app/<appSlug>/`
 * directly from the Sprint 5A CAP-Fiori contract:
 *   - Fiori Elements OData V4 (List Report + Object Page) for read-only analytical/display apps (VA05, ME23N)
 *   - Responsive SAPUI5 Transactional Workflow for evidence-backed create/action apps (ZPO_CREATE)
 *   - Clarification-Aware Limited View for NEEDS_CLARIFICATION transactions (ZUNKNOWN)
 *
 * Never overwrites root CAP package.json. Preserves provenance & requirement traceability.
 */

import { computeSha256 } from '../abap/abapArtifactContract.js';
import { FIORI_ARTIFACT_TYPES, TARGET_UI5_VERSION_S4HANA2023 } from './fioriArtifactContract.js';

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildArtifact({ projectId, appSlug, artifactType, filePath, language, content, contract }) {
  const checksum = computeSha256(content);
  return {
    artifactId: `CAP-FIORI-${projectId}-${filePath.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`,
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
    dependencies: ['srv/service.cds', 'package.json'],
    sourceRequirementIds: contract.sourceRequirementIds || [],
    sourceEntityIds: contract.entitySets.map((e) => e.entityName),
    upstreamHashes: contract.upstreamHashes,
    appSlug,
    generatedAt: new Date().toISOString()
  };
}

export class CapFioriAppGenerator {
  generate(contract) {
    const { projectId, appSlug, appId, tcode, serviceName, servicePath, primaryEntity, floorplan } = contract;
    const baseDir = `app/${appSlug}`;
    const artifacts = [];

    const businessTitle =
      tcode === 'VA05'
        ? 'Sales Order Overview'
        : tcode === 'ME23N'
          ? 'Purchase Order Display'
          : `${primaryEntity.entityName.replace(/([a-z])([A-Z])/g, '$1 $2')} Workspace`;

    const businessSubtitle = `${contract.domain} • ${tcode} • OData V4 (${contract.isReadOnly ? 'Read-Only' : 'Transactional'})`;

    // 1. app/<appSlug>/package.json (scoped strictly to UI5 app, never root CAP package.json)
    const appPkg = {
      name: `fiorix-ui-${appSlug}`,
      version: '1.0.0',
      description: `SAP Fiori application for ${tcode} (${serviceName})`,
      private: true,
      scripts: {
        start: 'ui5 serve -o index.html',
        build: 'ui5 build --all'
      },
      devDependencies: {
        '@ui5/cli': '^3.0.0'
      },
      ui5: {
        dependencies: []
      },
      fiorix: {
        appId,
        tcode,
        floorplan,
        serviceName,
        servicePath
      }
    };
    artifacts.push(
      buildArtifact({
        projectId,
        appSlug,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_PROJECT_CONFIG,
        filePath: `${baseDir}/package.json`,
        language: 'JSON',
        content: JSON.stringify(appPkg, null, 2),
        contract
      })
    );

    // 2. app/<appSlug>/ui5.yaml
    const ui5Yaml = `specVersion: "3.1"
metadata:
  name: ${appId}
type: application
framework:
  name: SAPUI5
  version: "${TARGET_UI5_VERSION_S4HANA2023}"
  libraries:
    - name: sap.m
    - name: sap.ui.core
    - name: sap.f
    - name: sap.fe.templates
    - name: sap.uxap
    - name: themelib_sap_horizon
server:
  customMiddleware:
    - name: fiori-tools-proxy
      afterMiddleware: compression
      configuration:
        backend:
          - path: ${servicePath}
            url: http://localhost:4004
`;
    artifacts.push(
      buildArtifact({
        projectId,
        appSlug,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_PROJECT_CONFIG,
        filePath: `${baseDir}/ui5.yaml`,
        language: 'YAML',
        content: ui5Yaml,
        contract
      }),
      buildArtifact({
        projectId,
        appSlug,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_PROJECT_CONFIG,
        filePath: `${baseDir}/xs-app.json`,
        language: 'JSON',
        content: JSON.stringify({
          welcomeFile: '/index.html',
          authenticationMethod: 'route',
          routes: [
            {
              source: `^${servicePath}(.*)$`,
              target: `${servicePath}$1`,
              destination: 'S21_FIORI',
              authenticationType: 'xsuaa',
              csrfProtection: true
            },
            {
              source: '^(.*)$',
              target: '$1',
              service: 'html5-apps-repo-rt',
              authenticationType: 'xsuaa'
            }
          ]
        }, null, 2),
        contract
      })
    );

    // 3. app/<appSlug>/webapp/i18n/i18n.properties
    const i18nLines = [
      `# FioriX Generated i18n Resource Bundle (${tcode})`,
      `# @trace-requirements: ${(contract.sourceRequirementIds || []).join(', ') || 'FRAMEWORK'}`,
      `appTitle=${businessTitle}`,
      `appDescription=${businessSubtitle}`,
      `generalInfoSection=General Information`,
      `organizationSection=Organization & Governance`,
      `itemsSection=Line Items`,
      `relatedPartnerSection=Business Partner Details`,
      `clarificationBanner=Requirements Clarification Needed: Partial metadata only.`
    ];
    for (const ent of contract.entitySets) {
      for (const prop of ent.properties) {
        i18nLines.push(`${ent.entityName}.${prop.name}=${prop.label}`);
      }
    }
    artifacts.push(
      buildArtifact({
        projectId,
        appSlug,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_I18N,
        filePath: `${baseDir}/webapp/i18n/i18n.properties`,
        language: 'PROPERTIES',
        content: i18nLines.join('\n') + '\n',
        contract
      })
    );

    // 4. app/<appSlug>/webapp/index.html (SAP Fiori Horizon)
    const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeXml(businessTitle)} (${escapeXml(tcode)})</title>
  <script
    id="sap-ui-bootstrap"
    src="https://ui5.sap.com/${TARGET_UI5_VERSION_S4HANA2023}/resources/sap-ui-core.js"
    data-sap-ui-theme="sap_horizon"
    data-sap-ui-resourceroots='{"${appId}": "./"}'
    data-sap-ui-oninit="module:sap/ui/core/ComponentSupport"
    data-sap-ui-compatVersion="edge"
    data-sap-ui-async="true"
    data-sap-ui-frameOptions="trusted"
  ></script>
</head>
<body class="sapUiBody sapUiSizeCompact" id="content">
  <div
    data-sap-ui-component
    data-name="${appId}"
    data-id="container"
    data-settings='{"id": "${appSlug}"}'
  ></div>
</body>
</html>
`;
    artifacts.push(
      buildArtifact({
        projectId,
        appSlug,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_INDEX_HTML,
        filePath: `${baseDir}/webapp/index.html`,
        language: 'HTML',
        content: indexHtml,
        contract
      })
    );

    // 5. Generate Floorplan-Specific Manifest, Annotations, Component & Views
    const isFioriElements = floorplan === 'LIST_REPORT_OBJECT_PAGE';
    const childComp = primaryEntity.navigations.find((n) => n.kind === 'Composition');
    const relatedAssoc = primaryEntity.navigations.find((n) => n.kind === 'Association');

    const manifest = this._buildManifest({
      contract,
      businessTitle,
      businessSubtitle,
      isFioriElements,
      childComp
    });
    artifacts.push(
      buildArtifact({
        projectId,
        appSlug,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_MANIFEST,
        filePath: `${baseDir}/webapp/manifest.json`,
        language: 'JSON',
        content: JSON.stringify(manifest, null, 2),
        contract
      })
    );

    const componentBase = isFioriElements ? 'sap/fe/core/AppComponent' : 'sap/ui/core/UIComponent';
    const componentJs = `/**
 * FioriX Generated SAPUI5 Component (${tcode})
 * Service: ${serviceName} (${servicePath})
 * @trace-requirements: ${(contract.sourceRequirementIds || []).join(', ') || 'FRAMEWORK'}
 */
sap.ui.define([
  "${componentBase}"
], function (BaseComponent) {
  "use strict";

  return BaseComponent.extend("${appId}.Component", {
    metadata: {
      manifest: "json"
    }${isFioriElements ? '' : `,
    init: function () {
      BaseComponent.prototype.init.apply(this, arguments);
      if (this.getRouter()) {
        this.getRouter().initialize();
      }
    }`}
  });
});
`;
    artifacts.push(
      buildArtifact({
        projectId,
        appSlug,
        artifactType: FIORI_ARTIFACT_TYPES.FIORI_COMPONENT,
        filePath: `${baseDir}/webapp/Component.js`,
        language: 'JAVASCRIPT',
        content: componentJs,
        contract
      })
    );

    if (isFioriElements) {
      const annotationsXml = this._buildAnnotationsXml({ contract, childComp, relatedAssoc });
      artifacts.push(
        buildArtifact({
          projectId,
          appSlug,
          artifactType: FIORI_ARTIFACT_TYPES.FIORI_ANNOTATIONS,
          filePath: `${baseDir}/webapp/annotations/annotations.xml`,
          language: 'XML',
          content: annotationsXml,
          contract
        })
      );
    } else {
      const { viewXml, controllerJs } = this._buildFreestyleViewAndController({
        contract,
        businessTitle,
        businessSubtitle
      });
      artifacts.push(
        buildArtifact({
          projectId,
          appSlug,
          artifactType: FIORI_ARTIFACT_TYPES.FIORI_XML_VIEW,
          filePath: `${baseDir}/webapp/view/Main.view.xml`,
          language: 'XML',
          content: viewXml,
          contract
        })
      );
      artifacts.push(
        buildArtifact({
          projectId,
          appSlug,
          artifactType: FIORI_ARTIFACT_TYPES.FIORI_CONTROLLER,
          filePath: `${baseDir}/webapp/controller/Main.controller.js`,
          language: 'JAVASCRIPT',
          content: controllerJs,
          contract
        })
      );
    }

    return artifacts;
  }

  _buildManifest({ contract, businessTitle, businessSubtitle, isFioriElements, childComp }) {
    const { appId, servicePath, primaryEntity, floorplan } = contract;
    const entityName = primaryEntity.entityName;

    const dataSources = {
      mainService: {
        uri: servicePath.endsWith('/') ? servicePath : `${servicePath}/`,
        type: 'OData',
        settings: {
          odataVersion: '4.0',
          ...(isFioriElements ? { annotations: ['annotation'] } : {})
        }
      }
    };
    if (isFioriElements) {
      dataSources.annotation = {
        type: 'ODataAnnotation',
        uri: 'annotations/annotations.xml',
        settings: { localUri: 'annotations/annotations.xml' }
      };
    }

    const routes = isFioriElements
      ? [
          {
            pattern: ':?query:',
            name: `${entityName}List`,
            target: `${entityName}List`
          },
          {
            pattern: `${entityName}({key}):?query:`,
            name: `${entityName}ObjectPage`,
            target: `${entityName}ObjectPage`
          }
        ]
      : [
          {
            pattern: '',
            name: 'Main',
            target: 'Main'
          }
        ];

    const targets = isFioriElements
      ? {
          [`${entityName}List`]: {
            type: 'Component',
            id: `${entityName}List`,
            name: 'sap.fe.templates.ListReport',
            options: {
              settings: {
                contextPath: `/${entityName}`,
                variantManagement: 'Page',
                initialLoad: 'Enabled',
                controlConfiguration: {
                  '@com.sap.vocabularies.UI.v1.LineItem': {
                    tableSettings: {
                      type: 'ResponsiveTable',
                      selectionMode: 'None'
                    }
                  }
                },
                navigation: {
                  [entityName]: {
                    detail: { route: `${entityName}ObjectPage` }
                  }
                }
              }
            }
          },
          [`${entityName}ObjectPage`]: {
            type: 'Component',
            id: `${entityName}ObjectPage`,
            name: 'sap.fe.templates.ObjectPage',
            options: {
              settings: {
                contextPath: `/${entityName}`,
                editableHeaderContent: false,
                sectionLayout: 'Tabs'
              }
            }
          }
        }
      : {
          Main: {
            viewType: 'XML',
            viewName: 'Main',
            viewId: 'mainView'
          }
        };

    if (isFioriElements && childComp) {
      routes.push({
        pattern: `${entityName}({key})/${childComp.name}({key2}):?query:`,
        name: `${childComp.targetEntity}ObjectPage`,
        target: `${childComp.targetEntity}ObjectPage`
      });
      targets[`${childComp.targetEntity}ObjectPage`] = {
        type: 'Component',
        id: `${childComp.targetEntity}ObjectPage`,
        name: 'sap.fe.templates.ObjectPage',
        options: {
          settings: {
            contextPath: `/${entityName}/${childComp.name}`
          }
        }
      };
      targets[`${entityName}ObjectPage`].options.settings.navigation = {
        [childComp.name]: {
          detail: { route: `${childComp.targetEntity}ObjectPage` }
        }
      };
    }

    return {
      _version: '1.58.0',
      'sap.app': {
        id: appId,
        type: 'application',
        i18n: 'i18n/i18n.properties',
        applicationVersion: { version: '1.0.0' },
        title: businessTitle,
        subTitle: businessSubtitle,
        description: `${businessSubtitle} — Generated by FioriX`,
        dataSources,
        sourceTemplate: {
          id: `fiorix.cap.${floorplan.toLowerCase()}`,
          version: '1.0.0'
        }
      },
      'sap.ui': {
        technology: 'UI5',
        icons: { icon: contract.tcode === 'ME23N' ? 'sap-icon://cart' : 'sap-icon://sales-order' },
        deviceTypes: { desktop: true, tablet: true, phone: true }
      },
      'sap.ui5': {
        flexEnabled: true,
        dependencies: {
          minUI5Version: TARGET_UI5_VERSION_S4HANA2023,
          libs: {
            'sap.m': {},
            'sap.ui.core': {},
            'sap.f': {},
            ...(isFioriElements ? { 'sap.fe.templates': {} } : { 'sap.ui.layout': {} })
          }
        },
        contentDensities: { compact: true, cozy: true },
        models: {
          i18n: {
            type: 'sap.ui.model.resource.ResourceModel',
            settings: { bundleName: `${appId}.i18n.i18n` }
          },
          '': {
            dataSource: 'mainService',
            preload: true,
            settings: {
              operationMode: 'Server',
              autoExpandSelect: true,
              earlyRequests: true
            }
          }
        },
        ...(isFioriElements
          ? {}
          : {
              rootView: {
                viewName: `${appId}.view.Main`,
                type: 'XML',
                id: 'appRootView',
                async: true
              }
            }),
        routing: {
          config: {
            ...(isFioriElements
              ? {}
              : {
                  routerClass: 'sap.m.routing.Router',
                  viewType: 'XML',
                  viewPath: `${appId}.view`,
                  controlId: 'appRootView',
                  async: true
                })
          },
          routes,
          targets
        }
      }
    };
  }

  _buildAnnotationsXml({ contract, childComp, relatedAssoc }) {
    const { serviceName, primaryEntity, entitySets } = contract;
    const props = primaryEntity.properties;
    const titleProp = props.find((p) => p.isKey) || props[0];
    const descProp = props.find((p) => !p.isKey && /Type|Party|Supplier|Status|Name/i.test(p.name)) || props[1] || titleProp;
    const statusProp = props.find((p) => p.semanticRole === 'STATUS' || /status/i.test(p.name));

    const filterProps = props.filter((p) => p.isKey || /Type|Party|Supplier|Organization|Date|Status/i.test(p.name)).slice(0, 4);
    const lineItemProps = props.slice(0, 7);

    const orgProps = props.filter((p) => /Org|Group|Channel|Company|Plant/i.test(p.name));
    const genProps = props.filter((p) => !orgProps.includes(p));

    const lines = [
      `<?xml version="1.0" encoding="utf-8"?>`,
      `<!-- Generated by FioriX Sprint 5B | Service: ${escapeXml(serviceName)} | @trace-requirements: ${escapeXml((contract.sourceRequirementIds || []).join(', '))} -->`,
      `<edmx:Edmx xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx" Version="4.0">`,
      `  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/UI.xml">`,
      `    <edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/>`,
      `  </edmx:Reference>`,
      `  <edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml">`,
      `    <edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/>`,
      `  </edmx:Reference>`,
      `  <edmx:DataServices>`,
      `    <Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="${escapeXml(serviceName)}.annotations">`,
      `      <Annotations Target="${escapeXml(serviceName)}.${escapeXml(primaryEntity.entityName)}">`,
      `        <Annotation Term="UI.HeaderInfo">`,
      `          <Record Type="UI.HeaderInfoType">`,
      `            <PropertyValue Property="TypeName" String="${escapeXml(primaryEntity.entityName)}"/>`,
      `            <PropertyValue Property="TypeNamePlural" String="${escapeXml(primaryEntity.entityName)}s"/>`,
      `            <PropertyValue Property="Title"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="${escapeXml(titleProp.name)}"/></Record></PropertyValue>`,
      `            <PropertyValue Property="Description"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="${escapeXml(descProp.name)}"/></Record></PropertyValue>`,
      `          </Record>`,
      `        </Annotation>`,
      `        <Annotation Term="UI.SelectionFields">`,
      `          <Collection>`,
      ...filterProps.map((p) => `            <PropertyPath>${escapeXml(p.name)}</PropertyPath>`),
      `          </Collection>`,
      `        </Annotation>`,
      `        <Annotation Term="UI.LineItem">`,
      `          <Collection>`,
      ...lineItemProps.map((p) => {
        const crit = p === statusProp ? ` Criticality="UI.CriticalityType/Positive"` : '';
        return `            <Record Type="UI.DataField"${crit ? '' : ''}><PropertyValue Property="Label" String="${escapeXml(p.label)}"/><PropertyValue Property="Value" Path="${escapeXml(p.name)}"/>${p === statusProp ? '<PropertyValue Property="Criticality" EnumMember="UI.CriticalityType/Information"/>' : ''}</Record>`;
      }),
      `          </Collection>`,
      `        </Annotation>`,
      `        <Annotation Term="UI.FieldGroup" Qualifier="General">`,
      `          <Record Type="UI.FieldGroupType">`,
      `            <PropertyValue Property="Data"><Collection>`,
      ...genProps.map((p) => `              <Record Type="UI.DataField"><PropertyValue Property="Label" String="${escapeXml(p.label)}"/><PropertyValue Property="Value" Path="${escapeXml(p.name)}"/></Record>`),
      `            </Collection></PropertyValue>`,
      `          </Record>`,
      `        </Annotation>`
    ];

    if (orgProps.length > 0) {
      lines.push(
        `        <Annotation Term="UI.FieldGroup" Qualifier="Organization">`,
        `          <Record Type="UI.FieldGroupType">`,
        `            <PropertyValue Property="Data"><Collection>`,
        ...orgProps.map((p) => `              <Record Type="UI.DataField"><PropertyValue Property="Label" String="${escapeXml(p.label)}"/><PropertyValue Property="Value" Path="${escapeXml(p.name)}"/></Record>`),
        `            </Collection></PropertyValue>`,
        `          </Record>`,
        `        </Annotation>`
      );
    }

    lines.push(
      `        <Annotation Term="UI.Facets">`,
      `          <Collection>`,
      `            <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="GeneralFacet"/><PropertyValue Property="Label" String="{@i18n>generalInfoSection}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#General"/></Record>`
    );
    if (orgProps.length > 0) {
      lines.push(
        `            <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="OrgFacet"/><PropertyValue Property="Label" String="{@i18n>organizationSection}"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#Organization"/></Record>`
      );
    }
    if (childComp) {
      lines.push(
        `            <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="ItemsFacet"/><PropertyValue Property="Label" String="{@i18n>itemsSection}"/><PropertyValue Property="Target" AnnotationPath="${escapeXml(childComp.name)}/@UI.LineItem"/></Record>`
      );
    }
    if (relatedAssoc) {
      lines.push(
        `            <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="PartnerFacet"/><PropertyValue Property="Label" String="{@i18n>relatedPartnerSection}"/><PropertyValue Property="Target" AnnotationPath="${escapeXml(relatedAssoc.name)}/@UI.FieldGroup#Partner"/></Record>`
      );
    }
    lines.push(`          </Collection>`, `        </Annotation>`, `      </Annotations>`);

    // Child entity LineItem annotations
    if (childComp) {
      const childSet = entitySets.find((e) => e.entityName === childComp.targetEntity);
      if (childSet) {
        lines.push(
          `      <Annotations Target="${escapeXml(serviceName)}.${escapeXml(childSet.entityName)}">`,
          `        <Annotation Term="UI.LineItem"><Collection>`,
          ...childSet.properties.slice(0, 6).map((p) => `          <Record Type="UI.DataField"><PropertyValue Property="Label" String="${escapeXml(p.label)}"/><PropertyValue Property="Value" Path="${escapeXml(p.name)}"/></Record>`),
          `        </Collection></Annotation>`,
          `      </Annotations>`
        );
      }
    }

    // Related partner entity FieldGroup annotations
    if (relatedAssoc) {
      const relSet = entitySets.find((e) => e.entityName === relatedAssoc.targetEntity);
      if (relSet) {
        lines.push(
          `      <Annotations Target="${escapeXml(serviceName)}.${escapeXml(relSet.entityName)}">`,
          `        <Annotation Term="UI.FieldGroup" Qualifier="Partner"><Record Type="UI.FieldGroupType"><PropertyValue Property="Data"><Collection>`,
          ...relSet.properties.map((p) => `          <Record Type="UI.DataField"><PropertyValue Property="Label" String="${escapeXml(p.label)}"/><PropertyValue Property="Value" Path="${escapeXml(p.name)}"/></Record>`),
          `        </Collection></PropertyValue></Record></Annotation>`,
          `      </Annotations>`
        );
      }
    }

    lines.push(`    </Schema>`, `  </edmx:DataServices>`, `</edmx:Edmx>`, ``);
    return lines.join('\n');
  }

  _buildFreestyleViewAndController({ contract, businessTitle, businessSubtitle }) {
    const { appId, primaryEntity, servicePath, serviceName, canCreate, actions, isNeedsClarification, openQuestions } = contract;
    const entityName = primaryEntity.entityName;
    const keyField = primaryEntity.keys[0] || 'ID';
    const editableProps = primaryEntity.properties.filter((p) => !(p.isKey && p.cdsType === 'UUID'));
    const displayProps = primaryEntity.properties.slice(0, 6);

    const clarificationXml = isNeedsClarification
      ? `        <MessageStrip
          id="clarificationStrip"
          text="NEEDS_CLARIFICATION: ${escapeXml(openQuestions.join(' | ') || 'Incomplete transaction evidence. Displaying confirmed attributes only.')}"
          type="Warning"
          showIcon="true"
          class="sapUiSmallMarginBottom" />`
      : '';

    const formXml = canCreate
      ? `        <Panel headerText="Create ${escapeXml(entityName)}" expandable="true" expanded="true" class="sapUiSmallMarginBottom">
          <content>
            <f:SimpleForm id="createForm" editable="true" layout="ResponsiveGridLayout" labelSpanXL="3" labelSpanL="3" labelSpanM="4" labelSpanS="12" columnsXL="2" columnsL="2" columnsM="1">
              <f:content>
${editableProps.map((p) => `                <Label text="${escapeXml(p.label)}" required="${p.mandatory ? 'true' : 'false'}" />
                <Input id="inp_${escapeXml(p.name)}" value="{vm>/draft/${escapeXml(p.name)}}" type="${/Decimal|Integer|Int/i.test(p.cdsType) ? 'Number' : 'Text'}" placeholder="Enter ${escapeXml(p.label)}" />`).join('\n')}
              </f:content>
            </f:SimpleForm>
            <OverflowToolbar>
              <ToolbarSpacer />
              <Button id="btnReset" text="Clear" press=".onResetDraft" />
              <Button id="btnSubmit" text="Submit" type="Emphasized" icon="sap-icon://save" press=".onCreateSubmit" />
            </OverflowToolbar>
          </content>
        </Panel>`
      : '';

    const approveAction = actions.find((a) => a.name === 'approve');
    const actionColHeader = approveAction ? `\n            <Column hAlign="End" minScreenWidth="Tablet" demandPopin="true"><Text text="Action" /></Column>` : '';
    const actionColCell = approveAction ? `\n              <Button text="Approve" type="Accept" press=".onBoundAction" />` : '';

    const viewXml = `<mvc:View
  controllerName="${escapeXml(appId)}.controller.Main"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns="sap.m"
  xmlns:f="sap.ui.layout.form"
  displayBlock="true">
  <Page id="mainPage" title="${escapeXml(businessTitle)}" subtitle="${escapeXml(businessSubtitle)}" busy="{vm>/busy}">
    <content>
      <VBox class="sapUiSmallMargin">
${clarificationXml}
        <MessageStrip id="feedbackStrip" visible="{= !!\${vm>/feedbackText} }" text="{vm>/feedbackText}" type="{vm>/feedbackType}" showIcon="true" showCloseButton="true" class="sapUiSmallMarginBottom" />
${formXml}
        <Table id="entitiesTable" items="{/${escapeXml(entityName)}}" growing="true" growingThreshold="20" noDataText="No ${escapeXml(entityName)} records found.">
          <headerToolbar>
            <OverflowToolbar>
              <Title text="${escapeXml(entityName)} Records" level="H2" />
              <ToolbarSpacer />
              <SearchField width="16rem" search=".onSearch" placeholder="Search..." />
              <Button icon="sap-icon://refresh" text="Refresh" press=".onRefresh" />
            </OverflowToolbar>
          </headerToolbar>
          <columns>
${displayProps.map((p, idx) => `            <Column minScreenWidth="${idx < 2 ? 'Phone' : 'Tablet'}" demandPopin="true"><Text text="${escapeXml(p.label)}" /></Column>`).join('\n')}${actionColHeader}
          </columns>
          <items>
            <ColumnListItem type="Active">
              <cells>
${displayProps.map((p) => `                <Text text="{${escapeXml(p.name)}}" />`).join('\n')}${actionColCell}
              </cells>
            </ColumnListItem>
          </items>
        </Table>
      </VBox>
    </content>
  </Page>
</mvc:View>
`;

    const mandatoryList = JSON.stringify(editableProps.filter((p) => p.mandatory).map((p) => p.name));
    const numericList = JSON.stringify(editableProps.filter((p) => /Decimal|Integer|Int/i.test(p.cdsType)).map((p) => p.name));

    const controllerJs = `/**
 * FioriX Generated Controller (${contract.tcode})
 * Service: ${serviceName} (${servicePath})
 * @trace-requirements: ${(contract.sourceRequirementIds || []).join(', ') || 'FRAMEWORK'}
 */
sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/ui/model/Filter",
  "sap/ui/model/FilterOperator"
], function (Controller, JSONModel, Filter, FilterOperator) {
  "use strict";

  var SERVICE_PATH = "${servicePath}";
  var ENTITY_SET = "${entityName}";
  var KEY_FIELD = "${keyField}";
  var MANDATORY_FIELDS = ${mandatoryList};
  var NUMERIC_FIELDS = ${numericList};

  return Controller.extend("${appId}.controller.Main", {
    onInit: function () {
      this.getView().setModel(new JSONModel({
        busy: false,
        feedbackText: "",
        feedbackType: "Information",
        draft: {}
      }), "vm");
    },

    onRefresh: function () {
      var oBinding = this.byId("entitiesTable").getBinding("items");
      if (oBinding) { oBinding.refresh(); }
    },

    onSearch: function (oEvent) {
      var sQuery = oEvent.getParameter("query") || "";
      var oBinding = this.byId("entitiesTable").getBinding("items");
      if (!oBinding) { return; }
      var aFilters = sQuery ? [new Filter("${displayProps[0]?.name || keyField}", FilterOperator.Contains, sQuery)] : [];
      oBinding.filter(aFilters);
    }${canCreate ? `,

    onResetDraft: function () {
      this.getView().getModel("vm").setProperty("/draft", {});
    },

    onCreateSubmit: async function () {
      var oVm = this.getView().getModel("vm");
      var oDraft = Object.assign({}, oVm.getProperty("/draft") || {});

      for (var i = 0; i < MANDATORY_FIELDS.length; i++) {
        var f = MANDATORY_FIELDS[i];
        if (oDraft[f] === undefined || oDraft[f] === null || String(oDraft[f]).trim() === "") {
          oVm.setProperty("/feedbackType", "Error");
          oVm.setProperty("/feedbackText", "Mandatory field '" + f + "' is required.");
          return;
        }
      }
      for (var j = 0; j < NUMERIC_FIELDS.length; j++) {
        var nf = NUMERIC_FIELDS[j];
        if (oDraft[nf] !== undefined && oDraft[nf] !== "") {
          var num = Number(oDraft[nf]);
          if (isNaN(num) || num < 0) {
            oVm.setProperty("/feedbackType", "Error");
            oVm.setProperty("/feedbackText", "Field '" + nf + "' must be a non-negative number.");
            return;
          }
          oDraft[nf] = num;
        }
      }

      oVm.setProperty("/busy", true);
      try {
        var res = await fetch(SERVICE_PATH + "/" + ENTITY_SET, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(oDraft)
        });
        var body = await res.json().catch(function () { return {}; });
        if (!res.ok) {
          throw new Error(body.error && body.error.message ? body.error.message : "Create failed (HTTP " + res.status + ")");
        }
        oVm.setProperty("/draft", {});
        oVm.setProperty("/feedbackType", "Success");
        oVm.setProperty("/feedbackText", ENTITY_SET + " created successfully.");
        this.onRefresh();
      } catch (err) {
        oVm.setProperty("/feedbackType", "Error");
        oVm.setProperty("/feedbackText", err.message || "Submission failed.");
      } finally {
        oVm.setProperty("/busy", false);
      }
    }` : ''}${approveAction ? `,

    onBoundAction: async function (oEvent) {
      var oCtx = oEvent.getSource().getBindingContext();
      if (!oCtx) { return; }
      var sKeyVal = oCtx.getProperty(KEY_FIELD);
      var oVm = this.getView().getModel("vm");
      oVm.setProperty("/busy", true);
      try {
        var res = await fetch(SERVICE_PATH + "/" + ENTITY_SET + "(" + sKeyVal + ")/${serviceName}.${approveAction.name}", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Approved via Fiori UI" })
        });
        if (!res.ok) { throw new Error("Action failed (HTTP " + res.status + ")"); }
        oVm.setProperty("/feedbackType", "Success");
        oVm.setProperty("/feedbackText", "Action '${approveAction.name}' completed.");
        this.onRefresh();
      } catch (err) {
        oVm.setProperty("/feedbackType", "Error");
        oVm.setProperty("/feedbackText", err.message);
      } finally {
        oVm.setProperty("/busy", false);
      }
    }` : ''}
  });
});
`;
    return { viewXml, controllerJs };
  }
}

export const defaultCapFioriAppGenerator = new CapFioriAppGenerator();
