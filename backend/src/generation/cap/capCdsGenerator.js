/**
 * FioriX — SAP CAP CDS Generator (Sprint 3B)
 *
 * Deterministically transforms a persisted, approved domainModelSpec into
 * SAP CAP CDS (`db/schema.cds`) with full requirement & provenance traceability.
 *
 * Strictly CAP-only (no ABAP/RAP). Never invents missing business fields.
 */

import crypto from 'node:crypto';
import { computeSha256 } from '../abap/abapArtifactContract.js';

const safeScale = (val, def = 2) => (val !== undefined && val !== null && Number.isFinite(Number(val)) ? Number(val) : def);

const TYPE_MAP = Object.freeze({
  String: (attr) => `String(${Math.max(1, Math.min(5000, Number(attr.length) || 40))})`,
  Integer: () => 'Integer',
  Int64: () => 'Int64',
  Decimal: (attr) => `Decimal(${Number(attr.precision) || 15}, ${safeScale(attr.scale, 2)})`,
  Date: () => 'Date',
  Time: () => 'Time',
  Timestamp: () => 'Timestamp',
  DateTime: () => 'DateTime',
  Boolean: () => 'Boolean',
  UUID: () => 'UUID',
  LargeString: () => 'LargeString',
  // Map legacy ABAP-style type hints cleanly to CAP CDS types
  'abap.char': (attr) => `String(${Math.max(1, Math.min(5000, Number(attr.length) || 40))})`,
  'abap.numc': (attr) => `String(${Math.max(1, Math.min(255, Number(attr.length) || 10))})`,
  'abap.int4': () => 'Integer',
  'abap.int8': () => 'Int64',
  'abap.dec': (attr) => `Decimal(${Number(attr.precision) || 15}, ${safeScale(attr.scale, 2)})`,
  'abap.curr': (attr) => `Decimal(${Number(attr.precision) || 15}, ${safeScale(attr.scale, 2)})`,
  'abap.quan': (attr) => `Decimal(${Number(attr.precision) || 13}, ${safeScale(attr.scale, 3)})`,
  'abap.cuky': () => 'String(5)',
  'abap.unit': () => 'String(3)',
  'abap.dats': () => 'Date',
  'abap.tims': () => 'Time',
  'abap.utclong': () => 'Timestamp',
  'abap.boolean': () => 'Boolean',
  sysuuid_x16: () => 'UUID'
});

export function sanitizeCdsIdentifier(raw, fallback = 'Entity') {
  const clean = String(raw || fallback).replace(/[^A-Za-z0-9_]/g, '_');
  if (!clean || /^[0-9]/.test(clean)) return `${fallback}_${clean}`;
  return clean;
}

export function mapToCapCdsType(attr = {}) {
  const rawType = String(attr.type || 'String');
  const mapper = TYPE_MAP[rawType] || TYPE_MAP[rawType.toLowerCase()];
  if (mapper) return mapper(attr);
  return 'String(40)';
}

function normalizeCardinality(rawCard = '0..*') {
  const cleaned = String(rawCard || '0..*').replace(/[\[\]\s]/g, '');
  if (cleaned === '1..1' || cleaned === '1') return 'one';
  if (cleaned === '0..1') return 'one';
  if (cleaned === '0..*' || cleaned === '1..*' || cleaned === '*') return 'many';
  return 'many';
}

export class CapCdsGenerator {
  /**
   * Generates `db/schema.cds` artifact from `project.domainModelSpec`.
   *
   * @param {Object} project
   * @param {Object} domainModelSpec
   * @returns {{ artifacts: Array<Object>, warnings: Array<Object> }}
   */
  generate(project, domainModelSpec) {
    if (!domainModelSpec || !Array.isArray(domainModelSpec.entities) || domainModelSpec.entities.length === 0) {
      const err = new Error('Cannot generate CAP CDS: domainModelSpec contains no entities.');
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    const tcode = String(project.sourceTransactionCode || 'CUSTOM').replace(/[^A-Za-z0-9_]/g, '').toLowerCase() || 'app';
    const namespace = `fiorix.${tcode}`;
    const entities = domainModelSpec.entities;
    const relationships = Array.isArray(domainModelSpec.relationships) ? domainModelSpec.relationships : [];
    const warnings = [];
    const allReqIds = new Set();
    const allEntityNames = [];

    // Pre-compute ON-conditions for to-many Compositions/Associations and any required back-reference associations
    const extraBackRefs = new Map(); // targetEntityName -> Array<{ fieldName, targetEntityName }>
    const relOnCondition = new Map(); // `${entName}::${relName}` -> on-condition string
    const entityByName = new Map(entities.map((e) => [sanitizeCdsIdentifier(e.name), e]));

    for (const ent of entities) {
      const entName = sanitizeCdsIdentifier(ent.name);
      const attrs = Array.isArray(ent.attributes) ? ent.attributes : [];
      const backField = attrs.find((a) => a.isKey)?.name ? sanitizeCdsIdentifier(attrs.find((a) => a.isKey).name) : 'ID';
      const outgoing = relationships.filter((r) => sanitizeCdsIdentifier(r.from) === entName);

      for (const rel of outgoing) {
        const targetName = sanitizeCdsIdentifier(rel.to);
        const relName = sanitizeCdsIdentifier(rel.name || `${targetName.toLowerCase()}`);
        const card = normalizeCardinality(rel.cardinality);
        if (card !== 'many') continue;

        const targetEntity = entityByName.get(targetName);
        const targetAttrs = Array.isArray(targetEntity?.attributes) ? targetEntity.attributes : [];
        // Reuse a field of the child only when it carries the parent key *in addition to*
        // its own identity (SAP header/item pattern, e.g. EBELN + EBELP). If the matching
        // field is the child's only key, joining on it would make each child share the
        // parent's key — use a parent back-link association instead.
        const targetKeys = targetAttrs.filter((a) => a.isKey).map((a) => sanitizeCdsIdentifier(a.name));
        const targetHasBackField = targetAttrs.some((a) => sanitizeCdsIdentifier(a.name) === backField) &&
          !(targetKeys.length === 1 && targetKeys[0] === backField);

        if (targetHasBackField) {
          relOnCondition.set(`${entName}::${relName}`, ` on ${relName}.${backField} = $self.${backField}`);
        } else {
          const parentField = 'parent';
          relOnCondition.set(`${entName}::${relName}`, ` on ${relName}.${parentField} = $self`);
          if (targetEntity) {
            const targetHasParent = targetAttrs.some((a) => sanitizeCdsIdentifier(a.name).toLowerCase() === parentField);
            if (!targetHasParent) {
              if (!extraBackRefs.has(targetName)) extraBackRefs.set(targetName, []);
              const list = extraBackRefs.get(targetName);
              if (!list.some((b) => b.fieldName === parentField)) {
                list.push({ fieldName: parentField, targetEntityName: entName });
              }
            }
          }
        }
      }
    }

    const lines = [];
    lines.push(`// Generated by FioriX Sprint 3B CAP CDS Generator`);
    lines.push(`// Source Transaction: ${project.sourceTransactionCode || 'CUSTOM'}`);
    lines.push(`// Domain: ${domainModelSpec.domain || 'Unclassified'} | Status: ${domainModelSpec.status}`);
    lines.push(`// Domain Spec Version: ${domainModelSpec.specVersion} | Requirements Spec Version: ${domainModelSpec.sourceRequirementsSpecVersion}`);
    lines.push(`namespace ${namespace};`);
    lines.push('');
    lines.push(`using { managed } from '@sap/cds/common';`);
    lines.push('');

    const entityNamesSet = new Set(entities.map((e) => sanitizeCdsIdentifier(e.name)));

    for (const ent of entities) {
      const entName = sanitizeCdsIdentifier(ent.name);
      allEntityNames.push(entName);
      const reqIds = Array.isArray(ent.sourceRequirementIds) ? ent.sourceRequirementIds : [];
      reqIds.forEach((id) => allReqIds.add(id));

      lines.push(`// @provenance: ${ent.provenance || 'UNKNOWN'}`);
      if (reqIds.length > 0) {
        lines.push(`// @trace-requirements: ${reqIds.join(', ')}`);
      }
      if (Array.isArray(ent.evidenceRefs) && ent.evidenceRefs.length > 0) {
        lines.push(`// @evidence: ${ent.evidenceRefs.join(' | ')}`);
      }
      if (ent.label || ent.businessName) {
        lines.push(`@title: '${String(ent.label || ent.businessName).replace(/'/g, "''")}'`);
      }
      lines.push(`entity ${entName} : managed {`);

      const attrs = Array.isArray(ent.attributes) ? ent.attributes : [];
      const hasKey = attrs.some((a) => a.isKey);

      if (attrs.length === 0) {
        warnings.push({
          code: 'NO_ATTRIBUTES_DEFINED',
          severity: 'WARNING',
          entity: entName,
          message: `Entity "${entName}" has no defined business attributes; generated technical UUID key only.`
        });
        lines.push(`  key ID : UUID;`);
      } else {
        if (!hasKey) {
          lines.push(`  key ID : UUID;`);
        }
        const seenAttr = new Set(['createdat', 'createdby', 'modifiedat', 'modifiedby']);
        for (const attr of attrs) {
          const attrName = sanitizeCdsIdentifier(attr.name, 'field');
          if (seenAttr.has(attrName.toLowerCase())) continue;
          seenAttr.add(attrName.toLowerCase());

          const cdsType = mapToCapCdsType(attr);
          const keyPrefix = attr.isKey ? 'key ' : '';
          const notNullSuffix = attr.mandatory && !attr.isKey ? ' not null' : '';
          const defaultSuffix =
            attr.defaultValue !== undefined && attr.defaultValue !== null
              ? ` default '${String(attr.defaultValue).replace(/'/g, "''")}'`
              : '';

          if (attr.label) {
            lines.push(`  @title: '${String(attr.label).replace(/'/g, "''")}'`);
          }
          if (attr.mandatory) {
            lines.push(`  @mandatory`);
          }
          // Read-only for clients (changed only by actions / the system), e.g. status fields.
          // CAP drops client input for @readonly elements in the OData layer; the generated
          // handlers additionally reject changes made through in-process service calls.
          if (attr.readOnly && !attr.isKey) {
            lines.push(`  @readonly`);
          }
          // Fixed value lists from a confirmed status model or value list.
          const enumValues = Array.isArray(attr.enumValues) ? attr.enumValues.filter((v) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(v))) : [];
          const enumSuffix = enumValues.length ? ` enum { ${enumValues.map((v) => `${v};`).join(' ')} }` : '';
          if (enumValues.length) {
            lines.push(`  @assert.range`);
          }
          lines.push(`  ${keyPrefix}${attrName} : ${cdsType}${enumSuffix}${defaultSuffix}${notNullSuffix};`);
        }
      }

      // Emit outgoing relationships (Associations / Compositions)
      const outgoing = relationships.filter((r) => sanitizeCdsIdentifier(r.from) === entName);
      for (const rel of outgoing) {
        const targetName = sanitizeCdsIdentifier(rel.to);
        const relName = sanitizeCdsIdentifier(rel.name || `${targetName.toLowerCase()}`);
        const card = normalizeCardinality(rel.cardinality);
        const relType = String(rel.type || 'ASSOCIATION').toUpperCase();

        if (!entityNamesSet.has(targetName)) {
          warnings.push({
            code: 'UNRESOLVED_REL_TARGET',
            severity: 'WARNING',
            entity: entName,
            message: `Relationship "${relName}" targets "${targetName}" which is not in domainModelSpec entities.`
          });
        }

        const onCond = relOnCondition.get(`${entName}::${relName}`) || '';
        if (relType === 'COMPOSITION') {
          lines.push(`  ${relName} : Composition of ${card} ${targetName}${onCond};`);
        } else {
          lines.push(`  ${relName} : Association to ${card === 'many' ? 'many ' : ''}${targetName}${onCond};`);
        }
      }

      // Emit any synthetic parent back-reference associations required by to-many compositions/associations
      for (const backRef of extraBackRefs.get(entName) || []) {
        lines.push(`  ${backRef.fieldName} : Association to ${backRef.targetEntityName};`);
      }

      lines.push(`}`);
      lines.push('');
    }

    const content = lines.join('\n');
    const checksum = computeSha256(content);
    const artifactId = `CAP-CDS-${project.projectId}-SCHEMA`;
    const reqSpecHash = computeSha256(JSON.stringify(project.requirementsSpec || {}));
    const domSpecHash = computeSha256(JSON.stringify(domainModelSpec));

    const schemaArtifact = {
      artifactId,
      projectId: project.projectId,
      artifactType: 'CAP_CDS_SCHEMA',
      objectName: 'db/schema.cds',
      filePath: 'db/schema.cds',
      language: 'CDS',
      content,
      templateContent: content,
      checksum,
      originalChecksum: checksum,
      manualEditStatus: 'ORIGINAL',
      validationStatus: 'PENDING_VALIDATION',
      version: 1,
      dependencies: [],
      sourceRequirementIds: Array.from(allReqIds),
      sourceEntityIds: allEntityNames,
      upstreamHashes: {
        requirementsSpecHash: reqSpecHash,
        domainModelSpecHash: domSpecHash,
        requirementsSpecVersion: project.requirementsSpec?.specVersion || 1,
        domainModelSpecVersion: domainModelSpec.specVersion || 1
      },
      generatedAt: new Date().toISOString()
    };

    return {
      artifacts: [schemaArtifact],
      warnings
    };
  }
}

export const defaultCapCdsGenerator = new CapCdsGenerator();
