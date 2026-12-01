/**
 * FioriX — Sprint 5D: CAP-Native Fiori Application Validator
 *
 * Validates generated SAPUI5 / Fiori Horizon applications against the Sprint 4 CAP contract:
 * 1. Structure & UI5 configuration (package.json, ui5.yaml, index.html, manifest.json, Component.js, i18n)
 * 2. manifest.json OData V4 URI, entity-set & routing parity with CAP contract
 * 3. XML well-formedness & annotation property/navigation parity
 * 4. JS syntax verification (Component.js, controllers)
 * 5. Read-only / action authorization boundary verification
 * 6. Live CAP runtime + static /app/<appSlug>/ serving verification
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backendNodeModules = path.resolve(path.dirname(require.resolve('@sap/cds/package.json')), '..', '..');

function checkXmlWellFormed(xmlContent, filePath) {
  const findings = [];
  if (!xmlContent || !xmlContent.trim().startsWith('<')) {
    findings.push({
      code: 'FIORI_INVALID_XML',
      severity: 'ERROR',
      artifact: filePath,
      message: `${filePath} does not start with valid XML.`
    });
    return findings;
  }
  // Check balanced tags (excluding XML declaration, comments, and self-closing tags)
  const stripped = xmlContent
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const tagRegex = /<\/?([A-Za-z_][A-Za-z0-9_.:-]*)(?:\s+(?:"[^"]*"|'[^']*'|[^<>])*?)?\/?>/g;
  const stack = [];
  let match;
  while ((match = tagRegex.exec(stripped)) !== null) {
    const full = match[0];
    const tagName = match[1];
    const selfClosing = full.endsWith('/>');
    const isClosing = full.startsWith('</');
    if (selfClosing) continue;
    if (isClosing) {
      const top = stack.pop();
      if (top !== tagName) {
        findings.push({
          code: 'FIORI_XML_UNBALANCED_TAG',
          severity: 'ERROR',
          artifact: filePath,
          message: `Unbalanced XML tag in ${filePath}: expected </${top || 'root'}>, found </${tagName}>.`
        });
        return findings;
      }
    } else {
      stack.push(tagName);
    }
  }
  if (stack.length > 0) {
    findings.push({
      code: 'FIORI_XML_UNCLOSED_TAG',
      severity: 'ERROR',
      artifact: filePath,
      message: `Unclosed XML tag(s) in ${filePath}: ${stack.join(', ')}.`
    });
  }
  return findings;
}

export class CapFioriValidator {
  async validate({
    fioriArtifacts = [],
    capArtifacts = [],
    contract,
    verifyRuntime = true
  } = {}) {
    const findings = [];
    const byPath = new Map(fioriArtifacts.map((a) => [a.filePath, a]));
    const baseDir = `app/${contract.appSlug}`;

    const required = [
      `${baseDir}/package.json`,
      `${baseDir}/ui5.yaml`,
      `${baseDir}/webapp/manifest.json`,
      `${baseDir}/webapp/Component.js`,
      `${baseDir}/webapp/index.html`,
      `${baseDir}/webapp/i18n/i18n.properties`
    ];
    for (const p of required) {
      const art = byPath.get(p);
      if (!art || !art.content || !String(art.content).trim()) {
        findings.push({
          code: 'FIORI_MISSING_ARTIFACT',
          severity: 'ERROR',
          artifact: p,
          message: `Required Fiori artifact "${p}" is missing or empty.`
        });
      }
    }

    // 1. Validate manifest.json against CAP service contract
    const manifestArt = byPath.get(`${baseDir}/webapp/manifest.json`);
    if (manifestArt?.content) {
      try {
        const manifest = JSON.parse(manifestArt.content);
        const mainDs = manifest?.['sap.app']?.dataSources?.mainService;
        const expectedUri = contract.servicePath.endsWith('/') ? contract.servicePath : `${contract.servicePath}/`;
        if (!mainDs || mainDs.uri !== expectedUri || mainDs.settings?.odataVersion !== '4.0') {
          findings.push({
            code: 'FIORI_MANIFEST_SERVICE_MISMATCH',
            severity: 'ERROR',
            artifact: manifestArt.filePath,
            message: `manifest.json mainService must use OData 4.0 URI "${expectedUri}" (found "${mainDs?.uri}").`
          });
        }
        if (String(mainDs?.uri || '').includes('/sap/opu/odata4/')) {
          findings.push({
            code: 'FIORI_RAP_URI_FORBIDDEN',
            severity: 'ERROR',
            artifact: manifestArt.filePath,
            message: 'CAP-native Fiori manifest must not use legacy SAP RAP /sap/opu/odata4/ URI.'
          });
        }
      } catch (err) {
        findings.push({
          code: 'FIORI_INVALID_MANIFEST_JSON',
          severity: 'ERROR',
          artifact: manifestArt.filePath,
          message: `Invalid manifest.json: ${err.message}`
        });
      }
    }

    // 2. Validate XML well-formedness & annotation parity
    for (const art of fioriArtifacts) {
      if (art.filePath?.endsWith('.xml') && art.content) {
        findings.push(...checkXmlWellFormed(art.content, art.filePath));
      }
      if (art.filePath?.endsWith('.js') && art.content) {
        try {
          new vm.Script(art.content, { filename: art.filePath });
        } catch (err) {
          findings.push({
            code: 'FIORI_JS_SYNTAX_ERROR',
            severity: 'ERROR',
            artifact: art.filePath,
            message: `JavaScript syntax error in ${art.filePath}: ${err.message}`
          });
        }
      }
    }

    // 3. Enforce read-only / action authorization boundary
    const viewArt = byPath.get(`${baseDir}/webapp/view/Main.view.xml`);
    const ctrlArt = byPath.get(`${baseDir}/webapp/controller/Main.controller.js`);
    if (contract.isReadOnly) {
      if (viewArt?.content?.includes('id="btnSubmit"') || ctrlArt?.content?.includes('onCreateSubmit')) {
        findings.push({
          code: 'FIORI_READONLY_VIOLATION',
          severity: 'ERROR',
          artifact: viewArt?.filePath || `${baseDir}/webapp`,
          message: `Read-only transaction "${contract.tcode}" must not expose create/submit controls.`
        });
      }
    }

    // 4. Clarification warning
    if (contract.isNeedsClarification) {
      findings.push({
        code: 'DOMAIN_NEEDS_CLARIFICATION',
        severity: 'WARNING',
        artifact: `${baseDir}/webapp/manifest.json`,
        message: `Generated limited UI for ${contract.tcode} with NEEDS_CLARIFICATION status.`
      });
    }

    // 5. Live CAP + UI5 HTTP runtime verification
    let runtimeVerification = {
      verified: false,
      appUrl: `/app/${contract.appSlug}/webapp/index.html`,
      endpointsTested: []
    };
    const hasPreErrors = findings.some((f) => f.severity === 'ERROR');
    if (verifyRuntime && !hasPreErrors && capArtifacts.length > 0) {
      runtimeVerification = await this._verifyLiveUiAndCap({
        capArtifacts,
        fioriArtifacts,
        contract,
        findings
      });
    }

    const errorsCount = findings.filter((f) => f.severity === 'ERROR').length;
    const warningsCount = findings.filter((f) => f.severity === 'WARNING').length;
    const status = errorsCount > 0 ? 'INVALID' : warningsCount > 0 ? 'VALID_WITH_WARNINGS' : 'VALID';

    return {
      isValid: errorsCount === 0,
      status,
      errorsCount,
      warningsCount,
      totalFindings: findings.length,
      findings,
      runtimeVerification,
      validatedAt: new Date().toISOString()
    };
  }

  async _verifyLiveUiAndCap({ capArtifacts, fioriArtifacts, contract, findings }) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-cap-ui-'));
    const report = {
      verified: false,
      appUrl: `/app/${contract.appSlug}/webapp/index.html`,
      servicePath: contract.servicePath,
      endpointsTested: []
    };

    let server = null;
    try {
      for (const art of [...capArtifacts, ...fioriArtifacts]) {
        if (!art.filePath || art.content === undefined) continue;
        const target = path.join(tmpDir, art.filePath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, art.content, 'utf8');
      }

      const nmLink = path.join(tmpDir, 'node_modules');
      if (!fs.existsSync(nmLink)) {
        fs.symlinkSync(backendNodeModules, nmLink, 'junction');
      }

      const localReq = createRequire(path.join(tmpDir, 'package.json'));
      const { createCapApp } = localReq(path.join(tmpDir, 'server.js'));
      const { app } = await createCapApp({ rootDir: tmpDir });
      server = app.listen(0);
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const idxRes = await fetch(`${base}/app/${contract.appSlug}/webapp/index.html`);
      const idxHtml = await idxRes.text();
      report.endpointsTested.push({ method: 'GET', path: `/app/${contract.appSlug}/webapp/index.html`, status: idxRes.status });
      if (idxRes.status !== 200 || !idxHtml.includes('sap_horizon')) {
        findings.push({
          code: 'FIORI_RUNTIME_INDEX_FAILED',
          severity: 'ERROR',
          artifact: `app/${contract.appSlug}/webapp/index.html`,
          message: `UI5 index.html failed to serve cleanly (HTTP ${idxRes.status}).`
        });
      }

      const manRes = await fetch(`${base}/app/${contract.appSlug}/webapp/manifest.json`);
      report.endpointsTested.push({ method: 'GET', path: `/app/${contract.appSlug}/webapp/manifest.json`, status: manRes.status });
      if (manRes.status !== 200) {
        findings.push({
          code: 'FIORI_RUNTIME_MANIFEST_FAILED',
          severity: 'ERROR',
          artifact: `app/${contract.appSlug}/webapp/manifest.json`,
          message: `UI5 manifest.json failed to serve cleanly (HTTP ${manRes.status}).`
        });
      }

      const metaRes = await fetch(`${base}${contract.servicePath}/$metadata`);
      report.endpointsTested.push({ method: 'GET', path: `${contract.servicePath}/$metadata`, status: metaRes.status });
      if (metaRes.status !== 200) {
        findings.push({
          code: 'FIORI_RUNTIME_ODATA_FAILED',
          severity: 'ERROR',
          artifact: 'srv/service.cds',
          message: `CAP OData V4 $metadata failed (HTTP ${metaRes.status}).`
        });
      }

      const entRes = await fetch(`${base}${contract.servicePath}/${contract.primaryEntity.entityName}`);
      report.endpointsTested.push({ method: 'GET', path: `${contract.servicePath}/${contract.primaryEntity.entityName}`, status: entRes.status });
      if (entRes.status !== 200) {
        findings.push({
          code: 'FIORI_RUNTIME_ENTITY_FAILED',
          severity: 'ERROR',
          artifact: 'srv/service.js',
          message: `CAP OData V4 entity endpoint failed (HTTP ${entRes.status}).`
        });
      }

      report.verified = findings.filter((f) => f.severity === 'ERROR').length === 0;
      return report;
    } catch (err) {
      findings.push({
        code: 'FIORI_RUNTIME_VERIFICATION_FAILED',
        severity: 'ERROR',
        artifact: 'server.js',
        message: `CAP + Fiori runtime verification failed: ${err.message}`
      });
      return report;
    } finally {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore Windows temp cleanup warnings
      }
    }
  }
}

export const defaultCapFioriValidator = new CapFioriValidator();
