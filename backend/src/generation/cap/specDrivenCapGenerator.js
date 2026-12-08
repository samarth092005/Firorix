/**
 * FioriX — Spec-driven CAP backend generator (Sprints 9–10)
 *
 * Used when project.domainModelSpec carries `applicationSemantics`, i.e. it
 * was derived from an APPROVED canonical application specification (Sprint 8).
 * Produces a complete, independently runnable CAP Node.js project around the
 * existing db/schema.cds artifact:
 *
 *   srv/service.cds        OData V4 service, @restrict grants, bound actions
 *   srv/service.js         validations, status protection, actions (engine)
 *   srv/lib/rules.json     business semantics from the approved spec
 *   srv/lib/businessRules.js
 *   server.js              SQLite file DB created + seeded on first start; mock/connected modes
 *   db/data/*.csv          seed data (customer sample rows + labelled generated demo rows)
 *   package.json, .cdsrc.json, xs-security.json, .env.example, README.md
 *   test/service.test.js + test/fixtures.json   generated backend tests
 *
 * Output is deterministic for the same semantic model (no timestamps in content).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeSha256 } from '../abap/abapArtifactContract.js';
import { sanitizeCdsIdentifier } from './capCdsGenerator.js';

const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates');
const template = (name) => fs.readFileSync(path.join(TEMPLATES, name), 'utf8');
export const SPEC_DRIVEN_GENERATOR_VERSION = '1.0';

const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase();

/** Deterministic UUID (RFC 4122 v4 layout) from a seed string. */
export function seededUuid(seed) {
  const h = crypto.createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function cdsParamType(p) {
  switch (p.type) {
    case 'String': return `String(${Number(p.length) || 255})`;
    case 'Decimal': return `Decimal(${Number(p.precision) || 15}, ${Number.isInteger(p.scale) ? p.scale : 2})`;
    case 'Integer64': return 'Int64';
    default: return p.type;
  }
}

const isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Same semantics as the generated runtime engine (templates/businessRules.js.txt). */
export function validateLikeRuntime(validations, entity, record, today) {
  const errs = [];
  const n = (v) => (isEmpty(v) ? null : Number(v));
  const cmp = (op, v, t) => {
    const a = n(v);
    if (a === null || Number.isNaN(a)) return true;
    return op === 'GT' ? a > t : op === 'GE' ? a >= t : op === 'LT' ? a < t : op === 'LE' ? a <= t : true;
  };
  for (const r of validations.filter((x) => x.entity === entity)) {
    const v = record[r.field];
    let ok = true;
    if (r.operator === 'MANDATORY') ok = !isEmpty(v);
    else if (['GT', 'GE', 'LT', 'LE'].includes(r.operator)) ok = cmp(r.operator, v, Number(r.threshold));
    else if (r.operator === 'IN') ok = isEmpty(v) || r.values.map(String).includes(String(v));
    else if (r.operator === 'NOT_FUTURE') ok = isEmpty(v) || String(v).slice(0, 10) <= today;
    else if (r.operator === 'REQUIRED_IF') {
      const c = r.condition;
      const cond = c.operator === 'EQ' ? String(record[c.field]) === String(c.value) : cmp(c.operator, record[c.field], Number(c.value)) && !isEmpty(record[c.field]);
      ok = !cond || !isEmpty(v);
    } else if (r.operator === 'BETWEEN') ok = isEmpty(v) || (n(v) >= Number(r.values[0]) && n(v) <= Number(r.values[1]));
    else if (r.operator === 'MAX_LENGTH') ok = isEmpty(v) || String(v).length <= Number(r.threshold);
    if (!ok) errs.push(r.ruleId);
  }
  return errs;
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export class SpecDrivenCapGenerator {
  /**
   * @param {object} args
   * @param {object} args.project
   * @param {object} args.domainModelSpec  semantic model with applicationSemantics
   * @param {object} args.upstreamHashes
   * @param {string} [args.today]          ISO date used for demo dates (deterministic tests)
   */
  generate({ project, domainModelSpec, upstreamHashes, today = new Date().toISOString().slice(0, 10) }) {
    const sem = domainModelSpec.applicationSemantics;
    if (!sem) throw Object.assign(new Error('Semantic model has no applicationSemantics; derive it from an approved specification first.'), { code: 'VALIDATION_ERROR' });
    const tcode = String(project.sourceTransactionCode || 'CUSTOM').replace(/[^A-Za-z0-9_]/g, '').toLowerCase() || 'app';
    const namespace = `fiorix.${tcode}`;
    const entities = domainModelSpec.entities.map((e) => ({ ...e, name: sanitizeCdsIdentifier(e.name) }));
    const relationships = domainModelSpec.relationships || [];
    const serviceName = domainModelSpec.serviceName || `${entities[0].name}Service`;
    const servicePath = domainModelSpec.servicePath || `/odata/v4/${kebab(entities[0].name)}`;
    const roots = entities.filter((e) => !relationships.some((r) => r.to === e.name));
    const rootEntity = roots[0].name;
    const notes = [];

    // ---------------- rules.json
    const statusByEntity = new Map((sem.statusModels || []).map((s) => [s.entity, s]));
    const ruleEntities = {};
    for (const e of entities) {
      const sm = statusByEntity.get(e.name);
      ruleEntities[e.name] = {
        keys: e.attributes.filter((a) => a.isKey).map((a) => a.name),
        status: sm ? { field: sm.field, initial: sm.initial, values: sm.values.map((v) => v.code) } : null,
        readOnlyFields: e.attributes.filter((a) => a.readOnly && !a.isKey && !(sm && sm.field === a.name)).map((a) => a.name),
        children: relationships.filter((r) => r.from === e.name && r.type === 'COMPOSITION').map((r) => ({ navigation: r.name, entity: r.to }))
      };
    }
    const rules = {
      generatedBy: `FioriX spec-driven CAP generator ${SPEC_DRIVEN_GENERATOR_VERSION}`,
      sourceSpec: domainModelSpec.sourceApplicationSpec || null,
      entities: ruleEntities,
      validations: (sem.validations || []).map((v) => ({ ruleId: v.ruleId, entity: v.entity, field: v.field, operator: v.operator, threshold: v.threshold ?? null, values: v.values ?? null, pattern: v.pattern ?? null, condition: v.condition ?? null, message: v.message, sourceRefs: v.sourceRefs || [] })),
      actions: (sem.actions || []).map((a) => ({ actionId: a.actionId, name: a.name, label: a.label, entity: a.entity, fromStatuses: a.fromStatuses || [], toStatus: a.toStatus || null, parameters: a.parameters || [], roles: a.roles || [], assignments: a.assignments || [], sourceRefs: a.sourceRefs || [] })),
      roles: (sem.roles || []).map((r) => r.roleId),
      authorizations: sem.authorizations || []
    };

    // ---------------- srv/service.cds
    const authByEntity = new Map();
    for (const g of sem.authorizations || []) {
      if (!authByEntity.has(g.entity)) authByEntity.set(g.entity, []);
      authByEntity.get(g.entity).push(g);
    }
    const svcLines = [
      '// Generated by FioriX from the approved application specification.',
      `// Specification: ${rules.sourceSpec ? `${rules.sourceSpec.specId} v${rules.sourceSpec.version} (${String(rules.sourceSpec.contentHash).slice(0, 12)})` : 'n/a'}`,
      `using { ${namespace} as db } from '../db/schema';`,
      '',
      `@path: '${servicePath}'`,
      `@requires: 'authenticated-user'`,
      `service ${serviceName} {`
    ];
    for (const e of entities) {
      const grants = authByEntity.get(e.name) || [];
      const actionGrants = (sem.actions || []).filter((a) => a.entity === e.name);
      if (grants.length) {
        const byRole = new Map();
        for (const g of grants) byRole.set(g.role, new Set([...(byRole.get(g.role) || []), ...g.grants]));
        for (const a of actionGrants) for (const r of a.roles || []) byRole.set(r, new Set([...(byRole.get(r) || []), a.name]));
        const entries = [...byRole.entries()].map(([role, set]) => `{ grant: [${[...set].map((x) => `'${x}'`).join(', ')}], to: '${role}' }`);
        svcLines.push(`  @(restrict: [ ${entries.join(', ')} ])`);
      } else {
        notes.push(`Entity ${e.name} has no confirmed authorization; any authenticated user may access it.`);
      }
      const acts = actionGrants.map((a) => {
        const params = (a.parameters || []).map((p) => `${p.name} : ${cdsParamType(p)}`).join(', ');
        const req = (a.roles || []).length ? `@(requires: [${a.roles.map((r) => `'${r}'`).join(', ')}]) ` : '';
        return `    ${req}action ${a.name}(${params}) returns ${e.name};`;
      });
      svcLines.push(`  entity ${e.name} as projection on db.${e.name}${acts.length ? ` actions {\n${acts.join('\n')}\n  }` : ''};`);
    }
    svcLines.push('}', '');
    const serviceCds = svcLines.join('\n');

    // ---------------- seed data
    const csvFiles = [];
    const seededCounts = {};
    const rowsByEntity = {};
    const demoValue = (entity, attr, seedIndex) => {
      const vals = rules.validations.filter((v) => v.entity === entity && v.field === attr.name);
      const inRule = vals.find((v) => v.operator === 'IN');
      if (attr.enumValues) return attr.defaultValue || attr.enumValues[0];
      if (inRule) return inRule.values[0];
      const lower = vals.filter((v) => ['GT', 'GE'].includes(v.operator)).map((v) => Number(v.threshold) + (v.operator === 'GT' ? 1 : 0));
      switch (attr.type) {
        case 'Integer': case 'Int64': return Math.max(10 * (seedIndex + 1), ...lower);
        case 'Decimal': return Math.max(1, ...lower).toFixed(Math.min(2, attr.scale ?? 2));
        case 'Date': {
          const d = new Date(`${today}T00:00:00Z`);
          d.setUTCDate(d.getUTCDate() - 30 - seedIndex);
          return d.toISOString().slice(0, 10);
        }
        case 'DateTime': return `${today}T08:00:00Z`;
        case 'Time': return '08:00:00';
        case 'Boolean': return false;
        case 'UUID': return seededUuid(`${entity}.${attr.name}.${seedIndex}`);
        default: return `Demo ${attr.label || attr.name} ${seedIndex + 1}`.slice(0, attr.length || 40);
      }
    };
    for (const e of entities) {
      const keyAttr = e.attributes.find((a) => a.isKey);
      const sample = (sem.sampleData || []).find((s) => s.entity === e.name);
      const parentRel = relationships.find((r) => r.to === e.name && r.type === 'COMPOSITION');
      let rows = [];
      let origin;
      if (sample) {
        origin = 'CUSTOMER_SAMPLE';
        sample.rows.forEach((raw, i) => {
          const rec = {};
          sample.columns.forEach((c, j) => {
            const attr = e.attributes.find((a) => a.name === c);
            if (attr) rec[c] = raw[j] === '' ? null : raw[j];
          });
          if (keyAttr && keyAttr.type === 'UUID') rec[keyAttr.name] = seededUuid(`${e.name}.sample.${i}`);
          const sm = statusByEntity.get(e.name);
          if (sm && rec[sm.field] && !sm.values.some((v) => v.code === rec[sm.field])) rec[sm.field] = sm.initial;
          const errs = validateLikeRuntime(rules.validations, e.name, rec, today);
          if (errs.length) notes.push(`Sample row ${i + 1} for ${e.name} violates ${errs.join(', ')} and was not seeded.`);
          else rows.push(rec);
        });
      } else if (parentRel) {
        origin = 'GENERATED_DEMO';
        const parents = rowsByEntity[parentRel.from] || [];
        parents.forEach((p, i) => {
          const rec = {};
          for (const a of e.attributes) {
            if (a.isKey) rec[a.name] = a.type === 'UUID' ? seededUuid(`${e.name}.demo.${i}`) : demoValue(e.name, a, i);
            else if (!a.readOnly) rec[a.name] = demoValue(e.name, a, i);
          }
          rec.parent_ID = p[entities.find((x) => x.name === parentRel.from).attributes.find((a) => a.isKey).name];
          rows.push(rec);
        });
      } else {
        origin = 'GENERATED_DEMO';
        for (let i = 0; i < 5; i += 1) {
          const rec = {};
          for (const a of e.attributes) {
            if (a.isKey) rec[a.name] = a.type === 'UUID' ? seededUuid(`${e.name}.demo.${i}`) : demoValue(e.name, a, i);
            else if (!a.readOnly || a.enumValues) rec[a.name] = demoValue(e.name, a, i);
          }
          rows.push(rec);
        }
      }
      rowsByEntity[e.name] = rows;
      seededCounts[e.name] = rows.length;
      if (!rows.length) continue;
      const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
      const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
      csvFiles.push({ file: `db/data/${namespace}-${e.name}.csv`, content: csv, origin, entity: e.name, rows: rows.length });
    }
    const dataReadme = [
      '# Demo / mock data',
      '',
      'Loaded into the local SQLite database the first time the server starts',
      '(and again after `npm run reset-demo-data`). This is NOT customer production data.',
      '',
      '| Entity | Rows | Origin |',
      '|---|---|---|',
      ...csvFiles.map((f) => `| ${f.entity} | ${f.rows} | ${f.origin === 'CUSTOMER_SAMPLE' ? 'Customer-provided sample data (evidence), validated against the approved rules' : 'Generated demo values (placeholders) — replace with customer sample data'} |`),
      '',
      ...(notes.filter((n) => /Sample row/.test(n)).length ? ['Rows not seeded because they violate approved rules:', ...notes.filter((n) => /Sample row/.test(n)).map((n) => `- ${n}`), ''] : [])
    ].join('\n');

    // ---------------- auth / users
    const roles = rules.roles;
    const users = {};
    for (const r of roles) users[r.toLowerCase()] = { password: r.toLowerCase(), roles: [r] };
    users.viewer = { password: 'viewer', roles: [] };
    if (roles.length === 0) users.developer = { password: 'developer', roles: [] };
    const writerRole = (sem.authorizations || []).find((g) => g.entity === rootEntity && g.grants.includes('CREATE'))?.role;
    const readerRole = (sem.authorizations || []).find((g) => g.entity === rootEntity && g.grants.includes('READ'))?.role;
    const userFor = (role) => (role ? { user: role.toLowerCase(), password: role.toLowerCase() } : roles.length ? null : { user: 'developer', password: 'developer' });
    const writer = userFor(writerRole) || userFor(roles[0]);
    const reader = userFor(readerRole) || writer;
    if (roles.length && !writerRole) notes.push(`No role has CREATE on ${rootEntity}; generated create tests use role ${roles[0]}.`);

    // ---------------- test fixtures
    const root = entities.find((e) => e.name === rootEntity);
    const rootStatus = statusByEntity.get(rootEntity);
    const firstSample = rowsByEntity[rootEntity]?.[0] || {};
    const validPayload = {};
    for (const a of root.attributes) {
      if (a.isKey || a.readOnly || (rootStatus && rootStatus.field === a.name)) continue;
      let v = firstSample[a.name] ?? demoValue(rootEntity, a, 0);
      if (a.type === 'Decimal' || a.type === 'Integer' || a.type === 'Int64') v = Number(v);
      if (a.type === 'String' && typeof v === 'string' && a.length && /number|no$|id$/i.test(a.name)) v = `T-${a.name.slice(0, 3)}-${crypto.createHash('sha1').update(String(v)).digest('hex').slice(0, 6)}`.slice(0, a.length);
      validPayload[a.name] = v;
    }
    // A record valid under every rule, including conditional ones.
    for (const r of rules.validations.filter((x) => x.entity === rootEntity && x.operator === 'REQUIRED_IF')) {
      if (isEmpty(validPayload[r.field])) validPayload[r.field] = demoValue(rootEntity, root.attributes.find((a) => a.name === r.field), 0);
    }
    const childRel = relationships.find((r) => r.from === rootEntity && r.type === 'COMPOSITION');
    if (childRel) {
      const child = entities.find((e) => e.name === childRel.to);
      const row = {};
      for (const a of child.attributes) {
        if (a.isKey || a.readOnly) continue;
        let v = demoValue(child.name, a, 0);
        if (['Decimal', 'Integer', 'Int64'].includes(a.type)) v = Number(v);
        row[a.name] = v;
      }
      validPayload[childRel.name] = [row];
    }
    const negativeExamples = [];
    for (const r of rules.validations) {
      const isRoot = r.entity === rootEntity;
      const childNav = !isRoot && childRel && childRel.to === r.entity ? childRel.name : null;
      if (!isRoot && !childNav) continue;
      const payload = JSON.parse(JSON.stringify(validPayload));
      const target = isRoot ? payload : payload[childNav][0];
      const attr = entities.find((e) => e.name === r.entity).attributes.find((a) => a.name === r.field);
      let description;
      if (r.operator === 'MANDATORY') { delete target[r.field]; description = `${r.field} missing`; }
      else if (['GT', 'GE', 'LT', 'LE'].includes(r.operator)) {
        const t = Number(r.threshold);
        target[r.field] = r.operator === 'GT' ? t : r.operator === 'GE' ? t - 1 : r.operator === 'LT' ? t : t + 1;
        description = `${r.field} = ${target[r.field]} violates ${r.operator} ${t}`;
      } else if (r.operator === 'IN') { target[r.field] = 'ZZZ'.slice(0, attr?.length || 3); description = `${r.field} outside allowed values`; }
      else if (r.operator === 'NOT_FUTURE') {
        const d = new Date(`${today}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 30);
        target[r.field] = d.toISOString().slice(0, 10);
        description = `${r.field} in the future`;
      } else if (r.operator === 'REQUIRED_IF') {
        target[r.condition.field] = r.condition.operator === 'GT' ? Number(r.condition.value) + 1 : r.condition.operator === 'GE' ? Number(r.condition.value) : r.condition.value;
        target[r.field] = null;
        description = `${r.field} missing while ${r.condition.field} ${r.condition.operator} ${r.condition.value}`;
      } else continue;
      negativeExamples.push({ ruleId: r.ruleId, description, payload });
    }
    if (childRel) validPayload[childRel.name] = validPayload[childRel.name];

    const actionScenarios = [];
    if (rootStatus) {
      const acts = rules.actions.filter((a) => a.entity === rootEntity);
      const paramsFor = (a) => Object.fromEntries((a.parameters || []).filter((p) => p.mandatory).map((p) => [p.name, `Generated test ${p.name}`]));
      const roleUser = (a) => (a.roles && a.roles.length ? a.roles[0].toLowerCase() : 'writer');
      const pathTo = (status) => {
        const queue = [[rootStatus.initial, []]];
        const seen = new Set([rootStatus.initial]);
        while (queue.length) {
          const [s, p] = queue.shift();
          if (s === status) return p;
          for (const a of acts) {
            if ((a.fromStatuses.length === 0 || a.fromStatuses.includes(s)) && a.toStatus && !seen.has(a.toStatus)) {
              seen.add(a.toStatus);
              queue.push([a.toStatus, [...p, a]]);
            }
          }
        }
        return null;
      };
      for (const a of acts) {
        const startStatus = a.fromStatuses.length ? a.fromStatuses.find((s) => pathTo(s)) : rootStatus.initial;
        const prefix = startStatus ? pathTo(startStatus) : null;
        if (!prefix) { notes.push(`Action ${a.name} is unreachable from the initial status ${rootStatus.initial}.`); continue; }
        const steps = prefix.map((p) => ({ action: p.name, as: roleUser(p), parameters: paramsFor(p), expectHttp: 200, expectStatusValue: p.toStatus }));
        const unauthorised = Object.keys(users).find((u) => !(a.roles || []).some((r) => users[u].roles.includes(r)) && u !== 'developer');
        if (a.roles && a.roles.length && unauthorised) steps.push({ action: a.name, as: unauthorised, parameters: paramsFor(a), expectHttp: 403 });
        for (const p of (a.parameters || []).filter((x) => x.mandatory)) {
          steps.push({ action: a.name, as: roleUser(a), parameters: { ...paramsFor(a), [p.name]: '' }, expectHttp: 400 });
        }
        steps.push({ action: a.name, as: roleUser(a), parameters: paramsFor(a), expectHttp: 200, expectStatusValue: a.toStatus });
        if (a.fromStatuses.length && !a.fromStatuses.includes(a.toStatus)) steps.push({ action: a.name, as: roleUser(a), parameters: paramsFor(a), expectHttp: 409 });
        actionScenarios.push({ action: a.name, description: `${(a.fromStatuses || []).join('|') || 'any'} → ${a.toStatus}; role and transition checks`, steps });
      }
    }
    const fixtureUsers = { writer, reader };
    for (const r of roles) fixtureUsers[r.toLowerCase()] = { user: r.toLowerCase(), password: r.toLowerCase() };
    fixtureUsers.viewer = { user: 'viewer', password: 'viewer' };
    const updatable = root.attributes.find((a) => !a.isKey && !a.readOnly && a.type === 'String' && !rules.validations.some((v) => v.entity === rootEntity && v.field === a.name && v.operator !== 'MANDATORY'));
    const fixtures = {
      serviceName,
      servicePath,
      rootEntity,
      keys: Object.fromEntries(entities.map((e) => [e.name, ruleEntities[e.name].keys])),
      statusField: rootStatus?.field || null,
      initialStatus: rootStatus?.initial || null,
      otherStatus: rootStatus ? rootStatus.values.map((v) => v.code).find((c) => c !== rootStatus.initial) : null,
      users: fixtureUsers,
      seededCounts,
      validPayload,
      updatableField: updatable ? { name: updatable.name, value: `Updated ${updatable.label || updatable.name}`.slice(0, updatable.length || 40) } : null,
      negativeExamples,
      actionScenarios
    };

    // ---------------- package.json / config
    const remoteServices = (sem.externalServices || []).filter((s) => s.name);
    const requires = {
      db: { '[development]': { kind: 'sqlite', credentials: { url: 'db/fiorix-demo.sqlite' } }, '[production]': { kind: 'hana' } },
      auth: { '[development]': { kind: 'mocked', users }, '[production]': { kind: 'xsuaa' } }
    };
    for (const s of remoteServices) {
      requires[s.name] = {
        '[connected]': {
          kind: String(s.kind || '').toUpperCase() === 'ODATA_V2' ? 'odata-v2' : 'odata',
          credentials: { destination: s.destination || s.name, ...(s.servicePath ? { path: s.servicePath } : {}) }
        }
      };
    }
    const pkg = {
      name: `fiorix-${kebab(tcode)}-backend`,
      version: '1.0.0',
      private: true,
      description: `SAP CAP backend generated by FioriX for ${project.sourceTransactionCode || 'a custom transaction'} from the approved application specification`,
      main: 'server.js',
      engines: { node: '>=20' },
      workspaces: ['app/*'],
      scripts: {
        start: 'node server.js',
        'start:connected': 'FIORIX_APP_MODE=connected node server.js',
        'reset-demo-data': 'node server.js --reset-demo-data',
        'build:backend': 'node scripts/build-backend.js',
        'build:ui': 'npm run build --workspaces --if-present',
        build: 'npm run build:backend && npm run build:ui',
        test: 'node --test test/service.test.js',
        'test:ui': 'npm run test:ui --workspaces --if-present'
      },
      dependencies: { '@sap/cds': '^9.9.4', '@cap-js/sqlite': '^2.4.3', express: '^4.21.2', 'sql.js': '^1.17.0' },
      cds: { requires },
      fiorix: {
        generator: rules.generatedBy,
        serviceName,
        servicePath,
        sourceSpec: rules.sourceSpec,
        remoteServices: remoteServices.map((s) => s.name),
        modes: ['mock', 'connected']
      }
    };
    const xsSecurity = {
      xsappname: `fiorix-${kebab(tcode)}`,
      'tenant-mode': 'dedicated',
      scopes: roles.map((r) => ({ name: `$XSAPPNAME.${r}`, description: r })),
      'role-templates': roles.map((r) => ({ name: r, description: (sem.roles.find((x) => x.roleId === r) || {}).name || r, 'scope-references': [`$XSAPPNAME.${r}`] }))
    };
    const envExample = [
      '# Copy to .env (never commit real values).',
      'PORT=4004',
      '# mock = local demo database only; connected = also use the SAP services configured for the "connected" profile',
      'FIORIX_APP_MODE=mock',
      ...remoteServices.map((s) => `# ${s.name}: BTP destination "${s.destination || s.name}" must exist in the target subaccount`),
      ''
    ].join('\n');
    const readme = [
      `# ${project.projectName || serviceName} — CAP backend`,
      '',
      `Generated by FioriX from approved specification ${rules.sourceSpec ? `${rules.sourceSpec.specId} v${rules.sourceSpec.version}` : ''}.`,
      '',
      '## Run locally (mock mode)',
      '',
      '```bash',
      'npm ci               # installs backend and frontend (npm workspaces under app/) from package-lock.json',
      'npm run build        # compiles CDS → gen/ (CSN + EDMX), checks handlers, builds the SAPUI5 app(s) under app/',
      'npm start            # http://localhost:4004/ (UI) and http://localhost:4004' + servicePath + ' (OData)',
      'npm test             # starts the app on a temporary database and runs the generated tests',
      'npm run reset-demo-data',
      '```',
      '',
      'Mock mode uses a local SQLite file (`db/fiorix-demo.sqlite`) created and seeded from `db/data` on first start. Data persists across restarts.',
      `\`GET /fiorix/status\` reports the mode, database and specification version.`,
      '',
      '## Development users (mocked authentication — development only)',
      '',
      '| User | Password | Roles |',
      '|---|---|---|',
      ...Object.entries(users).map(([u, v]) => `| ${u} | ${v.password} | ${v.roles.join(', ') || '(none)'} |`),
      '',
      'Production uses XSUAA (`xs-security.json`). Mocked users are not active in the production profile.',
      '',
      '## Business behaviour',
      '',
      `- ${rules.validations.length} validations, ${rules.actions.length} actions (${rules.actions.map((a) => a.name).join(', ') || 'none'}), roles: ${roles.join(', ') || 'none'}.`,
      '- Rules live in `srv/lib/rules.json` and trace back to the approved specification (`sourceRefs`).',
      '- Status fields change only through actions; actions check roles and allowed source statuses.',
      '',
      '## SAP connectivity',
      '',
      remoteServices.length
        ? `Remote services (${remoteServices.map((s) => s.name).join(', ')}) are configured for the \`connected\` profile via BTP destinations. Failures are reported by \`/fiorix/status\`; mock data is never substituted.`
        : 'This application uses no SAP remote services. The local database is the system of record for its own data.',
      '',
      '## Production database',
      '',
      'The CDS model is HANA-compatible. Production needs `@cap-js/hana` and an HDI container binding; this has not been verified by FioriX.',
      '',
      ...(notes.length ? ['## Generation notes', '', ...notes.map((n) => `- ${n}`), ''] : [])
    ].join('\n');

    const files = [
      ['srv/service.cds', serviceCds, 'CAP_SERVICE_CDS', 'CDS'],
      ['srv/service.js', template('service.js.txt'), 'CAP_SERVICE_HANDLER', 'JAVASCRIPT'],
      ['srv/lib/businessRules.js', template('businessRules.js.txt'), 'CAP_VALIDATION_RULES', 'JAVASCRIPT'],
      ['srv/lib/rules.json', `${JSON.stringify(rules, null, 2)}\n`, 'CAP_VALIDATION_RULES', 'JSON'],
      ['server.js', template('server.js.txt'), 'CAP_SERVER_BOOTSTRAP', 'JAVASCRIPT'],
      ['scripts/build-backend.js', template('build-backend.js.txt'), 'CAP_BUILD_SCRIPT', 'JAVASCRIPT'],
      ['package.json', `${JSON.stringify(pkg, null, 2)}\n`, 'CAP_PACKAGE_JSON', 'JSON'],
      ['.cdsrc.json', `${JSON.stringify({ odata: { version: 'v4' } }, null, 2)}\n`, 'CAP_RUNTIME_CONFIG', 'JSON'],
      ['xs-security.json', `${JSON.stringify(xsSecurity, null, 2)}\n`, 'CAP_RUNTIME_CONFIG', 'JSON'],
      ['.env.example', envExample, 'CAP_RUNTIME_CONFIG', 'TEXT'],
      ['.gitignore', 'node_modules/\ndb/*.sqlite\ndb/*.sqlite-*\n.env\napp/*/dist/\ngen/\n', 'CAP_RUNTIME_CONFIG', 'TEXT'],
      ['README.md', readme, 'CAP_RUNTIME_CONFIG', 'MARKDOWN'],
      ['db/data/README.md', dataReadme, 'CAP_RUNTIME_CONFIG', 'MARKDOWN'],
      ['test/service.test.js', template('service.test.js.txt'), 'CAP_RUNTIME_TEST', 'JAVASCRIPT'],
      ['test/fixtures.json', `${JSON.stringify(fixtures, null, 2)}\n`, 'CAP_RUNTIME_TEST', 'JSON'],
      ...csvFiles.map((f) => [f.file, f.content, 'CAP_RUNTIME_CONFIG', 'CSV'])
    ];
    const sourceReqIds = [...new Set(entities.flatMap((e) => e.sourceRequirementIds || []))];
    const artifacts = files.map(([filePath, content, artifactType, language]) => {
      const checksum = computeSha256(content);
      return {
        artifactId: `CAP-SD-${project.projectId}-${filePath.replace(/[^A-Za-z0-9]/g, '_')}`,
        projectId: project.projectId,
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
        dependencies: [],
        sourceRequirementIds: sourceReqIds,
        sourceEntityIds: entities.map((e) => e.name),
        upstreamHashes,
        generatedAt: new Date().toISOString()
      };
    });
    const serviceMeta = {
      serviceName,
      servicePath,
      isReadOnly: false,
      canCreate: true,
      canUpdate: true,
      canDelete: (sem.authorizations || []).some((g) => g.grants.includes('DELETE')),
      actions: rules.actions.map((a) => ({ name: a.name, entity: a.entity, roles: a.roles })),
      specDriven: true,
      rootEntity,
      seededCounts,
      notes
    };
    return { artifacts, serviceMeta, fixtures, notes };
  }
}

export const defaultSpecDrivenCapGenerator = new SpecDrivenCapGenerator();
