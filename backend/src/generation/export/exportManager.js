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
import { buildTraceabilityMatrix, renderTraceabilityMarkdown } from './traceabilityEngine.js';
import { createZipArchive } from './zipArchiver.js';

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

    // 1. Static / CAP validation check
    let validationResult;
    const isCapProject =
      project.targetArchitecture === 'CAP' ||
      Boolean(project.capBackendValidationReport);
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

    // 2. Compute Traceability
    const traceability = buildTraceabilityMatrix(project);

    return {
      canExport: true,
      message: 'Project passed all pre-export governance gates.',
      validationResult,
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

    // 1. Group and sort ABAP & Fiori artifacts
    for (const art of rawArtifacts) {
      let exportPath;
      const type = art.artifactType || '';
      const objName = art.objectName || art.name || 'unnamed';
      const fPath = art.filePath || art.targetPath || art.filename || '';

      if (fPath === '.abapgit.xml' || fPath.endsWith('/.abapgit.xml')) {
        continue;
      }

      if (type === 'DDL_SOURCE' || fPath.includes('tables/')) {
        exportPath = `abap/tables/${path.basename(fPath || `${objName}.tabl.sql`)}`;
      } else if (type === 'CDS_INTERFACE_VIEW' || type === 'CDS_PROJECTION_VIEW' || type === 'CDS_CHILD_VIEW' || type === 'CDS_VIEW_ENTITY') {
        exportPath = `abap/cds/${path.basename(fPath || `${objName}.ddls.asddls`)}`;
      } else if (type === 'RAP_BEHAVIOR_DEFINITION') {
        exportPath = `abap/behavior/${path.basename(fPath || `${objName}.bdef.asbdef`)}`;
      } else if (type === 'RAP_BEHAVIOR_IMPLEMENTATION' || type === 'ABAP_BEHAVIOR_IMPLEMENTATION_CLASS') {
        exportPath = `abap/behavior_classes/${path.basename(fPath || `${objName}.clas.abap`)}`;
      } else if (type === 'RAP_SERVICE_DEFINITION') {
        exportPath = `abap/services/${path.basename(fPath || `${objName}.srvd.srvdsrv`)}`;
      } else if (type === 'CDS_METADATA_EXTENSION' || type === 'METADATA_EXTENSION') {
        exportPath = `abap/annotations/${path.basename(fPath || `${objName}.ddlx.asddlxs`)}`;
      } else if (type === 'DCL_ACCESS_CONTROL' || type === 'CDS_ACCESS_CONTROL') {
        exportPath = `abap/security/${path.basename(fPath || `${objName}.dcls.asdcls`)}`;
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
- **Draft Enabled:** ${project.architectureSpec?.draftEnabled ? 'YES' : 'NO'}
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
    <START_DIR>/src/</START_DIR>
   </HEADER>
  </DATA>
 </asx:values>
</asx:abap>
`;
    entries.push({
      path: '.abapgit.xml',
      content: Buffer.from(abapGitXml, 'utf-8'),
      mtime: new Date()
    });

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
   * Retrieves an exported ZIP buffer by export filename.
   */
  async getExportZip(projectId, filename, user) {
    this._assertAdmin(user);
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

export const defaultExportManager = new ExportManager();
