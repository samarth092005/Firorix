/**
 * Builds a structured AppBlueprint JSON (v1.0.0) from any Fiorify/Firorix project's
 * real entities, compositions, requirements, actions, and validations.
 * Default currency is 'INR' (configurable via project.defaultCurrency).
 * Zero edits to existing generators — purely additive foundation.
 */

const DEFAULT_CURRENCY = 'INR';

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
  if (raw.includes('date') || raw === 'dats' || raw === 'bldat' || raw === 'budat') {
    return { edmType: 'Edm.Date', abapType: 'abap.dats' };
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

/**
 * Generates a collision-free short DB stem (<= 8 chars, alphanumeric uppercase).
 */
function deriveObjShort(tcode) {
  const clean = String(tcode || 'APP')
    .toUpperCase()
    .replace(/^[ZY]_?/, '')
    .replace(/[^A-Z0-9]/g, '');
  if (clean.length <= 8) return clean || 'CUSTOM';
  // Keep prefix + suffix chars to prevent collisions like ZMM_STOCK_ADJ vs ZMM_STOCK_TRF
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

export function buildBlueprintFromProject(project = {}) {
  const tcode = String(project.tcode || project.appId || 'ZCUSTOM_APP').toUpperCase();
  const ns = tcode.startsWith('Y') ? 'Y' : 'Z';
  const moduleCode = /^[ZY]([A-Z]{2})/.exec(tcode)?.[1] || String(project.module || 'CA').toUpperCase().slice(0, 2);
  const objCamel = sanitizePascal(project.objCamel || deriveObjCamel(tcode), 'App').slice(0, 11);
  const objShort = String(project.objShort || deriveObjShort(tcode)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const defaultCurrency = String(project.defaultCurrency || project.currency || DEFAULT_CURRENCY).toUpperCase();
  const appId = String(project.bspApplication || tcode.replace(/[^A-Z0-9_]/g, '').slice(0, 15)).toUpperCase();

  const serviceDefinition = `${ns}UI_${objCamel}`.toUpperCase().slice(0, 30);
  const serviceBinding = `${serviceDefinition}_O4`.slice(0, 26);
  const sapAppId = `${ns}${moduleCode}.${objCamel}`.toLowerCase();
  const semanticObject = `${ns}${objCamel}`;
  const intent = `${semanticObject}-manage`;
  const behaviorClass = `${ns}BP_I_${objCamel}Header`.toUpperCase().slice(0, 30);
  const messageClass = `${ns}${moduleCode}_${objCamel}`.toUpperCase().slice(0, 20);
  const numberRangeObject = `${ns}${moduleCode}${objShort}`.toUpperCase().slice(0, 10);
  const authorizationObject = `${ns}${moduleCode}_${objShort}`.toUpperCase().slice(0, 10);

  const rawEntities = Array.isArray(project.entities) && project.entities.length > 0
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

  const resolvedEntities = {};
  const entities = rawEntities.map((raw, idx) => {
    const isRoot = raw.role === 'root' || idx === 0;
    const name = sanitizePascal(raw.name || (isRoot ? 'Header' : `Item${idx}`));
    const entitySet = sanitizePascal(raw.entitySet || (isRoot ? objCamel : `${objCamel}${name}`));
    const suffix = String(raw.tableSuffix || (isRoot ? 'H' : String.fromCharCode(65 + Math.min(idx, 25)))).toUpperCase().slice(0, 2);
    const keyName = isRoot ? `${objCamel}UUID` : `${name}UUID`;

    resolvedEntities[name] = {
      table: `${ns}${moduleCode}${objShort}_${suffix}`.toUpperCase().slice(0, 16),
      draftTable: `${ns}${moduleCode}${objShort}_${suffix}_D`.toUpperCase().slice(0, 16),
      interfaceCds: `${ns}I_${objCamel}${name}`.slice(0, 30),
      projectionCds: `${ns}C_${objCamel}${name}`.slice(0, 30),
      interfaceDcl: `${ns}I_${objCamel}${name}`.slice(0, 30),
      projectionDcl: `${ns}C_${objCamel}${name}`.slice(0, 30),
    };

    const fields = [
      {
        name: keyName,
        dbField: toSnake(keyName),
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
        dbField: f.calculated ? null : toSnake(fn),
        label: f.label || fn.replace(/([a-z])([A-Z])/g, '$1 $2'),
        ...t,
        ...(f.mandatory ? { mandatory: true } : {}),
        ...(f.control ? { control: f.control } : {}),
        ...(f.hidden ? { hidden: true } : {}),
        ...(f.semanticKey ? { semanticKey: true } : {}),
        ...(f.currencyField ? { currencyField: sanitizePascal(f.currencyField) } : {}),
        ...(f.unitField ? { unitField: sanitizePascal(f.unitField) } : {}),
      };
      if (/^abap\.curr/.test(out.abapType) && !out.currencyField) {
        out.currencyField = 'Currency';
        if (!seen.has('Currency')) {
          seen.add('Currency');
          fields.push({
            name: 'Currency',
            dbField: 'currency',
            label: 'Currency',
            edmType: 'Edm.String',
            maxLength: 3,
            abapType: 'waers',
            control: 'readonly',
          });
        }
      }
      fields.push(out);
    }

    if (isRoot && !seen.has('Currency') && project.includeCurrency !== false) {
      fields.push({
        name: 'Currency',
        dbField: 'currency',
        label: 'Currency',
        edmType: 'Edm.String',
        maxLength: 3,
        abapType: 'waers',
        control: 'readonly',
      });
    }

    if (isRoot && !seen.has('Status')) {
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

    // Standard admin fields once (never duplicated — prevents G3!)
    if (isRoot) {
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
      operations: raw.operations || { create: true, update: true, delete: true },
      fields,
      compositions: [],
    };
  });

  // Wire parent -> child compositions cleanly
  const rootEnt = entities[0];
  const rootKey = rootEnt.fields.find((f) => f.key).name;
  for (let i = 1; i < entities.length; i++) {
    const child = entities[i];
    if (!child.fields.some((f) => f.name === rootKey)) {
      child.fields.splice(1, 0, {
        name: rootKey,
        dbField: toSnake(rootKey),
        label: `${rootEnt.name} UUID`,
        edmType: 'Edm.Guid',
        abapType: 'sysuuid_x16',
        control: 'readonly',
        hidden: true,
      });
    }
    const nav = `_${child.name}`;
    child.parent = {
      entity: rootEnt.name,
      foreignKey: rootKey,
      navigation: `_${rootEnt.name}`,
      rootForeignKey: rootKey,
    };
    rootEnt.compositions.push({
      entity: child.name,
      navigation: nav,
      cardinality: '0..*',
    });
  }

  const serviceUrl = `/sap/opu/odata4/sap/${serviceBinding.toLowerCase()}/srvd/sap/${serviceDefinition.toLowerCase()}/0001/`;
  const metadataNamespace = `com.sap.gateway.srvd.${serviceDefinition.toLowerCase()}.v0001`;

  return {
    blueprintVersion: '1.0.0',
    app: {
      id: appId,
      title: project.title || `Manage ${rootEnt.labelPlural}`,
      description: project.description || `Generated Fiori Elements V4 app for ${tcode}`,
      module: moduleCode,
      tcode,
      tcodeKind: tcode.startsWith('Z') || tcode.startsWith('Y') ? 'custom' : 'standard',
      decision: 'BUILD',
      decisionReason: project.decisionReason || `Approved custom build for ${tcode}.`,
      defaultCurrency,
      evidence: project.evidence || [
        { kind: 'user_statement', ref: 'Requirements Studio', supports: 'Functional requirements provided in Fiorify' },
      ],
    },
    target: {
      backendSystem: project.backendSystem || 'S21',
      ui5Version: project.ui5Version || '1.120.0',
      odataVersion: '4.0',
      floorplan: 'ListReportObjectPage',
      theme: 'sap_horizon',
      languages: ['en'],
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
        action: {},
        valueHelp: {},
        codeList: { DocStatus: { domain: `${ns}${moduleCode}_DOCSTATUS`.toUpperCase() } },
      },
    },
    entities,
    codeLists: [
      {
        id: 'DocStatus',
        values: [
          { code: '01', text: 'Draft', criticality: 'neutral' },
          { code: '02', text: 'Submitted', criticality: 'critical' },
          { code: '03', text: 'Approved', criticality: 'positive' },
          { code: '04', text: 'Rejected', criticality: 'negative' },
        ],
      },
    ],
    exportContract: {
      service: {
        bindingType: 'ODataV4_UI',
        version: '0001',
        url: serviceUrl,
        metadataNamespace,
        exposures: entities.map((e) => ({
          cds: resolvedEntities[e.name].projectionCds,
          entitySet: e.entitySet,
          entityType: `${e.entitySet}Type`,
        })),
      },
      manifest: {
        sapAppId,
        mainServiceUri: serviceUrl,
        intent,
        rootEntitySet: rootEnt.entitySet,
      },
    },
  };
}
