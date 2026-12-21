/**
 * AppBlueprint v2 Validator — verifies $metadata path integrity and byte identity.
 */
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');

export function validateEmittedPackage(files = {}) {
  const errors = [];
  const meta = files['contract/metadata.xml'] || '';
  const appMeta = files['app/webapp/localService/mainService/metadata.xml'] || '';
  const ann = files['app/webapp/annotations/annotation.xml'] || '';
  const manifestRaw = files['app/webapp/manifest.json'] || '{}';

  if (!meta) errors.push('Missing contract/metadata.xml');
  if (!appMeta) errors.push('Missing app/webapp/localService/mainService/metadata.xml');
  if (meta && appMeta && sha(meta) !== sha(appMeta)) {
    errors.push('metadata.xml SHA-256 mismatch between contract/ and app/');
  }

  const entityTypes = new Map();
  for (const m of meta.matchAll(/<EntityType Name="([^"]+)">([\s\S]*?)<\/EntityType>/g)) {
    const props = new Set([...m[2].matchAll(/<Property Name="([^"]+)"/g)].map((x) => x[1]));
    const navs = new Map(
      [...m[2].matchAll(/<NavigationProperty Name="([^"]+)" Type="(?:Collection\()?[^")]+\.([^")]+)\)?/g)].map((x) => [x[1], x[2]])
    );
    entityTypes.set(m[1], { props, navs });
  }
  const entitySets = new Map([...meta.matchAll(/<EntitySet Name="([^"]+)" EntityType="[^"]+\.([^"]+)"/g)].map((x) => [x[1], x[2]]));
  const actions = new Set([...meta.matchAll(/<Action Name="([^"]+)"/g)].map((x) => x[1]));

  // Validate annotation targets
  for (const m of ann.matchAll(/<Annotations Target="([^"]+)">/g)) {
    const target = m[1];
    if (target.includes('(')) {
      const am = target.match(/\.(\w+)\(SELF\.(\w+)\)(?:\/(\w+))?$/);
      if (!am) { errors.push(`Invalid action target: ${target}`); continue; }
      if (!actions.has(am[1])) errors.push(`Unknown action in annotation target: ${target}`);
      if (!entityTypes.has(am[2])) errors.push(`Unknown type in action target: ${target}`);
    } else if (target.startsWith('SELF.')) {
      const [typeName, propName] = target.slice(5).split('/');
      const et = entityTypes.get(typeName);
      if (!et) { errors.push(`Unknown EntityType target: ${target}`); continue; }
      if (propName && !et.props.has(propName)) errors.push(`Unknown property target: ${target}`);
    }
  }

  // Validate DataFieldForAction references
  for (const m of ann.matchAll(/Property="Action" String="(?:SELF|com\.sap\.gateway\.srvd\.[^"]+)\.([^"]+)"/g)) {
    if (!actions.has(m[1])) errors.push(`Unknown UI.DataFieldForAction: ${m[1]}`);
  }

  // Validate CollectionPath entity sets
  for (const m of ann.matchAll(/Property="CollectionPath" String="([^"]+)"/g)) {
    if (!entitySets.has(m[1])) errors.push(`Unknown ValueList CollectionPath: ${m[1]}`);
  }

  // Validate manifest contextPaths
  let manifest;
  try {
    manifest = JSON.parse(manifestRaw);
  } catch (e) {
    errors.push(`Invalid manifest.json: ${e.message}`);
    return { valid: false, errors, stats: {} };
  }
  for (const [tName, t] of Object.entries(manifest['sap.ui5']?.routing?.targets || {})) {
    const cp = t?.options?.settings?.contextPath || '';
    const segs = cp.replace(/^\//, '').split('/').filter(Boolean);
    let curType = entitySets.get(segs[0]);
    if (!curType) { errors.push(`manifest target ${tName}: unknown entitySet ${segs[0]}`); continue; }
    for (let i = 1; i < segs.length; i++) {
      const nextType = entityTypes.get(curType)?.navs.get(segs[i]);
      if (!nextType) { errors.push(`manifest target ${tName}: unknown nav ${segs[i]} on ${curType}`); break; }
      curType = nextType;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      entitySets: entitySets.size,
      entityTypes: entityTypes.size,
      actions: actions.size,
      metadataSha256: meta ? sha(meta) : null,
    },
  };
}
