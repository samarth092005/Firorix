/**
 * AppBlueprint v2 — Builder (Single Source of Truth)
 *
 * Converts ANY Firorix/Fiorify project's real entities, compositions, requirements,
 * actions, value helps, and UX preferences into a rich, validated AppBlueprint v2 JSON.
 *
 * Supports all 4 dynamic Fiori Elements V4 floorplans:
 *   - ListReportObjectPage  (transactional CRUD + approval + multi-level sub-pages)
 *   - Worklist              (queue/monitoring, hidden filter bar, tab counts)
 *   - FormEntryObjectPage   (single-record fast create entry)
 *   - AnalyticalListPage    (read-only chart + table hybrid, no draft / no new tables)
 *
 * Default currency: 'INR' (configurable via project.defaultCurrency).
 * Zero hardcoded example business apps.
 */

export const SUPPORTED_FLOORPLANS = [
  'ListReportObjectPage',
  'Worklist',
  'FormEntryObjectPage',
  'AnalyticalListPage',
];

const DEFAULT_CURRENCY = 'INR';

const CRITICALITY_CODES = {
  neutral: 0,
  negative: 1,
  critical: 2,
  positive: 3,
  information: 5,
};

function sanitizePascal(raw, fallback = 'Entity') {
  const cleaned = String(raw || fallback)
    .replace(/^Z_?[IC]_/i, '')
    .replace(/[^A-Za-z0-9]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');
  const out = (cleaned || fallback).replace(/^[^A-Za-z]+/, '');
  return out.slice(0, 30) || fallback;
}

function toSnake(name) {
  return String(name || 'field')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()
    .slice(0, 30);
}

function mapEdmType(field = {}) {
  const raw = `${field.edmType || ''} ${field.type || ''} ${field.dataType || ''}`.toLowerCase();
  if (raw.includes('guid') || raw.includes('uuid') || raw.includes('sysuuid')) {
    return { edmType: 'Edm.Guid', abapType: 'sysuuid_x16' };
  }
  if (raw.includes('datetime') || raw.includes('timestamp') || raw.includes('utcl')) {
    return { edmType: 'Edm.DateTimeOffset', abapType: 'timestampl' };
  }
  if (raw.includes('date') || /\bdats\b|\bbldat\b|\bbudat\b/.test(raw)) {
    return { edmType: 'Edm.Date', abapType: 'abap.dats' };
  }
  if (raw.includes('stream') || raw.includes('media') || raw.includes('rawstring')) {
    return { edmType: 'Edm.Stream', abapType: 'abap.rawstring(0)' };
  }
  if (raw.includes('curr') || raw.includes('amount') || raw.includes('price')) {
    return { edmType: 'Edm.Decimal', abapType: 'abap.curr(15,2)', precision: 15, scale: 2 };
  }
  if (raw.includes('quan') || raw.includes('qty') || raw.includes('dec')) {
    return { edmType: 'Edm.Decimal', abapType: 'abap.quan(13,3)', precision: 13, scale: 3 };
  }
  if (raw.includes('int')) {
    return { edmType: 'Edm.Int32', abapType: 'abap.int4' };
  }
  if (raw.includes('bool')) {
    return { edmType: 'Edm.Boolean', abapType: 'abap_boolean' };
  }
  const len = Math.max(1, Number(field.maxLength || field.length || 60));
  return { edmType: 'Edm.String', abapType: `abap.char(${len})`, maxLength: len };
}

function deriveObjShort(tcode) {
  const clean = String(tcode || 'APP')
    .toUpperCase()
    .replace(/^[ZY]_?/, '')
    .replace(/[^A-Z0-9]/g, '');
  if (clean.length <= 8) return clean || 'CUSTOM';
  // Keep prefix + suffix to avoid collisions like ZMM_STOCK_ADJ vs ZMM_STOCK_TRF
  return `${clean.slice(0, 5)}${clean.slice(-3)}`;
}

function deriveObjCamel(tcode) {
  const parts = String(tcode || 'CustomApp')
    .replace(/^[ZY]_?/i, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const camel = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join('');
  return (camel || 'CustomApp').slice(0, 11);
}

/**
 * Selects the best Fiori Elements V4 floorplan from explicit preference or project signals.
 */
export function selectFloorplan(project = {}) {
  const raw = String(project.floorplan || project.uiPreferences?.floorplan || '').trim();
  const normalized = raw.toUpperCase().replace(/[^A-Z]/g, '');
  if (normalized === 'ANALYTICALLISTPAGE' || normalized === 'ALP') return 'AnalyticalListPage';
  if (normalized === 'WORKLIST' || normalized === 'WL') return 'Worklist';
  if (normalized === 'FORMENTRYOBJECTPAGE' || normalized === 'FORMENTRY' || normalized === 'FORM') {
    return 'FormEntryObjectPage';
  }
  if (normalized === 'LISTREPORTOBJECTPAGE' || normalized === 'LROP' || normalized === 'LISTREPORT') {
    return 'ListReportObjectPage';
  }

  // Signal-based fallback (no hardcoded single-app mapping)
  if (project.readOnly === true || project.isAnalytical === true) return 'AnalyticalListPage';
  if (project.isWorklist === true || project.pattern === 'QUEUE') return 'Worklist';
  if (project.isFormEntry === true || project.startInCreateMode === true) return 'FormEntryObjectPage';
  return 'ListReportObjectPage';
}

export function buildBlueprintFromProject(project = {}) {
  const tcode = String(project.tcode || project.appId || 'ZCUSTOM_APP').toUpperCase();
  const ns = tcode.startsWith('Y') ? 'Y' : 'Z';
  const moduleCode = /^[ZY]([A-Z]{2})/.exec(tcode)?.[1] || String(project.module || 'CA').toUpperCase().slice(0, 2);
  const objCamel = sanitizePascal(project.objCamel || deriveObjCamel(tcode), 'App').slice(0, 11);
  const objShort = String(project.objShort || deriveObjShort(tcode)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const defaultCurrency = String(project.defaultCurrency || project.currency || DEFAULT_CURRENCY).toUpperCase();
  const appId = String(project.bspApplication || tcode.replace(/[^A-Z0-9_]/g, '').slice(0, 15)).toUpperCase();

  const floorplan = selectFloorplan(project);
  const isAnalytical = floorplan === 'AnalyticalListPage';
  const isWorklist = floorplan === 'Worklist';
  const isFormEntry = floorplan === 'FormEntryObjectPage';
  const draftEnabled = isAnalytical ? false : project.draftEnabled !== false;

  const serviceDefinition = `${ns}UI_${objCamel}`.toUpperCase().slice(0, 30);
  const serviceBinding = `${serviceDefinition}_O4`.slice(0, 26);
  const sapAppId = `${ns}${moduleCode}.${objCamel}`.toLowerCase();
  const semanticObject = `${ns}${objCamel}`;
  const intent = `${semanticObject}-manage`;
  const behaviorClass = `${ns}BP_I_${objCamel}Header`.toUpperCase().slice(0, 30);
  const messageClass = `${ns}${moduleCode}_${objCamel}`.toUpperCase().slice(0, 20);
  const numberRangeObject = `${ns}${moduleCode}${objShort}`.toUpperCase().slice(0, 10);
  const authorizationObject = `${ns}${moduleCode}_${objShort}`.toUpperCase().slice(0, 10);

  const usedFallbackEntity = !(Array.isArray(project.entities) && project.entities.length > 0);
  const rawEntities = !usedFallbackEntity
    ? project.entities
    : [
        {
          name: 'Header',
          role: 'root',
          label: project.title || tcode,
          labelPlural: `${project.title || tcode} List`,
          fields: [{ name: 'DocumentNumber', label: 'Document Number', edmType: 'Edm.String', maxLength: 10, semanticKey: true }],
        },
      ];
  const contextSummary = {
    basis: usedFallbackEntity ? 'STARTER_ONLY' : 'STRUCTURED_MODEL',
    warnings: usedFallbackEntity
      ? ['No structured entities provided — generated minimal Header/DocumentNumber starter model. Add entities, fields, statuses, and actions for a full enterprise app.']
      : [],
  };

  // Task 1.1: Strict SAP naming budget helper (<= maxLen, unique, deterministic collision suffix)
  const enforceSapNameBudget = (rawCandidate, { maxLen, usedSet, suffix = '', upper = false } = {}) => {
    let base = String(rawCandidate || 'ZOBJ').replace(/[^A-Za-z0-9_]/g, '');
    base = base.replace(/^([ZY])_+/, '$1');
    if (upper) base = base.toUpperCase();
    const sfx = upper ? suffix.toUpperCase() : suffix;
    const bodyMax = Math.max(1, maxLen - sfx.length);
    let candidate = `${base.slice(0, bodyMax)}${sfx}`;
    let counter = 2;
    while (usedSet.has(candidate.toUpperCase())) {
      const tag = String(counter++);
      candidate = `${base.slice(0, Math.max(1, bodyMax - tag.length))}${tag}${sfx}`;
    }
    usedSet.add(candidate.toUpperCase());
    return candidate;
  };

  const stripRepeatedTcode = (pascalName, isRoot) => {
    const cleanTcodeAlpha = tcode.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    const cleanNoNs = cleanTcodeAlpha.replace(/^[zy]/, '');
    const cleanObj = objCamel.toLowerCase();
    let s = String(pascalName || '');
    const sl = s.toLowerCase();
    if (cleanTcodeAlpha.length >= 4 && sl.startsWith(cleanTcodeAlpha)) {
      s = s.slice(cleanTcodeAlpha.length);
    } else if (cleanNoNs.length >= 4 && sl.startsWith(cleanNoNs)) {
      s = s.slice(cleanNoNs.length);
    } else if (cleanObj.length >= 4 && sl.startsWith(cleanObj)) {
      s = s.slice(cleanObj.length);
    }
    s = s.replace(/^_+/, '');
    if (!s) return isRoot ? 'Header' : 'Item';
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  // Build entities with safe table/CDS names and no duplicate admin fields (fixes B6, G3, G7, Task 1.1)
  const resolvedEntities = {};
  const entIndexByName = new Map();
  const usedTables = new Set();
  const usedCds = new Set();
  const usedEntitySets = new Set();
  const usedEntityNames = new Set();
  const entities = rawEntities.map((raw, idx) => {
    const isRoot = raw.role === 'root' || idx === 0;
    const rawPascal = sanitizePascal(raw.name || (isRoot ? 'Header' : `Item${idx}`));
    const shortName = stripRepeatedTcode(rawPascal, isRoot);
    const name = enforceSapNameBudget(shortName, { maxLen: 24, usedSet: usedEntityNames });
    const entitySetBase = raw.entitySet
      ? sanitizePascal(raw.entitySet)
      : (isRoot ? objCamel : `${objCamel}${name}`);
    const entitySet = enforceSapNameBudget(entitySetBase, { maxLen: 30, usedSet: usedEntitySets });
    const suffix = String(raw.tableSuffix || (isRoot ? 'H' : String.fromCharCode(65 + Math.min(idx, 25)))).toUpperCase().slice(0, 2);
    const keyName = sanitizePascal(raw.keyField || (isRoot ? `${objCamel}UUID` : `${name}UUID`));
    entIndexByName.set(name, idx);
    entIndexByName.set(rawPascal, idx);

    const ifaceCds = enforceSapNameBudget(`${ns}I_${objCamel}${isRoot ? '' : name}`, { maxLen: 30, usedSet: usedCds });
    const projCds = enforceSapNameBudget(`${ns}C_${objCamel}${isRoot ? '' : name}`, { maxLen: 30, usedSet: usedCds });
    resolvedEntities[name] = {
      table: isAnalytical ? null : enforceSapNameBudget(`${ns}${moduleCode}${objShort}`, { maxLen: 16, usedSet: usedTables, suffix: `_${suffix}`, upper: true }),
      draftTable: isAnalytical || !draftEnabled ? null : enforceSapNameBudget(`${ns}${moduleCode}${objShort}`, { maxLen: 16, usedSet: usedTables, suffix: `_${suffix}_D`, upper: true }),
      interfaceCds: ifaceCds,
      projectionCds: projCds,
      interfaceDcl: ifaceCds,
      projectionDcl: projCds,
    };

    const fields = [
      {
        name: keyName,
        dbField: isAnalytical ? null : toSnake(keyName),
        label: `${name} UUID`,
        edmType: 'Edm.Guid',
        abapType: 'sysuuid_x16',
        key: true,
        control: 'readonly',
        hidden: true,
      },
    ];
    const seen = new Set([keyName]);

    for (const f of raw.fields || []) {
      const fn = sanitizePascal(f.name || f.fieldName);
      if (!fn || seen.has(fn)) continue;
      seen.add(fn);
      const t = mapEdmType(f);
      const out = {
        name: fn,
        dbField: f.calculated || isAnalytical ? null : toSnake(fn),
        label: f.label || fn.replace(/([a-z])([A-Z])/g, '$1 $2'),
        ...t,
        ...(f.mandatory ? { mandatory: true } : {}),
        ...(f.control ? { control: f.control } : isAnalytical ? { control: 'readonly' } : {}),
        ...(f.readonlyWhen ? { readonlyWhen: f.readonlyWhen } : {}),
        ...(f.hidden ? { hidden: true } : {}),
        ...(f.multiline ? { multiline: true } : {}),
        ...(f.semanticKey ? { semanticKey: true } : {}),
        ...(f.measure ? { measure: true } : {}),
        ...(f.dimension ? { dimension: true } : {}),
        ...(f.currencyField ? { currencyField: sanitizePascal(f.currencyField) } : {}),
        ...(f.unitField ? { unitField: sanitizePascal(f.unitField) } : {}),
        ...(f.textField ? { textField: sanitizePascal(f.textField) } : {}),
        ...(f.textArrangement ? { textArrangement: f.textArrangement } : {}),
        ...(f.criticality ? { criticality: f.criticality } : {}),
        ...(f.placeholder ? { placeholder: f.placeholder } : {}),
        ...(f.media ? { media: f.media } : {}),
      };
      if (/^abap\.curr/.test(out.abapType) && !out.currencyField) {
        out.currencyField = 'Currency';
        if (!seen.has('Currency')) {
          seen.add('Currency');
          fields.push({
            name: 'Currency',
            dbField: isAnalytical ? null : 'currency',
            label: 'Currency',
            edmType: 'Edm.String',
            maxLength: 3,
            abapType: 'waers',
            control: 'readonly',
          });
        }
      }
      if (/^abap\.quan/.test(out.abapType) && !out.unitField) {
        out.unitField = 'BaseUnit';
        if (!seen.has('BaseUnit')) {
          seen.add('BaseUnit');
          fields.push({
            name: 'BaseUnit',
            dbField: isAnalytical ? null : 'base_unit',
            label: 'Unit',
            edmType: 'Edm.String',
            maxLength: 3,
            abapType: 'meins',
            control: 'readonly',
          });
        }
      }
      fields.push(out);
    }

    if (isRoot && !seen.has('Currency') && project.includeCurrency !== false) {
      seen.add('Currency');
      fields.push({
        name: 'Currency',
        dbField: isAnalytical ? null : 'currency',
        label: 'Currency',
        edmType: 'Edm.String',
        maxLength: 3,
        abapType: 'waers',
        control: 'readonly',
      });
    }

    if (isRoot && !isAnalytical && !seen.has('Status')) {
      seen.add('Status');
      seen.add('StatusText');
      seen.add('StatusCriticality');
      fields.push(
        {
          name: 'Status',
          dbField: 'status',
          label: 'Status',
          edmType: 'Edm.String',
          maxLength: 2,
          abapType: 'abap.char(2)',
          control: 'readonly',
          textField: 'StatusText',
          textArrangement: 'TextOnly',
          criticality: { field: 'StatusCriticality', codeList: 'DocStatus' },
        },
        {
          name: 'StatusText',
          dbField: null,
          label: 'Status Text',
          edmType: 'Edm.String',
          maxLength: 60,
          abapType: 'abap.char(60)',
          control: 'readonly',
          hidden: true,
        },
        {
          name: 'StatusCriticality',
          dbField: null,
          label: 'Status Criticality',
          edmType: 'Edm.Int32',
          abapType: 'abap.int4',
          control: 'readonly',
          hidden: true,
        }
      );
    }

    // Standard admin fields added once (never duplicated — fixes G3)
    if (isRoot && !isAnalytical) {
      for (const [af, col, lbl, edm, abap, admin] of [
        ['CreatedBy', 'created_by', 'Created By', 'Edm.String', 'abp_creation_user', 'createdBy'],
        ['CreatedAt', 'created_at', 'Created On', 'Edm.DateTimeOffset', 'abp_creation_tstmpl', 'createdAt'],
        ['LastChangedBy', 'last_changed_by', 'Last Changed By', 'Edm.String', 'abp_lastchange_user', 'lastChangedBy'],
        ['LastChangedAt', 'last_changed_at', 'Last Changed On', 'Edm.DateTimeOffset', 'abp_lastchange_tstmpl', 'lastChangedAt'],
        ['LocalLastChangedAt', 'local_last_changed_at', 'Local Last Changed On', 'Edm.DateTimeOffset', 'abp_locinst_lastchange_tstmpl', 'localLastChangedAt'],
      ]) {
        if (!seen.has(af)) {
          seen.add(af);
          fields.push({
            name: af,
            dbField: col,
            label: lbl,
            edmType: edm,
            abapType: abap,
            ...(edm === 'Edm.String' ? { maxLength: 12 } : {}),
            control: 'readonly',
            hidden: af === 'LocalLastChangedAt',
            admin,
          });
        }
      }
    }

    return {
      name,
      entitySet,
      label: raw.label || name,
      labelPlural: raw.labelPlural || `${raw.label || name}s`,
      role: isRoot ? 'root' : raw.role || 'item',
      tableSuffix: suffix,
      parentRef: raw.parent || null,
      operations: isAnalytical
        ? { create: false, update: false, delete: false }
        : raw.operations || { create: true, update: true, delete: true },
      fields,
      compositions: [],
    };
  });

  // Wire multi-level compositions (supports Header -> Item -> SubItem, StatusLog, Note, Attachment!)
  const rootEnt = entities[0];
  const entByName = new Map(entities.map((e) => [e.name, e]));
  const rootKey = rootEnt.fields.find((f) => f.key).name;

  for (let i = 1; i < entities.length; i++) {
    const child = entities[i];
    const parentName = child.parentRef && entByName.has(sanitizePascal(child.parentRef))
      ? sanitizePascal(child.parentRef)
      : rootEnt.name;
    const parentEnt = entByName.get(parentName);
    const parentKey = parentEnt.fields.find((f) => f.key).name;

    if (!child.fields.some((f) => f.name === parentKey)) {
      child.fields.splice(1, 0, {
        name: parentKey,
        dbField: isAnalytical ? null : toSnake(parentKey),
        label: `${parentEnt.name} UUID`,
        edmType: 'Edm.Guid',
        abapType: 'sysuuid_x16',
        control: 'readonly',
        hidden: true,
      });
    }
    if (!child.fields.some((f) => f.name === rootKey)) {
      child.fields.splice(1, 0, {
        name: rootKey,
        dbField: isAnalytical ? null : toSnake(rootKey),
        label: `${rootEnt.name} UUID`,
        edmType: 'Edm.Guid',
        abapType: 'sysuuid_x16',
        control: 'readonly',
        hidden: true,
      });
    }

    const nav = `_${child.name}`;
    child.parent = {
      entity: parentEnt.name,
      foreignKey: parentKey,
      navigation: `_${parentEnt.name}`,
      rootForeignKey: rootKey,
    };
    parentEnt.compositions.push({
      entity: child.name,
      navigation: nav,
      cardinality: '0..*',
    });
    delete child.parentRef;
  }
  delete rootEnt.parentRef;

  // Code lists (status lifecycle etc.)
  const codeLists = Array.isArray(project.codeLists) && project.codeLists.length > 0
    ? project.codeLists
    : isAnalytical
    ? []
    : [
        {
          id: 'DocStatus',
          values: [
            { code: '01', text: 'In Preparation', criticality: 'neutral' },
            { code: '02', text: 'Submitted', criticality: 'critical' },
            { code: '03', text: 'Approved', criticality: 'information' },
            { code: '04', text: 'Completed', criticality: 'positive' },
            { code: '05', text: 'Rejected', criticality: 'negative' },
            { code: '06', text: 'Closed', criticality: 'neutral' },
            { code: '07', text: 'Cancelled', criticality: 'negative' },
          ],
        },
      ];

  // Actions
  const rawActions = Array.isArray(project.actions) ? project.actions : [];
  const normalizeAction = (a) => (typeof a === 'string' ? { name: a, label: a } : (a || {}));
  const actions = isAnalytical
    ? []
    : rawActions.map((rawA) => {
        const a = normalizeAction(rawA);
        const label = a.label || a.name || 'Action';
        return {
        name: sanitizePascal(a.name || label, 'Action'),
        label,
        entity: sanitizePascal(a.entity || rootEnt.name),
        enabledIn: Array.isArray(a.enabledIn) && a.enabledIn.length ? a.enabledIn : ['01'],
        critical: Boolean(a.critical),
        emphasis: a.emphasis || 'none',
        multiSelect: Boolean(a.multiSelect),
        inline: Boolean(a.inline),
        isFactory: Boolean(a.isFactory),
        parameters: Array.isArray(a.parameters) ? a.parameters.map((p) => ({ ...p, ...mapEdmType(p), name: sanitizePascal(p.name) })) : [],
        sideEffects: Array.isArray(a.sideEffects) ? a.sideEffects : ['Status', 'StatusText', 'StatusCriticality'],
        targetStatus: a.targetStatus || null,
        };
      });

  // Value helps
  const valueHelps = (Array.isArray(project.valueHelps) ? project.valueHelps : []).map((vh) => {
    const id = sanitizePascal(vh.id || `${vh.entitySet || 'VH'}`);
    return {
      id,
      label: vh.label || id,
      entitySet: sanitizePascal(vh.entitySet || id),
      source: vh.source || { kind: 'code_list', name: id },
      keyField: sanitizePascal(vh.keyField),
      textField: vh.textField ? sanitizePascal(vh.textField) : undefined,
      fixedValues: Boolean(vh.fixedValues),
      validateOnInput: Boolean(vh.validateOnInput),
      fields: (vh.fields || []).map((f) => ({ ...f, name: sanitizePascal(f.name), ...mapEdmType(f) })),
      usedBy: (vh.usedBy || []).map((u) => ({
        entity: sanitizePascal(u.entity || rootEnt.name),
        field: sanitizePascal(u.field),
        in: (u.in || []).map((m) => ({ local: sanitizePascal(m.local), help: sanitizePascal(m.help) })),
        out: (u.out || []).map((m) => ({ local: sanitizePascal(m.local), help: sanitizePascal(m.help) })),
      })),
    };
  });

  // Resolve value help CDS names
  const resolvedValueHelps = {};
  for (const vh of valueHelps) {
    resolvedValueHelps[vh.id] = { valueHelpCds: `${ns}I_${objCamel}${vh.id}`.slice(0, 30) };
  }

  // Merged Fiori Elements V4 feature switches from Excel catalog
  const fx = project.uxFeatures || project.uiPreferences || {};
  const features = {
    basicSearch: fx.basicSearch !== false,
    showCounts: fx.showCounts !== undefined ? Boolean(fx.showCounts) : isWorklist,
    variantManagement: fx.variantManagement || (isWorklist ? 'Control' : 'Page'),
    liveMode: Boolean(fx.liveMode),
    initialLoad: fx.initialLoad || 'Enabled',
    hideFilterBar: fx.hideFilterBar !== undefined ? Boolean(fx.hideFilterBar) : isWorklist,
    semanticDateRange: Boolean(fx.semanticDateRange),
    tableType: fx.tableType || (isAnalytical ? 'AnalyticalTable' : 'ResponsiveTable'),
    selectionMode: fx.selectionMode || (isAnalytical ? 'None' : 'Multi'),
    enableExport: fx.enableExport !== false,
    enableFullScreen: fx.enableFullScreen !== false,
    enablePaste: Boolean(fx.enablePaste),
    condensedTableLayout: Boolean(fx.condensedTableLayout),
    frozenColumnCount: Number(fx.frozenColumnCount || 0),
    sectionLayout: fx.sectionLayout || 'Page',
    flexibleColumnLayout: Boolean(fx.flexibleColumnLayout),
    editableHeaderContent: Boolean(fx.editableHeaderContent),
    showRelatedApps: Boolean(fx.showRelatedApps),
    emptyTableText: fx.emptyTableText || `No ${rootEnt.labelPlural.toLowerCase()} found.`,
  };

  // List Report views / tabs
  const statusField = rootEnt.fields.find((f) => f.name === 'Status' || f.name === 'AdjustmentStatus');
  const defaultViews = Array.isArray(project.views) && project.views.length > 0
    ? project.views
    : statusField && codeLists.length > 0
    ? [
        { key: 'All', label: 'All', filters: [] },
        { key: 'InProgress', label: 'In Progress', filters: [{ field: statusField.name, values: ['01', '05'] }] },
        { key: 'ForApproval', label: 'For Approval', filters: [{ field: statusField.name, values: ['02'] }] },
        { key: 'Completed', label: 'Completed', filters: [{ field: statusField.name, values: ['03', '04'] }] },
      ]
    : [{ key: 'All', label: 'All', filters: [] }];

  // Chart config (for ALP or optional chart view)
  const numericMeasure = rootEnt.fields.find((f) => f.measure || /^abap\.(curr|quan|int)/.test(f.abapType) && !f.hidden && f.name !== 'StatusCriticality');
  const dimField = rootEnt.fields.find((f) => f.dimension || (f.edmType === 'Edm.String' && !f.hidden && !f.key && !f.semanticKey));
  const chartConfig = isAnalytical || project.chart?.enabled
    ? {
        enabled: true,
        type: project.chart?.type || 'Column',
        dimension: project.chart?.dimension || dimField?.name || rootEnt.fields.find((f) => !f.hidden && !f.key)?.name,
        measure: project.chart?.measure || numericMeasure?.name,
        aggregation: project.chart?.aggregation || 'sum',
      }
    : { enabled: false };

  const serviceUrl = `/sap/opu/odata4/sap/${serviceBinding.toLowerCase()}/srvd/sap/${serviceDefinition.toLowerCase()}/0001/`;
  const metadataNamespace = `com.sap.gateway.srvd.${serviceDefinition.toLowerCase()}.v0001`;

  return {
    blueprintVersion: '2.0.0',
    contextSummary,
    app: {
      id: appId,
      title: project.title || `Manage ${rootEnt.labelPlural}`,
      description: project.description || `Generated Fiori Elements V4 app (${floorplan}) for ${tcode}`,
      module: moduleCode,
      tcode,
      tcodeKind: tcode.startsWith('Z') || tcode.startsWith('Y') ? 'custom' : 'standard',
      decision: project.decision || 'BUILD',
      decisionReason: project.decisionReason || `Approved Fiori Elements V4 build for ${tcode}.`,
      defaultCurrency,
      evidence: project.evidence || [
        { kind: 'user_statement', ref: 'Requirements Studio', supports: 'Functional requirements provided in Fiorify' },
      ],
    },
    target: {
      backendSystem: project.backendSystem || 'S21',
      ui5Version: project.ui5Version || '1.120.0',
      odataVersion: '4.0',
      floorplan,
      theme: project.theme || 'sap_horizon',
      languages: Array.isArray(project.languages) && project.languages.length ? project.languages : ['en'],
    },
    naming: {
      tokens: { ns, module: moduleCode, objCamel, objShort },
      resolved: {
        app: {
          package: appId,
          bspApplication: appId,
          sapAppId,
          semanticObject,
          serviceDefinition,
          serviceBinding,
          behaviorClass,
          messageClass,
          numberRangeObject,
          authorizationObject,
        },
        entity: resolvedEntities,
        action: Object.fromEntries(
          actions
            .filter((a) => a.parameters?.length)
            .map((a) => [a.name, { parameterEntity: `${ns}A_${objCamel}${a.name}`.slice(0, 30) }])
        ),
        valueHelp: resolvedValueHelps,
        codeList: Object.fromEntries(
          codeLists.map((c) => [c.id, { domain: `${ns}${moduleCode}_${c.id}`.toUpperCase().slice(0, 30) }])
        ),
      },
    },
    entities,
    codeLists,
    valueHelps,
    actions,
    validations: Array.isArray(project.validations) ? project.validations : [],
    determinations: Array.isArray(project.determinations) ? project.determinations : [],
    lifecycle: {
      entity: rootEnt.name,
      statusField: statusField?.name || null,
      codeList: codeLists[0]?.id || null,
      initial: project.lifecycle?.initial || '01',
      editableIn: project.lifecycle?.editableIn || ['01', '05'],
      deletableIn: project.lifecycle?.deletableIn || ['01'],
      final: project.lifecycle?.final || ['04'],
    },
    ux: {
      draft: { enabled: draftEnabled, totalEtagField: draftEnabled ? 'LastChangedAt' : null },
      features,
      listReport: {
        entity: rootEnt.name,
        views: defaultViews,
        selectionFields: project.selectionFields || rootEnt.fields.filter((f) => !f.hidden && !f.key && !f.admin).slice(0, 6).map((f) => f.name),
        columns: project.columns || rootEnt.fields.filter((f) => !f.hidden && !f.key).slice(0, 9).map((f, i) => ({ field: f.name, importance: i < 4 ? 'High' : i < 7 ? 'Medium' : 'Low' })),
        defaultSort: project.defaultSort || { field: rootEnt.fields.find((f) => f.admin === 'lastChangedAt')?.name || rootEnt.fields.find((f) => !f.hidden && !f.key)?.name, descending: true },
        actions: actions.filter((a) => a.multiSelect).map((a) => a.name),
        chart: chartConfig,
      },
      objectPages: buildObjectPages(entities, project),
    },
    verification: Array.isArray(project.verification) && project.verification.length
      ? project.verification
      : [
          { id: 'V01', status: 'VERIFY_ON_S21', blocks: 'deployment', question: 'Confirm S/4HANA release and launchpad SAPUI5 version.', assumed: `SAPUI5 ${project.ui5Version || '1.120.0'}`, howToCheck: 'System > Status; sap.ui.version in browser console' },
          { id: 'V02', status: 'VERIFY_ON_S21', blocks: 'activation', question: 'Confirm all generated CDS/table/service names are free in S21.', assumed: `Package ${appId}`, howToCheck: 'Search resolved names in ADT' },
          { id: 'V03', status: 'VERIFY_ON_S21', blocks: 'activation', question: 'Confirm abp_* data elements and released value help CDS views exist.', assumed: 'Standard S/4HANA 2023 DDIC', howToCheck: 'Check API State tab in ADT' },
        ],
    exportContract: {
      service: {
        bindingType: 'ODataV4_UI',
        version: '0001',
        url: serviceUrl,
        metadataNamespace,
        exposures: [
          ...entities.map((e) => ({ cds: resolvedEntities[e.name].projectionCds, entitySet: e.entitySet, entityType: `${e.entitySet}Type` })),
          ...valueHelps.map((v) => ({ cds: resolvedValueHelps[v.id].valueHelpCds, entitySet: v.entitySet, entityType: `${v.entitySet}Type` })),
        ],
      },
      manifest: {
        sapAppId,
        mainServiceUri: serviceUrl,
        intent,
        rootEntitySet: rootEnt.entitySet,
      },
    },
    meta: { criticalityCodes: CRITICALITY_CODES },
  };
}

function buildObjectPages(entities, project) {
  if (Array.isArray(project.objectPages) && project.objectPages.length > 0) return project.objectPages;
  const entByName = new Map(entities.map((e) => [e.name, e]));
  const root = entities[0];

  const routeFor = (ent) => {
    const chain = [];
    let cur = ent;
    while (cur?.parent) {
      const parent = entByName.get(cur.parent.entity);
      const comp = parent?.compositions.find((c) => c.entity === cur.name);
      chain.unshift(comp?.navigation || `_${cur.name}`);
      cur = parent;
    }
    return [root.entitySet, ...chain].join('/');
  };

  return entities
    .filter((e) => !['log', 'note', 'attachment'].includes(e.role))
    .map((e) => {
      const visible = e.fields.filter((f) => !f.hidden && !f.key && !f.admin);
      const adminFields = e.fields.filter((f) => f.admin && !f.hidden).map((f) => f.name);
      const titleField = (visible.find((f) => f.semanticKey) || visible[0] || e.fields[0]).name;
      const descField = visible.find((f) => f.name !== titleField && f.edmType === 'Edm.String')?.name;

      // Up to 4 rich header facets
      const headerFacets = [];
      const statusF = visible.find((f) => f.criticality?.codeList);
      if (statusF) headerFacets.push({ id: `Header${statusF.name}`, label: statusF.label, kind: 'dataPoint', fields: [statusF.name] });
      const amountF = visible.find((f) => /^abap\.(curr|quan)/.test(f.abapType));
      if (amountF) headerFacets.push({ id: `Header${amountF.name}`, label: amountF.label, kind: 'dataPoint', fields: [amountF.name] });
      const summaryGroup = visible.filter((f) => f.name !== statusF?.name && f.name !== amountF?.name).slice(0, 2).map((f) => f.name);
      if (summaryGroup.length && e.role === 'root') headerFacets.push({ id: 'HeaderSummary', label: 'Summary', kind: 'fieldGroup', fields: summaryGroup });

      // Sections
      const sections = [];
      const mid = Math.ceil(visible.length / 2);
      const g1 = visible.slice(0, Math.max(mid, 1)).map((f) => f.name);
      const g2 = visible.slice(Math.max(mid, 1)).map((f) => f.name);
      sections.push({
        id: e.role === 'root' ? 'GeneralInformation' : `${e.name}Details`,
        label: e.role === 'root' ? 'General Information' : `${e.label} Details`,
        groups: [
          { id: `${e.name}BasicData`, label: 'Basic Data', fields: g1 },
          ...(g2.length ? [{ id: `${e.name}MoreData`, label: 'Additional Details', fields: g2 }] : []),
        ],
      });

      for (const c of e.compositions || []) {
        const child = entByName.get(c.entity);
        if (!child) continue;
        const cf = child.fields.filter((f) => !f.hidden && !f.key && f.name !== e.fields.find((x) => x.key)?.name);
        sections.push({
          id: `${child.name}Section`,
          label: child.labelPlural,
          table: {
            navigation: c.navigation,
            creationMode: child.role === 'log' ? 'None' : ['note', 'attachment'].includes(child.role) ? 'Inline' : 'NewPage',
            rowNavigation: !['log', 'note', 'attachment'].includes(child.role),
            columns: cf.slice(0, 8).map((f, i) => ({ field: f.name, importance: i < 4 ? 'High' : 'Medium' })),
          },
        });
      }

      if (adminFields.length) {
        sections.push({
          id: 'AdministrativeData',
          label: 'Administrative Data',
          groups: [{ id: 'AdminInfo', label: 'Audit Info', fields: adminFields }],
        });
      }

      return {
        entity: e.name,
        route: routeFor(e),
        titleField,
        ...(descField ? { descriptionField: descField } : {}),
        headerFacets,
        headerActions: e.role === 'root'
          ? (project.actions || [])
              .map((rawA) => (typeof rawA === 'string' ? { name: rawA, label: rawA } : (rawA || {})))
              .filter((a) => !a.entity || sanitizePascal(a.entity) === e.name)
              .map((a) => sanitizePascal(a.name || a.label, 'Action'))
          : [],
        sections,
      };
    });
}
