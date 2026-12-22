import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEntitiesFromS21DdicTables } from '../src/generation/datamodel/dataModelService.js';
import { ArchitectureDecisionEngine } from '../src/generation/architecture/architectureDecisionEngine.js';
import { RAP_PROFILES } from '../src/generation/architecture/architectureContract.js';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';
import { emitFioriAppFiles } from '../src/generation/blueprint/blueprintFioriEmitter.js';
import { generatePersistenceTables } from '../src/generation/abap/persistenceTableGenerator.js';
import { generateServiceDefinition } from '../src/generation/abap/serviceDefinitionGenerator.js';
import { generateBehaviorImplementationClass } from '../src/generation/abap/behaviorClassGenerator.js';

test('#5: buildEntitiesFromS21DdicTables classifies check/master tables (T001W, MARA) as REFERENCE/ASSOCIATION, not CHILD/COMPOSITION', () => {
  const model = buildEntitiesFromS21DdicTables([
    { tableName: 'T001W', fields: [{ name: 'WERKS', type: 'abap.char', length: 4, isKey: true }] },
    { tableName: 'ZMM_ADJ_H', fields: [{ name: 'ADJ_ID', type: 'abap.char', length: 10, isKey: true }] },
    { tableName: 'ZMM_ADJ_I', fields: [{ name: 'ITEM_NO', type: 'abap.numc', length: 4, isKey: true }] },
    { tableName: 'MARA', fields: [{ name: 'MATNR', type: 'abap.char', length: 18, isKey: true }] },
  ], 'MMSTKAJ');

  const root = model.entities.find((e) => e.entityType === 'ROOT');
  assert.equal(root.dataSource, 'ZMM_ADJ_H');

  const item = model.entities.find((e) => e.dataSource === 'ZMM_ADJ_I');
  assert.equal(item.entityType, 'CHILD');
  const itemRel = model.relationships.find((r) => r.targetEntityId === item.entityId);
  assert.equal(itemRel.relationshipType, 'COMPOSITION');

  for (const refTbl of ['T001W', 'MARA']) {
    const refEnt = model.entities.find((e) => e.dataSource === refTbl);
    assert.equal(refEnt.entityType, 'REFERENCE', `${refTbl} should be REFERENCE`);
    const refRel = model.relationships.find((r) => r.targetEntityId === refEnt.entityId);
    assert.equal(refRel.relationshipType, 'ASSOCIATION', `${refTbl} should be ASSOCIATION`);
  }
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

  const decision = engine.evaluate(project);
  assert.equal(decision.selectedProfile, RAP_PROFILES.UNMANAGED_RAP);
});

test('#14 (part 1): Automated Fiori <-> ABAP contract cross-check catches URL, NaN, cuky, and S_TABU_DIS drift', () => {
  const projectInput = {
    tcode: 'ZMM_STOCK_ADJ',
    title: 'Stock Adjustment',
    defaultCurrency: 'INR',
    entities: [
      {
        name: 'StockAdj',
        role: 'root',
        label: 'Stock Adjustment',
        labelPlural: 'Stock Adjustments',
        fields: [
          { name: 'DocumentNumber', label: 'Adjustment No', edmType: 'Edm.String', maxLength: 10, semanticKey: true },
          { name: 'Plant', label: 'Plant', edmType: 'Edm.String', maxLength: 4 },
          { name: 'TotalAmount', label: 'Total Amount', type: 'abap.curr', precision: 15, decimals: 2, currencyRef: 'Currency' },
          { name: 'Currency', label: 'Currency', type: 'abap.cuky', length: 5 },
          { name: 'AdjustmentStatus', label: 'Status', edmType: 'Edm.String', maxLength: 2 },
        ],
      },
    ],
    actions: [
      { name: 'SubmitAdjustment', label: 'Submit', kind: 'bound', enabledIn: ['01'], targetStatus: '02' },
    ],
  };

  const bp = buildBlueprintFromProject(projectInput);
  const emitted = emitFioriAppFiles(bp);
  const manifest = JSON.parse(emitted.files['app/webapp/manifest.json']);
  const manifestUri = manifest['sap.app'].dataSources.mainService.uri.toLowerCase();

  const abapProject = {
    projectId: 'PRJ_CONTRACT14',
    sourceTransactionCode: 'ZMM_STOCK_ADJ',
    securitySpec: { authObject: bp.naming.resolved.app.authorizationObject },
    requirementsSpec: {
      items: [{ id: 'R1', requirementId: 'R1', category: 'ACTION', title: 'Submit Adjustment', status: 'APPROVED' }],
    },
    dataModelSpec: {
      entities: [
        {
          entityId: 'E1',
          name: 'StockAdj',
          entityType: 'ROOT',
          isRoot: true,
          fields: projectInput.entities[0].fields.map((f) => ({ ...f, type: f.type || 'abap.char', isKey: f.name === 'DocumentNumber' })),
        },
      ],
    },
  };
  const arch = {
    selectedProfile: 'MANAGED_RAP',
    draftDecision: { enabled: true },
    rootEntity: { tableName: 'ZMMSTKAJ_H', draftTableName: 'ZMMSTKAJ_HD' },
    blueprint: bp,
  };

  const [srvd] = generateServiceDefinition(abapProject, arch);
  const tables = generatePersistenceTables(abapProject, arch);
  const [bpClass] = generateBehaviorImplementationClass(abapProject, arch);

  // Contract equality: Fiori manifest service URI MUST contain the exact ABAP SRVD name
  assert.ok(
    manifestUri.includes(`/${srvd.objectName.toLowerCase()}/`),
    `Manifest URI "${manifestUri}" must match ABAP SRVD "${srvd.objectName}"`
  );

  // Activation sanity across persistence tables
  for (const t of tables) {
    assert.doesNotMatch(t.content, /NaN/);
    assert.doesNotMatch(t.content, /abap\.cuky(?!\()/);
    assert.doesNotMatch(t.content, /abp_creation_utclong/);
  }

  // Behavior class must not fall back to S_TABU_DIS
  assert.doesNotMatch(bpClass.content, /S_TABU_DIS/);
});
