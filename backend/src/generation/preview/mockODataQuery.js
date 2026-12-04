/**
 * Fiorify — GEN-07: Safe OData V4 Mock Query Processor
 *
 * Implements deterministic query parsing ($select, $filter, $orderby, $top, $skip, $count)
 * without dynamic code execution (NO eval, NO new Function, NO unsafe RegExp).
 */

import { MAX_QUERY_COMPLEXITY_DEPTH } from './previewSecurity.js';

/**
 * Safely parses and applies OData V4 query options to an in-memory collection of records.
 *
 * @param {Array<Object>} records - Raw records from synthetic store
 * @param {URLSearchParams} queryParams - Parsed URL query parameters
 * @param {Object} [options] - Options (contextUri)
 * @returns {Object} { status: 200, body: Object }
 */
export function executeODataQuery(records, queryParams, options = {}) {
  let result = [...records];
  const totalCount = records.length;

  // 0. $apply=groupby((field)) analytical aggregation
  const applyExpr = queryParams.get('$apply');
  if (applyExpr) {
    const groupMatch = applyExpr.match(/^groupby\(\(([^)]+)\)\)$/i);
    if (groupMatch) {
      const groupFields = groupMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
      const buckets = new Map();
      for (const rec of result) {
        const key = groupFields.map((gf) => String(rec[gf] ?? '')).join('|');
        if (!buckets.has(key)) {
          const base = { _count: 0 };
          for (const gf of groupFields) base[gf] = rec[gf] ?? null;
          buckets.set(key, base);
        }
        buckets.get(key)._count += 1;
      }
      result = Array.from(buckets.values());
    }
  }

  // 1. $filter evaluation
  const filterExpr = queryParams.get('$filter');
  if (filterExpr) {
    result = applySafeFilter(result, filterExpr);
  }

  const filteredCount = result.length;

  // 2. $orderby evaluation
  const orderbyExpr = queryParams.get('$orderby');
  if (orderbyExpr) {
    result = applySafeOrderBy(result, orderbyExpr);
  }

  // 3. $skip evaluation
  const skip = parseInt(queryParams.get('$skip') || '0', 10);
  if (!isNaN(skip) && skip > 0) {
    result = result.slice(skip);
  }

  // 4. $top evaluation
  const top = parseInt(queryParams.get('$top') || '', 10);
  if (!isNaN(top) && top >= 0) {
    result = result.slice(0, top);
  }

  // 4b. $expand child composition join (when options.syntheticStore & options.parentKey provided)
  const expandExpr = queryParams.get('$expand');
  if (expandExpr && options.syntheticStore) {
    const navNames = expandExpr.split(',').map((s) => s.trim()).filter(Boolean);
    const parentKeyName = options.parentKeyField;
    result = result.map((rec) => {
      const enriched = { ...rec };
      for (const nav of navNames) {
        const cleanEntity = nav.replace(/^_/, '');
        const childRows = options.syntheticStore[cleanEntity] || options.syntheticStore[nav] || [];
        if (parentKeyName && rec[parentKeyName] !== undefined) {
          enriched[nav] = childRows.filter((c) => String(c[parentKeyName]) === String(rec[parentKeyName]));
        } else {
          enriched[nav] = childRows;
        }
      }
      return enriched;
    });
  }

  // 5. $select projection
  const selectExpr = queryParams.get('$select');
  if (selectExpr) {
    const fields = selectExpr.split(',').map((f) => f.trim()).filter(Boolean);
    if (fields.length > 0) {
      result = result.map((rec) => {
        const proj = {};
        for (const f of fields) {
          if (rec[f] !== undefined) proj[f] = rec[f];
        }
        return proj;
      });
    }
  }

  const responseBody = {
    '@odata.context': options.contextUri || '$metadata',
    value: result
  };

  if (queryParams.get('$count') === 'true') {
    responseBody['@odata.count'] = filteredCount;
  }

  return responseBody;
}

/**
 * Applies a safe subset of OData $filter expressions without eval.
 * Supports: <field> eq <val>, <field> ne <val>, contains(<field>, <val>), startswith(<field>, <val>)
 */
function applySafeFilter(records, filterStr) {
  let clean = filterStr.trim();
  while (clean.startsWith('(') && clean.endsWith(')')) {
    clean = clean.slice(1, -1).trim();
  }

  // Handle compound 'and' / 'or' outside quotes and parentheses
  const splitTopLevel = (str, sep) => {
    const parts = [];
    let depth = 0, inQuote = false, start = 0;
    for (let i = 0; i < str.length; i++) {
      if (str[i] === "'") inQuote = !inQuote;
      else if (!inQuote) {
        if (str[i] === '(') depth++;
        else if (str[i] === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && str.slice(i, i + sep.length).toLowerCase() === sep) {
          parts.push(str.slice(start, i).trim());
          i += sep.length - 1;
          start = i + 1;
        }
      }
    }
    if (parts.length > 0) parts.push(str.slice(start).trim());
    return parts;
  };

  const andParts = splitTopLevel(clean, ' and ');
  if (andParts.length > 1) {
    return andParts.reduce((acc, part) => applySafeFilter(acc, part), records);
  }
  const orParts = splitTopLevel(clean, ' or ');
  if (orParts.length > 1) {
    const matched = new Set();
    for (const part of orParts) {
      for (const r of applySafeFilter(records, part)) matched.add(r);
    }
    return records.filter((r) => matched.has(r));
  }
  if (!clean) return records;

  // Check complexity
  const depth = (clean.match(/\(/g) || []).length;
  if (depth > MAX_QUERY_COMPLEXITY_DEPTH) {
    const err = new Error('Query complexity limit exceeded in $filter.');
    err.code = 'COMPLEXITY_EXCEEDED';
    err.statusCode = 400;
    throw err;
  }

  // Check single contains() function: contains(FieldName, 'value')
  const containsMatch = clean.match(/^contains\(\s*([a-zA-Z0-9_]+)\s*,\s*'([^']*)'\s*\)$/i);
  if (containsMatch) {
    const [, field, val] = containsMatch;
    const lowerVal = val.toLowerCase();
    return records.filter((r) => String(r[field] || '').toLowerCase().includes(lowerVal));
  }

  // Check single startswith() function: startswith(FieldName, 'value')
  const startswithMatch = clean.match(/^startswith\(\s*([a-zA-Z0-9_]+)\s*,\s*'([^']*)'\s*\)$/i);
  if (startswithMatch) {
    const [, field, val] = startswithMatch;
    const lowerVal = val.toLowerCase();
    return records.filter((r) => String(r[field] || '').toLowerCase().startsWith(lowerVal));
  }

  // Check simple comparison: FieldName eq 'value' or FieldName eq 123
  const opMatch = clean.match(/^([a-zA-Z0-9_]+)\s+(eq|ne|gt|ge|lt|le)\s+(?:'([^']*)'|([0-9\.\-]+)|(true|false))$/i);
  if (opMatch) {
    const [, field, op, strVal, numVal, boolVal] = opMatch;
    let targetVal;
    if (strVal !== undefined) targetVal = strVal;
    else if (numVal !== undefined) targetVal = parseFloat(numVal);
    else if (boolVal !== undefined) targetVal = boolVal.toLowerCase() === 'true';

    return records.filter((r) => {
      const fieldVal = r[field];
      switch (op.toLowerCase()) {
        case 'eq':
          return String(fieldVal) === String(targetVal);
        case 'ne':
          return String(fieldVal) !== String(targetVal);
        case 'gt': {
          const nA = Number(fieldVal), nB = Number(targetVal);
          return (!Number.isNaN(nA) && !Number.isNaN(nB)) ? nA > nB : String(fieldVal || '') > String(targetVal || '');
        }
        case 'ge': {
          const nA = Number(fieldVal), nB = Number(targetVal);
          return (!Number.isNaN(nA) && !Number.isNaN(nB)) ? nA >= nB : String(fieldVal || '') >= String(targetVal || '');
        }
        case 'lt': {
          const nA = Number(fieldVal), nB = Number(targetVal);
          return (!Number.isNaN(nA) && !Number.isNaN(nB)) ? nA < nB : String(fieldVal || '') < String(targetVal || '');
        }
        case 'le': {
          const nA = Number(fieldVal), nB = Number(targetVal);
          return (!Number.isNaN(nA) && !Number.isNaN(nB)) ? nA <= nB : String(fieldVal || '') <= String(targetVal || '');
        }
        default:
          return true;
      }
    });
  }

  // If unsupported complex filter, safely return all records with no crash
  return records;
}

/**
 * Applies safe sorting to records.
 * Supports: FieldName asc, FieldName desc, Field1 asc, Field2 desc
 */
function applySafeOrderBy(records, orderbyStr) {
  const parts = orderbyStr.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return records;

  return [...records].sort((a, b) => {
    for (const part of parts) {
      const [field, direction = 'asc'] = part.split(/\s+/);
      const isDesc = direction.toLowerCase() === 'desc';
      const valA = a[field];
      const valB = b[field];

      if (valA === valB) continue;
      if (valA === undefined || valA === null) return isDesc ? -1 : 1;
      if (valB === undefined || valB === null) return isDesc ? 1 : -1;

      if (typeof valA === 'number' && typeof valB === 'number') {
        return isDesc ? valB - valA : valA - valB;
      }

      const cmp = String(valA).localeCompare(String(valB));
      if (cmp !== 0) {
        return isDesc ? -cmp : cmp;
      }
    }
    return 0;
  });
}
