import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePersistenceTables } from '../src/generation/abap/persistenceTableGenerator.js';
import { generateBehaviorImplementationClass } from '../src/generation/abap/behaviorClassGenerator.js';
import { generateServiceDefinition } from '../src/generation/abap/serviceDefinitionGenerator.js';
import { generateDclAccessControl } from '../src/generation/abap/dclAccessControlGenerator.js';

const sampleProject = {
  projectId: 'PRJ_P2_CONTRACT',
  sourceTransactionCode: 'ZMM_STOCK_ADJ',
  securitySpec: { authObject: 'ZMM_STKAJ' },
  requirementsSpec: {
    items: [
      {
        id: 'REQ-ACT-1',
        requirementId: 'REQ-ACT-1',
        category: 'ACTION',
        title: 'Submit Adjustment',
        status: 'APPROVED',
        ruleSpec: { targetField: 'AdjStatus' }
      }
    ]
  },
  dataModelSpec: {
    entities: [
      {
        entityId: 'ENT_ROOT',
        name: 'StockAdj',
        entityType: 'ROOT',
        isRoot: true,
        businessName: 'Stock Adjustment',
        fields: [
          { name: 'AdjUUID', type: 'sysuuid_x16', isKey: true, isMandatory: true },
          { name: 'TotalAmount', type: 'abap.curr', precision: 15, decimals: 2, currencyRef: 'Currency' },
          { name: 'Currency', type: 'abap.cuky', length: 5 },
          { name: 'AdjQty', type: 'abap.quan', precision: 13 },
          { name: 'AdjStatus', type: 'abap.char', length: 2, semanticRole: 'STATUS' },
          { name: 'Plant', type: 'abap.char', length: 4 }
        ]
      }
    ]
  }
};

const sampleArch = {
  selectedProfile: 'MANAGED_RAP',
  draftDecision: { enabled: true },
  rootEntity: { tableName: 'ZMM_STKAJ_H', draftTableName: 'ZMM_STKAJ_HD' },
  blueprint: {
    entities: [{ name: 'StockAdj', role: 'root', entitySet: 'MmStockAdj' }],
    naming: {
      resolved: {
        app: { serviceDefinition: 'ZUI_MMSTKAJ', serviceBinding: 'ZUI_MMSTKAJ_O4' },
        entity: { StockAdj: { interfaceCds: 'ZI_MMSTKAJ', projectionCds: 'ZC_MMSTKAJ' } }
      }
    },
    lifecycle: { codeList: 'AdjStatus' },
    codeLists: [
      {
        id: 'AdjStatus',
        values: [
          { code: '01', text: 'New' },
          { code: '02', text: 'In Review' },
          { code: '05', text: 'Posted' }
        ]
      }
    ]
  }
};

test('persistenceTableGenerator handles decimals/scale without NaN, adds cuky(5), and uses *_tstmpl admin DEs (#16, #17, #18)', () => {
  const artifacts = generatePersistenceTables(sampleProject, sampleArch);
  assert.equal(artifacts.length, 2); // active + draft
  const active = artifacts[0].content;
  const draft = artifacts[1].content;

  assert.match(active, /abap\.curr\(15,2\)/);
  assert.doesNotMatch(active, /NaN/);
  assert.match(active, /abap\.cuky\(5\)/);
  assert.match(active, /abap\.quan\(13,3\)/);
  assert.match(active, /abp_creation_tstmpl/);
  assert.doesNotMatch(active, /abp_creation_utclong/);
  assert.match(draft, /abp_locinst_lastchange_tstmpl/);
  assert.doesNotMatch(draft, /NaN/);
});

test('serviceDefinitionGenerator honors blueprint naming.resolved (#10)', () => {
  const [srvd] = generateServiceDefinition(sampleProject, sampleArch);
  assert.equal(srvd.objectName, 'ZUI_MMSTKAJ');
  assert.match(srvd.content, /define service ZUI_MMSTKAJ/);
  assert.match(srvd.content, /expose ZC_MMSTKAJ as MmStockAdj/);
});

test('behaviorClassGenerator avoids S_TABU_DIS fallback (#19), uses short status code (#11), and forwards MODIFY failures (#22)', () => {
  const [bp] = generateBehaviorImplementationClass(sampleProject, sampleArch);
  assert.doesNotMatch(bp.content, /S_TABU_DIS/);
  assert.match(bp.content, /AUTHORITY-CHECK OBJECT 'ZMM_STKAJ'/);
  assert.match(bp.content, /'02'/);
  assert.doesNotMatch(bp.content, /'PENDING_APPROVAL'/);
  assert.match(bp.content, /APPEND LINES OF lt_mod_failed-/);
  assert.match(bp.content, /APPEND LINES OF lt_mod_reported-/);
});

test('dclAccessControlGenerator emits ACTVT 03 for read-only views and VERIFY_ON_S21 note when org field unmapped (#20)', () => {
  const [dcl] = generateDclAccessControl(sampleProject, { ...sampleArch, selectedProfile: 'READ_ONLY_QUERY' });
  assert.match(dcl.content, /ACTVT = '03'/);
  assert.doesNotMatch(dcl.content, /ACTVT = '01'/);
  assert.match(dcl.content, /VERIFY_ON_S21/);
});
