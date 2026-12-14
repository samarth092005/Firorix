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

export function extractAbapIncludes(abapSource = '') {
  const includes = new Set();
  const lines = String(abapSource || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('*') || trimmed.startsWith('"')) continue;
    const match = trimmed.match(/^INCLUDE\s+([a-zA-Z0-9_\/<>]+)\s*\./i);
    if (match?.[1]) {
      includes.add(match[1].toUpperCase());
    }
  }
  return [...includes];
}

const ABAP_NON_TABLE_KEYWORDS = new Set([
  'TABLE', 'SCREEN', 'MEMORY', 'DATABASE', 'SHARED', 'STRING', 'XSTRING', 'CHAR', 'NUMC', 'DEC',
  'INT1', 'INT2', 'INT4', 'INT8', 'FLTP', 'FLOAT', 'PACKED', 'DATS', 'TIMS', 'UTCLONG', 'CURR',
  'QUAN', 'CUKY', 'UNIT', 'ABAP_BOOL', 'FLAG', 'BOOLE_D', 'XFELD', 'SY', 'SYST', 'SPACE', 'LINE',
  'VALUE', 'REF', 'DATA', 'ANY', 'OBJECT', 'STANDARD', 'SORTED', 'HASHED', 'INDEX', 'HEADER',
  'INTO', 'WHERE', 'AND', 'OR', 'NOT', 'SINGLE', 'UP', 'ENDSELECT', 'CORRESPONDING', 'FIELDS'
]);

/**
 * Extracts custom Z/Y (or all when customOnly=false) table names referenced in ABAP source.
 */
export function extractReferencedTables(abapSource = '', { customOnly = true } = {}) {
  const tables = new Set();
  const source = String(abapSource || '')
    .split(/\r?\n/)
    .filter((l) => {
      const t = l.trim();
      return t && !t.startsWith('*') && !t.startsWith('"');
    })
    .join('\n');

  const addIfValid = (raw) => {
    const name = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_\/]/g, '');
    if (!name || name.length < 2) return;
    if (ABAP_NON_TABLE_KEYWORDS.has(name)) return;
    if (customOnly && !/^[ZY]/.test(name)) return;
    tables.add(name);
  };

  // TABLES: table1, table2.
  const tablesBlockRegex = /\bTABLES\s*:?\s*([^.]+)\./gi;
  let m;
  while ((m = tablesBlockRegex.exec(source)) !== null) {
    for (const part of m[1].split(',')) {
      addIfValid(part.trim().split(/\s+/)[0]);
    }
  }

  // SELECT ... FROM table / JOIN table / UPDATE table / INSERT table / MODIFY table / DELETE FROM table
  const sqlTableRegex = /\b(?:FROM|JOIN|UPDATE|INSERT\s+INTO|INSERT|MODIFY|DELETE\s+FROM)\s+([A-Z][A-Z0-9_\/]{1,29})\b/gi;
  while ((m = sqlTableRegex.exec(source)) !== null) {
    addIfValid(m[1]);
  }

  // DATA ... TYPE/LIKE table
  const typeTableRegex = /\b(?:TYPE|LIKE)\s+(?:STANDARD\s+TABLE\s+OF\s+|TABLE\s+OF\s+)?([A-Z][A-Z0-9_\/]{1,29})\b/gi;
  while ((m = typeTableRegex.exec(source)) !== null) {
    addIfValid(m[1]);
  }

  return [...tables];
}

/**
 * Parses ADT quickSearch XML response for objectReference entries.
 */
export function parseAdtSearchResponse(xmlText = '') {
  const xml = String(xmlText || '');
  const refs = [];
  const refRegex = /<adtcore:objectReference\b([^>]*)\/?>/gi;
  let match;
  while ((match = refRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const getAttr = (attrName) => {
      const am = attrs.match(new RegExp(`\\b${attrName}="([^"]*)"`, 'i'));
      return am ? am[1] : null;
    };
    refs.push({
      uri: getAttr('adtcore:uri'),
      type: getAttr('adtcore:type'),
      name: getAttr('adtcore:name'),
      packageName: getAttr('adtcore:packageName'),
      description: getAttr('adtcore:description')
    });
  }
  return refs;
}

/**
 * Parses ADT Transaction (TRAN) XML metadata into program, screen, package, and auth object.
 */
export function parseAdtTransactionXml(xmlText = '', fallbackTcode = '') {
  const xml = String(xmlText || '');
  // Extract root element attributes (skip XML declaration <?xml ...?>)
  const rootMatch = xml.match(/<(?!\?|!)(?:[a-zA-Z0-9_]+:)?(?:abapTransaction|transaction|[a-zA-Z0-9_]+)\b([^>]*)>/i);
  const rootAttrs = rootMatch ? rootMatch[1] : '';

  const getRootAttr = (attrName) => {
    const m = rootAttrs.match(new RegExp(`(?:^|\\s)${attrName}="([^"]*)"`, 'i'));
    return m ? m[1].trim() : null;
  };
  const getAttr = (attrName) => {
    const rootVal = getRootAttr(attrName);
    if (rootVal) return rootVal;
    const m = xml.match(new RegExp(`(?:^|\\s)${attrName}="([^"]*)"`, 'i'));
    return m ? m[1].trim() : null;
  };
  const getTag = (tagName) => {
    const m = xml.match(new RegExp(`<(?:[a-zA-Z0-9_]+:)?${tagName}[^>]*>([^<]*)<\\/(?:[a-zA-Z0-9_]+:)?${tagName}>`, 'i'));
    return m ? m[1].trim() : null;
  };

  const rawProgram = getRootAttr('program')
    || getRootAttr('pgmna')
    || getRootAttr('abapProgram')
    || getTag('program')
    || getTag('abapProgram')
    || getTag('pgmna')
    || '';

  return {
    tcode: (getRootAttr('adtcore:name') || fallbackTcode || '').toUpperCase(),
    description: getRootAttr('adtcore:description') || getTag('description') || null,
    packageName: getRootAttr('adtcore:packageName') || getAttr('adtcore:packageName') || getTag('packageName') || null,
    programName: rawProgram.toUpperCase() || null,
    screenNumber: getRootAttr('screen') || getRootAttr('dynpro') || getTag('screen') || getTag('dynpro') || null,
    authObject: getRootAttr('authorizationObject') || getTag('authorizationObject') || null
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
   * Searches SAP ADT repository for a Transaction (TRAN) by name via read-only GET.
   */
  async searchTransaction(tcode = '') {
    const clean = String(tcode || '').trim().toUpperCase().replace(/[^A-Z0-9_\/\-]/g, '');
    if (!clean) {
      return { success: false, statusCode: 'INVALID_INPUT', errorMessage: 'Transaction code is required.' };
    }
    const cacheKey = `TRAN_SEARCH:${clean}`;
    if (this.cache.has(cacheKey)) {
      return { ...this.cache.get(cacheKey), fromCache: true };
    }

    const path = `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${encodeURIComponent(clean)}&objectType=TRAN`;
    const response = await this._executeReadOnlyGet(path);
    if (!response.success) {
      return {
        success: false,
        tcode: clean,
        statusCode: response.statusCode || 'ADT_TRAN_SEARCH_FAILED',
        httpStatus: response.httpStatus || 502,
        errorMessage: response.errorMessage || `Failed to search transaction ${clean}`
      };
    }

    const xml = typeof response.data === 'string' ? response.data : String(response.data || '');
    const refs = parseAdtSearchResponse(xml);
    const exactMatch = refs.find((r) => String(r.name || '').trim().toUpperCase() === clean) || null;
    const result = {
      success: Boolean(exactMatch),
      tcode: clean,
      found: Boolean(exactMatch),
      match: exactMatch,
      candidates: refs,
      path,
      provenance: 'LIVE_SAP_S21_ADT_READ'
    };
    if (result.success) {
      this.cache.set(cacheKey, result);
    }
    return result;
  }

  /**
   * Fetches Transaction (TRAN) metadata (program, screen, package, auth object) via read-only ADT GET.
   */
  async fetchTransactionMetadata(tcode = '', explicitUri = null) {
    const clean = String(tcode || '').trim().toUpperCase().replace(/[^A-Z0-9_\/\-]/g, '');
    if (!clean) {
      return { success: false, statusCode: 'INVALID_INPUT', errorMessage: 'Transaction code is required.' };
    }
    const cacheKey = `TRAN_META:${clean}`;
    if (this.cache.has(cacheKey)) {
      return { ...this.cache.get(cacheKey), fromCache: true };
    }

    let targetUri = explicitUri;
    let searchMatch = null;
    if (!targetUri) {
      const searchRes = await this.searchTransaction(clean);
      if (!searchRes.success) {
        return {
          success: false,
          tcode: clean,
          statusCode: searchRes.statusCode || 'TRAN_NOT_FOUND',
          httpStatus: searchRes.httpStatus || 404,
          errorMessage: searchRes.errorMessage || `Transaction ${clean} not found in S21.`
        };
      }
      searchMatch = searchRes.match;
      targetUri = searchMatch?.uri || `/sap/bc/adt/vit/wb/object_type/trant/object_name/${encodeURIComponent(clean.toLowerCase())}`;
    }

    const response = await this._executeReadOnlyGet(targetUri);
    if (!response.success) {
      // Fallback: return what quickSearch already gave us with a warning
      if (searchMatch) {
        return {
          success: true,
          tcode: clean,
          metadata: {
            tcode: clean,
            description: searchMatch.description || null,
            packageName: searchMatch.packageName || null,
            programName: null,
            screenNumber: null,
            authObject: null
          },
          uri: targetUri,
          partial: true,
          warning: response.errorMessage || `Transaction detail XML unavailable at ${targetUri}`,
          provenance: 'LIVE_SAP_S21_ADT_READ'
        };
      }
      return {
        success: false,
        tcode: clean,
        statusCode: response.statusCode || 'ADT_TRAN_META_FAILED',
        httpStatus: response.httpStatus || 502,
        errorMessage: response.errorMessage || `Failed to fetch transaction metadata for ${clean}`
      };
    }

    const xml = typeof response.data === 'string' ? response.data : String(response.data || '');
    const parsed = parseAdtTransactionXml(xml, clean);
    if (!parsed.description && searchMatch?.description) parsed.description = searchMatch.description;
    if (!parsed.packageName && searchMatch?.packageName) parsed.packageName = searchMatch.packageName;

    const result = {
      success: true,
      tcode: clean,
      uri: targetUri,
      metadata: parsed,
      rawXml: xml,
      provenance: 'LIVE_SAP_S21_ADT_READ'
    };
    if (result.success && !result.partial && parsed.programName) {
      this.cache.set(cacheKey, result);
    }
    return result;
  }

  /**
   * Fetches ABAP Program source (/sap/bc/adt/programs/programs/<prog>/source/main) via read-only ADT GET.
   */
  async fetchProgramSource(programName = '', options = {}) {
    const clean = String(programName || '').trim().toLowerCase().replace(/[^a-z0-9_\/]/g, '');
    if (!clean) {
      return { success: false, statusCode: 'INVALID_INPUT', errorMessage: 'Program name is required.' };
    }
    const customOnly = options.customOnly !== false;
    const cacheKey = `PROG:${clean}:${customOnly ? 'ZY' : 'ALL'}`;
    if (this.cache.has(cacheKey)) {
      return { ...this.cache.get(cacheKey), fromCache: true };
    }

    const path = `/sap/bc/adt/programs/programs/${encodeURIComponent(clean)}/source/main`;
    const response = await this._executeReadOnlyGet(path);
    if (!response.success) {
      return {
        success: false,
        objectName: clean.toUpperCase(),
        statusCode: response.statusCode || 'ADT_PROG_FETCH_FAILED',
        httpStatus: response.httpStatus || 502,
        errorMessage: response.errorMessage || `Failed to fetch program source for ${clean}`
      };
    }

    const rawSource = typeof response.data === 'string' ? response.data : String(response.data || '');
    const includes = extractAbapIncludes(rawSource);
    const referencedTables = extractReferencedTables(rawSource, { customOnly });
    const result = {
      success: true,
      objectType: 'PROG',
      objectName: clean.toUpperCase(),
      path,
      rawSource,
      lineCount: rawSource ? rawSource.split(/\r?\n/).length : 0,
      includes,
      referencedTables,
      provenance: 'LIVE_SAP_S21_ADT_READ'
    };
    this.cache.set(cacheKey, result);
    return result;
  }

  /**
   * Fetches ABAP Include source (/sap/bc/adt/programs/includes/<inc>/source/main) via read-only ADT GET.
   */
  async fetchIncludeSource(includeName = '', options = {}) {
    const clean = String(includeName || '').trim().toLowerCase().replace(/[^a-z0-9_\/]/g, '');
    if (!clean) {
      return { success: false, statusCode: 'INVALID_INPUT', errorMessage: 'Include name is required.' };
    }
    const customOnly = options.customOnly !== false;
    const cacheKey = `INCL:${clean}:${customOnly ? 'ZY' : 'ALL'}`;
    if (this.cache.has(cacheKey)) {
      return { ...this.cache.get(cacheKey), fromCache: true };
    }

    const path = `/sap/bc/adt/programs/includes/${encodeURIComponent(clean)}/source/main`;
    const response = await this._executeReadOnlyGet(path);
    if (!response.success) {
      return {
        success: false,
        objectName: clean.toUpperCase(),
        statusCode: response.statusCode || 'ADT_INCLUDE_FETCH_FAILED',
        httpStatus: response.httpStatus || 502,
        errorMessage: response.errorMessage || `Failed to fetch include source for ${clean}`
      };
    }

    const rawSource = typeof response.data === 'string' ? response.data : String(response.data || '');
    const referencedTables = extractReferencedTables(rawSource, { customOnly });
    const result = {
      success: true,
      objectType: 'INCL',
      objectName: clean.toUpperCase(),
      path,
      rawSource,
      lineCount: rawSource ? rawSource.split(/\r?\n/).length : 0,
      referencedTables,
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
