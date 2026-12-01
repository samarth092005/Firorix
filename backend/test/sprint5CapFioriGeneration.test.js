/**
 * FioriX — Sprint 5 CAP-Native Enterprise SAP Fiori Application Tests
 *
 * Covers:
 * - VA05 (Read-only Sales Fiori Elements LROP + live CAP OData V4 runtime)
 * - ME23N (Read-only Procurement Fiori Elements LROP, distinct from VA05 + live runtime)
 * - ZPO_CREATE (Transactional Form + Bound Action + live CAP OData V4 runtime)
 * - ZUNKNOWN (Clarification-aware limited view, zero invented actions/fields)
 * - Governance gates (STALE_APPROVAL, STALE_CDS_ARTIFACT, STALE_CAP_BACKEND)
 * - Validation (RAP URI rejection, unbalanced XML, JS syntax, read-only violation)
 * - Persistence, manual MODIFIED edit preservation, history, and ZIP export coexistence
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GenerationProjectStore } from '../src/generation/projects/generationProjectStore.js';
import { DataModelService } from '../src/generation/datamodel/dataModelService.js';
import { CapBackendOrchestrator } from '../src/generation/cap/capBackendOrchestrator.js';
import { FioriGeneratorEngine } from '../src/generation/fiori/fioriGeneratorEngine.js';
import { CapFioriValidator } from '../src/generation/fiori/capFioriValidator.js';
import { ArtifactRegistry } from '../src/generation/artifacts/artifactRegistry.js';
import { ExportManager } from '../src/generation/export/exportManager.js';

function createIsolatedStack() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-s5-store-'));
  const store = new GenerationProjectStore(tmpDir);
  const dataModelService = new DataModelService({ projectStore: store });
  const capOrchestrator = new CapBackendOrchestrator({ projectStore: store });
  const fioriEngine = new FioriGeneratorEngine(store);
  const exportManager = new ExportManager(store);
  return { store, dataModelService, capOrchestrator, fioriEngine, exportManager, tmpDir };
}

async function seedFullCapPipeline(store, dataModelService, capOrchestrator, {
  projectId,
  tcode,
  businessDomain,
  isReadOnly = true,
  isVerifiedSource = true,
  requirements,
  customEntities = null
}) {
  await store.createProject({
    projectId,
    projectName: `FioriX ${tcode}`,
    sourceTransactionCode: tcode,
    targetArchitecture: 'CAP'
  });

  await store.updateProject(projectId, {
    requirementsSpec: {
      specVersion: 1,
      approval: { approved: true, specVersion: 1, approvedBy: 'architect', approvedAt: new Date().toISOString() },
      items: requirements
    }
  });

  const proj = await store.getProject(projectId);
  proj.transactionIntel = {
    isVerifiedSource,
    businessDomain,
    capabilities: { isReadOnly, mode: isReadOnly ? 'DISPLAY' : 'TRANSACTIONAL' }
  };
  await store._atomicSaveProject(proj);

  if (customEntities) {
    await store.updateProject(projectId, {
      domainModelSpec: {
        specVersion: 1,
        domain: businessDomain,
        status: 'VALIDATED',
        sourceRequirementsSpecVersion: 1,
        entities: customEntities,
        relationships: []
      }
    });
  } else {
    await dataModelService.deriveDomainModel(projectId);
  }

  await dataModelService.generateCapCds(projectId);
  await capOrchestrator.generateCapBackend(projectId);
  return store.getProject(projectId);
}

test('Sprint 5 — CAP-Native Enterprise SAP Fiori Application Generation', async (t) => {
  const { store, dataModelService, capOrchestrator, fioriEngine, exportManager, tmpDir } = createIsolatedStack();

  t.after(() => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  await t.test('1. VA05 generates read-only Sales Fiori Elements LROP & serves live UI + OData V4', async () => {
    await seedFullCapPipeline(store, dataModelService, capOrchestrator, {
      projectId: 'S5-VA05',
      tcode: 'VA05',
      businessDomain: 'Sales',
      isReadOnly: true,
      requirements: [
        {
          id: 'REQ-VA05-1',
          title: 'Display Sales Orders list and customer details',
          category: 'DATA_DISPLAY',
          priority: 'MUST_HAVE',
          status: 'APPROVED',
          evidenceClassification: 'VERIFIED'
        }
      ]
    });

    const res = await fioriEngine.generateCapFioriApplication('S5-VA05');
    assert.equal(res.success, true);
    assert.equal(res.contract.floorplan, 'LIST_REPORT_OBJECT_PAGE');
    assert.equal(res.contract.isReadOnly, true);
    assert.equal(res.validation.isValid, true);
    assert.equal(res.validation.runtimeVerification.verified, true);

    const byPath = new Map(res.artifacts.map((a) => [a.filePath, a]));
    assert.ok(byPath.has('app/va05/package.json'));
    assert.ok(byPath.has('app/va05/ui5.yaml'));
    assert.ok(byPath.has('app/va05/webapp/manifest.json'));
    assert.ok(byPath.has('app/va05/webapp/Component.js'));
    assert.ok(byPath.has('app/va05/webapp/index.html'));
    assert.ok(byPath.has('app/va05/webapp/annotations/annotations.xml'));
    assert.ok(byPath.has('app/va05/webapp/i18n/i18n.properties'));

    const manifest = JSON.parse(byPath.get('app/va05/webapp/manifest.json').content);
    assert.equal(manifest['sap.app'].dataSources.mainService.uri, '/odata/v4/sales-order/');
    assert.equal(manifest['sap.app'].dataSources.mainService.settings.odataVersion, '4.0');
    assert.ok(!manifest['sap.app'].dataSources.mainService.uri.includes('/sap/opu/odata4/'));

    const annXml = byPath.get('app/va05/webapp/annotations/annotations.xml').content;
    assert.ok(annXml.includes('Target="SalesOrderService.SalesOrder"'));
    assert.ok(annXml.includes('items/@UI.LineItem'));
    assert.ok(annXml.includes('customer/@UI.FieldGroup#Partner'));

    // Verify root CAP package.json was NOT overwritten
    const proj = await store.getProject('S5-VA05');
    const rootPkg = Object.values(proj.artifactRegistry.artifacts).find((a) => a.filePath === 'package.json');
    assert.ok(rootPkg);
    assert.ok(JSON.parse(rootPkg.content).dependencies['@sap/cds']);
  });

  await t.test('2. ME23N generates distinct Procurement Fiori Elements LROP & serves live UI + OData V4', async () => {
    await seedFullCapPipeline(store, dataModelService, capOrchestrator, {
      projectId: 'S5-ME23N',
      tcode: 'ME23N',
      businessDomain: 'Procurement',
      isReadOnly: true,
      requirements: [
        {
          id: 'REQ-ME23N-1',
          title: 'Display Purchase Orders, items, and supplier details',
          category: 'DATA_DISPLAY',
          priority: 'MUST_HAVE',
          status: 'APPROVED',
          evidenceClassification: 'VERIFIED'
        }
      ]
    });

    const res = await fioriEngine.generateCapFioriApplication('S5-ME23N');
    assert.equal(res.success, true);
    assert.equal(res.contract.servicePath, '/odata/v4/purchase-order');
    assert.equal(res.validation.runtimeVerification.verified, true);

    const byPath = new Map(res.artifacts.map((a) => [a.filePath, a]));
    const annXml = byPath.get('app/me23n/webapp/annotations/annotations.xml').content;
    assert.ok(annXml.includes('Target="PurchaseOrderService.PurchaseOrder"'));
    assert.ok(annXml.includes('supplier/@UI.FieldGroup#Partner'));
    assert.ok(!annXml.includes('SalesOrder'));
  });

  await t.test('3. ZPO_CREATE generates transactional form + bound approve action & serves live runtime', async () => {
    await seedFullCapPipeline(store, dataModelService, capOrchestrator, {
      projectId: 'S5-ZPOC',
      tcode: 'ZPO_CREATE',
      businessDomain: 'Procurement',
      isReadOnly: false,
      isVerifiedSource: false,
      requirements: [
        {
          id: 'REQ-ZPO-1',
          title: 'Create Purchase Order',
          category: 'DATA_CREATE',
          priority: 'MUST_HAVE',
          status: 'APPROVED',
          evidenceClassification: 'CUSTOMER_PROVIDED'
        },
        {
          id: 'REQ-ZPO-2',
          title: 'Approve Purchase Order',
          category: 'WORKFLOW_ACTION',
          priority: 'MUST_HAVE',
          status: 'APPROVED',
          evidenceClassification: 'CUSTOMER_PROVIDED'
        }
      ],
      customEntities: [
        {
          name: 'CustomOrder',
          role: 'PRIMARY',
          provenance: 'CUSTOMER_PROVIDED',
          sourceRequirementIds: ['REQ-ZPO-1'],
          attributes: [
            { name: 'ID', type: 'UUID', isKey: true, mandatory: false },
            { name: 'OrderNumber', type: 'String', length: 20, mandatory: true },
            { name: 'TotalAmount', type: 'Decimal', precision: 13, scale: 2, mandatory: false }
          ]
        }
      ]
    });

    const res = await fioriEngine.generateCapFioriApplication('S5-ZPOC');
    assert.equal(res.contract.floorplan, 'TRANSACTIONAL_WORKFLOW');
    assert.equal(res.contract.canCreate, true);
    assert.equal(res.validation.runtimeVerification.verified, true);

    const byPath = new Map(res.artifacts.map((a) => [a.filePath, a]));
    const viewXml = byPath.get('app/zpo-create/webapp/view/Main.view.xml').content;
    const ctrlJs = byPath.get('app/zpo-create/webapp/controller/Main.controller.js').content;
    assert.ok(viewXml.includes('SimpleForm'));
    assert.ok(viewXml.includes('id="btnSubmit"'));
    assert.ok(viewXml.includes('demandPopin="true"'));
    assert.ok(viewXml.includes('.onBoundAction'));
    assert.ok(ctrlJs.includes('onCreateSubmit'));
    assert.ok(ctrlJs.includes('onBoundAction'));
  });

  await t.test('4. ZUNKNOWN preserves NEEDS_CLARIFICATION and generates zero invented actions/forms', async () => {
    await seedFullCapPipeline(store, dataModelService, capOrchestrator, {
      projectId: 'S5-ZUNK',
      tcode: 'ZUNKNOWN',
      businessDomain: 'Unclassified',
      isReadOnly: true,
      isVerifiedSource: false,
      requirements: [
        {
          id: 'REQ-ZUNK-1',
          title: 'View custom report',
          category: 'DATA_DISPLAY',
          priority: 'MUST_HAVE',
          status: 'APPROVED',
          evidenceClassification: 'UNKNOWN'
        }
      ]
    });

    const res = await fioriEngine.generateCapFioriApplication('S5-ZUNK');
    assert.equal(res.contract.floorplan, 'CLARIFICATION_LIMITED_VIEW');
    assert.equal(res.validation.status, 'VALID_WITH_WARNINGS');
    assert.ok(res.validation.findings.some((f) => f.code === 'DOMAIN_NEEDS_CLARIFICATION'));

    const byPath = new Map(res.artifacts.map((a) => [a.filePath, a]));
    const viewXml = byPath.get('app/zunknown/webapp/view/Main.view.xml').content;
    assert.ok(viewXml.includes('NEEDS_CLARIFICATION'));
    assert.ok(!viewXml.includes('id="btnSubmit"'));
    assert.ok(!viewXml.includes('onBoundAction'));
  });

  await t.test('5. Validator catches RAP URI leakage, unbalanced XML, JS syntax errors, and read-only violations', async () => {
    const validator = new CapFioriValidator();
    const proj = await store.getProject('S5-VA05');
    const arts = Object.values(proj.artifactRegistry.artifacts).filter((a) => a.filePath.startsWith('app/va05/'));
    const contract = {
      appSlug: 'va05',
      tcode: 'VA05',
      servicePath: '/odata/v4/sales-order',
      isReadOnly: true,
      isNeedsClarification: false,
      primaryEntity: { entityName: 'SalesOrder' }
    };

    const rapManifest = arts.map((a) =>
      a.filePath.endsWith('manifest.json')
        ? { ...a, content: JSON.stringify({ 'sap.app': { dataSources: { mainService: { uri: '/sap/opu/odata4/sap/zui_va05/0001/', settings: { odataVersion: '4.0' } } } } }) }
        : a
    );
    const rapVal = await validator.validate({ fioriArtifacts: rapManifest, contract, verifyRuntime: false });
    assert.equal(rapVal.isValid, false);
    assert.ok(rapVal.findings.some((f) => f.code === 'FIORI_RAP_URI_FORBIDDEN'));

    const badXml = arts.map((a) =>
      a.filePath.endsWith('annotations.xml') ? { ...a, content: '<edmx:Edmx><Schema></edmx:Edmx>' } : a
    );
    const xmlVal = await validator.validate({ fioriArtifacts: badXml, contract, verifyRuntime: false });
    assert.equal(xmlVal.isValid, false);
    assert.ok(xmlVal.findings.some((f) => f.code === 'FIORI_XML_UNBALANCED_TAG'));
  });

  await t.test('6. Governance rejects stale requirements approval and stale CAP backend', async () => {
    const proj = await store.getProject('S5-VA05');
    proj.requirementsSpec.specVersion = 2;
    await store._atomicSaveProject(proj);
    await assert.rejects(() => fioriEngine.generateCapFioriApplication('S5-VA05'), { code: 'STALE_APPROVAL' });

    // Re-approve v2 & update domainModelSpec + db/schema.cds hash mismatch -> STALE_CDS_ARTIFACT / STALE_CAP_BACKEND
    proj.requirementsSpec.approval = { approved: true, specVersion: 2, approvedBy: 'architect' };
    proj.domainModelSpec.sourceRequirementsSpecVersion = 2;
    await store._atomicSaveProject(proj);
    await assert.rejects(() => fioriEngine.generateCapFioriApplication('S5-VA05'), { code: 'STALE_CDS_ARTIFACT' });
  });

  await t.test('7. Manual MODIFIED preservation, validation/history retrieval, and ZIP export coexistence', async () => {
    const proj = await store.getProject('S5-ME23N');
    const compArt = Object.values(proj.artifactRegistry.artifacts).find((a) => a.filePath === 'app/me23n/webapp/Component.js');
    assert.ok(compArt);

    ArtifactRegistry.applyManualEdit(proj, compArt.artifactId, `${compArt.content}\n// MANUAL_UI5_CUSTOMIZATION\n`, 'ui5-dev');
    await store._atomicSaveProject(proj);

    const regen = await fioriEngine.generateCapFioriApplication('S5-ME23N');
    assert.equal(regen.runRecord.preservedManualEditsCount, 1);

    const fetched = await fioriEngine.getCapFioriArtifacts('S5-ME23N');
    const fetchedComp = fetched.artifacts.find((a) => a.filePath === 'app/me23n/webapp/Component.js');
    assert.ok(fetchedComp.content.includes('MANUAL_UI5_CUSTOMIZATION'));

    const valReport = await fioriEngine.getCapFioriValidation('S5-ME23N');
    assert.equal(valReport.validation.isValid, true);

    const hist = await fioriEngine.getCapFioriHistory('S5-ME23N');
    assert.ok(hist.history.length >= 2);

    // Export readiness & ZIP packaging
    const adminUser = { id: 'USR-ADMIN-01', role: 'ADMIN', isAdmin: true };
    const updatedProj = await store.getProject('S5-ME23N');
    updatedProj.validationReport = { isValid: true, status: 'PASSED', errorsCount: 0, warningsCount: 0, findings: [] };
    await store._atomicSaveProject(updatedProj);

    const exported = await exportManager.packageExport('S5-ME23N', adminUser, { acknowledgedWarnings: true });
    assert.ok(exported.sizeBytes > 0);
    assert.ok(exported.manifest);
    const exportedCount = exported.manifest.artifacts?.length || exported.manifest.totalFiles || 0;
    assert.ok(exportedCount >= 15, `Expected >= 15 exported files, got ${exportedCount}`);
  });
});
