/**
 * Modular manifest.json emitter for AppBlueprint v2.
 * Supports all 4 dynamic floorplans:
 *   - ListReportObjectPage
 *   - Worklist (hidden filter bar + tab counts)
 *   - FormEntryObjectPage (starts directly in Object Page create mode)
 *   - AnalyticalListPage (chart + table hybrid, no draft)
 * Plus FlexibleColumnLayout, variantManagement, liveMode, initialLoad, sectionLayout,
 * tableSettings (type, selectionMode, export, fullscreen, paste, condensed, frozenCols).
 */

export function emitManifestJson(bp) {
  const appId = bp.naming.resolved.app.sapAppId;
  const intent = bp.exportContract.manifest.intent;
  const [semanticObject, semanticAction] = intent.split('-');
  const rootEnt = bp.entities.find((e) => e.role === 'root') || bp.entities[0];
  const entByName = new Map(bp.entities.map((e) => [e.name, e]));
  const pages = bp.ux.objectPages || [];
  const pageByEntity = new Map(pages.map((p) => [p.entity, p]));
  const floorplan = bp.target.floorplan;
  const fx = bp.ux.features || {};

  const routes = [];
  const targets = {};

  const tableSettings = {
    type: fx.tableType || 'ResponsiveTable',
    selectionMode: fx.selectionMode || 'Multi',
    enableExport: fx.enableExport !== false,
    enableFullScreen: fx.enableFullScreen !== false,
    ...(fx.enablePaste ? { enablePaste: true } : {}),
    ...(fx.condensedTableLayout ? { condensedTableLayout: true } : {}),
    ...(fx.frozenColumnCount > 0 ? { frozenColumnCount: fx.frozenColumnCount } : {}),
  };

  if (floorplan === 'FormEntryObjectPage') {
    // Starts directly on the Object Page (create mode ready)
    routes.push({
      pattern: ':?query:',
      name: `${rootEnt.entitySet}ObjectPage`,
      target: `${rootEnt.entitySet}ObjectPage`,
    });
  } else {
    routes.push({
      pattern: ':?query:',
      name: `${rootEnt.entitySet}List`,
      target: `${rootEnt.entitySet}List`,
    });

    const listOptions = {
      contextPath: `/${rootEnt.entitySet}`,
      navigation: {
        [rootEnt.entitySet]: { detail: { route: `${rootEnt.entitySet}ObjectPage` } },
      },
      variantManagement: fx.variantManagement || 'Page',
      initialLoad: fx.initialLoad || 'Enabled',
      ...(fx.liveMode ? { liveMode: true } : {}),
      ...(fx.hideFilterBar || floorplan === 'Worklist' ? { hideFilterBar: true } : {}),
      ...(bp.ux.listReport.views?.length > 1
        ? {
            views: {
              showCounts: fx.showCounts === true || floorplan === 'Worklist',
              paths: bp.ux.listReport.views.map((v) => ({
                key: v.key,
                annotationPath: `com.sap.vocabularies.UI.v1.SelectionPresentationVariant#${v.key}`,
              })),
            },
          }
        : {}),
      controlConfiguration: {
        '@com.sap.vocabularies.UI.v1.LineItem': { tableSettings },
      },
    };

    if (floorplan === 'AnalyticalListPage' && bp.ux.listReport.chart?.enabled) {
      listOptions.defaultTemplateAnnotationPath = 'com.sap.vocabularies.UI.v1.SelectionPresentationVariant#All';
    }

    targets[`${rootEnt.entitySet}List`] = {
      type: 'Component',
      id: `${rootEnt.entitySet}List`,
      name: 'sap.fe.templates.ListReport',
      options: { settings: listOptions },
    };
  }

  for (const p of pages) {
    const ent = entByName.get(p.entity);
    if (!ent) continue;
    const routeName = `${ent.entitySet}ObjectPage`;
    if (floorplan !== 'FormEntryObjectPage' || p.entity !== rootEnt.name) {
      const segs = p.route.split('/');
      const patternParts = [`${segs[0]}({key})`];
      for (let i = 1; i < segs.length; i++) {
        patternParts.push(`${segs[i]}({key${i + 1}})`);
      }
      routes.push({
        pattern: `${patternParts.join('/')}:?query:`,
        name: routeName,
        target: routeName,
      });
    }

    const navMap = {};
    for (const c of ent.compositions || []) {
      if (pageByEntity.has(c.entity)) {
        const childEnt = entByName.get(c.entity);
        navMap[c.navigation] = { detail: { route: `${childEnt.entitySet}ObjectPage` } };
      }
    }

    const controlConfiguration = {};
    for (const s of p.sections || []) {
      if (s.table) {
        controlConfiguration[`${s.table.navigation}/@com.sap.vocabularies.UI.v1.LineItem`] = {
          tableSettings: {
            type: 'ResponsiveTable',
            creationMode: { name: s.table.creationMode === 'NewPage' ? 'NewPage' : 'Inline' },
            enableExport: fx.enableExport !== false,
          },
        };
      }
    }

    targets[routeName] = {
      type: 'Component',
      id: routeName,
      name: 'sap.fe.templates.ObjectPage',
      options: {
        settings: {
          contextPath: `/${p.route}`,
          navigation: navMap,
          sectionLayout: fx.sectionLayout || 'Page',
          editableHeaderContent: Boolean(fx.editableHeaderContent),
          ...(fx.showRelatedApps ? { showRelatedApps: true } : {}),
          controlConfiguration,
        },
      },
    };
  }

  const routingConfig = fx.flexibleColumnLayout
    ? {
        routerClass: 'sap.f.routing.Router',
        type: 'View',
        viewType: 'XML',
        controlId: 'fcl',
        controlAggregation: 'beginColumnPages',
      }
    : {};

  return JSON.stringify(
    {
      _version: '1.58.0',
      'sap.app': {
        id: appId,
        type: 'application',
        i18n: 'i18n/i18n.properties',
        applicationVersion: { version: '0.0.1' },
        title: '{{appTitle}}',
        description: '{{appDescription}}',
        ach: bp.app.module,
        resources: 'resources.json',
        dataSources: {
          mainService: {
            uri: bp.exportContract.service.url,
            type: 'OData',
            settings: {
              annotations: ['annotation'],
              odataVersion: '4.0',
              localUri: 'localService/mainService/metadata.xml',
            },
          },
          annotation: {
            type: 'ODataAnnotation',
            uri: 'annotations/annotation.xml',
            settings: { localUri: 'annotations/annotation.xml' },
          },
        },
        crossNavigation: {
          inbounds: {
            [intent]: {
              semanticObject,
              action: semanticAction,
              title: '{{appTitle}}',
              signature: { parameters: {}, additionalParameters: 'allowed' },
            },
          },
        },
      },
      'sap.ui': {
        technology: 'UI5',
        icons: { icon: 'sap-icon://business-objects-experience' },
        deviceTypes: { desktop: true, tablet: true, phone: true },
      },
      'sap.ui5': {
        flexEnabled: true,
        dependencies: {
          minUI5Version: bp.target.ui5Version,
          libs: {
            'sap.m': {},
            'sap.ui.core': {},
            'sap.fe.templates': {},
            ...(fx.flexibleColumnLayout ? { 'sap.f': {} } : {}),
          },
        },
        contentDensities: { compact: true, cozy: true },
        models: {
          i18n: {
            type: 'sap.ui.model.resource.ResourceModel',
            settings: { bundleName: `${appId}.i18n.i18n`, fallbackLocale: '', supportedLocales: [''] },
          },
          '@i18n': {
            type: 'sap.ui.model.resource.ResourceModel',
            settings: { bundleName: `${appId}.i18n.i18n`, fallbackLocale: '', supportedLocales: [''] },
          },
          '': {
            dataSource: 'mainService',
            preload: true,
            settings: { operationMode: 'Server', autoExpandSelect: true, earlyRequests: true },
          },
        },
        routing: { config: routingConfig, routes, targets },
      },
      'sap.fiori': {
        registrationIds: [],
        archeType: floorplan === 'AnalyticalListPage' ? 'analytical' : 'transactional',
      },
    },
    null,
    2
  ) + '\n';
}
