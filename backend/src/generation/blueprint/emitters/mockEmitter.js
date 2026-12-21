/**
 * Modular mock data & FE mockserver contributor emitter for AppBlueprint v2.
 * Generates realistic, domain-neutral mock JSON for every entity and value help,
 * using blueprint.app.defaultCurrency (INR by default, never hardcoded EUR),
 * plus a working root .js contributor for @sap-ux/ui5-middleware-fe-mockserver.
 */
import { createHash } from 'node:crypto';

const CRIT_MAP = { neutral: 0, negative: 1, critical: 2, positive: 3, information: 5 };

function detUuid(seed) {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function isoDate(dayOffset) {
  const d = new Date('2026-12-01T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + dayOffset);
  return d.toISOString().slice(0, 10);
}

function isoTs(dayOffset, hour = 9) {
  const d = new Date('2026-12-01T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + dayOffset);
  d.setUTCHours(hour, 15, 0, 0);
  return d.toISOString();
}

export function emitMockFiles(bp) {
  const files = {};
  const dataPrefix = 'app/webapp/localService/mainService/data/';
  const currency = bp.app.defaultCurrency || 'INR';
  const rootEnt = bp.entities.find((e) => e.role === 'root') || bp.entities[0];
  const rootKey = rootEnt.fields.find((f) => f.key).name;
  const statusList = bp.codeLists.find((c) => c.id === bp.lifecycle?.codeList)?.values || [];
  const hasDraft = Boolean(bp.ux?.draft?.enabled);

  // Value help JSON
  for (const vh of bp.valueHelps || []) {
    const codeList = vh.source?.kind === 'code_list' ? bp.codeLists.find((c) => c.id === vh.source.name) : null;
    const rows = codeList
      ? codeList.values.map((v) => ({
          [vh.keyField]: v.code,
          ...(vh.textField ? { [vh.textField]: v.text } : {}),
        }))
      : [1, 2, 3].map((n) => {
          const r = {};
          for (const f of vh.fields) {
            r[f.name] = f.name === vh.keyField ? `${f.name.slice(0, 3).toUpperCase()}${n}0` : `${f.label} ${n}`;
          }
          return r;
        });
    files[`${dataPrefix}${vh.entitySet}.json`] = JSON.stringify(rows, null, 2) + '\n';
  }

  // Root entity mock rows (12+ rows covering all statuses)
  const rootCount = Math.max(12, statusList.length * 3);
  const rootRows = [];
  const childRowsBySet = new Map();

  for (let i = 0; i < rootCount; i++) {
    const rowUuid = detUuid(`${bp.app.id}-ROOT-${i + 1}`);
    const statusObj = statusList.length ? statusList[i % statusList.length] : null;
    const statusCode = statusObj?.code || '01';
    const row = {};

    for (const f of rootEnt.fields) {
      if (f.key) row[f.name] = rowUuid;
      else if (f.name === 'Currency') row[f.name] = currency;
      else if (f.name === 'BaseUnit') row[f.name] = 'PC';
      else if (f.name === bp.lifecycle?.statusField) row[f.name] = statusCode;
      else if (f.name === `${bp.lifecycle?.statusField}Text`) row[f.name] = statusObj?.text || 'Open';
      else if (f.name === `${bp.lifecycle?.statusField}Criticality`) row[f.name] = CRIT_MAP[statusObj?.criticality] ?? 0;
      else if (f.admin === 'createdBy' || f.admin === 'lastChangedBy') row[f.name] = i % 2 === 0 ? 'MOCK_USER' : 'MOCK_MANAGER';
      else if (f.admin === 'createdAt') row[f.name] = isoTs(i % 15, 8);
      else if (f.admin === 'lastChangedAt' || f.admin === 'localLastChangedAt') row[f.name] = isoTs(i % 15, 14);
      else if (f.edmType === 'Edm.Date') row[f.name] = isoDate(i % 20);
      else if (f.edmType === 'Edm.DateTimeOffset') row[f.name] = isoTs(i % 15, 10);
      else if (f.edmType === 'Edm.Decimal') row[f.name] = Number((((i % 6) + 1) * (/curr/.test(f.abapType) ? 1250.5 : 10)).toFixed(f.scale || 2));
      else if (f.edmType === 'Edm.Int32') row[f.name] = (i % 5) + 1;
      else if (f.edmType === 'Edm.Boolean') row[f.name] = i % 2 === 0;
      else if (f.edmType === 'Edm.Guid') row[f.name] = detUuid(`${bp.app.id}-${f.name}-${i}`);
      else if (f.semanticKey) row[f.name] = String(1000001 + i);
      else row[f.name] = `${f.label} ${i + 1}`;
    }

    if (hasDraft) {
      row.IsActiveEntity = true;
      row.HasActiveEntity = false;
      row.HasDraftEntity = false;
      row.__EntityControl = {
        Updatable: (bp.lifecycle?.editableIn || ['01']).includes(statusCode),
        Deletable: (bp.lifecycle?.deletableIn || ['01']).includes(statusCode),
      };
      if (bp.actions?.length) {
        row.__OperationControl = Object.fromEntries(
          bp.actions.map((a) => [a.name, (a.enabledIn || []).includes(statusCode)])
        );
      }
    }
    rootRows.push(row);

    // Child entities (2 rows per parent)
    for (const child of bp.entities.filter((e) => e.role !== 'root')) {
      const childKey = child.fields.find((f) => f.key).name;
      const list = childRowsBySet.get(child.entitySet) || [];
      for (let j = 0; j < 2; j++) {
        const cr = {};
        for (const f of child.fields) {
          if (f.key) cr[f.name] = detUuid(`${bp.app.id}-${child.entitySet}-${i}-${j}`);
          else if (f.name === rootKey) cr[f.name] = rowUuid;
          else if (child.parent && f.name === child.parent.foreignKey) {
            const pRows = childRowsBySet.get(bp.entities.find((x) => x.name === child.parent.entity)?.entitySet) || [];
            cr[f.name] = pRows[pRows.length - 1]?.[child.parent.foreignKey] || rowUuid;
          } else if (f.name === 'Currency') cr[f.name] = currency;
          else if (f.name === 'BaseUnit') cr[f.name] = 'PC';
          else if (f.edmType === 'Edm.Date') cr[f.name] = isoDate((i + j) % 20);
          else if (f.edmType === 'Edm.DateTimeOffset') cr[f.name] = isoTs((i + j) % 15, 11);
          else if (f.edmType === 'Edm.Decimal') cr[f.name] = Number((((j + 1) * 500)).toFixed(f.scale || 2));
          else if (f.edmType === 'Edm.Int32') cr[f.name] = j + 1;
          else if (f.edmType === 'Edm.Boolean') cr[f.name] = j === 0;
          else if (f.edmType === 'Edm.Guid') cr[f.name] = detUuid(`${bp.app.id}-${child.name}-${f.name}-${i}-${j}`);
          else if (f.edmType === 'Edm.Stream') cr[f.name] = '';
          else cr[f.name] = `${f.label} ${i + 1}-${j + 1}`;
        }
        if (hasDraft) {
          cr.IsActiveEntity = true;
          cr.HasActiveEntity = false;
          cr.HasDraftEntity = false;
        }
        // Keep key reference consistent
        cr[childKey] = cr[childKey];
        list.push(cr);
      }
      childRowsBySet.set(child.entitySet, list);
    }
  }

  files[`${dataPrefix}${rootEnt.entitySet}.json`] = JSON.stringify(rootRows, null, 2) + '\n';
  for (const [setName, rows] of childRowsBySet.entries()) {
    files[`${dataPrefix}${setName}.json`] = JSON.stringify(rows, null, 2) + '\n';
  }

  // Root FE mockserver contributor (handles safe updateEntry + __EntityControl + __OperationControl + actions)
  if (hasDraft) {
    const editableIn = JSON.stringify(bp.lifecycle?.editableIn || ['01']);
    const deletableIn = JSON.stringify(bp.lifecycle?.deletableIn || ['01']);
    const statusField = bp.lifecycle?.statusField || 'Status';
    const actionMap = Object.fromEntries(
      (bp.actions || []).map((a) => [a.name, { enabledIn: a.enabledIn || [], targetStatus: a.targetStatus || null }])
    );
    const statusInfo = Object.fromEntries(
      statusList.map((s) => [s.code, { text: s.text, crit: CRIT_MAP[s.criticality] ?? 0 }])
    );

    files[`${dataPrefix}${rootEnt.entitySet}.js`] = `"use strict";
// Auto-generated FE mockserver contributor for ${bp.app.id} (currency: ${currency})
const STATUS_INFO = ${JSON.stringify(statusInfo)};
const EDITABLE_IN = ${editableIn};
const DELETABLE_IN = ${deletableIn};
const ACTIONS = ${JSON.stringify(actionMap)};

function enrich(row) {
  if (!row) return row;
  const st = row["${statusField}"] || "${bp.lifecycle?.initial || '01'}";
  const info = STATUS_INFO[st];
  if (info) {
    row["${statusField}Text"] = info.text;
    row["${statusField}Criticality"] = info.crit;
  }
  row.__EntityControl = { Updatable: EDITABLE_IN.includes(st), Deletable: DELETABLE_IN.includes(st) };
  row.__OperationControl = Object.fromEntries(
    Object.entries(ACTIONS).map(([k, cfg]) => [k, cfg.enabledIn.includes(st)])
  );
  row.Currency = row.Currency || "${currency}";
  return row;
}

module.exports = {
  fetchEntries: async function (keyValues, odataRequest) {
    const entries = await this.base.fetchEntries(keyValues, odataRequest);
    return entries.map((e) => enrich({ ...e }));
  },
  updateEntry: async function (keyValues, patchData, parameters, odataRequest) {
    const cur = (await this.base.fetchEntries(keyValues, odataRequest))[0] || {};
    await this.base.updateEntry(keyValues, patchData, parameters, odataRequest);
    return enrich({ ...cur, ...patchData });
  },
  executeAction: async function (actionDefinition, actionData, keys, odataRequest) {
    const name = actionDefinition.name;
    if (["Edit", "Prepare", "Discard", "Resume", "Activate"].includes(name)) {
      const res = await this.base.executeAction(actionDefinition, actionData, keys, odataRequest);
      return res && typeof res === "object" ? enrich({ ...res }) : res;
    }
    const cfg = ACTIONS[name];
    const entries = await this.base.fetchEntries(keys, odataRequest);
    const cur = entries[0];
    if (cur && cfg && cfg.targetStatus) {
      const patch = { "${statusField}": cfg.targetStatus, LastChangedAt: new Date().toISOString() };
      await this.base.updateEntry(keys, patch, undefined, odataRequest);
      return enrich({ ...cur, ...patch });
    }
    return this.base.executeAction(actionDefinition, actionData, keys, odataRequest);
  },
};
`;
  }

  return files;
}
