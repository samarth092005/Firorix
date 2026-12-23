/**
 * Fiorify — Wave 3 (Task 3.1): Single Typed RAP Model & Pre-Emit Validator
 *
 * Builds ONE canonical typed RAP model from an AppBlueprint v2 (with precomputed
 * root/parent paths, inverse associations, and resolved names) and validates
 * structural + naming + status rules BEFORE emitters write any ABAP or Fiori text.
 */

export function buildTypedRapModel(bp = {}) {
  const entities = Array.isArray(bp.entities) ? bp.entities : [];
  const entByName = new Map(entities.map((e) => [e.name, e]));
  const rootEntities = entities.filter((e) => e.role === 'root' || e.entityType === 'ROOT');
  const primaryRoot = rootEntities[0] || entities[0] || null;
  const resolved = bp.naming?.resolved || { app: {}, entity: {} };

  const parentOf = (ent) => {
    if (!ent || ent.role === 'root' || ent.entityType === 'ROOT') return null;
    if (ent.parent?.entity) return ent.parent.entity;
    if (typeof ent.parent === 'string') return ent.parent;
    return primaryRoot?.name || null;
  };

  const rootOf = (ent) => {
    let cur = ent;
    const seen = new Set();
    while (cur && cur.role !== 'root' && cur.entityType !== 'ROOT') {
      if (seen.has(cur.name)) break;
      seen.add(cur.name);
      const pName = parentOf(cur);
      if (!pName || !entByName.has(pName)) return primaryRoot?.name || null;
      cur = entByName.get(pName);
    }
    return cur?.name || primaryRoot?.name || null;
  };

  const nodes = entities.map((e) => {
    const pName = parentOf(e);
    const rName = rootOf(e);
    const depth = (() => {
      let d = 0;
      let cur = e;
      const seen = new Set();
      while (cur && parentOf(cur)) {
        if (seen.has(cur.name)) break;
        seen.add(cur.name);
        d++;
        cur = entByName.get(parentOf(cur));
      }
      return d;
    })();
    const names = resolved.entity?.[e.name] || {};
    return {
      name: e.name,
      entitySet: e.entitySet || e.name,
      role: e.role || (depth === 0 ? 'root' : 'item'),
      depth,
      parentEntity: pName,
      rootEntity: rName,
      parentAssociation: pName ? `_${pName}` : null,
      rootAssociation: rName && rName !== e.name ? `_${rName}` : null,
      compositions: (e.compositions || []).map((c) => ({
        entity: c.entity,
        navigation: c.navigation || `_${c.entity}`,
        inverseAssociation: `_${e.name}`,
      })),
      names,
      fields: e.fields || [],
    };
  });

  const businessObjects = rootEntities.map((root) => ({
    rootEntity: root.name,
    nodes: nodes.filter((n) => n.rootEntity === root.name),
  }));

  return {
    appId: bp.app?.id || 'ZCUSTOM',
    serviceDefinition: resolved.app?.serviceDefinition || null,
    serviceBinding: resolved.app?.serviceBinding || null,
    codeLists: bp.codeLists || [],
    actions: bp.actions || [],
    nodes,
    businessObjects,
  };
}

export function validateRapModel(model) {
  const errors = [];
  const usedNames = new Set();
  const statusCodes = new Set(
    (model.codeLists?.[0]?.values || []).map((v) => String(v.code))
  );

  for (const fieldCheck of [
    ['serviceDefinition', model.serviceDefinition, 30],
    ['serviceBinding', model.serviceBinding, 26],
  ]) {
    const [label, val, max] = fieldCheck;
    if (val && val.length > max) {
      errors.push({ code: 'NAME_TOO_LONG', message: `${label} "${val}" exceeds ${max} chars.` });
    }
  }

  const nodeMap = new Map((model.nodes || []).map((n) => [n.name, n]));
  for (const node of model.nodes || []) {
    if (node.depth > 0) {
      if (!node.parentEntity || !nodeMap.has(node.parentEntity)) {
        errors.push({ code: 'MISSING_PARENT', message: `Node "${node.name}" has missing parent "${node.parentEntity}".` });
      }
      if (!node.rootEntity || !nodeMap.has(node.rootEntity)) {
        errors.push({ code: 'MISSING_ROOT', message: `Node "${node.name}" has missing root "${node.rootEntity}".` });
      }
    }
    for (const [label, val, max] of [
      ['interfaceCds', node.names?.interfaceCds, 30],
      ['projectionCds', node.names?.projectionCds, 30],
      ['table', node.names?.table, 16],
      ['draftTable', node.names?.draftTable, 16],
    ]) {
      if (!val) continue;
      if (val.length > max) {
        errors.push({ code: 'NAME_TOO_LONG', message: `${node.name}.${label} "${val}" exceeds ${max} chars.` });
      }
      const key = `${label === 'table' || label === 'draftTable' ? 'TBL' : 'CDS'}:${val.toUpperCase()}`;
      if (usedNames.has(key)) {
        errors.push({ code: 'DUPLICATE_NAME', message: `Duplicate ${label} name "${val}".` });
      }
      usedNames.add(key);
    }
    for (const comp of node.compositions || []) {
      const target = nodeMap.get(comp.entity);
      if (!target || target.parentEntity !== node.name) {
        errors.push({
          code: 'MISSING_INVERSE_ASSOC',
          message: `Composition ${node.name} -> ${comp.entity} lacks matching inverse parent link.`,
        });
      }
    }
  }

  if (statusCodes.size > 0) {
    for (const act of model.actions || []) {
      for (const s of act.enabledIn || []) {
        if (!statusCodes.has(String(s))) {
          errors.push({ code: 'INVALID_STATUS_CODE', message: `Action "${act.name}" enabledIn status "${s}" not in codeList.` });
        }
      }
      if (act.targetStatus && !statusCodes.has(String(act.targetStatus))) {
        errors.push({ code: 'INVALID_STATUS_CODE', message: `Action "${act.name}" targetStatus "${act.targetStatus}" not in codeList.` });
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
