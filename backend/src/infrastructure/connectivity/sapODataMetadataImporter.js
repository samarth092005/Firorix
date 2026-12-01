/**
 * FioriX — Sprint 6B: SAP OData V2/V4 Discovery & CAP External Service Importer
 *
 * Deterministically:
 * - Discovers services from SAP Gateway Catalog (/IWFND/CATALOGSERVICE;v=2)
 * - Retrieves & parses OData V2 and OData V4 $metadata EDMX XML
 * - Translates supported entities, keys, properties, types, and associations into
 *   CAP-compatible `srv/external/<Service>.cds` and compiled `srv/external/<Service>.csn`
 * - Reports unsupported EDMX constructs without inventing missing metadata
 *
 * Strictly read-only (GET only). Never exposes credentials in source metadata.
 */

import { createRequire } from 'node:module';
import { defaultSapConnectivityProvider } from './sapConnectivityProvider.js';
import { sanitizeErrorMessage } from '../../adapters/btpDestinationAdapter.js';

const require = createRequire(import.meta.url);
const cds = require('@sap/cds');

const EDM_TO_CAP_TYPE = Object.freeze({
  'Edm.String': (p) => `String(${Math.max(1, Math.min(5000, Number(p.maxLength) || 255))})`,
  'Edm.Guid': () => 'UUID',
  'Edm.Int16': () => 'Integer',
  'Edm.Int32': () => 'Integer',
  'Edm.Int64': () => 'Int64',
  'Edm.Decimal': (p) => `Decimal(${Number(p.precision) || 15}, ${Number.isFinite(Number(p.scale)) ? Number(p.scale) : 2})`,
  'Edm.Double': () => 'Double',
  'Edm.Single': () => 'Double',
  'Edm.Boolean': () => 'Boolean',
  'Edm.Date': () => 'Date',
  'Edm.DateTime': () => 'DateTime',
  'Edm.DateTimeOffset': () => 'Timestamp',
  'Edm.Time': () => 'Time',
  'Edm.TimeOfDay': () => 'Time',
  'Edm.Byte': () => 'Integer',
  'Edm.SByte': () => 'Integer'
});

function parseXmlAttributes(attrStr = '') {
  const attrs = {};
  const re = /([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = m[2] !== undefined ? m[2] : m[3];
  }
  return attrs;
}

function sanitizeSourceUrl(rawUrl = '') {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return sanitizeErrorMessage(String(rawUrl));
  }
}

export class SapODataMetadataImporter {
  constructor(options = {}) {
    this.provider = options.provider || defaultSapConnectivityProvider;
  }

  /**
   * Discovers OData services from SAP Gateway Catalog (strictly read-only GET).
   */
  async discoverGatewayServices(options = {}) {
    const catalogPath =
      options.gatewayCatalogPath ||
      '/sap/opu/odata/IWFND/CATALOGSERVICE;v=2/ServiceCollection?$format=json';
    const res = await this.provider.executeQuery(catalogPath, {
      ...options,
      method: 'GET'
    });

    if (!res.success) {
      return {
        success: false,
        statusCode: res.statusCode || 'CONNECTIVITY_FAILED',
        errorMessage: res.errorMessage || 'Failed to query SAP Gateway Catalog.',
        services: []
      };
    }

    const rawResults = res.data?.d?.results || res.data?.value || [];
    const services = rawResults.map((item) => ({
      technicalName: item.TechnicalServiceName || item.ID || item.Name,
      serviceVersion: item.TechnicalServiceVersion || '0001',
      title: item.Title || item.Description || item.TechnicalServiceName || '',
      serviceUrl: item.ServiceUrl || `/sap/opu/odata/sap/${item.TechnicalServiceName}/`,
      metadataUrl: item.MetadataUrl || `/sap/opu/odata/sap/${item.TechnicalServiceName}/$metadata`,
      odataVersion: String(item.ODataVersion || (String(item.ServiceUrl || '').includes('odata4') ? '4.0' : '2.0'))
    }));

    return {
      success: true,
      count: services.length,
      services
    };
  }

  /**
   * Deterministically parses OData V2 or V4 $metadata EDMX XML.
   */
  parseEdmxMetadata(edmxXml, sourceMeta = {}) {
    if (!edmxXml || typeof edmxXml !== 'string' || !edmxXml.includes('<edmx:Edmx')) {
      const err = new Error('Invalid EDMX metadata: missing <edmx:Edmx root element.');
      err.code = 'INVALID_EDMX';
      throw err;
    }

    const edmxAttrs = parseXmlAttributes((edmxXml.match(/<edmx:Edmx\s+([^>]+)>/) || [])[1] || '');
    const isV4 = edmxAttrs.Version === '4.0' || edmxXml.includes('http://docs.oasis-open.org/odata/ns/edm');
    const odataVersion = isV4 ? '4.0' : '2.0';

    const schemaMatch = edmxXml.match(/<Schema\s+([^>]+)>([\s\S]*?)<\/Schema>/);
    if (!schemaMatch) {
      const err = new Error('Invalid EDMX metadata: missing <Schema> block.');
      err.code = 'INVALID_EDMX';
      throw err;
    }
    const schemaAttrs = parseXmlAttributes(schemaMatch[1]);
    const namespace = schemaAttrs.Namespace || 'SAP_SERVICE';
    const schemaBody = schemaMatch[2];

    const findings = [];
    const entityTypes = [];
    const entitySets = [];
    const associations = new Map();

    // Detect unsupported constructs explicitly
    if (/<ComplexType\b/i.test(schemaBody)) {
      findings.push({
        code: 'UNSUPPORTED_COMPLEX_TYPE',
        severity: 'WARNING',
        message: 'EDMX contains <ComplexType> definitions; complex properties will fall back to String unless flattened.'
      });
    }
    if (/HasStream\s*=\s*["']true["']/i.test(schemaBody)) {
      findings.push({
        code: 'UNSUPPORTED_MEDIA_STREAM',
        severity: 'WARNING',
        message: 'EDMX contains media stream entity (HasStream=true); binary stream handling is not auto-generated.'
      });
    }
    if (/<FunctionImport\b|<ActionImport\b|<Function\b|<Action\b/i.test(schemaBody)) {
      findings.push({
        code: 'UNSUPPORTED_FUNCTION_OR_ACTION_IMPORT',
        severity: 'INFO',
        message: 'EDMX contains FunctionImport/ActionImport definitions; inspect separately before exposing.'
      });
    }

    // Parse V2 Associations
    const assocRegex = /<Association\s+([^>]+)>([\s\S]*?)<\/Association>/g;
    let assocMatch;
    while ((assocMatch = assocRegex.exec(schemaBody)) !== null) {
      const aAttrs = parseXmlAttributes(assocMatch[1]);
      const aBody = assocMatch[2];
      const ends = [];
      const endRegex = /<End\s+([^>]+?)\/?>/g;
      let endMatch;
      while ((endMatch = endRegex.exec(aBody)) !== null) {
        ends.push(parseXmlAttributes(endMatch[1]));
      }
      associations.set(`${namespace}.${aAttrs.Name}`, { name: aAttrs.Name, ends });
      associations.set(aAttrs.Name, { name: aAttrs.Name, ends });
    }

    // Parse EntityTypes
    const etRegex = /<EntityType\s+([^>]+)>([\s\S]*?)<\/EntityType>/g;
    let etMatch;
    while ((etMatch = etRegex.exec(schemaBody)) !== null) {
      const etAttrs = parseXmlAttributes(etMatch[1]);
      const etBody = etMatch[2];

      // Keys
      const keys = [];
      const keyBlock = (etBody.match(/<Key>([\s\S]*?)<\/Key>/) || [])[1] || '';
      const propRefRe = /<PropertyRef\s+([^>]+?)\/?>/g;
      let prMatch;
      while ((prMatch = propRefRe.exec(keyBlock)) !== null) {
        const prAttrs = parseXmlAttributes(prMatch[1]);
        if (prAttrs.Name) keys.push(prAttrs.Name);
      }

      if (keys.length === 0) {
        findings.push({
          code: 'EDMX_MISSING_KEY',
          severity: 'WARNING',
          entity: etAttrs.Name,
          message: `EntityType "${etAttrs.Name}" has no <Key> definition in EDMX.`
        });
      }

      // Properties
      const properties = [];
      const propRe = /<Property\s+([^>]+?)(?:\/>|>[\s\S]*?<\/Property>)/g;
      let pMatch;
      while ((pMatch = propRe.exec(etBody)) !== null) {
        const pAttrs = parseXmlAttributes(pMatch[1]);
        if (!pAttrs.Name) continue;
        const edmType = pAttrs.Type || 'Edm.String';
        const capMapper = EDM_TO_CAP_TYPE[edmType];
        if (!capMapper) {
          findings.push({
            code: 'UNSUPPORTED_EDM_TYPE',
            severity: 'WARNING',
            entity: etAttrs.Name,
            message: `Property "${etAttrs.Name}.${pAttrs.Name}" uses unsupported type "${edmType}"; mapped to String(255).`
          });
        }
        properties.push({
          name: pAttrs.Name,
          edmType,
          capType: capMapper
            ? capMapper({
                maxLength: pAttrs.MaxLength,
                precision: pAttrs.Precision,
                scale: pAttrs.Scale
              })
            : 'String(255)',
          nullable: pAttrs.Nullable !== 'false',
          isKey: keys.includes(pAttrs.Name),
          maxLength: pAttrs.MaxLength ? Number(pAttrs.MaxLength) : null,
          precision: pAttrs.Precision ? Number(pAttrs.Precision) : null,
          scale: pAttrs.Scale !== undefined ? Number(pAttrs.Scale) : null
        });
      }

      // NavigationProperties
      const navigationProperties = [];
      const navRe = /<NavigationProperty\s+([^>]+?)(?:\/>|>[\s\S]*?<\/NavigationProperty>)/g;
      let nMatch;
      while ((nMatch = navRe.exec(etBody)) !== null) {
        const nAttrs = parseXmlAttributes(nMatch[1]);
        let targetEntity = null;
        let isMany = false;

        if (isV4 && nAttrs.Type) {
          const colMatch = nAttrs.Type.match(/^Collection\(([^)]+)\)$/);
          isMany = Boolean(colMatch);
          targetEntity = (colMatch ? colMatch[1] : nAttrs.Type).split('.').pop();
        } else if (nAttrs.Relationship) {
          const assoc = associations.get(nAttrs.Relationship);
          const toEnd = assoc?.ends?.find((e) => e.Role === nAttrs.ToRole);
          if (toEnd) {
            targetEntity = String(toEnd.Type || '').split('.').pop();
            isMany = toEnd.Multiplicity === '*';
          }
        }

        navigationProperties.push({
          name: nAttrs.Name,
          targetEntity,
          isMany,
          partner: nAttrs.Partner || null
        });
      }

      entityTypes.push({
        name: etAttrs.Name,
        keys,
        properties,
        navigationProperties
      });
    }

    // Parse EntityContainer / EntitySets
    const ecMatch = schemaBody.match(/<EntityContainer\s+([^>]+)>([\s\S]*?)<\/EntityContainer>/);
    const entityContainerName = ecMatch ? parseXmlAttributes(ecMatch[1]).Name || 'Container' : 'Container';
    if (ecMatch) {
      const esRe = /<EntitySet\s+([^>]+?)(?:\/>|>[\s\S]*?<\/EntitySet>)/g;
      let esMatch;
      while ((esMatch = esRe.exec(ecMatch[2])) !== null) {
        const esAttrs = parseXmlAttributes(esMatch[1]);
        if (esAttrs.Name && esAttrs.EntityType) {
          entitySets.push({
            name: esAttrs.Name,
            entityType: esAttrs.EntityType.split('.').pop()
          });
        }
      }
    }

    return {
      odataVersion,
      namespace,
      entityContainerName,
      entityTypes,
      entitySets,
      findings,
      sourceMetadata: {
        serviceName: sourceMeta.serviceName || namespace,
        sourceUrl: sanitizeSourceUrl(sourceMeta.sourceUrl),
        destinationName: sourceMeta.destinationName || null,
        importedAt: new Date().toISOString()
      }
    };
  }

  /**
   * Translates parsed EDMX metadata into `srv/external/<Service>.cds` and compiled `.csn`.
   */
  generateCapExternalService(parsedMetadata, options = {}) {
    const rawName = options.serviceName || parsedMetadata.sourceMetadata?.serviceName || parsedMetadata.namespace || 'SAP_EXTERNAL_SRV';
    const serviceName = String(rawName).replace(/[^A-Za-z0-9_]/g, '_');
    const entityTypeByName = new Map(parsedMetadata.entityTypes.map((e) => [e.name, e]));

    const lines = [];
    lines.push(`// Imported from SAP S/4HANA OData v${parsedMetadata.odataVersion}`);
    lines.push(`// @sap-service: ${serviceName}`);
    lines.push(`// @odata-version: ${parsedMetadata.odataVersion}`);
    if (parsedMetadata.sourceMetadata?.sourceUrl) {
      lines.push(`// @source-url: ${parsedMetadata.sourceMetadata.sourceUrl}`);
    }
    lines.push(`// @imported-at: ${parsedMetadata.sourceMetadata?.importedAt}`);
    lines.push(`namespace ${serviceName};`);
    lines.push('');

    for (const et of parsedMetadata.entityTypes) {
      lines.push(`@(cds.external: true)`);
      lines.push(`entity ${et.name} {`);
      if (et.properties.length === 0) {
        lines.push(`  key ID : UUID;`);
      } else {
        for (const prop of et.properties) {
          const keyPrefix = prop.isKey ? 'key ' : '';
          lines.push(`  ${keyPrefix}${prop.name} : ${prop.capType};`);
        }
      }
      for (const nav of et.navigationProperties) {
        if (nav.targetEntity && entityTypeByName.has(nav.targetEntity)) {
          lines.push(`  ${nav.name} : Association to ${nav.isMany ? 'many ' : ''}${nav.targetEntity};`);
        }
      }
      lines.push(`}`);
      lines.push('');
    }

    const cdsContent = lines.join('\n');
    const cdsFilePath = `srv/external/${serviceName}.cds`;
    const csnFilePath = `srv/external/${serviceName}.csn`;

    const csn = cds.compile({ [cdsFilePath]: cdsContent });

    return {
      serviceName,
      odataVersion: parsedMetadata.odataVersion,
      cdsFilePath,
      cdsContent,
      csnFilePath,
      csnContent: JSON.stringify(csn, null, 2),
      csn,
      findings: parsedMetadata.findings,
      sourceMetadata: parsedMetadata.sourceMetadata
    };
  }

  /**
   * Fetches $metadata from SAP (read-only GET) and generates CAP external service artifacts.
   */
  async importServiceFromSap(servicePath, options = {}) {
    const cleanPath = servicePath.endsWith('$metadata')
      ? servicePath
      : `${servicePath.replace(/\/+$/, '')}/$metadata`;
    const res = await this.provider.executeQuery(cleanPath, {
      ...options,
      method: 'GET',
      headers: { Accept: 'application/xml', ...(options.headers || {}) }
    });

    if (!res.success) {
      return {
        success: false,
        statusCode: res.statusCode || 'CONNECTIVITY_FAILED',
        errorMessage: res.errorMessage || `Failed to fetch $metadata from ${cleanPath}.`
      };
    }

    const xml = typeof res.data === 'string' ? res.data : String(res.data || '');
    const parsed = this.parseEdmxMetadata(xml, {
      serviceName: options.serviceName,
      sourceUrl: cleanPath,
      destinationName: options.destinationName
    });
    const externalService = this.generateCapExternalService(parsed, options);
    return {
      success: true,
      parsed,
      externalService
    };
  }
}

export const defaultSapODataMetadataImporter = new SapODataMetadataImporter();
