#!/usr/bin/env node
// Usage: node blueprint-check.mjs <schema.json> <blueprint.json> [--metadata out.xml] [--fill-names]
// Validates the blueprint, checks every cross reference and name, and derives $metadata from it.
// --fill-names writes naming.resolved from naming.rules (use once when authoring a blueprint).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const Ajv = createRequire(join(process.cwd(), "x.js"))("ajv/dist/2020.js").default;

const args = process.argv.slice(2);
const [schemaPath, bpPath] = args;
const bp = JSON.parse(readFileSync(bpPath, "utf8"));
const errors = [];
const err = (m) => errors.push(m);

// ---------- naming resolver ----------
function resolveNames() {
  const { tokens, rules } = bp.naming;
  const out = { app: {}, entity: {}, action: {}, valueHelp: {}, codeList: {} };
  const scopes = {
    app: [{ key: null, t: {} }],
    entity: bp.entities.map((e) => ({ key: e.name, t: { entity: e.name, tableSuffix: e.tableSuffix } })),
    action: bp.actions.filter((a) => a.parameters?.length).map((a) => ({ key: a.name, t: { action: a.name } })),
    valueHelp: bp.valueHelps.map((v) => ({ key: v.id, t: { valueHelp: v.id } })),
    codeList: bp.codeLists.map((c) => ({ key: c.id, t: { codeList: c.id } })),
  };
  for (const [id, r] of Object.entries(rules)) {
    for (const { key, t } of scopes[r.scope]) {
      const all = { appId: bp.app.id, ...tokens, ...t };
      let n = r.template.replace(/\{(\w+)\}/g, (_, k) => all[k] ?? (err(`naming.${id}: unknown token {${k}}`), ""));
      if (r.case === "upper") n = n.toUpperCase();
      if (r.case === "lower") n = n.toLowerCase();
      if (n.length > r.maxLength) err(`naming.${id}: ${n} has ${n.length} characters, limit ${r.maxLength}`);
      if (key) (out[r.scope][key] ??= {})[id] = n;
      else out.app[id] = n;
    }
  }
  return out;
}
const names = resolveNames();
if (args.includes("--fill-names")) {
  bp.naming.resolved = names;
  const text = readFileSync(bpPath, "utf8");
  const filled = JSON.stringify(names, null, 2).replace(/\n/g, "\n    ");
  writeFileSync(bpPath, text.replace(/"resolved": \{ "app": \{\}.*\}/, `"resolved": ${filled}`));
}

// ---------- 1. schema ----------
const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(readFileSync(schemaPath, "utf8")));
if (!validate(bp)) validate.errors.forEach((e) => err(`schema ${e.instancePath || "/"} ${e.message}`));

// ---------- 2. names ----------
const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v]] : flat(v, `${p}${k}.`)));
const want = Object.fromEntries(flat(names));
const have = Object.fromEntries(flat(bp.naming.resolved));
for (const k of new Set([...Object.keys(want), ...Object.keys(have)]))
  if (want[k] !== have[k]) err(`naming.resolved.${k}: is ${have[k]}, rule gives ${want[k]}`);

// ---------- 3. cross references ----------
const ent = new Map(bp.entities.map((e) => [e.name, e]));
const field = (e, f) => ent.get(e)?.fields.find((x) => x.name === f);
const needField = (e, f, at) => { if (!field(e, f)) err(`${at}: ${e}.${f} does not exist`); };
const unique = (list, at) => { const s = new Set(); list.forEach((x) => (s.has(x) ? err(`${at}: duplicate ${x}`) : s.add(x))); };
const lists = new Map(bp.codeLists.map((c) => [c.id, c]));
const act = new Map(bp.actions.map((a) => [a.name, a]));
const status = new Set(lists.get(bp.lifecycle.codeList)?.values.map((v) => v.code));
const needStatus = (arr, at) => arr.forEach((s) => { if (!status.has(s)) err(`${at}: unknown status ${s}`); });

// Every {word} in an expression that looks like a field must exist.
const needExpr = (e, x, at) => (x.match(/\b[A-Z][A-Za-z0-9]*\b/g) ?? []).forEach((f) => needField(e, f, at));

unique(bp.entities.map((e) => e.name), "entities");
unique([...bp.entities, ...bp.valueHelps].map((e) => e.entitySet), "entity sets");
if (bp.entities.filter((e) => e.role === "root").length !== 1) err("entities: exactly one root required");

for (const e of bp.entities) {
  const at = `entity ${e.name}`;
  unique(e.fields.map((f) => f.name), at);
  unique(e.fields.filter((f) => f.dbField).map((f) => f.dbField), `${at} dbField`);
  if (e.fields.filter((f) => f.key).length !== 1) err(`${at}: exactly one key field required`);
  if ((e.role === "root") === Boolean(e.parent)) err(`${at}: every entity except the root needs a parent`);
  if (e.parent) {
    needField(e.name, e.parent.foreignKey, at);
    needField(e.name, e.parent.rootForeignKey, at);
    if (!ent.get(e.parent.entity)?.compositions.some((c) => c.entity === e.name)) err(`${at}: parent has no composition to it`);
  }
  for (const c of e.compositions) if (ent.get(c.entity)?.parent?.entity !== e.name) err(`${at}: composition ${c.entity} has another parent`);
  for (const f of e.fields) {
    const p = `${at}.${f.name}`;
    for (const r of [f.currencyField, f.unitField, f.textField, f.criticality?.field, f.media?.mimeTypeField, f.media?.fileNameField]) if (r) needField(e.name, r, p);
    if (/^abap\.curr/.test(f.abapType) && !f.currencyField) err(`${p}: amount without currencyField`);
    if (/^abap\.quan/.test(f.abapType) && !f.unitField) err(`${p}: quantity without unitField`);
    if (f.criticality?.codeList && !lists.has(f.criticality.codeList)) err(`${p}: unknown code list`);
    f.criticality?.ranges?.forEach((r, i, a) => { if (r.when) needExpr(e.name, r.when, p); if (Boolean(r.when) === (i === a.length - 1)) err(`${p}: only the last range may omit 'when'`); });
    if (f.readonlyWhen) needExpr(e.name, f.readonlyWhen, p);
    const dynLen = { werks_d: 4, lgort_d: 4, matnr: 40, charg_d: 10 }[f.abapType] ?? Number(f.abapType.match(/^abap\.(?:char|numc|sstring)\((\d+)\)/)?.[1] ?? NaN);
    if (f.edmType === "Edm.String" && dynLen && dynLen !== f.maxLength) err(`${p}: maxLength ${f.maxLength} but type has ${dynLen}`);
    const dec = f.abapType.match(/^abap\.(?:curr|quan|dec)\((\d+),(\d+)\)/);
    if (dec && (Number(dec[1]) !== f.precision || Number(dec[2]) !== f.scale)) err(`${p}: precision or scale differs from type`);
  }
}

for (const v of bp.valueHelps) {
  const at = `valueHelp ${v.id}`;
  const vf = (n) => v.fields.find((f) => f.name === n);
  for (const n of [v.keyField, v.textField]) if (n && !vf(n)) err(`${at}: no field ${n}`);
  if (v.source.kind === "code_list" && !lists.has(v.source.name)) err(`${at}: unknown code list ${v.source.name}`);
  for (const u of v.usedBy) {
    needField(u.entity, u.field, at);
    if (field(u.entity, u.field)?.maxLength !== vf(v.keyField)?.maxLength) err(`${at}: length differs from ${u.entity}.${u.field}`);
    for (const m of [...(u.in ?? []), ...(u.out ?? [])]) { needField(u.entity, m.local, at); if (!vf(m.help)) err(`${at}: no field ${m.help}`); }
  }
}

const lc = bp.lifecycle;
needField(lc.entity, lc.statusField, "lifecycle");
needStatus([lc.initial, ...lc.editableIn, ...lc.deletableIn, ...lc.final], "lifecycle");
for (const t of lc.transitions) {
  needStatus([...t.from, t.to, ...(t.onFailure ? [t.onFailure] : [])], `transition ${t.action}`);
  if (!act.has(t.action)) err(`transition ${t.action}: no such action`);
  else if (act.get(t.action).enabledIn.join() !== t.from.join()) err(`transition ${t.action}: 'from' differs from action.enabledIn`);
  if (t.from.some((s) => lc.final.includes(s))) err(`transition ${t.action}: leaves a final status`);
}
const reach = new Set([lc.initial]);
for (let n = -1; n !== reach.size; ) { n = reach.size; lc.transitions.forEach((t) => t.from.some((s) => reach.has(s)) && reach.add(t.to)); }
for (const s of status) if (!reach.has(s)) err(`lifecycle: status ${s} cannot be reached`);

const integ = new Set(bp.integrations.map((i) => i.id));
for (const a of bp.actions) {
  const at = `action ${a.name}`;
  if (bp.authorization.activities[a.name] !== a.authActivity) err(`${at}: authActivity differs from authorization.activities`);
  if (a.integrationRef && !integ.has(a.integrationRef)) err(`${at}: unknown integration`);
  for (const p of a.parameters ?? []) if (p.defaultFrom && p.defaultFrom !== "$today") needField(a.entity, p.defaultFrom, at);
  for (const s of a.sideEffects ?? []) if (s.startsWith("_") ? !ent.get(a.entity).compositions.some((c) => c.navigation === s) : !field(a.entity, s)) err(`${at}: side effect ${s} does not exist`);
}
unique(bp.validations.map((v) => v.id), "validations");
const msg = {};
for (const v of bp.validations) {
  const at = `validation ${v.id}`;
  if (v.targetField) needField(v.entity, v.targetField, at);
  (v.trigger.fields ?? []).forEach((f) => needField(v.entity, f, at));
  (v.trigger.actions ?? []).forEach((a) => { if (!act.has(a)) err(`${at}: unknown action ${a}`); });
  if (!v.trigger.onSave && !v.trigger.actions.length) err(`${at}: never triggered`);
  if ((msg[v.messageNo] ??= v.message) !== v.message) err(`${at}: message ${v.messageNo} has two texts`);
}
for (const d of bp.determinations) {
  d.triggerFields.forEach((f) => needField(d.entity, f, `determination ${d.id}`));
  d.sets.forEach((s) => needField(...s.split("."), `determination ${d.id}`));
}

// ---------- 4. UX ----------
const root = bp.entities.find((e) => e.role === "root");
const lr = bp.ux.listReport;
for (const f of [...lr.selectionFields, ...lr.columns.map((c) => c.field), lr.defaultSort.field, ...lr.views.flatMap((v) => v.filters.map((x) => x.field))]) needField(lr.entity, f, "listReport");
for (const v of lr.views) for (const x of v.filters) if (x.field === lc.statusField) needStatus(x.values, `view ${v.key}`);
[...lr.actions, ...bp.ux.objectPages.flatMap((p) => p.headerActions)].forEach((a) => { if (!act.has(a)) err(`ux: unknown action ${a}`); });
for (const a of lr.actions) if (!act.get(a)?.multiSelect) err(`listReport: action ${a} is not multiSelect`);
needField(root.name, bp.ux.draft.totalEtagField, "draft");
for (const p of bp.ux.objectPages) {
  const at = `objectPage ${p.entity}`;
  const e = ent.get(p.entity);
  let cur = root;
  const [first, ...navs] = p.route.split("/");
  if (first !== root.entitySet) err(`${at}: route must start with ${root.entitySet}`);
  for (const n of navs) cur = ent.get(cur?.compositions.find((c) => c.navigation === n)?.entity);
  if (cur !== e) err(`${at}: route does not lead to ${p.entity}`);
  [p.titleField, p.descriptionField].filter(Boolean).forEach((f) => needField(p.entity, f, at));
  p.headerFacets.flatMap((h) => h.fields).forEach((f) => needField(p.entity, f, at));
  unique([...p.headerFacets, ...p.sections, ...p.sections.flatMap((s) => s.groups ?? [])].map((x) => x.id), `${at} ids`);
  for (const s of p.sections) {
    s.groups?.flatMap((g) => g.fields).forEach((f) => needField(p.entity, f, `${at}/${s.id}`));
    if (s.table) {
      const child = ent.get(e.compositions.find((c) => c.navigation === s.table.navigation)?.entity);
      if (!child) { err(`${at}/${s.id}: unknown navigation`); continue; }
      [...s.table.columns.map((c) => c.field), ...(s.table.sort ? [s.table.sort.field] : [])].forEach((f) => needField(child.name, f, `${at}/${s.id}`));
      if ((s.table.creationMode !== "None") !== child.operations.create) err(`${at}/${s.id}: creationMode contradicts operations.create`);
      if (s.table.rowNavigation !== bp.ux.objectPages.some((x) => x.entity === child.name)) err(`${at}/${s.id}: rowNavigation and object page do not match`);
    }
  }
}
// Mandatory input the user can never reach is a dead end.
for (const p of bp.ux.objectPages) {
  const shown = new Set(p.sections.flatMap((s) => (s.groups ?? []).flatMap((g) => g.fields)));
  for (const f of ent.get(p.entity).fields) if (f.mandatory && !shown.has(f.name)) err(`objectPage ${p.entity}: mandatory ${f.name} is not on the page`);
}

// ---------- 5. export contract and verification ----------
const x = bp.exportContract, A = names.app;
const url = x.service.urlTemplate.replace("{serviceBinding:lower}", A.serviceBinding.toLowerCase()).replace("{serviceDefinition:lower}", A.serviceDefinition.toLowerCase()).replace("{version}", x.service.version);
const ns = `com.sap.gateway.srvd.${A.serviceDefinition.toLowerCase()}.v${x.service.version}`;
const same = (is, must, at) => { if (is !== must) err(`${at}: is ${is}, must be ${must}`); };
same(x.service.url, url, "service.url");
same(x.manifest.mainServiceUri, url, "manifest.mainServiceUri");
same(x.service.metadataNamespace, ns, "metadataNamespace");
same(x.manifest.sapAppId, A.sapAppId, "manifest.sapAppId");
same(x.manifest.intent.split("-")[0], A.semanticObject, "manifest.intent");
same(x.manifest.rootEntitySet, root.entitySet, "manifest.rootEntitySet");
same(bp.authorization.object, A.authorizationObject, "authorization.object");
const exp = [...bp.entities.map((e) => [names.entity[e.name].projectionCds, e.entitySet]), ...bp.valueHelps.map((v) => [names.valueHelp[v.id].valueHelpCds, v.entitySet])].map(([c, s]) => `${c}|${s}|${s}Type`);
same(x.service.exposures.map((e) => `${e.cds}|${e.entitySet}|${e.entityType}`).join("\n"), exp.join("\n"), "service.exposures");
const both = x.annotations.backendEmits.filter((t) => x.annotations.appEmits.includes(t));
if (both.length) err(`annotations: two owners for ${both}`);

const vIds = new Set(bp.verification.map((v) => v.id));
unique(bp.verification.map((v) => v.id), "verification");
(function walk(o, p) {
  if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if (k === "verifyRef" && !vIds.has(v)) err(`${p}: unknown ${v}`); walk(v, `${p}/${k}`); }
})(bp, "");

if (errors.length) { console.error(`FAILED: ${errors.length} problem(s)\n- ${errors.join("\n- ")}`); process.exit(1); }

// ---------- 6. derive $metadata ----------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const X = [];
const propXml = (f, nullable = true) => `<Property Name="${f.name}" Type="${f.edmType}"${f.maxLength ? ` MaxLength="${f.maxLength}"` : ""}${f.precision ? ` Precision="${f.precision}" Scale="${f.scale}"` : f.edmType === "Edm.DateTimeOffset" ? ' Precision="7"' : ""}${nullable ? "" : ' Nullable="false"'}/>`;
const T = (s) => `${ns}.${s}Type`;
const opCtl = `${ns}.${root.entitySet}OperationControl`;
const uiActs = bp.actions;

for (const e of bp.entities) {
  const key = e.fields.find((f) => f.key);
  X.push(`<EntityType Name="${e.entitySet}Type">`, `<Key><PropertyRef Name="${key.name}"/><PropertyRef Name="IsActiveEntity"/></Key>`);
  e.fields.forEach((f) => X.push(propXml(f, !f.key)));
  X.push(`<Property Name="IsActiveEntity" Type="Edm.Boolean" Nullable="false"/>`, `<Property Name="HasDraftEntity" Type="Edm.Boolean" Nullable="false"/>`, `<Property Name="HasActiveEntity" Type="Edm.Boolean" Nullable="false"/>`);
  if (e === root) X.push(`<Property Name="__EntityControl" Type="${ns}.EntityControl"/>`, `<Property Name="__OperationControl" Type="${opCtl}"/>`);
  if (e.fields.some((f) => f.readonlyWhen)) X.push(`<Property Name="__FieldControl" Type="${ns}.${e.entitySet}FieldControl"/>`);
  if (e.parent) X.push(`<NavigationProperty Name="${e.parent.navigation}" Type="${T(ent.get(e.parent.entity).entitySet)}" Partner="${ent.get(e.parent.entity).compositions.find((c) => c.entity === e.name).navigation}"><ReferentialConstraint Property="${e.parent.foreignKey}" ReferencedProperty="${ent.get(e.parent.entity).fields.find((f) => f.key).name}"/></NavigationProperty>`);
  for (const c of e.compositions) X.push(`<NavigationProperty Name="${c.navigation}" Type="Collection(${T(ent.get(c.entity).entitySet)})" Partner="${ent.get(c.entity).parent.navigation}"><OnDelete Action="Cascade"/></NavigationProperty>`);
  X.push(`<NavigationProperty Name="SiblingEntity" Type="${T(e.entitySet)}"/>`, `<NavigationProperty Name="DraftAdministrativeData" Type="${ns}.DraftAdministrativeDataType" ContainsTarget="true"/>`, `</EntityType>`);
  if (e.fields.some((f) => f.readonlyWhen)) X.push(`<ComplexType Name="${e.entitySet}FieldControl">${e.fields.filter((f) => f.readonlyWhen).map((f) => `<Property Name="${f.name}" Type="Edm.Byte"/>`).join("")}</ComplexType>`);
}
for (const v of bp.valueHelps) X.push(`<EntityType Name="${v.entitySet}Type"><Key>${v.fields.filter((f) => f.key).map((f) => `<PropertyRef Name="${f.name}"/>`).join("")}</Key>${v.fields.map((f) => propXml(f, !f.key)).join("")}</EntityType>`);
X.push(`<EntityType Name="DraftAdministrativeDataType"><Key><PropertyRef Name="DraftUUID"/></Key><Property Name="DraftUUID" Type="Edm.Guid" Nullable="false"/><Property Name="CreationDateTime" Type="Edm.DateTimeOffset" Precision="7"/><Property Name="CreatedByUser" Type="Edm.String" MaxLength="12"/><Property Name="LastChangeDateTime" Type="Edm.DateTimeOffset" Precision="7"/><Property Name="LastChangedByUser" Type="Edm.String" MaxLength="12"/><Property Name="InProcessByUser" Type="Edm.String" MaxLength="12"/><Property Name="DraftIsCreatedByMe" Type="Edm.Boolean"/><Property Name="DraftIsLastChangedByMe" Type="Edm.Boolean"/><Property Name="DraftIsProcessedByMe" Type="Edm.Boolean"/></EntityType>`);
X.push(`<ComplexType Name="EntityControl"><Property Name="Updatable" Type="Edm.Boolean"/><Property Name="Deletable" Type="Edm.Boolean"/></ComplexType>`);
X.push(`<ComplexType Name="${root.entitySet}OperationControl">${uiActs.map((a) => `<Property Name="${a.name}" Type="Edm.Boolean"/>`).join("")}</ComplexType>`);

const bound = (n, set, params = "", ret = true) => `<Action Name="${n}" IsBound="true" EntitySetPath="_it"><Parameter Name="_it" Type="${T(set)}" Nullable="false"/>${params}${ret ? `<ReturnType Type="${T(set)}" Nullable="false"/>` : ""}</Action>`;
for (const a of uiActs) X.push(bound(a.name, ent.get(a.entity).entitySet, (a.parameters ?? []).map((p) => `<Parameter Name="${p.name}" Type="${p.edmType}"${p.maxLength ? ` MaxLength="${p.maxLength}"` : ""} Nullable="${!p.mandatory}"/>`).join("")));
X.push(bound("Edit", root.entitySet, `<Parameter Name="PreserveChanges" Type="Edm.Boolean"/>`), bound("Activate", root.entitySet), bound("Prepare", root.entitySet, `<Parameter Name="SideEffectsQualifier" Type="Edm.String"/>`), bound("Resume", root.entitySet), bound("Discard", root.entitySet, "", false).replace(' EntitySetPath="_it"', ""));

X.push(`<EntityContainer Name="Container">`);
for (const e of bp.entities) {
  X.push(`<EntitySet Name="${e.entitySet}" EntityType="${T(e.entitySet)}">`, `<NavigationPropertyBinding Path="SiblingEntity" Target="${e.entitySet}"/>`);
  if (e.parent) X.push(`<NavigationPropertyBinding Path="${e.parent.navigation}" Target="${ent.get(e.parent.entity).entitySet}"/>`);
  e.compositions.forEach((c) => X.push(`<NavigationPropertyBinding Path="${c.navigation}" Target="${ent.get(c.entity).entitySet}"/>`));
  X.push(`</EntitySet>`);
}
bp.valueHelps.forEach((v) => X.push(`<EntitySet Name="${v.entitySet}" EntityType="${T(v.entitySet)}"/>`));
X.push(`</EntityContainer>`);

// Backend-owned annotations only.
const ann = (target, items) => items.length && X.push(`<Annotations Target="${target}">${items.join("")}</Annotations>`);
const bool = (t) => `<Annotation Term="${t}" Bool="true"/>`;
for (const e of bp.entities) {
  for (const f of e.fields) {
    const a = [`<Annotation Term="Common.Label" String="${esc(f.label)}"/>`];
    if (f.control === "readonly") a.push(bool("Core.Computed"));
    if (f.control === "createonly") a.push(bool("Core.Immutable"));
    if (f.readonlyWhen) a.push(`<Annotation Term="Common.FieldControl" Path="__FieldControl/${f.name}"/>`);
    else if (f.mandatory) a.push(`<Annotation Term="Common.FieldControl" EnumMember="Common.FieldControlType/Mandatory"/>`);
    if (f.currencyField) a.push(`<Annotation Term="Measures.ISOCurrency" Path="${f.currencyField}"/>`);
    if (f.unitField) a.push(`<Annotation Term="Measures.Unit" Path="${f.unitField}"/>`);
    if (f.media) a.push(`<Annotation Term="Core.MediaType" Path="${f.media.mimeTypeField}"/>`, `<Annotation Term="Core.AcceptableMediaTypes"><Collection>${f.media.acceptable.map((m) => `<String>${m}</String>`).join("")}</Collection></Annotation>`, `<Annotation Term="Core.ContentDisposition"><Record Type="Core.ContentDispositionType"><PropertyValue Property="Filename" Path="${f.media.fileNameField}"/></Record></Annotation>`);
    ann(`${T(e.entitySet)}/${f.name}`, a);
  }
  const o = e.operations;
  const ctl = (p) => (e === root ? `Path="__EntityControl/${p}"` : `Bool="${o[p === "Updatable" ? "update" : "delete"]}"`);
  ann(`${ns}.Container/${e.entitySet}`, [
    e === root
      ? `<Annotation Term="Common.DraftRoot"><Record Type="Common.DraftRootType">${[["ActivationAction", "Activate"], ["EditAction", "Edit"], ["PreparationAction", "Prepare"], ["DiscardAction", "Discard"]].map(([p, n]) => `<PropertyValue Property="${p}" String="${ns}.${n}"/>`).join("")}</Record></Annotation>`
      : `<Annotation Term="Common.DraftNode"><Record Type="Common.DraftNodeType"/></Annotation>`,
    `<Annotation Term="Capabilities.InsertRestrictions"><Record><PropertyValue Property="Insertable" Bool="${e === root && o.create}"/></Record></Annotation>`,
    `<Annotation Term="Capabilities.UpdateRestrictions"><Record><PropertyValue Property="Updatable" ${ctl("Updatable")}/></Record></Annotation>`,
    `<Annotation Term="Capabilities.DeleteRestrictions"><Record><PropertyValue Property="Deletable" ${ctl("Deletable")}/></Record></Annotation>`,
    ...(e.compositions.length ? [`<Annotation Term="Capabilities.NavigationRestrictions"><Record><PropertyValue Property="RestrictedProperties"><Collection>${e.compositions.map((c) => `<Record><PropertyValue Property="NavigationProperty" NavigationPropertyPath="${c.navigation}"/><PropertyValue Property="InsertRestrictions"><Record><PropertyValue Property="Insertable" Bool="${ent.get(c.entity).operations.create}"/></Record></PropertyValue></Record>`).join("")}</Collection></PropertyValue></Record></Annotation>`] : []),
  ]);
}
for (const v of bp.valueHelps) {
  v.fields.forEach((f) => ann(`${T(v.entitySet)}/${f.name}`, [`<Annotation Term="Common.Label" String="${esc(f.label)}"/>`]));
  ann(`${ns}.Container/${v.entitySet}`, ["Insert:Insertable", "Update:Updatable", "Delete:Deletable"].map((s) => { const [t, p] = s.split(":"); return `<Annotation Term="Capabilities.${t}Restrictions"><Record><PropertyValue Property="${p}" Bool="false"/></Record></Annotation>`; }));
}
for (const a of uiActs) {
  const sig = `${ns}.${a.name}(${T(ent.get(a.entity).entitySet)})`;
  ann(sig, [`<Annotation Term="Common.Label" String="${esc(a.label)}"/>`, `<Annotation Term="Core.OperationAvailable" Path="_it/__OperationControl/${a.name}"/>`]);
  (a.parameters ?? []).forEach((p) => ann(`${sig}/${p.name}`, [`<Annotation Term="Common.Label" String="${esc(p.label)}"/>`, ...(p.mandatory ? [`<Annotation Term="Common.FieldControl" EnumMember="Common.FieldControlType/Mandatory"/>`] : [])]));
}

const vocab = (u, n, a) => `<edmx:Reference Uri="${u}"><edmx:Include Namespace="${n}" Alias="${a}"/></edmx:Reference>`;
const sapV = "https://sap.github.io/odata-vocabularies/vocabularies/", oasis = "https://oasis-tcs.github.io/odata-vocabularies/vocabularies/";
const body = ['<?xml version="1.0" encoding="utf-8"?>', '<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">',
  vocab(`${sapV}Common.xml`, "com.sap.vocabularies.Common.v1", "Common"),
  ...["Core", "Capabilities", "Measures"].map((n) => vocab(`${oasis}Org.OData.${n}.V1.xml`, `Org.OData.${n}.V1`, n)),
  "<edmx:DataServices>", `<Schema Namespace="${ns}" Alias="SELF" xmlns="http://docs.oasis-open.org/odata/ns/edm">`, ...X, "</Schema>", "</edmx:DataServices>", "</edmx:Edmx>", ""].join("\n");
const mi = args.indexOf("--metadata");
if (mi > -1) writeFileSync(args[mi + 1], body);

console.log(`OK: ${bp.entities.length} entities, ${bp.entities.reduce((n, e) => n + e.fields.length, 0)} fields, ${bp.valueHelps.length} value helps, ${bp.actions.length} actions, ${bp.validations.length} validations, ${bp.ux.objectPages.length + 1} pages, ${bp.verification.filter((v) => v.status === "VERIFY_ON_S21").length} open VERIFY_ON_S21`);
