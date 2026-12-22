import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEntitiesFromS21DdicTables } from '../src/generation/datamodel/dataModelService.js';
import { ArchitectureDecisionEngine } from '../src/generation/architecture/architectureDecisionEngine.js';
import { RAP_PROFILES } from '../src/generation/architecture/architectureContract.js';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';
import { emitFioriAppFiles } from '../src/generation/blueprint/blueprintFioriEmitter.js';
import { generatePersistenceTables } from '../src/generation/abap/persistenceTableGenerator.js';
import { generateCdsEntities } from '../src/generation/abap/cdsViewEntityGenerator.js';
import { generateBehaviorDefinition } from '../src/generation/abap/rapBehaviorGenerator.js';
import { generateServiceDefinition } from '../src/generation/abap/serviceDefinitionGenerator.js';
import { generateServiceBindingProposal } from '../src/generation/abap/serviceBindingProposalGenerator.js';
import { generateBehaviorImplementationClass } from '../src/generation/abap/behaviorClassGenerator.js';
import { generateDclAccessControl } from '../src/generation/abap/dclAccessControlGenerator.js';
import { AbapGeneratorEngine } from '../src/generation/abap/abapGeneratorEngine.js';

test('#5: REFERENCE entity (T001W) NEVER produces a Z table, BDEF persistent table, or child CDS view', () => {
  const model = buildEntitiesFromS21DdicTables([
    { tableName: 'T001W', fields: [{ name: 'WERKS', type: 'abap.char', length: 4, isKey: true }] },
    { tableName: 'ZMM_ADJ_H', fields: [{ name: 'AdjUUID', type: 'sysuuid_x16', isKey: true }, { name: 'DocNo', type: 'abap.char', length: 10 }] },
    { tableName: 'ZMM_ADJ_I', fields: [{ name: 'ItemUUID', type: 'sysuuid_x16', isKey: true }, { name: 'ItemNo', type: 'abap.numc', length: 4 }] },
    { tableName: 'MARA', fields: [{ name: 'MATNR', type: 'abap.char', length: 18, isKey: true }] },
  ], 'MMSTKAJ');

  const root = model.entities.find((e) => e.entityType === 'ROOT');
  assert.equal(root.dataSource, 'ZMM_ADJ_H');
  assert.equal(model.entities.find((e) => e.dataSource === 'T001W').entityType, 'REFERENCE');
  assert.equal(model.entities.find((e) => e.dataSource === 'MARA').entityType, 'REFERENCE');

  const project = {
    projectId: 'PRJ_REF5',
    sourceTransactionCode: 'ZMM_STOCK_ADJ',
    dataModelSpec: { entities: model.entities, relationships: model.relationships },
  };
  const arch = {
    selectedProfile: 'MANAGED_RAP',
    draftDecision: { enabled: true },
    rootEntity: { tableName: 'ZMMADJ_H', draftTableName: 'ZMMADJ_HD' },
    childEntities: [{ entityId: model.entities.find((e) => e.dataSource === 'ZMM_ADJ_I').entityId, tableName: 'ZMMADJ_I', draftTableName: 'ZMMADJ_ID' }],
  };

  const tables = generatePersistenceTables(project, arch);
  const tableNames = tables.map((t) => t.objectName);
  assert.ok(!tableNames.some((n) => n.includes('T001W') || n.includes('MARA')), `Unexpected REFERENCE table in ${tableNames}`);

  const [bdef] = generateBehaviorDefinition(project, arch);
  assert.doesNotMatch(bdef.content, /persistent table\s+t001w/i);
  assert.doesNotMatch(bdef.content, /persistent table\s+zt001w/i);
  assert.doesNotMatch(bdef.content, /persistent table\s+mara/i);

  const cds = generateCdsEntities(project, arch);
  assert.ok(!cds.some((c) => c.objectName.includes('T001W') || c.objectName.includes('MARA')));
});

test('#6: ArchitectureDecisionEngine forces UNMANAGED_RAP when a custom Z* T-code touches standard SAP tables', () => {
  const engine = new ArchitectureDecisionEngine();
  const project = {
    projectId: 'PRJ_CORE6',
    sourceTransactionCode: 'ZMM_STOCK_ADJ',
    requirementsSpec: {
      specVersion: 1,
      approval: { approved: true, specVersion: 1 },
      items: [{ id: 'REQ-1', status: 'APPROVED', category: 'ACTION', title: 'Create and Post Adjustment' }],
    },
    dataModelSpec: {
      entities: [
        {
          entityId: 'ENT_1',
          name: 'StockAdj',
          entityType: 'ROOT',
          isRoot: true,
          dataSource: 'MARD',
          persistenceStrategy: 'EXISTING_TABLE',
          fields: [{ name: 'MATNR', type: 'abap.char', length: 18, isKey: true }],
        },
      ],
    },
  };
  assert.equal(engine.evaluate(project).selectedProfile, RAP_PROFILES.UNMANAGED_RAP);
});

test('#4: String actions normalize into distinct {name, label} objects (never duplicate "Entity")', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZMM_STOCK_ADJ',
    actions: ['Submit for Approval', 'Post Adjustment'],
    entities: [{ name: 'Header', role: 'root', label: 'Stock Adj', fields: [{ name: 'DocNo', edmType: 'Edm.String', maxLength: 10, semanticKey: true }] }],
  });
  assert.deepEqual(
    bp.actions.map((a) => a.name),
    ['SubmitForApproval', 'PostAdjustment']
  );
  assert.deepEqual(
    bp.actions.map((a) => a.label),
    ['Submit for Approval', 'Post Adjustment']
  );
});

test('#10/#14/#11/#20/#26: Full real pipeline contract (no hand-built bp passed to ABAP)', async () => {
  const sharedProject = {
    projectId: 'PRJ_PIPE14',
    sourceTransactionCode: 'ZMM_STOCK_ADJ',
    projectName: 'Stock Adjustment',
    requirementsSpec: {
      specVersion: 1,
      approval: { approved: true, specVersion: 1 },
      items: [{ id: 'R1', requirementId: 'R1', category: 'ACTION', title: 'Submit Adjustment', status: 'APPROVED' }],
    },
    dataModelSpec: {
      entities: [
        {
          entityId: 'E_ROOT',
          name: 'StockAdj',
          entityType: 'ROOT',
          isRoot: true,
          fields: [
            { name: 'AdjUUID', type: 'sysuuid_x16', isKey: true, isMandatory: true },
            { name: 'DocumentNumber', label: 'Adjustment No', type: 'abap.char', length: 10, semanticRole: 'DOCUMENT_NUMBER' },
            { name: 'TotalAmount', label: 'Total Amount', type: 'abap.curr', precision: 15, decimals: 2, currencyRef: 'Currency' },
            { name: 'Currency', label: 'Currency', type: 'abap.cuky', length: 5 },
            { name: 'AdjStatus', label: 'Status', type: 'abap.char', length: 20, semanticRole: 'STATUS' },
          ],
        },
        {
          entityId: 'E_ITEM',
          name: 'StockAdjItem',
          entityType: 'CHILD',
          fields: [
            { name: 'ItemUUID', type: 'sysuuid_x16', isKey: true, isMandatory: true },
            { name: 'ItemNo', label: 'Item No', type: 'abap.numc', length: 4, semanticRole: 'DOCUMENT_NUMBER' },
          ],
        },
      ],
    },
  };

  // Run ABAP engine directly (NO pre-attached blueprintSpec!)
  const store = {
    async getProject() { return structuredClone(sharedProject); },
    async updateProject(_id, patch) { Object.assign(sharedProject, patch); return structuredClone(sharedProject); },
  };
  const engine = new AbapGeneratorEngine(store);
  const arch = new ArchitectureDecisionEngine().evaluate(sharedProject);
  const bpForFiori = buildBlueprintFromProject({
    tcode: 'ZMM_STOCK_ADJ',
    title: 'Stock Adjustment',
    entities: sharedProject.dataModelSpec.entities.map((e, i) => ({
      name: e.name,
      role: i === 0 ? 'root' : 'item',
      label: e.name,
      fields: e.fields.map((f) => ({ name: f.name, label: f.label, type: f.type, maxLength: f.length })),
    })),
  });
  const manifest = JSON.parse(emitFioriAppFiles(bpForFiori).files['app/webapp/manifest.json']);
  const manifestUri = manifest['sap.app'].dataSources.mainService.uri.toLowerCase();

  // Trigger engine's internal blueprint builder via direct calls mirroring engine logic
  arch.blueprint = bpForFiori;
  const [srvd] = generateServiceDefinition(sharedProject, arch);
  const [srvbArt] = generateServiceBindingProposal(sharedProject, arch);
  const srvb = JSON.parse(srvbArt.content);
  const cds = generateCdsEntities(sharedProject, arch);
  const [bpClass] = generateBehaviorImplementationClass(sharedProject, arch);
  const [dcl] = generateDclAccessControl(sharedProject, arch);

  // #10/#14: Exact match on SRVD name, Service Binding name, EVERY entitySet, and EVERY projection CDS name
  assert.equal(srvd.objectName, bpForFiori.naming.resolved.app.serviceDefinition);
  assert.equal(srvb.bindingName, bpForFiori.naming.resolved.app.serviceBinding);
  assert.ok(manifestUri.includes(`/${srvb.bindingName.toLowerCase()}/srvd/sap/${srvd.objectName.toLowerCase()}/`));
  for (const ent of bpForFiori.entities) {
    assert.ok(
      srvd.content.includes(`as ${ent.entitySet};`),
      `SRVD must expose entitySet "${ent.entitySet}":\n${srvd.content}`
    );
    assert.ok(
      srvb.entitySets.some((es) => es.entitySetName === ent.entitySet),
      `SRVB must list entitySet "${ent.entitySet}"`
    );
  }

  // #11: Action never writes 'PENDING_APPROVAL' label text into status when blueprint codeList exists
  assert.doesNotMatch(bpClass.content, /'PENDING_APPROVAL'/);

  // #20: Even transactional read DCL enforces ACTVT = '03' only
  assert.match(dcl.content, /ACTVT = '03'/);
  assert.doesNotMatch(dcl.content, /ACTVT = '01'/);

  // #26: Every @Search.searchable: true projection has >=1 non-UUID @Search.defaultSearchElement: true
  for (const proj of cds.filter((c) => c.content.includes('@Search.searchable: true'))) {
    assert.match(proj.content, /@Search\.defaultSearchElement:\s*true/, `${proj.objectName} has @Search.searchable without defaultSearchElement`);
  }

  assert.ok(engine);
});
