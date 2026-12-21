/**
 * Fiorify — GEN-05 & GEN-06 Static Validation Engine
 *
 * Implements rigorous, honest static verification of generated ABAP RAP artifacts,
 * Fiori Elements UI5 files, and cross-artifact consistency contracts for S/4HANA 2023.
 */

import * as abaplint from '@abaplint/core';
import { computeSha256 } from '../abap/abapArtifactContract.js';

const ABAPLINT_PARSER_CONFIG = new abaplint.Config(JSON.stringify({
  global: { files: '/**/*.*' },
  syntax: { version: 'v758', errorNamespace: '^Z' },
  rules: { parser_error: true }
}));

export class StaticValidationEngine {
  /**
   * Runs the complete multi-stage static validation suite across project artifacts.
   *
   * @param {Object} project - The GenerationProject record
   * @returns {Object} Comprehensive validation report
   */
  validateProject(project) {
    const findings = [];
    const registry = project.artifactRegistry?.artifacts || {};
    const artifacts = Object.values(registry);
    const entities = project.dataModelSpec?.entities || [];
    const architecture = project.architectureSpec || {};

    // -------------------------------------------------------------
    // STAGE 1: GEN-05 ABAP/RAP Static Checks
    // -------------------------------------------------------------
    const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
    if (!rootEntity) {
      findings.push({
        ruleId: 'RULE_GEN05_NO_ROOT_ENTITY',
        severity: 'ERROR',
        category: 'ABAP_CDS',
        artifactId: null,
        message: 'No ROOT entity defined in CDS data model.',
        explanation: 'ABAP RAP architecture requires at least one root view entity (define root view entity) to act as transactional anchor.',
        suggestedCorrection: 'Designate a root entity in Data Model Designer.',
        evidenceBasis: 'SAP S/4HANA 2023 RAP Specification'
      });
    }

    // Target Package validation (E8: must be Z*/Y*, max 30 chars, valid ABAP chars)
    const targetPkg = String(project.targetPackage || project.assessmentContext?.packageName || '').trim();
    if (targetPkg && !['PENDING_VERIFICATION', 'UNKNOWN'].includes(targetPkg.toUpperCase())) {
      if (!/^[ZY][A-Z0-9_]{0,29}$/i.test(targetPkg)) {
        findings.push({
          ruleId: 'RULE_GEN05_INVALID_TARGET_PACKAGE',
          severity: 'ERROR',
          category: 'ABAP_NAMING',
          artifactId: null,
          location: `Project targetPackage: ${targetPkg}`,
          message: `Invalid target package "${targetPkg}". Must start with Z or Y and be <= 30 alphanumeric/underscore characters.`,
          explanation: 'SAP customer packages must follow customer namespace rules (Z*/Y*, max 30 characters, no spaces or special symbols).',
          suggestedCorrection: 'Use a valid customer package name such as ZMM_STOCK_ADJ.',
          evidenceBasis: 'SAP ABAP Package Naming Rules'
        });
      }
    }

    // Customer Namespace check (Z* or Y*)
    for (const ent of entities) {
      if (!ent.name.startsWith('Z') && !ent.name.startsWith('Y') && !ent.name.startsWith('I_') && !ent.name.startsWith('C_')) {
        findings.push({
          ruleId: 'RULE_GEN05_CUSTOMER_NAMESPACE',
          severity: 'WARNING',
          category: 'ABAP_NAMING',
          artifactId: null,
          location: `Entity: ${ent.name}`,
          message: `Entity "${ent.name}" does not begin with standard customer prefix (Z or Y).`,
          explanation: 'SAP ABAP customer objects must reside in customer namespace (Z* or Y*) to avoid collision with standard SAP delivery.',
          suggestedCorrection: `Prefix entity name with 'Z' (e.g. Z${ent.name}).`,
          evidenceBasis: 'SAP S/4HANA Clean Core Guidelines'
        });
      }
    }

    // Check Service Definition exposing existing projections
    const srvdArtifact = artifacts.find((a) => a.artifactType === 'RAP_SERVICE_DEFINITION');
    const projArtifacts = artifacts.filter((a) => a.artifactType === 'CDS_PROJECTION_VIEW');

    if (srvdArtifact) {
      for (const proj of projArtifacts) {
        if (!srvdArtifact.content.includes(proj.objectName)) {
          findings.push({
            ruleId: 'RULE_GEN05_SRVD_EXPOSURE_MISSING',
            severity: 'ERROR',
            category: 'RAP_SERVICE',
            artifactId: srvdArtifact.artifactId,
            location: srvdArtifact.filePath,
            message: `Service Definition "${srvdArtifact.objectName}" does not expose projection view "${proj.objectName}".`,
            explanation: 'All generated transactional projection views must be exposed in the service definition to be accessible via OData.',
            suggestedCorrection: `Add 'expose ${proj.objectName} as ...;' to ${srvdArtifact.objectName}.`,
            evidenceBasis: 'ABAP RAP Service Definition Specification'
          });
        }
      }
    }

    // Check Service Binding Proposal references Service Definition
    const srvbArtifact = artifacts.find((a) => a.artifactType === 'RAP_SERVICE_BINDING_PROPOSAL');
    if (srvbArtifact && srvdArtifact) {
      try {
        const srvbJson = JSON.parse(srvbArtifact.content);
        if (srvbJson.serviceDefinition !== srvdArtifact.objectName) {
          findings.push({
            ruleId: 'RULE_GEN05_SRVB_REF_MISMATCH',
            severity: 'ERROR',
            category: 'RAP_SERVICE',
            artifactId: srvbArtifact.artifactId,
            location: srvbArtifact.filePath,
            message: `Service Binding proposal references service "${srvbJson.serviceDefinition}", but generated Service Definition is "${srvdArtifact.objectName}".`,
            explanation: 'Service binding must directly bind the generated service definition.',
            suggestedCorrection: `Update referenced service definition to "${srvdArtifact.objectName}".`,
            evidenceBasis: 'ABAP Development Tools Service Binding Model'
          });
        }
      } catch {
        findings.push({
          ruleId: 'RULE_GEN05_SRVB_MALFORMED_JSON',
          severity: 'ERROR',
          category: 'FORMAT',
          artifactId: srvbArtifact.artifactId,
          location: srvbArtifact.filePath,
          message: 'Service binding proposal contains malformed JSON.',
          explanation: 'Planning configuration must be valid JSON.',
          suggestedCorrection: 'Regenerate service binding proposal.',
          evidenceBasis: 'JSON RFC 8259'
        });
      }
    }

    // Behavior Definition matches architecture profile
    const bdefArtifacts = artifacts.filter((a) => a.artifactType === 'RAP_BEHAVIOR_DEFINITION');
    if (architecture.draftDecision?.enabled) {
      const rootBdef = bdefArtifacts.find((b) => b.objectName.startsWith('ZI_'));
      if (rootBdef && !rootBdef.content.includes('with draft')) {
        findings.push({
          ruleId: 'RULE_GEN05_DRAFT_DECLARATION_MISSING',
          severity: 'ERROR',
          category: 'RAP_BEHAVIOR',
          artifactId: rootBdef.artifactId,
          location: rootBdef.filePath,
          message: 'Architecture specifies Draft enabled, but Behavior Definition lacks "with draft;" declaration.',
          explanation: 'When draft is selected, root BDEF must specify "with draft;" and declare draft tables.',
          suggestedCorrection: 'Add "with draft;" to behavior definition header.',
          evidenceBasis: 'SAP RAP Draft Specification'
        });
      }
    }

    // Clean Core ABAP Cloud + @abaplint/core syntax check on Behavior Implementation classes
    const bimpArtifacts = artifacts.filter((a) => a.artifactType === 'RAP_BEHAVIOR_IMPLEMENTATION');
    for (const bimp of bimpArtifacts) {
      const rawAbap = String(bimp.content || '');
      if (/\/\*|\*\//.test(rawAbap)) {
        findings.push({
          ruleId: 'RULE_GEN05_ABAP_CSTYLE_COMMENT',
          severity: 'ERROR',
          category: 'ABAP_SYNTAX',
          artifactId: bimp.artifactId,
          location: bimp.filePath,
          message: `Behavior class "${bimp.objectName}" contains C-style /* */ comments which are invalid in ABAP.`,
          explanation: 'ABAP only supports " or * comments; C-style /* */ comments fail compilation.',
          suggestedCorrection: 'Replace /* */ with ABAP " comments.',
          evidenceBasis: 'SAP ABAP Language Syntax'
        });
      }
      if (/TYPE\s+TABLE\s+FOR\s+(?:UPDATE|CREATE|READ\s+IMPORT|FAILED|REPORTED)\s+[a-z0-9_]+\/\//i.test(rawAbap)) {
        findings.push({
          ruleId: 'RULE_GEN05_ABAP_EML_SEPARATOR',
          severity: 'ERROR',
          category: 'ABAP_SYNTAX',
          artifactId: bimp.artifactId,
          location: bimp.filePath,
          message: `Behavior class "${bimp.objectName}" uses "//" instead of "\\" in RAP EML derived type.`,
          explanation: 'RAP BDEF entity path separator in ABAP EML is backslash (\\), not //.',
          suggestedCorrection: 'Replace // with \\ between BDEF name and entity alias.',
          evidenceBasis: 'SAP ABAP RAP EML Syntax'
        });
      }
      if (/UPDATE\s+FIELDS\s*\([^)]*\bLastChangedAt\b[^)]*\)/i.test(rawAbap)) {
        findings.push({
          ruleId: 'RULE_GEN05_ABAP_READONLY_AUDIT_UPDATE',
          severity: 'ERROR',
          category: 'ABAP_SYNTAX',
          artifactId: bimp.artifactId,
          location: bimp.filePath,
          message: `Behavior class "${bimp.objectName}" attempts to update readonly audit field "LastChangedAt" via EML.`,
          explanation: 'Framework-managed @Semantics.systemDateTime.lastChangedAt fields are field ( readonly ) in BDEF and cannot be modified in UPDATE FIELDS.',
          suggestedCorrection: 'Remove LastChangedAt from EML UPDATE FIELDS.',
          evidenceBasis: 'SAP ABAP RAP Managed ETag/Audit Rules'
        });
      }

      try {
        const reg = new abaplint.Registry(ABAPLINT_PARSER_CONFIG);
        const baseName = String(bimp.objectName || 'zbp_i_custom').toLowerCase();
        const localMatch = rawAbap.match(/\n(?=(?:"[^\n]*\n)*\s*CLASS\s+l[htsc]c_)/i);
        let localLineOffset = 0;
        if (localMatch && localMatch.index !== undefined) {
          const globalPart = rawAbap.slice(0, localMatch.index + 1);
          const localPart = rawAbap.slice(localMatch.index + 1);
          localLineOffset = globalPart.split('\n').length - 1;
          reg.addFile(new abaplint.MemoryFile(`/${baseName}.clas.abap`, globalPart));
          reg.addFile(new abaplint.MemoryFile(`/${baseName}.clas.locals_imp.abap`, localPart));
        } else {
          reg.addFile(new abaplint.MemoryFile(`/${baseName}.clas.abap`, rawAbap));
        }
        reg.parse();
        const parserIssues = reg.findIssues().filter((i) => i.getKey() === 'parser_error');
        for (const issue of parserIssues.slice(0, 5)) {
          const isLocal = String(issue.getFilename() || '').endsWith('.clas.locals_imp.abap');
          const row = issue.getStart().getRow() + (isLocal ? localLineOffset : 0);
          findings.push({
            ruleId: 'RULE_GEN05_ABAPLINT_PARSER_ERROR',
            severity: 'ERROR',
            category: 'ABAP_SYNTAX',
            artifactId: bimp.artifactId,
            location: `${bimp.filePath}:${row}`,
            message: `ABAP syntax error at line ${row}: ${issue.getMessage()}`,
            explanation: 'Detected by @abaplint/core v758 parser during pre-build syntax gate.',
            suggestedCorrection: 'Fix ABAP syntax error before exporting to S/4HANA.',
            evidenceBasis: '@abaplint/core v758 Parser'
          });
        }
      } catch (lintErr) {
        findings.push({
          ruleId: 'RULE_GEN05_ABAPLINT_RUNNER_WARN',
          severity: 'WARNING',
          category: 'ABAP_SYNTAX',
          artifactId: bimp.artifactId,
          location: bimp.filePath,
          message: `abaplint parser check skipped: ${lintErr.message}`,
          explanation: 'Parser check encountered an unexpected error.',
          suggestedCorrection: 'Verify ABAP class manually.',
          evidenceBasis: '@abaplint/core'
        });
      }

      // Strip single-line (" ...) and block (/* ... */) comments before scanning statements
      const codeOnly = rawAbap
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*".*$/gm, '');
      const forbiddenMatch = codeOnly.match(/\b(CALL\s+FUNCTION|COMMIT\s+WORK|ROLLBACK\s+WORK|EXEC\s+SQL)\b/i);
      if (forbiddenMatch) {
        findings.push({
          ruleId: 'RULE_GEN05_CLEAN_CORE_FORBIDDEN_ABAP',
          severity: 'ERROR',
          category: 'ABAP_CLEAN_CORE',
          artifactId: bimp.artifactId,
          location: bimp.filePath,
          message: `Behavior class "${bimp.objectName}" contains non-Clean-Core statement "${forbiddenMatch[1]}".`,
          explanation: 'ABAP Cloud / S/4HANA 2023 Clean Core forbids classic CALL FUNCTION, COMMIT/ROLLBACK WORK, and native EXEC SQL inside RAP behavior implementations.',
          suggestedCorrection: 'Replace with released ABAP Cloud EML (READ/MODIFY ENTITIES IN LOCAL MODE) or released Cloud APIs.',
          evidenceBasis: 'SAP S/4HANA 2023 ABAP Cloud / Clean Core Tier-1 Rules'
        });
      }
    }

    // CDS View Entity (.ddls.asddls) grammar check: balanced braces, trailing commas, missing commas
    for (const cdsArt of artifacts.filter((a) => String(a.filePath || '').endsWith('.ddls.asddls'))) {
      const cdsText = String(cdsArt.content || '');
      const openBraces = (cdsText.match(/\{/g) || []).length;
      const closeBraces = (cdsText.match(/\}/g) || []).length;
      if (openBraces !== closeBraces || openBraces === 0) {
        findings.push({
          ruleId: 'RULE_GEN05_CDS_UNBALANCED_BRACES',
          severity: 'ERROR',
          category: 'ABAP_CDS',
          artifactId: cdsArt.artifactId,
          location: cdsArt.filePath,
          message: `CDS View "${cdsArt.objectName}" has unbalanced braces ({=${openBraces}, }=${closeBraces}).`,
          explanation: 'SAP CDS DDL requires matching opening and closing braces.',
          suggestedCorrection: 'Check projection list braces in CDS view.',
          evidenceBasis: 'SAP ABAP CDS DDL Grammar'
        });
      }
      const noComments = cdsText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      if (/,\s*\}/.test(noComments)) {
        findings.push({
          ruleId: 'RULE_GEN05_CDS_TRAILING_COMMA',
          severity: 'ERROR',
          category: 'ABAP_CDS',
          artifactId: cdsArt.artifactId,
          location: cdsArt.filePath,
          message: `CDS View "${cdsArt.objectName}" has an invalid trailing comma before "}".`,
          explanation: 'SAP CDS DDL activation fails when the last element in the projection list has a trailing comma.',
          suggestedCorrection: 'Remove the trailing comma before the closing brace.',
          evidenceBasis: 'SAP ABAP CDS DDL Grammar'
        });
      }
      const bodyMatch = noComments.match(/\bas\s+(?:select\s+from|projection\s+on)\b[\s\S]*?\{([\s\S]*)\}/i);
      if (bodyMatch) {
        const lines = bodyMatch[1].split('\n').map((l) => l.trim()).filter(Boolean);
        for (let i = 0; i < lines.length - 1; i++) {
          const cur = lines[i];
          const next = lines[i + 1];
          if (/^@/.test(cur) || /^\/\*/.test(cur)) continue;
          const isFieldOrAssoc = /\bas\s+[a-zA-Z0-9_]+$/i.test(cur) || /^_[a-zA-Z0-9_]+$/i.test(cur) || /: redirected to /i.test(cur);
          if (isFieldOrAssoc && !cur.endsWith(',') && next && !next.startsWith('}')) {
            findings.push({
              ruleId: 'RULE_GEN05_CDS_MISSING_COMMA',
              severity: 'ERROR',
              category: 'ABAP_CDS',
              artifactId: cdsArt.artifactId,
              location: cdsArt.filePath,
              message: `CDS View "${cdsArt.objectName}" is missing a comma after "${cur}".`,
              explanation: 'Every element in a CDS select/projection list except the last must end with a comma.',
              suggestedCorrection: `Add a comma at the end of "${cur}".`,
              evidenceBasis: 'SAP ABAP CDS DDL Grammar'
            });
            break;
          }
        }
      }
    }

    // Check DCL for invalid empty tuple `( ) = aspect pfcg_auth(...)`
    for (const dclArt of artifacts.filter((a) => a.artifactType === 'DCL_ACCESS_CONTROL' || String(a.filePath || '').includes('.dcls.'))) {
      if (/\(\s*\)\s*=\s*aspect\s+pfcg_auth/i.test(String(dclArt.content || ''))) {
        findings.push({
          ruleId: 'RULE_GEN05_DCL_EMPTY_TUPLE',
          severity: 'ERROR',
          category: 'ABAP_DCL',
          artifactId: dclArt.artifactId,
          location: dclArt.filePath,
          message: `Access Control "${dclArt.objectName}" has invalid empty left-hand tuple "( ) = aspect pfcg_auth".`,
          explanation: 'SAP CDS DCL requires either a valid field tuple or direct "aspect pfcg_auth(...)" without "( ) =".',
          suggestedCorrection: 'Bind a valid entity field or remove "( ) =" before aspect pfcg_auth.',
          evidenceBasis: 'SAP ABAP CDS Access Control Syntax'
        });
      }
    }

    // Check DDIC tables for duplicate column declarations
    for (const tblArt of artifacts.filter((a) => String(a.filePath || '').includes('src/tables/'))) {
      const cols = [...String(tblArt.content || '').matchAll(/^\s*(?:key\s+)?([a-z0-9_]+)\s*:/gim)].map((m) => m[1].toLowerCase());
      const seen = new Set();
      for (const col of cols) {
        if (seen.has(col)) {
          findings.push({
            ruleId: 'RULE_GEN05_DDIC_DUPLICATE_COLUMN',
            severity: 'ERROR',
            category: 'ABAP_DDIC',
            artifactId: tblArt.artifactId,
            location: tblArt.filePath,
            message: `DDIC table "${tblArt.objectName}" declares duplicate column "${col}".`,
            explanation: 'SAP DDIC table activation fails when a column (such as client or created_at) is declared more than once.',
            suggestedCorrection: `Remove duplicate "${col}" declaration in ${tblArt.filePath}.`,
            evidenceBasis: 'SAP S/4HANA DDIC Table Activation Rules'
          });
          break;
        }
        seen.add(col);
      }
    }

    // Check BDEF for duplicate field mappings and invalid JS object serialization
    const bdefs = artifacts.filter((a) => a.artifactType === 'RAP_BEHAVIOR_DEFINITION');
    for (const bdefArt of bdefs) {
      const bdefText = String(bdefArt.content || '');
      if (/\[object Object\]|\bexecuteobjectObject\b/i.test(bdefText)) {
        findings.push({
          ruleId: 'RULE_GEN05_BDEF_INVALID_IDENTIFIER',
          severity: 'ERROR',
          category: 'ABAP_BDEF',
          artifactId: bdefArt.artifactId,
          location: bdefArt.filePath,
          message: `Behavior Definition "${bdefArt.objectName}" contains an invalid "[object Object]" / "executeobjectObject" action identifier.`,
          explanation: 'An unparsed UI action object was serialized into the BDEF, which will fail ABAP activation.',
          suggestedCorrection: 'Ensure custom UI action labels are extracted as plain strings before generating BDEF actions.',
          evidenceBasis: 'SAP ABAP RAP BDEF Syntax'
        });
      }
      const mappingBlocks = [...bdefText.matchAll(/mapping\s+for\s+[a-z0-9_]+\s*\{([\s\S]*?)\}/gi)];
      for (const mb of mappingBlocks) {
        const mappedFields = [...mb[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*=/gm)].map((m) => m[1].toLowerCase());
        const seen = new Set();
        for (const mf of mappedFields) {
          if (seen.has(mf)) {
            findings.push({
              ruleId: 'RULE_GEN05_BDEF_DUPLICATE_MAPPING',
              severity: 'ERROR',
              category: 'ABAP_BDEF',
              artifactId: bdefArt.artifactId,
              location: bdefArt.filePath,
              message: `Behavior Definition "${bdefArt.objectName}" maps field "${mf}" more than once.`,
              explanation: 'RAP Behavior Definition activation fails on duplicate field mappings.',
              suggestedCorrection: `Deduplicate "${mf}" in mapping block.`,
              evidenceBasis: 'SAP ABAP RAP BDEF Syntax'
            });
            break;
          }
          seen.add(mf);
        }
      }
    }

    // -------------------------------------------------------------
    // STAGE 2: GEN-06 SAP Fiori Elements Static Checks
    // -------------------------------------------------------------
    const manifestArtifact = artifacts.find((a) => a.artifactType === 'FIORI_MANIFEST');
    if (manifestArtifact) {
      let manifestJson;
      try {
        manifestJson = JSON.parse(manifestArtifact.content);
      } catch (e) {
        findings.push({
          ruleId: 'RULE_GEN06_MANIFEST_INVALID_JSON',
          severity: 'ERROR',
          category: 'FIORI_MANIFEST',
          artifactId: manifestArtifact.artifactId,
          location: manifestArtifact.filePath,
          message: `Manifest JSON is syntactically invalid: ${e.message}`,
          explanation: 'SAPUI5 applications fail to bootstrap if manifest.json cannot be parsed as valid JSON.',
          suggestedCorrection: 'Fix JSON syntax in manifest.json.',
          evidenceBasis: 'SAPUI5 Manifest Specification'
        });
      }

      if (manifestJson) {
        // OData V4 check
        const ds = manifestJson['sap.app']?.dataSources?.mainService;
        if (!ds || ds.settings?.odataVersion !== '4.0') {
          findings.push({
            ruleId: 'RULE_GEN06_ODATA_V4_MISMATCH',
            severity: 'ERROR',
            category: 'FIORI_MANIFEST',
            artifactId: manifestArtifact.artifactId,
            location: 'sap.app.dataSources.mainService',
            message: 'Main service dataSource is not configured for OData version 4.0.',
            explanation: 'GEN-06 SAP Fiori Elements List Report & Object Page floorplans require OData V4.',
            suggestedCorrection: 'Set dataSources.mainService.settings.odataVersion to "4.0".',
            evidenceBasis: 'SAP Fiori Elements for OData V4 Guidelines'
          });
        }

        // EntitySet existence check in routing targets
        const targets = manifestJson['sap.ui5']?.routing?.targets || {};
        for (const [tKey, tVal] of Object.entries(targets)) {
          const entitySet = tVal.options?.settings?.entitySet;
          if (entitySet) {
            const entExists = entities.some((e) => e.name === entitySet);
            if (!entExists) {
              findings.push({
                ruleId: 'RULE_GEN06_TARGET_ENTITYSET_MISSING',
                severity: 'ERROR',
                category: 'FIORI_ROUTING',
                artifactId: manifestArtifact.artifactId,
                location: `sap.ui5.routing.targets.${tKey}`,
                message: `Routing target "${tKey}" references nonexistent entitySet "${entitySet}".`,
                explanation: 'Fiori Elements routing targets must bind to entities exposed by the OData service.',
                suggestedCorrection: `Verify entitySet name against data model entities: [${entities.map((e) => e.name).join(', ')}].`,
                evidenceBasis: 'SAP Fiori Elements Floorplan Specification'
              });
            }
          }
        }
      }
    }

    // Annotations XML Syntax Check
    const annotArtifact = artifacts.find((a) => a.artifactType === 'FIORI_ANNOTATIONS_XML');
    if (annotArtifact) {
      if (!annotArtifact.content.includes('<edmx:Edmx') || !annotArtifact.content.includes('</edmx:Edmx>')) {
        findings.push({
          ruleId: 'RULE_GEN06_ANNOTATION_XML_MALFORMED',
          severity: 'ERROR',
          category: 'FIORI_ANNOTATION',
          artifactId: annotArtifact.artifactId,
          location: annotArtifact.filePath,
          message: 'Annotations XML is missing valid root <edmx:Edmx> tag.',
          explanation: 'OData V4 vocabulary annotations must be enclosed within <edmx:Edmx> root element.',
          suggestedCorrection: 'Ensure annotations.xml has valid EDMX wrapping.',
          evidenceBasis: 'OData V4 XML Vocabulary Standard'
        });
      }

      // Verify that property paths referenced in annotations exist on their target entity (root or child)
      if (rootEntity && annotArtifact.content) {
        const allEntityFields = new Set(entities.flatMap((e) => (e.fields || []).map((f) => f.name)));
        const annotationBlocks = [...annotArtifact.content.matchAll(/<Annotations\s+Target="([^"]+)"[^>]*>([\s\S]*?)<\/Annotations>/g)];

        if (annotationBlocks.length > 0) {
          const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
          for (const block of annotationBlocks) {
            const target = block[1];
            const blockBody = block[2];
            const matchedEntity = entities.find((e) => {
              const eClean = (e.name || '').replace(/[^a-zA-Z0-9_]/g, '');
              return target.endsWith(`.${eClean}`) || target.endsWith(`_${eClean}`) || (e.entityId === rootEntity.entityId && target.endsWith(`ZC_${prefix.slice(0, 27)}`));
            });
            const allowedFields = matchedEntity
              ? new Set((matchedEntity.fields || []).map((f) => f.name))
              : allEntityFields;
            const entityLabel = matchedEntity ? matchedEntity.name : rootEntity.name;

            const implicitRapFields = new Set(['ID', 'CreatedBy', 'CreatedAt', 'LastChangedBy', 'LastChangedAt', 'LocalLastChangedAt']);
            const pathMatches = [...blockBody.matchAll(/Path="([^"#@]+)"/g)].map((m) => m[1]);
            for (const p of pathMatches) {
              if (!allowedFields.has(p) && !implicitRapFields.has(p)) {
                findings.push({
                  ruleId: 'RULE_GEN06_ANNOTATION_FIELD_NOT_FOUND',
                  severity: 'ERROR',
                  category: 'FIORI_ANNOTATION',
                  artifactId: annotArtifact.artifactId,
                  location: annotArtifact.filePath,
                  message: `Annotation references property "${p}" which does not exist on entity "${entityLabel}".`,
                  explanation: 'Fiori Elements XML annotations must bind to valid properties exposed by the underlying entity.',
                  suggestedCorrection: `Update or regenerate annotations.xml to align with current entity fields: [${Array.from(allowedFields).join(', ')}].`,
                  evidenceBasis: 'OData V4 Annotation Model'
                });
              }
            }
          }
        }
      }
    }

    // -------------------------------------------------------------
    // STAGE 3: Cross-Artifact Consistency Checks
    // -------------------------------------------------------------
    // Verify Checksums match stored content
    for (const art of artifacts) {
      const actualHash = computeSha256(art.content);
      if (actualHash !== art.checksum) {
        findings.push({
          ruleId: 'RULE_CROSS_CHECKSUM_MISMATCH',
          severity: 'ERROR',
          category: 'REGISTRY_INTEGRITY',
          artifactId: art.artifactId,
          location: art.filePath,
          message: `SHA-256 checksum mismatch for "${art.objectName}": stored "${art.checksum}", computed "${actualHash}".`,
          explanation: 'Artifact content was modified out-of-band without updating its cryptographic checksum.',
          suggestedCorrection: 'Re-save artifact through the authoritative ArtifactRegistry API.',
          evidenceBasis: 'Fiorify Cryptographic Provenance Standard'
        });
      }
    }

    // Check requirement traceability
    const confirmedReqs = (project.requirementsSpec?.items || []).filter((r) => r.status === 'CONFIRMED');
    const coveredReqIds = new Set();
    for (const art of artifacts) {
      if (Array.isArray(art.sourceRequirementIds)) {
        art.sourceRequirementIds.forEach((id) => coveredReqIds.add(id));
      }
    }

    for (const cr of confirmedReqs) {
      if (!coveredReqIds.has(cr.requirementId)) {
        findings.push({
          ruleId: 'RULE_CROSS_REQUIREMENT_UNTRACED',
          severity: 'WARNING',
          category: 'REQUIREMENTS_TRACEABILITY',
          artifactId: null,
          message: `Confirmed requirement "${cr.requirementId}" (${cr.title}) has no mapped generated artifacts.`,
          explanation: 'Every confirmed business requirement should map to at least one CDS field, validation, determination, or action.',
          suggestedCorrection: 'Inspect requirement implementation mapping in Behavior Definition or CDS entities.',
          evidenceBasis: 'Clean Core Requirements Traceability'
        });
      }
    }

    const errorsCount = findings.filter((f) => f.severity === 'ERROR').length;
    const warningsCount = findings.filter((f) => f.severity === 'WARNING').length;

    const status = errorsCount === 0 ? (warningsCount === 0 ? 'VALID' : 'VALID_WITH_WARNINGS') : 'INVALID';

    return {
      status,
      isValid: errorsCount === 0,
      totalFindings: findings.length,
      errorsCount,
      warningsCount,
      findings,
      evaluatedAt: new Date().toISOString()
    };
  }
}

export const defaultStaticValidationEngine = new StaticValidationEngine();
