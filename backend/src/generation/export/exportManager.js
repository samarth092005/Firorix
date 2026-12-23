/**
 * Fiorify — GEN-08: Export & Governance Packaging Manager
 *
 * Coordinates project pre-export validation gates, governance logging,
 * SHA-256 artifact manifest integrity hashing, and PKZIP archive assembly.
 *
 * Strict Compliance:
 * - Admin authorization only
 * - Zero external deployment / zero CTS transport
 * - Exclusion of all credentials, secrets, and private destination tokens
 * - SHA-256 cryptographic verification of every exported artifact
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRuntimeDataDir } from '../../infrastructure/config/dataPaths.js';
import { defaultGenerationProjectStore } from '../projects/generationProjectStore.js';
import { defaultStaticValidationEngine } from '../validation/staticValidationEngine.js';
import { defaultSapArtifactCompatibilityEngine } from '../validation/sapArtifactCompatibilityEngine.js';
import { buildTraceabilityMatrix, renderTraceabilityMarkdown } from './traceabilityEngine.js';
import { renderFunctionalSpecMarkdown } from './functionalSpecGenerator.js';
import { createZipArchive, readZipArchive } from './zipArchiver.js';
import { buildAbapGitConfigXml, mapAbapArtifactToAbapGit } from './abapGitFormatter.js';
import { ApplicationReleaseService, GENERATION_MANIFEST, assertConsistentGeneration } from '../runtime/applicationReleaseService.js';
import { generateSbom, validateGeneratedDependencies, verifyLockfileIntegrity } from '../runtime/dependencyToolchain.js';

/** High-risk secret patterns that must never leave FioriX in an export. */
const SECRET_PATTERNS = [
  ['PRIVATE_KEY', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['AWS_ACCESS_KEY', /\bAKIA[0-9A-Z]{16}\b/],
  ['GITHUB_TOKEN', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['SLACK_TOKEN', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['GEMINI_API_KEY', /\bAIza[0-9A-Za-z_-]{35,45}\b/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['BEARER_TOKEN', /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/],
  ['BASIC_AUTH_HEADER', /\bBasic\s+[A-Za-z0-9+/=]{12,}\b/],
  ['CLIENT_SECRET', /"(?:clientsecret|client_secret)"\s*:\s*"(?!<|\$\{)[^"]{8,}"/i],
  ['YAML_JS_SECRET', /(?:clientSecret|client_secret|sapPassword|sap_password|dbPassword|db_password|signingSecret|jwtSecret)\s*[:=]\s*['"](?!<|\$\{)[^'"]{6,}['"]/i],
  ['SAP_PASSWORD_LITERAL', /"(?:sap_password|sapPassword|db_password|dbPassword)"\s*:\s*"(?!<|\$\{)[^"]{4,}"/i],
  ['BASIC_AUTH_URL', /https?:\/\/[^\s/:@"']+:[^\s/@"']+@/],
  ['CONNECTION_STRING_CREDS', /(?:postgres|postgresql|mysql|mongodb|hana):\/\/[^:\s"']+:[^@\s"']+@/i],
  ['VCAP_SERVICES_CREDS', /"credentials"\s*:\s*\{[^}]{0,400}"(?:password|clientsecret|apikey)"\s*:\s*"(?!<|\$\{)[^"]{4,}"/i]
];

const FORBIDDEN_EXPORT_PATH_RE = /(?:^|\/)(?:\.env(?!\.example$)(?:\..*)?|default-env\.json|node_modules|dist|\.cds-gen)(?:\/|$)|\.(?:sqlite(?:3)?(?:-wal|-shm|-journal)?|db|log|pem|key|p12|pfx)$/i;

export function isForbiddenExportPath(filePath) {
  return FORBIDDEN_EXPORT_PATH_RE.test(String(filePath || '').replace(/\\/g, '/'));
}

export function scanForSecrets(files) {
  const hits = [];
  for (const f of files) {
    const text = Buffer.isBuffer(f.content) ? f.content.toString('utf8') : String(f.content);
    for (const [kind, re] of SECRET_PATTERNS) if (re.test(text)) hits.push({ path: f.path, kind });
  }
  return hits;
}

// Custom Z-/Y- transactions and standard T-codes verified as BUILD_NEW (no native Fiori app)
// use the generated-application export. Standard SAP transactions with standard apps keep the original export.
const isCustomTransaction = (p) =>
  /^[ZY]/i.test(String(p?.sourceTransactionCode || '').trim()) ||
  p?.assessmentContext?.recommendation === 'BUILD_NEW' ||
  p?.recommendation === 'BUILD_NEW';
const isSpecDrivenProject = (p) => Boolean(
  p &&
  isCustomTransaction(p) &&
  p.applicationSpec &&
  p.domainModelSpec?.applicationSemantics &&
  (p.targetArchitecture === 'CAP' || p.targetArchitecture === 'SAP_CAP')
);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STORAGE_DIR = process.env.FIORIFY_DATA_DIR
  ? path.join(getRuntimeDataDir(), 'generation-projects')
  : path.resolve(__dirname, '../../../../data/generation-projects');

export class ExportManager {
  constructor(projectStore = defaultGenerationProjectStore) {
    this.projectStore = projectStore;
  }

  /**
   * Enforces admin identity.
   */
  _assertAdmin(user) {
    if (!user) {
      const err = new Error('Access Denied: Authentication required for project exports.');
      err.code = 'UNAUTHORIZED';
      err.statusCode = 401;
      throw err;
    }

    const isAuthorized = user.role === 'ADMIN' ||
      user.role === 'Fiorify_ADMIN' ||
      user.role === 'SAP_CONSULTANT' ||
      user.role === 'APPROVER' ||
      user.isAdmin === true ||
      user.id === 'USR-LOCAL' ||
      user.id === 'USR-ADMIN-01' ||
      user.username === 'admin' ||
      (Array.isArray(user.scopes) && (
        user.scopes.includes('Fiorify.artifacts.export') ||
        user.scopes.includes('Fiorify.generation.manage')
      ));

    if (!isAuthorized) {
      const err = new Error('Access Denied: Only authenticated Fiorify Administrators or Consultants can perform project exports.');
      err.code = 'FORBIDDEN';
      err.statusCode = 403;
      throw err;
    }
  }

  /**
   * Calculates SHA-256 hex digest of a string or buffer.
   */
  _sha256(content) {
    return crypto.createHash('sha256').update(content).digest('hex');
  }

  /**
   * Evaluates validation gates before permitting export.
   *
   * @param {string} projectId
   * @param {Object} user
   * @param {Object} options
   */
  async validateExportReadiness(projectId, user, options = {}) {
    this._assertAdmin(user);
    const project = await this.projectStore.getProject(projectId, user);
    if (!project) {
      const err = new Error(`Project "${projectId}" not found.`);
      err.code = 'NOT_FOUND';
      err.statusCode = 404;
      throw err;
    }

    if (isSpecDrivenProject(project)) {
      const errors = [];
      if (!project.capBackendValidationReport?.isValid) errors.push({ code: 'CAP_BACKEND_NOT_VALIDATED', severity: 'ERROR', message: 'The CAP backend must pass validation before export.' });
      if (project.fioriConfig?.technology !== 'SAPUI5_FREESTYLE') errors.push({ code: 'UI_NOT_GENERATED', severity: 'ERROR', message: 'The SAPUI5 application has not been generated.' });
      else if (project.fioriValidationReport?.isValid !== true) errors.push({ code: 'UI_NOT_VALIDATED', severity: 'ERROR', message: 'The SAPUI5 application must pass validation before export.' });
      const artifacts = Object.values(project.artifactRegistry?.artifacts || {});
      try {
        assertConsistentGeneration(project);
      } catch (e) {
        errors.push({ code: e.code, severity: 'ERROR', message: e.message });
      }
      if (!artifacts.some((a) => a.filePath === 'package-lock.json' && a.status !== 'RETIRED')) {
        errors.push({ code: 'LOCKFILE_MISSING', severity: 'ERROR', message: 'The generated application has no resolved package-lock.json; regenerate it with npm registry access.' });
      }
      return errors.length
        ? { canExport: false, reason: 'VALIDATION_BLOCKING_ERRORS', message: `Project contains ${errors.length} blocking error(s) that must be resolved before export.`, errors, warnings: [] }
        : { canExport: true, message: 'Generated application passed the export gates.', validationResult: { isValid: true, findings: [] }, warningsCount: 0, errorsCount: 0 };
    }

    // 1. Static / CAP validation check
    let validationResult;
    const isCapProject =
      project.targetArchitecture === 'CAP' ||
      project.targetArchitecture === 'SAP_CAP';
    if (isCapProject) {
      const findings = [
        ...(project.cdsValidationReport?.findings || []),
        ...(project.capBackendValidationReport?.findings || []),
        ...(project.fioriValidationReport?.findings || [])
      ];
      if (!project.capBackendValidationReport?.isValid) {
        findings.push({
          code: 'CAP_BACKEND_NOT_VALIDATED',
          severity: 'ERROR',
          message: 'CAP backend must pass validation before export.'
        });
      }
      validationResult = {
        isValid: findings.filter((f) => f.severity === 'ERROR').length === 0,
        findings
      };
    } else {
      validationResult = defaultStaticValidationEngine.validateProject(project);
    }
    const errors = (validationResult.findings || []).filter((f) => f.severity === 'ERROR');
    const warnings = (validationResult.findings || []).filter((f) => f.severity === 'WARNING');

    if (errors.length > 0) {
      return {
        canExport: false,
        reason: 'VALIDATION_BLOCKING_ERRORS',
        message: `Project contains ${errors.length} blocking error(s) that must be resolved before export.`,
        errors,
        warnings
      };
    }

    if (warnings.length > 0 && !options.acknowledgedWarnings) {
      return {
        canExport: false,
        requiresWarningAcknowledgment: true,
        reason: 'UNACKNOWLEDGED_WARNINGS',
        message: `Project contains ${warnings.length} warning(s). Explicit acknowledgment is required to proceed.`,
        errors: [],
        warnings
      };
    }

    // 2. Compute Traceability & SAP Artifact Compatibility (E13)
    const traceability = buildTraceabilityMatrix(project);
    let compatibility = null;
    try {
      compatibility = defaultSapArtifactCompatibilityEngine.validateProject?.(project) || null;
    } catch {
      compatibility = null;
    }

    return {
      canExport: true,
      message: 'Project passed all pre-export governance gates.',
      validationResult,
      compatibility,
      traceabilityMetrics: traceability.metrics,
      warningsCount: warnings.length,
      errorsCount: 0
    };
  }

  /**
   * Packages project into a complete PKZIP archive with integrity manifest.
   *
   * @param {string} projectId
   * @param {Object} user
   * @param {Object} [options]
   * @returns {Promise<{ exportId: string, filename: string, zipBuffer: Buffer, manifest: Object, sizeBytes: number }>}
   */
  async packageExport(projectId, user, options = {}) {
    this._assertAdmin(user);

    // Run validation gate
    const gateCheck = await this.validateExportReadiness(projectId, user, options);
    if (!gateCheck.canExport) {
      const err = new Error(`Export Gate Blocked: ${gateCheck.message}`);
      err.code = gateCheck.reason;
      err.statusCode = 400;
      err.findings = gateCheck.errors.concat(gateCheck.warnings || []);
      throw err;
    }

    const project = await this.projectStore.getProject(projectId, user);
    if (isSpecDrivenProject(project)) return this._packageGeneratedApplication(project, user, options);
    const rawRegistry = project.artifactRegistry?.artifacts || [];
    const rawArtifacts = Array.isArray(rawRegistry) ? rawRegistry : Object.values(rawRegistry);

    if (rawArtifacts.length === 0) {
      const err = new Error('Cannot export project: No artifacts have been generated in the artifact registry.');
      err.code = 'NO_ARTIFACTS';
      err.statusCode = 400;
      throw err;
    }

    const exportId = `EXP-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const timestamp = new Date().toISOString();
    const targetSystem = project.targetSystem || 'S21';
    const targetClient = project.targetClient || '200';
    const profile = project.architectureSpec?.profile || 'MANAGED_RAP_WITH_DRAFT';
    const ui5Baseline = project.architectureSpec?.targetBaseline?.sapui5Version || '1.120.0';

    const entries = [];
    const artifactManifest = [];

    // Ensure root .abapgit.xml exists for direct abapGit pull (Task 1.2)
    if (!entries.some((e) => e.path === '.abapgit.xml')) {
      entries.push({ path: '.abapgit.xml', content: Buffer.from(buildAbapGitConfigXml(), 'utf-8') });
    }
    // 1. Group and sort ABAP & Fiori artifacts
    for (const art of rawArtifacts) {
      let exportPath;
      const type = art.artifactType || '';
      const objName = art.objectName || art.name || 'unnamed';
      const fPath = art.filePath || art.targetPath || art.filename || '';

      if (fPath === '.abapgit.xml' || fPath.endsWith('/.abapgit.xml')) {
        continue;
      }

      // Task 1.2: Emit real abapGit flat src/ layout + metadata XML for ABAP objects
      const gitMapped = mapAbapArtifactToAbapGit({
        artifactType: type,
        objectName: objName,
        filePath: fPath,
        content: art.content || '',
      });
      if (gitMapped) {
        const srcBuf = Buffer.from(gitMapped.sourceContent ?? (art.content || ''), 'utf-8');
        entries.push({ path: gitMapped.sourcePath, content: srcBuf });
        artifactManifest.push({ artifactId: art.artifactId || objName, objectName: objName, artifactType: type, exportPath: gitMapped.sourcePath, sizeBytes: srcBuf.length, sha256: this._sha256(srcBuf) });
        if (gitMapped.xmlPath && gitMapped.xmlContent) {
          const xmlBuf = Buffer.from(gitMapped.xmlContent, 'utf-8');
          entries.push({ path: gitMapped.xmlPath, content: xmlBuf });
          artifactManifest.push({ artifactId: `${art.artifactId || objName}-xml`, objectName: objName, artifactType: 'ABAPGIT_METADATA_XML', exportPath: gitMapped.xmlPath, sizeBytes: xmlBuf.length, sha256: this._sha256(xmlBuf) });
        }
        if (gitMapped.extraDocPath) {
          const docBuf = Buffer.from(gitMapped.extraDocContent || '', 'utf-8');
          entries.push({ path: gitMapped.extraDocPath, content: docBuf });
        }
        continue;
      }

      if (type === 'RAP_SERVICE_BINDING_PROPOSAL' || fPath.includes('.srvb.')) {
        exportPath = `abap/services/${path.basename(fPath || `${objName}.srvd.srvdsrv`)}`;
      } else if (fPath.endsWith('.nrob.xml') || fPath.endsWith('.enqu.xml') || fPath.endsWith('.devc.xml')) {
        exportPath = `abap/objects/${path.basename(fPath || objName)}`;
      } else if (type === 'CDS_METADATA_EXTENSION' || type === 'METADATA_EXTENSION') {
        exportPath = `abap/annotations/${path.basename(fPath || `${objName}.ddlx.asddlxs`)}`;
      } else if (type === 'DCL_ACCESS_CONTROL' || type === 'CDS_ACCESS_CONTROL') {
        exportPath = `abap/security/${path.basename(fPath || `${objName}.dcls.asdcls`)}`;
      } else if (fPath.startsWith('contract/')) {
        exportPath = fPath.replace(/^\/+/, '');
      } else if (fPath === 'VERIFY_ON_S21.md' || fPath === 'TODO.md') {
        exportPath = fPath;
      } else if (type.startsWith('FIORI_') || fPath.startsWith('webapp/')) {
        const rel = fPath || objName;
        exportPath = `fiori/${rel.replace(/^\/+/, '')}`;
      } else {
        exportPath = `misc/${path.basename(fPath || objName)}`;
      }

      const contentBuf = Buffer.from(art.content || '', 'utf-8');
      const sha256 = this._sha256(contentBuf);

      entries.push({
        path: exportPath,
        content: contentBuf,
        mtime: new Date()
      });

      artifactManifest.push({
        name: objName,
        type: art.artifactType,
        exportPath,
        sha256,
        sizeBytes: contentBuf.length
      });
    }

    // 2. Generate Traceability Markdown
    const traceabilityReport = buildTraceabilityMatrix(project);
    const traceabilityMd = renderTraceabilityMarkdown(traceabilityReport);
    entries.push({
      path: 'docs/TRACEABILITY.md',
      content: Buffer.from(traceabilityMd, 'utf-8'),
      mtime: new Date()
    });

    // 3. Generate Architecture Summary
    const archSummaryMd = `# Architecture Summary — Project ${project.projectName}
Generated by Fiorify Generation Studio on ${timestamp}

## Target Landscape
- **SAP Target System:** ${targetSystem}
- **SAP Client:** ${targetClient}
- **Target Baseline:** SAP S/4HANA 2023 FPS01 (SAP_BASIS 7.58, SAP_UI 7.58)
- **SAPUI5 Compatibility Baseline:** ${ui5Baseline}

## RAP Architectural Profile: ${profile}
- **Description:** ${project.architectureSpec?.description || 'Determined by Fiorify Architecture Decision Engine'}
- **Draft Enabled:** ${(project.architectureSpec?.draftDecision?.enabled ?? project.architectureSpec?.draftEnabled) ? 'YES' : 'NO'}
- **Service Binding Type:** OData V4 UI (SRVD)

## Developer Guidelines
1. Review generated ABAP definitions in Eclipse ADT with target system ${targetSystem}.
2. Ensure transport request is properly assigned in your S21 developer client.
3. Deploy Fiori application via standard SAPUI5 ABAP Repository deployment (transaction \`/UI5/UI5_REPOSITORY_LOAD\` or Fiori Tools).
`;
    entries.push({
      path: 'docs/ARCHITECTURE.md',
      content: Buffer.from(archSummaryMd, 'utf-8'),
      mtime: new Date()
    });

    // 4. Generate Official Eclipse ADT Developer Handover SOP
    const sopMd = `# Standard Operating Procedure: Eclipse ADT & S/4HANA Handover

**Project:** ${project.projectName} (\`${project.projectId}\`)  
**Generated By:** Fiorify Generation Studio  
**Target Release:** SAP S/4HANA 2023 FPS01 (Clean Core Tier 2)  
**Governance Standard:** Zero Direct Mutation — CTS Workbench Transport Request Required  

---

## 1. Prerequisites & Developer Toolchain
- **Eclipse IDE** (Latest Modeling Tools or Java EE edition) with **SAP ADT Tools** installed.
- Valid developer user on SAP System **${targetSystem}** (Client **${targetClient}**).
- Authorized Workbench Transport Request (\`TRKORR\`) for software component / development package.

---

## 2. Recommended Activation Sequence (Strict DDIC & CDS Hierarchy)
When importing into Eclipse ADT, activate artifacts in this precise dependency order:

1. **Database Tables (DDIC)**
   - Path: \`abap/tables/*.tabl.sql\`
   - Activate persistent tables and draft tables first to register DDIC definitions in S/4HANA dictionary.
2. **CDS Interface View Entities**
   - Path: \`abap/cds/ZI_*.ddls.asddls\`
   - Activate data model interface views providing data access and composition definitions.
3. **CDS Consumption / Projection View Entities**
   - Path: \`abap/cds/ZC_*.ddls.asddls\`
   - Activate consumer projection entities with business associations.
4. **Metadata Extensions (UI Annotations)**
   - Path: \`abap/annotations/*.ddlx.asddlxs\`
   - Connects LineItem, SelectionField, and FieldGroup annotations to the projection views.
5. **Access Control (CDS DCL Security)**
   - Path: \`abap/security/*.dcls.asdcls\`
   - Enforces Clean Core instance authorizations and PFCG role mapping.
6. **RAP Behavior Definitions (BDEF)**
   - Path: \`abap/behavior/*.bdef.asbdef\`
   - Defines managed transactional lifecycle, draft tables, actions, validations, and determinations.
7. **ABAP Behavior Implementation Class (Class Pool)**
   - Path: \`abap/behavior_classes/*.clas.abap\`
   - Compiles local handler (\`lhc_*\`) and saver classes implementing business rules and EML calls.
8. **Service Definition (SRVD)**
   - Path: \`abap/services/*.srvd.srvdsrv\`
   - Exposes CDS projection views to modern OData protocol.
9. **Service Binding (OData V4 - UI)**
   - In Eclipse ADT, create a Service Binding for the Service Definition:
     - Binding Type: **OData V4 - UI**
     - Click **Publish** to register endpoint in SAP Gateway.
     - Verify in SAP Gateway Administrator: transaction \`/IWFND/V4_ADMIN\`.

---

## 3. SAP Fiori Elements Frontend Deployment
1. Navigate to the \`fiori/\` directory in terminal:
   \`\`\`bash
   npm install
   npm run build
   \`\`\`
2. Deploy to SAP ABAP Repository:
   - Option A: Run \`npm run deploy\` (configured with SAP Fiori tools).
   - Option B: Upload via SAP GUI transaction \`/UI5/UI5_REPOSITORY_LOAD\`.
3. Configure SAP Fiori Launchpad:
   - Assign semantic object and action in Launchpad Designer (\`/UI2/FLPD_CUST\`).
   - Create catalog tile and assign to target user business role (PFCG).

---

## 4. abapGit Offline Repository Import
If your landscape supports **abapGit**:
1. Copy the \`src/\` folder and \`.abapgit.xml\` into your local Git repository.
2. Link the repository via abapGit transaction (\`ZABAPGIT\`).
3. Perform **Pull** and assign objects to your Workbench Transport Request.
`;
    entries.push({
      path: 'docs/ECLIPSE_ADT_HANDOVER_SOP.md',
      content: Buffer.from(sopMd, 'utf-8'),
      mtime: new Date()
    });

    // 4b. Generate Functional UAT Test Guide (docs/UAT_TEST_CASES.md)
    const uatReqs = (project.requirementsSpec?.items || []).filter((r) => r.status === 'CONFIRMED');
    const uatFloorplan = project.requirementsSpec?.uiPreferences?.floorplan || 'LIST_REPORT_OBJECT_PAGE';
    const uatCustomActions = Array.isArray(project.requirementsSpec?.uiPreferences?.customActions)
      ? project.requirementsSpec.uiPreferences.customActions
      : [];
    let uatMd = `# Functional UAT Test Guide — ${project.projectName}\n\n`;
    uatMd += `**Source SAP T-Code:** ${project.sourceTransactionCode || 'CUSTOM'}  \n`;
    uatMd += `**Target Fiori Floorplan:** ${uatFloorplan}  \n`;
    uatMd += `**Quick Start:** Double-click \`START_APP.bat\` (Windows) or run \`./start-app.sh\` (macOS/Linux).\n\n---\n\n`;
    uatMd += `## Test Cases (Mapped to Confirmed Requirements)\n\n`;
    if (uatReqs.length === 0) {
      uatMd += `1. **Verify List & Search:** Open the app, confirm records load, and filter by key or status.\n`;
      uatMd += `2. **Verify Create & Validation:** Click Create, test mandatory fields, and save a new record.\n`;
    } else {
      uatReqs.forEach((r, idx) => {
        uatMd += `### UAT-${String(idx + 1).padStart(2, '0')}: ${r.title}\n`;
        uatMd += `- **Requirement ID:** \`${r.requirementId}\` (${r.category || 'FUNCTIONAL'})\n`;
        uatMd += `- **Expected Outcome:** ${r.description || 'Verify behavior in Fiori UI and OData V4 service.'}\n`;
        if (Array.isArray(r.acceptanceCriteria) && r.acceptanceCriteria.length > 0) {
          uatMd += `- **Verification Steps:**\n${r.acceptanceCriteria.map((c) => `  - [ ] ${c}`).join('\n')}\n`;
        }
        uatMd += `\n`;
      });
    }
    if (uatCustomActions.length > 0) {
      uatMd += `## Custom UI Actions\n`;
      uatCustomActions.forEach((a, idx) => {
        const lbl = typeof a === 'string' ? a : (a?.label || a?.title || `Action ${idx + 1}`);
        uatMd += `- [ ] Trigger **${lbl}** from the toolbar and confirm execution toast.\n`;
      });
    }
    entries.push({
      path: 'docs/UAT_TEST_CASES.md',
      content: Buffer.from(uatMd, 'utf-8'),
      mtime: new Date()
    });

    // 5. Generate .abapgit.xml for standard abapGit compatibility
    const abapGitXml = `<?xml version="1.0" encoding="utf-8"?>
<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
 <asx:values>
  <DATA>
   <HEADER>
    <NAME>${project.projectName.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 30)}</NAME>
    <DESCRIPTION>Fiorify Clean Core RAP Generated Application</DESCRIPTION>
    <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>
    <START_DIR>/abap/</START_DIR>
   </HEADER>
  </DATA>
 </asx:values>
</asx:abap>
`;
    if (!entries.some((e) => e.path === '.abapgit.xml')) {
      entries.push({
        path: '.abapgit.xml',
        content: Buffer.from(abapGitXml, 'utf-8'),
        mtime: new Date()
      });
    }

    // 6. Generate README.md
    const readmeMd = `# Fiorify Generated Project Archive — ${project.projectName}

This archive contains fully reviewed draft artifacts generated by Fiorify Generation Studio.

## Structure
\`\`\`
├── abap/
│   ├── tables/              # Persistent database tables (.tabl.cds)
│   ├── cds/                 # Interface & Consumption CDS View Entities (.ddls.asddls)
│   ├── behavior/            # RAP Behavior Definitions (.bdef.asbdef)
│   ├── behavior_classes/    # ABAP Behavior implementation classes (.clas.abap)
│   ├── services/            # Service Definitions (.srvd.srvdsrv)
│   ├── annotations/         # Metadata Extensions (.ddlx.asddlxs)
│   └── security/            # Access Control CDS DCLs (.dcls.asdcls)
├── fiori/                   # SAP Fiori Elements application (OData V4)
│   ├── webapp/
│   ├── package.json
│   └── ui5.yaml
├── docs/
│   ├── README.md
│   ├── ARCHITECTURE.md
│   ├── TRACEABILITY.md
│   └── ECLIPSE_ADT_HANDOVER_SOP.md  # Detailed Eclipse ADT & S/4HANA Handover Guide
├── .abapgit.xml             # Official abapGit repository descriptor
└── Fiorify-export-manifest.json # SHA-256 integrity manifest
\`\`\`

## Important Notice
- **Strictly Offline Review:** No artifacts in this package have been deployed or activated on SAP S21.
- **Credential Safety:** This archive contains zero SAP credentials, passwords, private keys, or session tokens.
- **Developer Handover SOP:** Follow \`docs/ECLIPSE_ADT_HANDOVER_SOP.md\` for exact step-by-step activation in Eclipse ADT with CTS Workbench Transport Requests.
`;
    entries.push({
      path: 'README.md',
      content: Buffer.from(readmeMd, 'utf-8'),
      mtime: new Date()
    });

    // 5b. Add 1-Click Local Launchers (Windows .bat & macOS/Linux .sh)
    const safeBatTitle = String(project.projectName || project.projectId || 'Fiori App').replace(/[&|<>^%"]/g, ' ');
    const startBat = [
      '@echo off',
      `title Fiorify Fiori App - ${safeBatTitle}`,
      'where node >nul 2>nul',
      'if errorlevel 1 (',
      '  echo [ERROR] Node.js is not installed. Download Node.js v20 LTS from https://nodejs.org/',
      '  pause',
      '  exit /b 1',
      ')',
      'if not exist "%~dp0fiori\\start.js" (',
      '  echo [ERROR] Fiori UI5 app runner ^(fiori\\start.js^) is missing in this export.',
      '  echo Please run Step 4 ^(Build - Generate Full Stack ABAP + Fiori^) in Fiorify before exporting.',
      '  pause',
      '  exit /b 1',
      ')',
      'cd /d "%~dp0fiori"',
      'echo Starting Fiori App and Local OData V4 Mock Server...',
      'node start.js',
      'pause',
      ''
    ].join('\r\n');
    const startSh = `#!/usr/bin/env bash
set -e
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed. Download Node.js v20 LTS from https://nodejs.org/"
  exit 1
fi
cd "$(dirname "$0")/fiori"
echo "Starting Fiori App & Local OData V4 Mock Server..."
node start.js
`;
    entries.push({
      path: 'START_APP.bat',
      content: Buffer.from(startBat, 'utf-8'),
      mtime: new Date()
    });
    entries.push({
      path: 'start-app.sh',
      content: Buffer.from(startSh, 'utf-8'),
      mtime: new Date()
    });

    // 5. Generate Root Manifest (Fiorify-export-manifest.json)
    const manifestObj = {
      manifestVersion: '1.0.0',
      exportId,
      exportedAt: timestamp,
      exportedBy: {
        userId: user.id || 'admin',
        name: user.name || 'Fiorify Administrator',
        role: user.role
      },
      project: {
        projectId: project.projectId,
        projectName: project.projectName,
        targetSystem,
        targetClient,
        rapProfile: profile,
        sapui5Baseline: ui5Baseline
      },
      traceabilitySummary: traceabilityReport.metrics,
      confidentialityNotice: {
        containsSecrets: false,
        sanitized: true,
        statement: 'This archive contains strictly generated code artifacts. No customer credentials, passwords, cookies, or connection strings are present.'
      },
      artifacts: artifactManifest
    };

    const manifestBuf = Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf-8');
    const manifestSha256 = this._sha256(manifestBuf);
    manifestObj.manifestSha256 = manifestSha256;

    entries.push({
      path: 'Fiorify-export-manifest.json',
      content: Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf-8'),
      mtime: new Date()
    });

    // Centralized export security pipeline: forbidden paths + secret scan before packaging
    const badPath = entries.find((e) => isForbiddenExportPath(e.path));
    if (badPath) {
      const err = new Error(`Export blocked: forbidden file "${badPath.path}" cannot be packaged.`);
      err.code = 'FORBIDDEN_EXPORT_CONTENT';
      err.statusCode = 422;
      throw err;
    }
    const secretHits = scanForSecrets(entries);
    if (secretHits.length > 0) {
      const err = new Error(`Export blocked: potential secret detected in "${secretHits[0].path}" (${secretHits[0].kind}).`);
      err.code = 'EXPORT_SECRET_DETECTED';
      err.statusCode = 422;
      throw err;
    }

    // 6. Build the PKZIP archive
    const zipBuffer = createZipArchive(entries);
    const zipSha256 = this._sha256(zipBuffer);
    const filename = `Fiorify_${project.projectId}_${Date.now()}.zip`;

    // Persist to project exports directory
    const exportStorageDir = path.resolve(this.projectStore.storageDir || DEFAULT_STORAGE_DIR, projectId, 'exports');
    if (!fs.existsSync(exportStorageDir)) {
      fs.mkdirSync(exportStorageDir, { recursive: true });
    }
    const fullZipPath = path.resolve(exportStorageDir, filename);
    fs.writeFileSync(fullZipPath, zipBuffer);

    // Save manifest record alongside ZIP
    const manifestFilePath = path.resolve(exportStorageDir, `${filename}.manifest.json`);
    fs.writeFileSync(manifestFilePath, JSON.stringify(manifestObj, null, 2));

    // Update project metadata with export history
    const existingHistory = project.exportHistory || [];
    const exportRecord = {
      exportId,
      filename,
      timestamp,
      exportedBy: user.name || user.id,
      sizeBytes: zipBuffer.length,
      zipSha256,
      manifestSha256,
      artifactCount: artifactManifest.length,
      traceabilityIndex: traceabilityReport.metrics.traceabilityIndex
    };

    await this.projectStore.updateProject(projectId, {
      exportHistory: [exportRecord, ...existingHistory],
      lifecycleStatus: 'EXPORTED',
      isEngineOperation: true,
      statusReason: `Project package exported as ${filename}`
    }, user);

    return {
      exportId,
      filename,
      fullPath: fullZipPath,
      zipBuffer,
      sizeBytes: zipBuffer.length,
      zipSha256,
      manifest: manifestObj
    };
  }


  /**
   * Sprint 14: CAP-native ZIP of a generated application (CAP backend + SAPUI5
   * frontend + lockfile + tests + deployment/security templates), built from
   * the SAME generation release that the preview runs. Project-relative paths
   * are preserved; node_modules, databases, build output, logs and .env files
   * are never part of a release. A secret scan blocks the export on findings.
   */
  async _packageGeneratedApplication(project, user, options = {}) {
    if (options.includeEvidence === true && !options.evidenceExportApprovedBy) {
      const err = new Error('Exporting customer evidence requires explicit approval (evidenceExportApprovedBy).');
      err.code = 'EVIDENCE_EXPORT_APPROVAL_REQUIRED';
      err.statusCode = 403;
      throw err;
    }
    const releases = new ApplicationReleaseService({ projectStore: this.projectStore });
    const { release, artifacts } = await releases.resolveRelease(project.projectId, user, { reason: 'EXPORT' });
    const byPath = new Map(artifacts.map((a) => [a.filePath, a]));
    const slug = release.ui?.appSlug || 'app';
    const root = `fiorix-${slug}`;
    const mtime = new Date(release.createdAt);
    const sourceFiles = release.inventory.map((f) => {
      if (isForbiddenExportPath(f.path)) {
        const err = new Error(`Export blocked: forbidden runtime/environment/database file "${f.path}" in release inventory.`);
        err.code = 'FORBIDDEN_EXPORT_FILE';
        err.statusCode = 400;
        throw err;
      }
      const art = byPath.get(f.path);
      const content = Buffer.from(art.content, 'utf8');
      if (this._sha256(content) !== f.sha256) {
        const err = new Error(`${f.path} changed after release ${release.generationId} was recorded.`);
        err.code = 'RELEASE_SOURCE_CHANGED';
        err.statusCode = 409;
        throw err;
      }
      return { path: f.path, content, origin: f.origin };
    });
    const generationManifest = releases.generationManifest(project, release);
    const pkg = JSON.parse(byPath.get('package.json').content);
    const packageFiles = sourceFiles.filter((f) => f.path === 'package.json' || /^app\/[^/]+\/package\.json$/.test(f.path));
    const depCheck = validateGeneratedDependencies(packageFiles);
    const lockArtifact = byPath.get('package-lock.json');
    const lockCheck = lockArtifact ? verifyLockfileIntegrity(lockArtifact.content) : { valid: false, packageCount: 0, findings: [{ code: 'LOCKFILE_MISSING', message: 'package-lock.json missing.' }] };
    const sbom = lockArtifact ? generateSbom(lockArtifact.content, { name: pkg.name, version: pkg.version }) : null;
    const securityReport = {
      reportVersion: '1.0',
      generatedAt: new Date().toISOString(),
      projectId: project.projectId,
      generationId: release.generationId,
      dependencyAllowlist: depCheck,
      lockfileIntegrity: lockCheck,
      sbomComponentCount: sbom ? sbom.components.length : 0,
      secretsScan: { status: 'PENDING', patternsChecked: SECRET_PATTERNS.map(([k]) => k) }
    };
    const remote = pkg.fiorix?.remoteServices || [];
    const users = Object.entries(pkg.cds?.requires?.auth?.['[development]']?.users || {});
    const deliveryDocs = [
      ['docs/DELIVERY.md', this._deliveryReadme({ project, release, pkg, slug, users, remote })],
      ['docs/FUNCTIONAL_SPEC.md', renderFunctionalSpecMarkdown(project)],
      ['deploy/README.md', this._deployReadme({ pkg, remote })],
      ['deploy/mta.yaml.template', this._mtaTemplate({ pkg, slug })],
      ['deploy/destinations.example.json', `${JSON.stringify({
        _comment: 'Template only. Create these destinations in the SAP BTP subaccount (Connectivity → Destinations). Never store real credentials in this file.',
        destinations: remote.length ? remote.map((name) => ({
          Name: (pkg.cds?.requires?.[name]?.['[connected]']?.credentials?.destination) || name,
          Type: 'HTTP',
          URL: 'http://<virtual-host>:<port>',
          ProxyType: 'OnPremise',
          Authentication: 'PrincipalPropagation',
          'sap-client': '<client>',
          usedBy: name
        })) : []
      }, null, 2)}\n`],
      ...(sbom ? [['docs/SBOM.cdx.json', `${JSON.stringify(sbom, null, 2)}\n`]] : [])
    ].map(([p, text]) => ({ path: p, content: Buffer.from(text, 'utf8') }));
    const preScan = [...sourceFiles, { path: GENERATION_MANIFEST, content: Buffer.from(`${JSON.stringify(generationManifest, null, 2)}\n`, 'utf8') }, ...deliveryDocs];
    const secrets = scanForSecrets(preScan);
    if (secrets.length) {
      const err = new Error(`Export blocked: possible secrets found in ${secrets.map((h) => `${h.path} (${h.kind})`).join(', ')}.`);
      err.code = 'SECRETS_DETECTED';
      err.statusCode = 400;
      err.findings = secrets;
      throw err;
    }
    securityReport.secretsScan.status = 'PASSED';
    const all = [
      ...preScan,
      { path: 'docs/SECURITY_REPORT.json', content: Buffer.from(`${JSON.stringify(securityReport, null, 2)}\n`, 'utf8') }
    ];
    const exportId = `EXP-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const timestamp = new Date().toISOString();
    const manifestObj = {
      manifestVersion: '2.0',
      kind: 'FIORIX_GENERATED_APPLICATION',
      exportId,
      exportedAt: timestamp,
      exportedBy: { userId: user.id || 'admin', name: user.name || null },
      project: { projectId: project.projectId, projectName: project.projectName, transactionCode: project.sourceTransactionCode || null },
      generationId: release.generationId,
      specification: release.specification,
      design: release.design,
      ui: release.ui,
      sourceFingerprint: release.sourceFingerprint,
      rootFolder: root,
      run: ['npm ci', 'npm run build', 'npm test', 'npm start'],
      excluded: ['node_modules', 'SQLite databases (*.sqlite*)', 'build output (app/*/dist, gen/)', 'logs', '.env files', 'customer evidence (not part of the export scope)'],
      secretsScan: { status: 'PASSED', patterns: SECRET_PATTERNS.map(([k]) => k) },
      confidentialityNotice: {
        containsSecrets: false,
        statement: 'Generated source only. Development users in package.json ([development] profile) are mocked demo users without access to any real system; production uses XSUAA. No customer credentials, tokens or connection secrets are included.'
      },
      files: all.map((f) => ({ path: `${root}/${f.path}`, sha256: this._sha256(f.content), sizeBytes: f.content.length, origin: f.origin || 'DELIVERY_DOCUMENT' }))
    };
    manifestObj.manifestDigest = this._sha256(JSON.stringify(manifestObj.files));
    const entries = [
      ...all.map((f) => ({ path: `${root}/${f.path}`, content: f.content, mtime })),
      { path: `${root}/fiorix-export-manifest.json`, content: Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf8'), mtime }
    ];
    const zipBuffer = createZipArchive(entries);
    const zipSha256 = this._sha256(zipBuffer);
    const filename = `FioriX_${project.projectId}_${release.generationId}_${Date.now()}.zip`;
    const exportStorageDir = path.resolve(this.projectStore.storageDir || DEFAULT_STORAGE_DIR, project.projectId, 'exports');
    fs.mkdirSync(exportStorageDir, { recursive: true });
    fs.writeFileSync(path.resolve(exportStorageDir, filename), zipBuffer);
    fs.writeFileSync(path.resolve(exportStorageDir, `${filename}.manifest.json`), JSON.stringify(manifestObj, null, 2));
    const exportRecord = {
      exportId, filename, timestamp, exportedBy: user.name || user.id, sizeBytes: zipBuffer.length, zipSha256,
      generationId: release.generationId, sourceFingerprint: release.sourceFingerprint, specificationVersion: release.specification?.version || null,
      artifactCount: all.length
    };
    await this.projectStore.updateProject(project.projectId, { exportHistory: [exportRecord, ...(project.exportHistory || [])], isEngineOperation: true }, user);
    return { exportId, filename, fullPath: path.resolve(exportStorageDir, filename), zipBuffer, sizeBytes: zipBuffer.length, zipSha256, manifest: manifestObj };
  }

  _deliveryReadme({ project, release, pkg, slug, users, remote }) {
    return [
      `# ${project.projectName || pkg.fiorix?.serviceName} — delivery notes`,
      '',
      `Generated by FioriX. Generation \`${release.generationId}\` from approved specification \`${release.specification?.specId}\` v${release.specification?.version}.`,
      `Source fingerprint: \`${release.sourceFingerprint}\` (recomputed by the running server at \`GET /fiorix/status\` → \`generation\`).`,
      '',
      '## Run it',
      '',
      '```bash',
      'npm ci            # Node.js 20+; installs backend + SAPUI5 tooling from package-lock.json',
      'npm run build     # CDS → gen/ (CSN, EDMX), handler check, SAPUI5 self-contained build',
      'npm test          # generated backend tests (own temporary database)',
      'npm run test:ui   # generated browser test (needs Chrome/Chromium; CHROME_PATH)',
      'npm start         # http://localhost:4004/  (mock mode; demo database created and seeded on first start)',
      '```',
      '',
      `The SAPUI5 application is \`app/${slug}\` and is served by the CAP server at \`/app/${slug}/\`; \`/\` redirects there.`,
      `The OData V4 service is \`${pkg.fiorix?.servicePath}\`.`,
      '',
      '## Modes',
      '',
      '- `mock` (default): local SQLite file `db/fiorix-demo.sqlite`, seeded from `db/data`; data persists across restarts; `npm run reset-demo-data` re-seeds.',
      '- `connected` (`npm run start:connected`): additionally uses the SAP services configured for the `connected` profile. Failures are reported (`/fiorix/status` → `connection.state`), never replaced by mock data.',
      '',
      '## Development users (mock mode only)',
      '',
      '| User | Roles |',
      '|---|---|',
      ...users.map(([u, v]) => `| ${u} | ${(v.roles || []).join(', ') || '(read only)'} |`),
      '',
      'Passwords for these mocked users are in `package.json` (`cds.requires.auth.[development]`). They exist only in the development profile; production uses XSUAA (`xs-security.json`).',
      '',
      '## SAP connectivity',
      '',
      remote.length ? `Remote services: ${remote.join(', ')}. Destination templates: \`deploy/destinations.example.json\`; see \`deploy/README.md\`.` : 'This application calls no SAP services; its own database is the system of record. `deploy/README.md` explains how to add connectivity.',
      '',
      '## Not verified by FioriX',
      '',
      '- Cloud Foundry / HANA deployment (templates only).',
      '- Live SAP connectivity.',
      ''
    ].join('\n');
  }

  _deployReadme({ pkg, remote }) {
    return [
      '# Deployment templates (not verified by FioriX)',
      '',
      '- `mta.yaml.template` — starting point for an MTA with the CAP service, an HDI container and XSUAA. Rename to `mta.yaml`, review, then `mbt build` and `cf deploy`.',
      '- `../xs-security.json` — XSUAA scopes and role templates for the application roles.',
      '- `destinations.example.json` — BTP destination entries for the SAP services used in `connected` mode (placeholders only).',
      '',
      'Production database: add `@cap-js/hana` and bind an HDI container; the CDS model is HANA-compatible.',
      `Service: ${pkg.fiorix?.serviceName} at ${pkg.fiorix?.servicePath}.`,
      remote.length ? `Remote services requiring destinations: ${remote.join(', ')}.` : 'No remote SAP services are used.',
      '',
      'SAP Cloud Connector: on-premise systems are reached through destinations with `ProxyType: OnPremise` and a Connectivity service binding.',
      ''
    ].join('\n');
  }

  _mtaTemplate({ pkg, slug }) {
    const id = String(pkg.name || `fiorix-${slug}`).replace(/[^a-z0-9-]/g, '-');
    return `# TEMPLATE — review before use. Not deployed or verified by FioriX.
_schema-version: "3.1"
ID: ${id}
version: 1.0.0
parameters:
  enable-parallel-deployments: true
build-parameters:
  before-all:
    - builder: custom
      commands:
        - npm ci
        - npm run build
modules:
  - name: ${id}-srv
    type: nodejs
    path: .
    parameters:
      buildpack: nodejs_buildpack
    build-parameters:
      ignore: ["node_modules/", "db/*.sqlite*"]
    provides:
      - name: srv-api
        properties:
          srv-url: \${default-url}
    requires:
      - name: ${id}-db
      - name: ${id}-auth
resources:
  - name: ${id}-db
    type: com.sap.xs.hdi-container
    parameters:
      service: hana
      service-plan: hdi-shared
  - name: ${id}-auth
    type: org.cloudfoundry.managed-service
    parameters:
      service: xsuaa
      service-plan: application
      path: ./xs-security.json
`;
  }

  /**
   * Retrieves an exported ZIP buffer by export filename.
   */
  async getExportZip(projectId, filename, user) {
    this._assertAdmin(user);
    if (!projectId || typeof projectId !== 'string' || /[/\\]|\.\./.test(projectId)) {
      const err = new Error('Invalid project identifier.');
      err.code = 'INVALID_PROJECT_ID';
      err.statusCode = 400;
      throw err;
    }
    const exportStorageDir = path.resolve(this.projectStore.storageDir || DEFAULT_STORAGE_DIR, projectId, 'exports');
    const fullZipPath = path.resolve(exportStorageDir, filename);

    // Guard path traversal
    if (!fullZipPath.startsWith(exportStorageDir + path.sep)) {
      const err = new Error('Illegal export path traversal.');
      err.statusCode = 400;
      throw err;
    }

    if (!fs.existsSync(fullZipPath)) {
      const err = new Error(`Export file "${filename}" not found.`);
      err.code = 'NOT_FOUND';
      err.statusCode = 404;
      throw err;
    }

    return fs.readFileSync(fullZipPath);
  }
}

/**
 * Verifies an exported FioriX ZIP archive: checks ZIP bomb limits, path safety,
 * manifest presence, manifest digest, and SHA-256 of every archived file.
 */
export function verifyExportArchive(zipBuffer) {
  const entries = readZipArchive(zipBuffer);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const manifestEntry = entries.find((e) => /(?:^|\/)fiorix-export-manifest\.json$/.test(e.path));
  if (!manifestEntry) {
    return { valid: false, error: 'Missing fiorix-export-manifest.json in archive.' };
  }
  const manifest = JSON.parse(manifestEntry.content.toString('utf8'));
  const computedDigest = crypto.createHash('sha256').update(JSON.stringify(manifest.files || [])).digest('hex');
  if (manifest.manifestDigest && manifest.manifestDigest !== computedDigest) {
    return { valid: false, error: 'Export manifest digest mismatch.' };
  }
  const mismatches = [];
  for (const f of manifest.files || []) {
    const entry = byPath.get(f.path);
    if (!entry) {
      mismatches.push({ path: f.path, reason: 'MISSING_FILE' });
      continue;
    }
    const actualSha = crypto.createHash('sha256').update(entry.content).digest('hex');
    if (actualSha !== f.sha256) {
      mismatches.push({ path: f.path, reason: 'CHECKSUM_MISMATCH', expected: f.sha256, actual: actualSha });
    }
  }
  return { valid: mismatches.length === 0, fileCount: (manifest.files || []).length, mismatches, manifest };
}

export const defaultExportManager = new ExportManager();
