/**
 * Fiorify — Read-Only SAP ADT CDS & DDIC Extractor
 *
 * Strictly read-only (GET/HEAD only) adapter for extracting CDS Data Definitions
 * (DDLS) and ABAP Dictionary Table definitions (TABL) from SAP S/4HANA via ADT REST APIs.
 *
 * SAFETY INVARIANT:
 * - Only HTTP GET/HEAD requests are permitted.
 * - Never issues POST, PUT, PATCH, DELETE, lock, activate, or transport calls.
 */

import { btpDestinationAdapter } from './btpDestinationAdapter.js';

const ALLOWED_READ_METHODS = new Set(['GET', 'HEAD']);

/**
 * Normalizes an ABAP/CDS field type string into Fiorify canonical ABAP type metadata.
 */
function normalizeAbapType(rawType = '') {
  const t = String(rawType || '').trim().toLowerCase();
  if (!t) return { type: 'abap.char', length: 40 };
  if (t.includes('sysuuid_x16') || t.includes('uuid')) return { type: 'sysuuid_x16' };
  if (t.includes('utclong') || t.includes('timestamp') || t.includes('abp_creation_tstmpl') || t.includes('abp_lastchange_tstmpl') || t.includes('abp_locinst_lastchange_tstmpl')) {
    return { type: 'abap.utclong' };
  }
  if (t.includes('abap_boolean') || t === 'boolean') return { type: 'abap.boolean' };
  if (t.includes('dats') || t === 'abap.dats') return { type: 'abap.dats' };
  if (t.includes('tims') || t === 'abap.tims') return { type: 'abap.tims' };
  if (t.includes('cuky')) return { type: 'abap.cuky' };
  if (t.includes('unit')) return { type: 'abap.unit' };
  if (t.includes('int8')) return { type: 'abap.int8' };
  if (t.includes('int4')) return { type: 'abap.int4' };

  const currMatch = t.match(/abap\.curr\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (currMatch) return { type: 'abap.curr', precision: Number(currMatch[1]), scale: Number(currMatch[2]) };

  const quanMatch = t.match(/abap\.quan\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (quanMatch) return { type: 'abap.quan', precision: Number(quanMatch[1]), scale: Number(quanMatch[2]) };

  const decMatch = t.match(/abap\.dec\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (decMatch) return { type: 'abap.dec', precision: Number(decMatch[1]), scale: Number(decMatch[2]) };

  const numcMatch = t.match(/abap\.numc\s*\(\s*(\d+)\s*\)/);
  if (numcMatch) return { type: 'abap.numc', length: Number(numcMatch[1]) };

  const charMatch = t.match(/abap\.char\s*\(\s*(\d+)\s*\)/);
  if (charMatch) return { type: 'abap.char', length: Number(charMatch[1]) };

  return { type: 'abap.char', length: 40 };
}

/**
 * Parses raw CDS DDL source (.asddls) into structured entity metadata.
 */
export function parseCdsDdlSource(ddlText = '', fallbackName = 'ZCDS_ENTITY') {
  const source = String(ddlText || '');
  const viewMatch = source.match(/define\s+(?:(root)\s+)?view\s+(?:entity\s+)?([a-zA-Z0-9_]+)/i);
  const isRoot = Boolean(viewMatch?.[1]);
  const entityName = viewMatch?.[2] || fallbackName;

  const fromMatch = source.match(/as\s+select\s+from\s+([a-zA-Z0-9_]+)/i)
    || source.match(/as\s+projection\s+on\s+([a-zA-Z0-9_]+)/i);
  const sourceObject = fromMatch?.[1] || null;

  const associations = [];
  const assocRegex = /(association|composition)\s*(?:\[[^\]]*\])?\s*(?:to|of)\s+([a-zA-Z0-9_]+)\s+as\s+(_?[a-zA-Z0-9_]+)/gi;
  let assocMatch;
  while ((assocMatch = assocRegex.exec(source)) !== null) {
    associations.push({
      kind: assocMatch[1].toUpperCase(),
      target: assocMatch[2],
      alias: assocMatch[3]
    });
  }

  const bodyMatch = source.match(/\{([\s\S]*)\}/);
  const fields = [];
  if (bodyMatch) {
    const lines = bodyMatch[1].split('\n');
    for (const rawLine of lines) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line || line.startsWith('@') || line.startsWith('/*') || line.startsWith('*') || line.startsWith('_')) {
        continue;
      }
      // Match: [key] col [as Alias] [: type] [,|;]
      const fieldMatch = line.match(/^(key\s+)?([a-zA-Z0-9_.]+)(?:\s+as\s+([a-zA-Z0-9_]+))?(?:\s*:\s*([^;]+?))?\s*[,;]?$/i);
      if (!fieldMatch) continue;
      const isKey = Boolean(fieldMatch[1]);
      const rawCol = fieldMatch[2];
      const alias = fieldMatch[3] || rawCol.split('.').pop();
      if (!alias || /^(association|composition|redirected|virtual)$/i.test(rawCol)) continue;
      const typeInfo = normalizeAbapType(fieldMatch[4] || '');
      fields.push({
        name: alias,
        sourceColumn: rawCol,
        isKey,
        isMandatory: isKey,
        ...typeInfo
      });
    }
  }

  return {
    objectType: 'DDLS',
    entityName,
    isRoot,
    sourceObject,
    fields,
    associations
  };
}

/**
 * Parses raw ABAP Dictionary table DDL source (.tabl.asddls) into structured table metadata.
 */
export function parseDdicTableSource(ddlText = '', fallbackName = 'ZTABLE') {
  const source = String(ddlText || '');
  const tableMatch = source.match(/define\s+table\s+([a-zA-Z0-9_]+)/i);
  const tableName = (tableMatch?.[1] || fallbackName).toUpperCase();

  const bodyMatch = source.match(/\{([\s\S]*)\}/);
  const fields = [];
  if (bodyMatch) {
    const lines = bodyMatch[1].split('\n');
    for (const rawLine of lines) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line || line.startsWith('@') || line.startsWith('include ')) continue;
      const fieldMatch = line.match(/^(key\s+)?([a-zA-Z0-9_]+)\s*:\s*([^;]+);/i);
      if (!fieldMatch) continue;
      const isKey = Boolean(fieldMatch[1]);
      const name = fieldMatch[2];
      if (name.toLowerCase() === 'client') continue;
      const rawType = fieldMatch[3].replace(/\s+not\s+null/i, '').trim();
      const typeInfo = normalizeAbapType(rawType);
      fields.push({
        name,
        isKey,
        isMandatory: isKey || /not\s+null/i.test(fieldMatch[3]),
        ...typeInfo
      });
    }
  }

  return {
    objectType: 'TABL',
    tableName,
    fields
  };
}

export class SapAdtReadAdapter {
  constructor(adapter = btpDestinationAdapter) {
    this.adapter = adapter;
    this.cache = new Map();
  }

  async _executeReadOnlyGet(path) {
    const method = 'GET';
    if (!ALLOWED_READ_METHODS.has(method)) {
      throw new Error(`SAP_SAFETY_VIOLATION: HTTP method "${method}" is forbidden on SAP S21.`);
    }
    return this.adapter.executeRequest({
      path,
      method,
      headers: { Accept: 'text/plain, application/xml, */*' }
    });
  }

  /**
   * Fetches and parses a CDS Data Definition (DDLS) source from SAP via read-only ADT GET.
   */
  async fetchCdsSource(cdsName = '') {
    const clean = String(cdsName || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!clean) {
      return { success: false, statusCode: 'INVALID_INPUT', errorMessage: 'CDS view name is required.' };
    }
    const cacheKey = `DDLS:${clean}`;
    if (this.cache.has(cacheKey)) {
      return { ...this.cache.get(cacheKey), fromCache: true };
    }

    const path = `/sap/bc/adt/ddic/ddl/sources/${encodeURIComponent(clean)}/source/main`;
    const response = await this._executeReadOnlyGet(path);
    if (!response.success) {
      return {
        success: false,
        objectName: clean.toUpperCase(),
        statusCode: response.statusCode || 'ADT_CDS_FETCH_FAILED',
        httpStatus: response.httpStatus || 502,
        errorMessage: response.errorMessage || `Failed to fetch CDS source for ${clean}`
      };
    }

    const rawSource = typeof response.data === 'string' ? response.data : String(response.data || '');
    const parsed = parseCdsDdlSource(rawSource, clean.toUpperCase());
    const result = {
      success: true,
      objectType: 'DDLS',
      objectName: parsed.entityName,
      path,
      rawSource,
      parsed,
      provenance: 'LIVE_SAP_S21_ADT_READ'
    };
    this.cache.set(cacheKey, result);
    return result;
  }

  /**
   * Fetches and parses an ABAP Dictionary table definition from SAP via read-only ADT GET.
   */
  async fetchDdicTableSource(tableName = '') {
    const clean = String(tableName || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!clean) {
      return { success: false, statusCode: 'INVALID_INPUT', errorMessage: 'Table name is required.' };
    }
    const cacheKey = `TABL:${clean}`;
    if (this.cache.has(cacheKey)) {
      return { ...this.cache.get(cacheKey), fromCache: true };
    }

    const path = `/sap/bc/adt/ddic/tables/${encodeURIComponent(clean)}/source/main`;
    const response = await this._executeReadOnlyGet(path);
    if (!response.success) {
      return {
        success: false,
        objectName: clean.toUpperCase(),
        statusCode: response.statusCode || 'ADT_TABLE_FETCH_FAILED',
        httpStatus: response.httpStatus || 502,
        errorMessage: response.errorMessage || `Failed to fetch DDIC table source for ${clean}`
      };
    }

    const rawSource = typeof response.data === 'string' ? response.data : String(response.data || '');
    const parsed = parseDdicTableSource(rawSource, clean.toUpperCase());
    const result = {
      success: true,
      objectType: 'TABL',
      objectName: parsed.tableName,
      path,
      rawSource,
      parsed,
      provenance: 'LIVE_SAP_S21_ADT_READ'
    };
    this.cache.set(cacheKey, result);
    return result;
  }

  /**
   * Converts parsed CDS/DDIC objects into canonical Fiorify dataModelSpec entities.
   */
  toDataModelEntities(parsedObjects = []) {
    return parsedObjects.map((obj, idx) => {
      const name = obj.entityName || obj.tableName || `Entity${idx + 1}`;
      const isRoot = obj.isRoot !== undefined ? obj.isRoot : idx === 0;
      return {
        entityId: `ENT-ADT-${idx + 1}`,
        name,
        businessName: name.replace(/^Z[IC]?_/i, ''),
        entityType: isRoot ? 'ROOT' : 'CHILD',
        isRoot,
        tableName: obj.tableName || obj.sourceObject || name.toUpperCase().slice(0, 16),
        fields: obj.fields || [],
        provenance: 'LIVE_SAP_S21_ADT_READ'
      };
    });
  }
}

export const defaultSapAdtReadAdapter = new SapAdtReadAdapter();
