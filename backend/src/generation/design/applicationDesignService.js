/**
 * FioriX — Application Design & Semantic Data Model (Sprint 8)
 *
 * Input:  the APPROVED canonical application specification (Sprint 7).
 * Output: (1) project.applicationDesign — architecture, floorplans, routes,
 *             pages, field controls, value helps, role visibility, explicit
 *             deferrals and traceability to the spec;
 *         (2) project.domainModelSpec — the semantic data model in the format
 *             the existing CDS/CAP generators consume, extended with the
 *             spec's business semantics (validations, status models, actions,
 *             authorizations, sample data).
 *
 * Generation is deterministic for the same approved spec version.
 */

import { stableHash } from '../specification/applicationSpecContract.js';

const DESIGN_VERSION = '1.0';
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const plural = (s) => (/(s|x|z|ch|sh)$/.test(s) ? `${s}es` : /[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : `${s}s`);
const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase();

function err(code, message, details) {
  const e = new Error(message);
  e.code = code;
  if (details) e.details = details;
  return e;
}

const SPEC_TO_MODEL_TYPE = { UUID: 'UUID', String: 'String', Integer: 'Integer', Integer64: 'Int64', Decimal: 'Decimal', Date: 'Date', DateTime: 'DateTime', Time: 'Time', Boolean: 'Boolean', LargeString: 'LargeString' };

function controlFor(field) {
  if (field.statusModel) return 'ObjectStatus';
  if (field.readOnly) return 'Text';
  if (field.valueList?.values) return 'Select';
  if (field.type === 'Date') return 'DatePicker';
  if (field.type === 'DateTime') return 'DateTimePicker';
  if (field.type === 'Time') return 'TimePicker';
  if (field.type === 'Boolean') return 'CheckBox';
  if (['Decimal', 'Integer', 'Integer64'].includes(field.type)) return 'Input:Number';
  if (field.type === 'LargeString' || (field.type === 'String' && field.length > 255)) return 'TextArea';
  return 'Input';
}

/** Validates the semantic model before it is handed to generators. */
export function validateSemanticModel(model) {
  const errors = [];
  const names = new Set();
  for (const e of model.entities) {
    if (names.has(e.name)) errors.push(`Duplicate entity ${e.name}.`);
    names.add(e.name);
    const keys = e.attributes.filter((a) => a.isKey);
    if (keys.length === 0) errors.push(`Entity ${e.name} has no key.`);
    const attrNames = new Set();
    for (const a of e.attributes) {
      if (attrNames.has(a.name)) errors.push(`Duplicate attribute ${e.name}.${a.name}.`);
      attrNames.add(a.name);
      if (!Object.values(SPEC_TO_MODEL_TYPE).includes(a.type)) errors.push(`Unmapped type ${a.type} on ${e.name}.${a.name}.`);
    }
  }
  for (const r of model.relationships) {
    if (!names.has(r.from) || !names.has(r.to)) errors.push(`Relationship ${r.name} references unknown entities.`);
    if (!['0..*', '1..*', '0..1', '1..1'].includes(r.cardinality)) errors.push(`Relationship ${r.name} has invalid cardinality ${r.cardinality}.`);
  }
  return errors;
}

export class ApplicationDesignService {
  constructor({ projectStore, applicationSpecService }) {
    this.projectStore = projectStore;
    this.specs = applicationSpecService;
  }

  derive(spec, project) {
    const decisions = [];
    const decide = (id, decision, rationale, provenance = 'DESIGN_DEFAULT') => decisions.push({ id, decision, rationale, provenance });
    const children = (name) => spec.entities.filter((e) => e.parent?.entity === name);
    const roots = spec.entities.filter((e) => !e.parent);
    const statusByEntity = new Map(spec.statusModels.map((s) => [s.entity, s]));
    const serviceName = `${roots[0]?.name || 'App'}Service`;
    const servicePath = `/odata/v4/${kebab(roots[0]?.name || 'app')}`;

    // ---------------- semantic data model (generator input)
    const entities = spec.entities.map((e) => {
      const sm = statusByEntity.get(e.name);
      return {
        name: e.name,
        label: e.label,
        kind: e.kind,
        provenance: e.provenance,
        sourceRequirementIds: [...new Set([...(e.sourceRefs || []), ...e.fields.flatMap((f) => f.sourceRefs || [])].filter((r) => r.kind === 'REQUIREMENT').map((r) => r.id))],
        evidenceRefs: [...new Set(e.fields.flatMap((f) => f.sourceRefs || []).filter((r) => r.kind === 'FINDING').map((r) => `${r.evidenceId}#${r.id}`))].slice(0, 50),
        role: e.parent ? 'CHILD' : 'PRIMARY',
        attributes: e.fields.map((f) => ({
          name: f.name,
          label: f.label || f.name,
          type: SPEC_TO_MODEL_TYPE[f.type],
          length: f.length,
          precision: f.precision,
          scale: f.scale,
          isKey: e.keys.includes(f.name),
          mandatory: Boolean(f.mandatory) && !e.keys.includes(f.name) && !(sm && sm.field === f.name),
          readOnly: Boolean(f.readOnly) || (f.provenance === 'DESIGN_DEFAULT' && e.keys.includes(f.name)),
          defaultValue: sm && sm.field === f.name ? sm.initial : (f.defaultValue ?? null),
          enumValues: f.valueList?.values ? f.valueList.values.map((v) => v.code) : null,
          provenance: f.provenance
        }))
      };
    });
    const relationships = spec.entities.filter((e) => e.parent).map((e) => ({
      from: e.parent.entity,
      to: e.name,
      name: lowerFirst(plural(e.name)),
      cardinality: e.parent.cardinality === 'ONE_TO_ONE' ? '0..1' : '0..*',
      type: e.parent.composition === false ? 'ASSOCIATION' : 'COMPOSITION',
      provenance: e.provenance
    }));
    for (const r of relationships) decide(`REL-${r.from}-${r.to}`, `${r.type} ${r.from} → ${r.to} (${r.cardinality}) as "${r.name}"`, 'Parent/child relationship confirmed in the specification; child lifecycle owned by the parent.', 'SPEC');
    if (entities.some((e) => e.attributes.some((a) => a.provenance === 'DESIGN_DEFAULT'))) {
      decide('KEY-UUID', 'Technical UUID keys (ID) for entities without a confirmed business key.', 'Stable identity independent of business numbering; business identifiers stay ordinary fields.');
    }

    const semanticModel = {
      specVersion: spec.version,
      status: 'DERIVED_FROM_APPROVED_SPEC',
      domain: spec.identity.title,
      sourceRequirementsSpecVersion: spec.sources.requirementsSpecVersion,
      sourceApplicationSpec: { specId: spec.specId, version: spec.version, contentHash: spec.contentHash },
      serviceName,
      servicePath,
      entities,
      relationships,
      applicationSemantics: {
        roles: spec.roles.map((r) => ({ roleId: r.roleId, name: r.name })),
        validations: spec.validations,
        statusModels: spec.statusModels,
        actions: spec.actions,
        authorizations: spec.authorizations,
        externalServices: spec.externalServices,
        sampleData: spec.sampleData,
        errorScenarios: spec.errorScenarios
      }
    };
    const modelErrors = validateSemanticModel(semanticModel);

    // ---------------- floorplans & pages
    const pages = [];
    const floorplans = [];
    const routes = [];
    const fieldControls = [];
    const valueHelps = [];
    const deferred = [];
    for (const e of spec.entities) {
      for (const f of e.fields) {
        fieldControls.push({ entity: e.name, field: f.name, control: controlFor(f), mandatory: Boolean(f.mandatory), readOnly: Boolean(f.readOnly), hidden: f.provenance === 'DESIGN_DEFAULT' && e.keys.includes(f.name) });
        if (f.valueList?.values) valueHelps.push({ entity: e.name, field: f.name, kind: 'FIXED_VALUES', values: f.valueList.values, provenance: f.valueList.provenance });
        if (f.valueList?.checkTable) {
          valueHelps.push({ entity: e.name, field: f.name, kind: 'CHECK_TABLE', checkTable: f.valueList.checkTable, provenance: f.valueList.provenance, status: 'DEFERRED' });
          deferred.push({ item: `Value help ${e.name}.${f.name}`, reason: `Check table ${f.valueList.checkTable} is not part of the application model; a reference entity or remote value help must be confirmed.` });
        }
      }
    }
    for (const root of roots) {
      const kids = children(root.name);
      const acts = spec.actions.filter((a) => a.entity === root.name);
      const visible = root.fields.filter((f) => !(f.provenance === 'DESIGN_DEFAULT' && root.keys.includes(f.name)));
      const listColumns = (spec.screens.find((s) => s.kind === 'LIST' && s.entity === root.name)?.columns || [])
        .map((label) => visible.find((f) => (f.label || '').toLowerCase() === label.toLowerCase() || f.name.toLowerCase() === label.toLowerCase().replace(/\s+/g, ''))?.name)
        .filter(Boolean);
      const columns = listColumns.length ? listColumns : visible.slice(0, 6).map((f) => f.name);
      if (!listColumns.length) decide(`COLS-${root.name}`, `List columns: ${columns.join(', ')}`, 'No list screen columns confirmed; first visible fields used.');
      const plan = 'LIST_REPORT_OBJECT_PAGE';
      floorplans.push({
        entity: root.name,
        floorplan: plan,
        rationale: [
          'Root transactional entity users search, open and maintain.',
          kids.length ? `Owns child entity ${kids.map((k) => k.name).join(', ')} shown as a table section on the object page.` : null,
          acts.length ? `Lifecycle actions (${acts.map((a) => a.name).join(', ')}) operate on a single record → object page header actions.` : null
        ].filter(Boolean)
      });
      const listId = `${root.name}List`;
      const objectId = `${root.name}ObjectPage`;
      pages.push({
        pageId: listId, type: 'LIST_REPORT', entity: root.name, columns,
        filterFields: [
          ...visible.filter((f) => ['Date', 'String'].includes(f.type) && f.name !== statusByEntity.get(root.name)?.field).slice(0, 4).map((f) => f.name),
          ...(statusByEntity.get(root.name) ? [statusByEntity.get(root.name).field] : [])
        ],
        actions: [{ name: 'create', label: 'Create', standard: true }]
      });
      pages.push({
        pageId: objectId, type: 'OBJECT_PAGE', entity: root.name,
        header: { title: visible.find((f) => /number|name|id$/i.test(f.name))?.name || visible[0]?.name, status: statusByEntity.get(root.name)?.field || null },
        sections: [
          { id: 'General', title: 'General Information', fields: visible.map((f) => f.name) },
          ...kids.map((k) => ({ id: k.name, title: k.label || k.name, table: { entity: k.name, navigation: lowerFirst(plural(k.name)), columns: k.fields.filter((f) => !(f.provenance === 'DESIGN_DEFAULT' && k.keys.includes(f.name))).map((f) => f.name) } }))
        ],
        actions: acts.map((a) => ({ name: a.name, label: a.label, enabledInStatuses: a.fromStatuses, roles: a.roles, parameters: a.parameters, specActionId: a.actionId }))
      });
      routes.push({ name: listId, pattern: '', target: listId }, { name: objectId, pattern: `${root.name}({key})`, target: objectId });
      for (const k of kids) routes.push({ name: `${k.name}ObjectPage`, pattern: `${root.name}({key})/${lowerFirst(plural(k.name))}({key2})`, target: `${k.name}ObjectPage` });
      for (const k of kids) {
        pages.push({ pageId: `${k.name}ObjectPage`, type: 'OBJECT_PAGE', entity: k.name, parentPage: objectId, sections: [{ id: 'General', title: k.label || k.name, fields: k.fields.filter((f) => !(f.provenance === 'DESIGN_DEFAULT' && k.keys.includes(f.name))).map((f) => f.name) }], actions: [] });
      }
    }
    if (roots.length > 1) decide('MULTI-ROOT', `${roots.length} root entities each get their own list report.`, 'No confirmed relationship between root entities.');

    // ---------------- traceability: every spec screen and action → design element or deferral
    const pageFor = (entity, kind) => pages.find((p) => p.entity === entity && p.type === (kind === 'LIST' ? 'LIST_REPORT' : 'OBJECT_PAGE'));
    const screenTrace = spec.screens.map((s) => {
      const target = s.entity ? pageFor(s.entity, s.kind) : (s.kind === 'DETAIL' ? pages.find((p) => p.type === 'OBJECT_PAGE' && !p.parentPage) : s.kind === 'LIST' ? pages.find((p) => p.type === 'LIST_REPORT') : null);
      if (!target) deferred.push({ item: `Screen ${s.name}`, reason: 'No entity could be associated with this screen; confirm which business object it shows.' });
      return { screenId: s.screenId, screen: s.name, pageId: target?.pageId || null, mapping: target ? (s.entity ? 'ENTITY_MATCH' : 'KIND_MATCH') : 'DEFERRED' };
    });
    const actionTrace = spec.actions.map((a) => {
      const page = pages.find((p) => p.actions.some((x) => x.specActionId === a.actionId));
      if (!page) deferred.push({ item: `Action ${a.name}`, reason: `Entity ${a.entity} has no object page (child entity actions are not supported yet).` });
      return { actionId: a.actionId, action: a.name, pageId: page?.pageId || null };
    });
    const navigation = spec.navigation.map((n) => {
      const from = screenTrace.find((s) => s.screenId === n.from)?.pageId;
      const to = screenTrace.find((s) => s.screenId === n.to)?.pageId;
      return { ...n, fromPage: from || null, toPage: to || null, realisedBy: from && to ? 'ROUTE' : null };
    });

    const roleVisibility = spec.roles.map((r) => ({
      role: r.roleId,
      actions: spec.actions.filter((a) => a.roles.includes(r.roleId)).map((a) => `${a.entity}.${a.name}`),
      writableEntities: spec.authorizations.filter((g) => g.role === r.roleId && g.grants.some((x) => x !== 'READ')).map((g) => g.entity),
      readableEntities: spec.authorizations.filter((g) => g.role === r.roleId && g.grants.includes('READ')).map((g) => g.entity)
    }));
    decide('UI-SECURITY', 'Role visibility hides actions in the UI; the backend enforces every grant and action role.', 'UI-only security is never relied on.');
    decide('PERSISTENCE', 'SQLite file database for development/preview; HANA-compatible CDS for production deployment.', 'Local persistence for mock/demo mode; production database is a deployment decision.');
    decide('UI-TECHNOLOGY', 'Freestyle SAPUI5 (OpenUI5 LTS: sap.m, sap.f, sap.uxap) realising the list report / object page floorplans against the OData V4 service.',
      'The generated CAP service is transactional without draft. SAP Fiori elements V4 editing on CAP expects draft-enabled entities, and sap.fe ships only with the licensed SAPUI5 distribution; freestyle OpenUI5 runs the same floorplans on non-draft services and can be built and run offline from npm.');

    const design = {
      designVersion: DESIGN_VERSION,
      sourceSpec: { specId: spec.specId, version: spec.version, contentHash: spec.contentHash },
      architecture: {
        stack: 'SAP CAP (Node.js) + CDS + OData V4 + SAPUI5 (freestyle, OpenUI5 LTS)',
        services: [{ name: serviceName, path: servicePath, entities: spec.entities.map((e) => e.name), actions: spec.actions.map((a) => `${a.entity}.${a.name}`) }],
        persistence: { development: 'sqlite (file)', production: 'hana (deployment configuration)' },
        authentication: { development: 'mocked users per role', production: 'XSUAA / IAS (deployment configuration)' },
        roles: spec.roles.map((r) => r.roleId),
        externalServices: spec.externalServices.map((s) => ({ name: s.name, kind: s.kind, destination: s.destination || null }))
      },
      floorplans,
      routes,
      pages,
      navigation,
      fieldControls,
      valueHelps,
      roleVisibility,
      responsiveness: { pattern: 'Responsive sap.m tables (pop-in on small screens); dynamic page and object page headers snap; object page sections stack on small screens' },
      accessibility: { labels: 'Every control uses the field label from the specification', keyboard: 'Standard SAPUI5 control keyboard support; required fields marked on labels; validation messages bound to fields' },
      deferred,
      traceability: { screens: screenTrace, actions: actionTrace },
      decisions,
      semanticModelErrors: modelErrors
    };
    return { design, semanticModel };
  }

  async generate(projectId, user) {
    const spec = await this.specs.getApprovedSpec(projectId, user);
    const project = await this.projectStore.getProject(projectId, user);
    const { design, semanticModel } = this.derive(spec, project);
    if (design.semanticModelErrors.length) {
      throw err('DESIGN_NOT_READY', 'The semantic model derived from the approved specification is invalid.', { errors: design.semanticModelErrors });
    }
    const current = project.applicationDesign && Array.isArray(project.applicationDesign.versions) ? project.applicationDesign : { versions: [] };
    const contentHash = stableHash({ design, semanticModel });
    const last = current.versions[current.versions.length - 1];
    if (last && last.contentHash === contentHash) {
      return { success: true, unchanged: true, design: last.design, semanticModel: project.domainModelSpec, version: last.version, contentHash };
    }
    const version = (last?.version || 0) + 1;
    const model = { ...semanticModel, specVersion: version };
    const now = new Date().toISOString();
    const record = { version, contentHash, sourceSpec: design.sourceSpec, generatedAt: now, generatedBy: user?.id || 'anonymous', design };
    await this.projectStore.updateProject(projectId, {
      applicationDesign: { current: record, versions: [...current.versions, { version, contentHash, sourceSpec: design.sourceSpec, generatedAt: now, design }] },
      domainModelSpec: model
    }, user);
    return { success: true, unchanged: false, design, semanticModel: model, version, contentHash };
  }

  async getDesign(projectId, user) {
    const project = await this.projectStore.getProject(projectId, user);
    if (!project) throw err('NOT_FOUND', `Project "${projectId}" was not found.`);
    const state = project.applicationDesign || { versions: [] };
    let staleAgainstSpec = null;
    try {
      const spec = await this.specs.getApprovedSpec(projectId, user);
      if (state.current && state.current.sourceSpec.contentHash !== spec.contentHash) {
        staleAgainstSpec = `Design was derived from spec v${state.current.sourceSpec.version}; latest approved is v${spec.version}.`;
      }
    } catch {
      staleAgainstSpec = null;
    }
    return { success: true, projectId, current: state.current || null, versions: (state.versions || []).map((v) => ({ version: v.version, contentHash: v.contentHash, sourceSpec: v.sourceSpec, generatedAt: v.generatedAt })), semanticModel: project.domainModelSpec || null, staleAgainstSpec };
  }
}

export function createApplicationDesignService({ projectStore, applicationSpecService }) {
  return new ApplicationDesignService({ projectStore, applicationSpecService });
}
