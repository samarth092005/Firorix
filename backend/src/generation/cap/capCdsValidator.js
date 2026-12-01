/**
 * FioriX — SAP CAP CDS Compiler Validator (Sprint 3C)
 *
 * Uses the official installed SAP CAP CDS compiler (`@sap/cds`) to validate
 * generated CDS models alongside requirement traceability and provenance checks.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cds = require('@sap/cds');
const commonCdsPath = require.resolve('@sap/cds/common.cds');
const commonCdsContent = fs.readFileSync(commonCdsPath, 'utf8');

export class CapCdsValidator {
  getCompilerVersion() {
    return cds.version || 'unknown';
  }

  /**
   * Validates CAP CDS artifacts and domainModelSpec using the official @sap/cds compiler.
   *
   * @param {Object} params
   * @param {Array<Object>} params.artifacts - e.g. [{ filePath: 'db/schema.cds', content: '...' }]
   * @param {Object} [params.domainModelSpec]
   * @param {Object} [params.requirementsSpec]
   */
  async validate({ artifacts = [], domainModelSpec = null, requirementsSpec = null } = {}) {
    const findings = [];
    const compilerVersion = this.getCompilerVersion();

    const schemaArt = artifacts.find((a) => a.filePath === 'db/schema.cds' || a.artifactType === 'CAP_CDS_SCHEMA');
    if (!schemaArt || !schemaArt.content || !schemaArt.content.trim()) {
      findings.push({
        code: 'CDS_MISSING_SCHEMA',
        severity: 'ERROR',
        artifact: 'db/schema.cds',
        entity: null,
        message: 'No CAP CDS schema content (db/schema.cds) provided for compilation.'
      });
      return this._buildResult(findings, compilerVersion, null);
    }

    // 1. Official @sap/cds compiler compilation (syntax, types, keys, associations, compositions, cardinalities, refs)
    let compiledCsn = null;
    try {
      const sources = {};
      for (const art of artifacts) {
        if (art.filePath && art.content) {
          sources[art.filePath] = art.content;
        }
      }
      if (!sources['@sap/cds/common.cds']) {
        sources['@sap/cds/common.cds'] = commonCdsContent;
      }
      compiledCsn = cds.compile(sources);

      // Also verify SQL DDL compilation for HANA/SQLite target compatibility
      cds.compile.to.sql(compiledCsn);
    } catch (compileErr) {
      const messages = Array.isArray(compileErr.messages) ? compileErr.messages : null;
      if (messages && messages.length > 0) {
        for (const m of messages) {
          findings.push({
            code: m.code || 'CDS_COMPILER_ERROR',
            severity: m.severity === 2 || m.severity === 'Warning' ? 'WARNING' : 'ERROR',
            artifact: m.file || schemaArt.filePath,
            entity: m.target || null,
            message: m.message || compileErr.message
          });
        }
      } else {
        findings.push({
          code: 'CDS_COMPILER_ERROR',
          severity: 'ERROR',
          artifact: schemaArt.filePath,
          entity: null,
          message: compileErr.message || 'SAP CAP CDS compiler failed.'
        });
      }
    }

    // 2. Semantic reflection checks on compiled CSN
    if (compiledCsn && compiledCsn.definitions) {
      const defs = Object.entries(compiledCsn.definitions).filter(
        ([name, def]) => def.kind === 'entity' && !name.startsWith('sap.common.')
      );

      if (defs.length === 0) {
        findings.push({
          code: 'CDS_NO_ENTITIES',
          severity: 'ERROR',
          artifact: schemaArt.filePath,
          entity: null,
          message: 'Compiled CDS model contains zero domain entities.'
        });
      }

      for (const [fullName, def] of defs) {
        const elems = def.elements || {};
        const keyCount = Object.values(elems).filter((e) => e.key).length;
        if (keyCount === 0) {
          findings.push({
            code: 'CDS_MISSING_KEY',
            severity: 'ERROR',
            artifact: schemaArt.filePath,
            entity: fullName,
            message: `Entity "${fullName}" has no primary key defined.`
          });
        }
      }
    }

    // 3. Domain Model & Requirements Traceability / Provenance Checks
    if (domainModelSpec) {
      if (domainModelSpec.status === 'NEEDS_CLARIFICATION') {
        findings.push({
          code: 'DOMAIN_NEEDS_CLARIFICATION',
          severity: 'WARNING',
          artifact: 'domainModelSpec',
          entity: null,
          message: `Domain model is marked NEEDS_CLARIFICATION (${(domainModelSpec.openQuestions || []).length} open question(s)).`
        });
      }

      for (const ent of domainModelSpec.entities || []) {
        if (!Array.isArray(ent.sourceRequirementIds) || ent.sourceRequirementIds.length === 0) {
          findings.push({
            code: 'UNTRACED_ENTITY',
            severity: 'WARNING',
            artifact: schemaArt.filePath,
            entity: ent.name,
            message: `Entity "${ent.name}" has no sourceRequirementIds traceability.`
          });
        }
        if (!ent.provenance || ent.provenance === 'UNKNOWN') {
          findings.push({
            code: 'UNKNOWN_PROVENANCE',
            severity: 'INFO',
            artifact: schemaArt.filePath,
            entity: ent.name,
            message: `Entity "${ent.name}" has UNKNOWN provenance; confirm against customer or SAP DDIC.`
          });
        }
      }

      if (requirementsSpec) {
        const reqVersion = requirementsSpec.specVersion || 1;
        if (domainModelSpec.sourceRequirementsSpecVersion && domainModelSpec.sourceRequirementsSpecVersion !== reqVersion) {
          findings.push({
            code: 'STALE_DOMAIN_MODEL',
            severity: 'ERROR',
            artifact: 'domainModelSpec',
            entity: null,
            message: `domainModelSpec references requirements specVersion=${domainModelSpec.sourceRequirementsSpecVersion}, but current is ${reqVersion}.`
          });
        }
      }
    }

    return this._buildResult(findings, compilerVersion, compiledCsn);
  }

  _buildResult(findings, compilerVersion, compiledCsn) {
    const errorsCount = findings.filter((f) => f.severity === 'ERROR').length;
    const warningsCount = findings.filter((f) => f.severity === 'WARNING').length;
    const status = errorsCount > 0 ? 'INVALID' : warningsCount > 0 ? 'VALID_WITH_WARNINGS' : 'VALID';

    return {
      isValid: errorsCount === 0,
      status,
      compilerVersion,
      errorsCount,
      warningsCount,
      totalFindings: findings.length,
      findings,
      entityCount: compiledCsn?.definitions
        ? Object.entries(compiledCsn.definitions).filter(([n, d]) => d.kind === 'entity' && !n.startsWith('sap.common.')).length
        : 0,
      validatedAt: new Date().toISOString()
    };
  }
}

export const defaultCapCdsValidator = new CapCdsValidator();
