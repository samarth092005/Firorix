/**
 * FioriX — static validation of a design-driven SAPUI5 application (Sprint 11).
 *
 * Checks the generated source against itself and against the compiled CAP
 * service before it is committed:
 *   - every XML view is well-formed and names an existing controller,
 *   - every JavaScript module compiles, every JSON file parses,
 *   - manifest routes point to existing targets and target views exist,
 *   - every i18n key used by views/controllers is defined,
 *   - absolute OData bindings use entity sets of the service; relative
 *     table bindings use navigation properties; action names exist in the
 *     service; field bindings exist on the bound entity,
 *   - the data source URI is the CAP service path (relative).
 * The real proof (UI5 build + rendering against the running backend) is
 * done by the preview runtime and the generated UI tests.
 */

import vm from 'node:vm';

/** Minimal well-formedness check for generated XML (tags, attributes, nesting). */
export function checkXmlWellFormed(text) {
  const stack = [];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<|>/g;
  let m;
  let lastIndex = 0;
  while ((m = re.exec(text))) {
    const between = text.slice(lastIndex, m.index);
    if (/[<>]/.test(between)) return { ok: false, error: `stray markup near offset ${m.index}` };
    lastIndex = re.lastIndex;
    if (m[0].startsWith('<!--') || m[0].startsWith('<?')) continue;
    if (m[0] === '<' || m[0] === '>') return { ok: false, error: `malformed tag at offset ${m.index}: ${text.slice(m.index, m.index + 60)}` };
    const [, closing, name, , selfClosing] = m;
    if (closing) {
      const open = stack.pop();
      if (open !== name) return { ok: false, error: `closing </${name}> does not match <${open || '(none)'}>` };
    } else if (!selfClosing) {
      stack.push(name);
    }
  }
  if (stack.length) return { ok: false, error: `unclosed element <${stack[stack.length - 1]}>` };
  return { ok: true };
}

function finding(code, severity, message, file) {
  return { code, severity, message, file: file || null };
}

export function validateDesignDrivenUi5({ files, contract, report }) {
  const findings = [];
  const byPath = new Map(files.map(([p, c]) => [p, c]));
  const base = `app/${contract.appSlug}/webapp`;
  const appId = contract.appId;

  // JSON + JS syntax
  for (const [p, c] of files) {
    if (p.endsWith('.json')) {
      try { JSON.parse(c); } catch (err) { findings.push(finding('INVALID_JSON', 'ERROR', `${p}: ${err.message}`, p)); }
    }
    if (p.endsWith('.js')) {
      try { new vm.Script(c, { filename: p }); } catch (err) { findings.push(finding('INVALID_JAVASCRIPT', 'ERROR', `${p}: ${err.message}`, p)); }
    }
    if (p.endsWith('.xml')) {
      const wf = checkXmlWellFormed(c);
      if (!wf.ok) findings.push(finding('INVALID_XML', 'ERROR', `${p}: ${wf.error}`, p));
    }
  }

  // manifest, routing, views, controllers
  let manifest = null;
  try { manifest = JSON.parse(byPath.get(`${base}/manifest.json`) || 'null'); } catch { manifest = null; }
  if (!manifest) {
    findings.push(finding('MISSING_MANIFEST', 'ERROR', 'webapp/manifest.json is missing or invalid.'));
  } else {
    if (manifest['sap.app']?.id !== appId) findings.push(finding('MANIFEST_ID_MISMATCH', 'ERROR', `manifest sap.app.id ${manifest['sap.app']?.id} ≠ ${appId}`));
    const uri = manifest['sap.app']?.dataSources?.mainService?.uri || '';
    if (!uri.replace(/^(\.\.\/)+/, '/').startsWith(contract.servicePath)) findings.push(finding('DATASOURCE_MISMATCH', 'ERROR', `mainService uri ${uri} does not address ${contract.servicePath}`));
    if (manifest['sap.app']?.dataSources?.mainService?.settings?.odataVersion !== '4.0') findings.push(finding('ODATA_VERSION', 'ERROR', 'mainService must be OData 4.0'));
    const routing = manifest['sap.ui5']?.routing || {};
    for (const r of routing.routes || []) {
      if (!routing.targets?.[r.target]) findings.push(finding('ROUTE_TARGET_MISSING', 'ERROR', `route ${r.name} → missing target ${r.target}`));
    }
    for (const [tid, t] of Object.entries(routing.targets || {})) {
      const view = `${base}/view/${t.name}.view.xml`;
      if (!byPath.has(view)) findings.push(finding('TARGET_VIEW_MISSING', 'ERROR', `target ${tid} → missing ${view}`));
    }
    const rootView = manifest['sap.ui5']?.rootView?.viewName || '';
    if (!byPath.has(`${base}/view/${rootView.replace(`${appId}.view.`, '')}.view.xml`)) findings.push(finding('ROOT_VIEW_MISSING', 'ERROR', `root view ${rootView} missing`));
  }
  for (const [p, c] of files) {
    if (!p.endsWith('.view.xml')) continue;
    const ctl = (c.match(/controllerName="([^"]+)"/) || [])[1];
    if (ctl) {
      const file = `${base}/controller/${ctl.replace(`${appId}.controller.`, '')}.controller.js`;
      if (!byPath.has(file)) findings.push(finding('CONTROLLER_MISSING', 'ERROR', `${p}: controller ${ctl} has no file ${file}`, p));
      const ctlSource = byPath.get(file) || '';
      for (const h of new Set([...c.matchAll(/(?:press|change|search|submit|delete|updateFinished|navButtonPress|dataRequested|dataReceived)(?:=|:\s*)["']\.(\w+)["']/g)].map((x) => x[1]))) {
        if (!new RegExp(`\\b${h}\\s*:\\s*function`).test(ctlSource) && !/BaseController/.test(h) && !(byPath.get(`${base}/controller/BaseController.js`) || '').includes(`${h}: function`)) {
          findings.push(finding('HANDLER_MISSING', 'ERROR', `${p}: handler .${h} not implemented by ${ctl}`, p));
        }
      }
    }
  }

  // i18n keys
  const i18nText = byPath.get(`${base}/i18n/i18n.properties`) || '';
  const keys = new Set(i18nText.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('=')[0].trim()));
  const used = new Set();
  for (const [p, c] of files) {
    if (p.endsWith('.xml')) for (const k of c.matchAll(/i18n>([\w.]+)/g)) used.add(k[1]);
    if (p.endsWith('.controller.js')) {
      for (const k of c.matchAll(/getText\("([\w.]+)"/g)) used.add(k[1]);
    }
  }
  const hasActions = (contract.entitySets || []).some((e) => (e.actions || []).length > 0);
  const hasActionParams = (contract.entitySets || []).some((e) => (e.actions || []).some((a) => (a.parameters || []).length > 0));
  for (const k of used) {
    if (k === 'action.' && !hasActions) continue;
    if (k === 'param.' && !hasActionParams) continue;
    const ok = k.endsWith('.') ? [...keys].some((x) => x.startsWith(k)) : keys.has(k); // "prefix." = key built at runtime
    if (!ok) findings.push(finding('I18N_KEY_MISSING', 'ERROR', `i18n key ${k} is used but not defined`));
  }

  // OData contract
  const sets = new Map(contract.entitySets.map((e) => [e.entityName, e]));
  for (const [p, c] of files) {
    if (!p.endsWith('.view.xml')) continue;
    for (const b of c.matchAll(/items="\{path: '\/(\w+)'/g)) {
      if (!sets.has(b[1])) findings.push(finding('UNKNOWN_ENTITY_SET', 'ERROR', `${p}: entity set ${b[1]} is not exposed by ${contract.serviceName}`, p));
    }
    for (const b of c.matchAll(/items="\{path: '(\w+)'/g)) {
      if (![...sets.values()].some((e) => e.navigations.some((n) => n.name === b[1]))) findings.push(finding('UNKNOWN_NAVIGATION', 'ERROR', `${p}: navigation ${b[1]} does not exist in the service`, p));
    }
  }
  for (const a of report.actions) {
    const set = sets.get(a.entity);
    if (!set || !set.actions.some((x) => x.name === a.name)) findings.push(finding('UNKNOWN_ACTION', 'ERROR', `action ${a.entity}.${a.name} is not defined in the service`));
  }
  for (const page of report.pages) {
    const view = byPath.get(`${base}/view/${page.pageId}.view.xml`) || '';
    const set = sets.get(page.entity);
    if (!set) continue;
    const props = new Set(set.properties.map((x) => x.name));
    if (page.type === 'OBJECT_PAGE') {
      for (const f of view.matchAll(/id="field(\w+?)(?:Display|Label)?"/g)) {
        if (!props.has(f[1])) findings.push(finding('UNKNOWN_PROPERTY', 'ERROR', `${page.pageId}: field ${f[1]} is not a property of ${page.entity}`));
      }
    }
  }

  const errors = findings.filter((f) => f.severity === 'ERROR');
  return {
    status: errors.length ? 'INVALID' : 'VALID',
    isValid: errors.length === 0,
    errorsCount: errors.length,
    warningsCount: findings.length - errors.length,
    findings,
    checks: ['json', 'javascript-syntax', 'xml-well-formed', 'routing', 'controllers-and-handlers', 'i18n', 'odata-entity-sets', 'odata-navigation', 'odata-actions', 'odata-properties'],
    validatedAt: new Date().toISOString()
  };
}
