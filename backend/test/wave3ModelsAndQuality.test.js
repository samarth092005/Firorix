import test from 'node:test';
import assert from 'node:assert/strict';
import { ArchitectureDecisionEngine } from '../src/generation/architecture/architectureDecisionEngine.js';
import { RAP_PROFILES } from '../src/generation/architecture/architectureContract.js';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';
import { buildTypedRapModel, validateRapModel } from '../src/generation/blueprint/rapModelValidator.js';
import { emitAnnotationXml } from '../src/generation/blueprint/emitters/annotationEmitter.js';
import { generateCdsEntities } from '../src/generation/abap/cdsViewEntityGenerator.js';
import { generateBehaviorDefinition } from '../src/generation/abap/rapBehaviorGenerator.js';
import { buildMsagXml } from '../src/generation/export/abapGitFormatter.js';

test('Wave 2 wiring: tableAccess writes on standard table (MSEG) forces UNMANAGED_RAP', () => {
  const engine = new ArchitectureDecisionEngine();
  const res = engine.evaluate({
    projectId: 'PRJ_TA_W2',
    sourceTransactionCode: 'ZMM_CUSTOM_POST',
    requirementsSpec: { specVersion: 1, approval: { approved: true, specVersion: 1 }, items: [{ id: 'R1', status: 'APPROVED', category: 'ACTION', title: 'Create and Post' }] },
    s21Extraction: {
      analysis: { tableAccess: [{ table: 'MSEG', reads: 1, writes: 1, ops: ['SELECT', 'INSERT'] }] },
    },
    dataModelSpec: {
      entities: [{ entityId: 'E1', name: 'Header', entityType: 'ROOT', isRoot: true, persistenceStrategy: 'NEW_TABLE', fields: [{ name: 'DocNo', type: 'abap.char', length: 10, isKey: true }] }],
    },
  });
  assert.equal(res.selectedProfile, RAP_PROFILES.UNMANAGED_RAP);
});

test('Task 3.1: buildTypedRapModel + validateRapModel passes valid 2-level blueprint and catches invalid status code', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZMM_STOCK_ADJ',
    entities: [
      { name: 'Header', role: 'root', fields: [{ name: 'DocNo', edmType: 'Edm.String', maxLength: 10, semanticKey: true }] },
      { name: 'Item', role: 'item', fields: [{ name: 'ItemNo', edmType: 'Edm.String', maxLength: 4 }] },
    ],
    actions: [{ name: 'Submit', label: 'Submit', enabledIn: ['01'], targetStatus: '02' }],
  });
  const model = buildTypedRapModel(bp);
  assert.equal(model.businessObjects.length, 1);
  assert.equal(validateRapModel(model).valid, true);

  // Inject invalid target status
  model.actions[0].targetStatus = '99';
  const bad = validateRapModel(model);
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => e.code === 'INVALID_STATUS_CODE'));
});

test('Task 3.2: 3-level grandchild points to immediate parent (_Item) AND root (_Order); Item BDEF allows create; 2nd ROOT BO stays separate', () => {
  const project = {
    projectId: 'PRJ_3LVL',
    sourceTransactionCode: 'ZSD_ORDER',
    requirementsSpec: { specVersion: 1, approval: { approved: true, specVersion: 1 }, items: [] },
    dataModelSpec: {
      entities: [
        { entityId: 'E_ORD', name: 'Order', entityType: 'ROOT', isRoot: true, fields: [{ name: 'OrderUUID', type: 'sysuuid_x16', isKey: true }] },
        { entityId: 'E_ITM', name: 'Item', entityType: 'CHILD', fields: [{ name: 'ItemUUID', type: 'sysuuid_x16', isKey: true }, { name: 'ParentUUID', type: 'sysuuid_x16', semanticRole: 'PARENT_KEY' }] },
        { entityId: 'E_SCH', name: 'ScheduleLine', entityType: 'CHILD', fields: [{ name: 'SchedUUID', type: 'sysuuid_x16', isKey: true }, { name: 'ParentUUID', type: 'sysuuid_x16', semanticRole: 'PARENT_KEY' }, { name: 'RootUUID', type: 'sysuuid_x16' }] },
        { entityId: 'E_CAR', name: 'Carrier', entityType: 'ROOT', isRoot: true, fields: [{ name: 'CarrierUUID', type: 'sysuuid_x16', isKey: true }] },
      ],
      relationships: [
        { relationshipId: 'R1', name: '_Item', sourceEntityId: 'E_ORD', targetEntityId: 'E_ITM', relationshipType: 'COMPOSITION' },
        { relationshipId: 'R2', name: '_ScheduleLine', sourceEntityId: 'E_ITM', targetEntityId: 'E_SCH', relationshipType: 'COMPOSITION' },
      ],
    },
  };
  const arch = { selectedProfile: 'MANAGED_RAP', draftDecision: { enabled: true }, rootEntity: { tableName: 'ZORD_H' }, childEntities: [] };

  const cds = generateCdsEntities(project, arch);
  const schedView = cds.find((c) => /CDS_(INTERFACE|CHILD)_VIEW/.test(c.artifactType) && c.objectName.toUpperCase().includes('SCHEDULE'));
  assert.ok(schedView, 'ScheduleLine interface view missing');
  assert.match(schedView.content, /association to parent\s+\S+\s+as\s+_Item/i);
  assert.match(schedView.content, /association \[1\.\.1\] to\s+\S+\s+as\s+_Order/i);

  const [bdef] = generateBehaviorDefinition(project, arch);
  assert.match(bdef.content, /association _ScheduleLine \{ create; with draft; \}/);
  assert.doesNotMatch(bdef.content, /define behavior for \S+ alias Carrier/i);
});

test('Task 3.3: annotationEmitter emits Common.SemanticKey (fallback) and Common.ValueList with sanitized entity lookup', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZMM_STOCK_ADJ',
    entities: [
      {
        name: 'Z_I_ZMMSTOCKADJ',
        role: 'root',
        fields: [
          { name: 'DocumentNumber', label: 'Doc No', edmType: 'Edm.String', maxLength: 10 },
          { name: 'Plant', label: 'Plant', edmType: 'Edm.String', maxLength: 4 },
        ],
      },
    ],
    valueHelps: [
      {
        id: 'PlantVH',
        label: 'Plant',
        entitySet: 'PlantVH',
        keyField: 'Plant',
        textField: 'PlantName',
        fields: [{ name: 'Plant', edmType: 'Edm.String', maxLength: 4 }, { name: 'PlantName', edmType: 'Edm.String', maxLength: 40 }],
        usedBy: [{ entity: 'Z_I_ZMMSTOCKADJ', field: 'Plant' }],
      },
    ],
  });
  const xml = emitAnnotationXml(bp);
  assert.match(xml, /Term="Common\.SemanticKey"/);
  assert.match(xml, /Term="Common\.ValueList"/);
});

test('Task 3.4: buildMsagXml produces valid abapGit T100 message class XML', () => {
  const xml = buildMsagXml('ZMM_MSG', 'Stock Adj Messages', [{ number: '001', text: 'Plant is required.' }]);
  assert.match(xml, /serializer="LCL_OBJECT_MSAG"/);
  assert.match(xml, /<ARBGB>ZMM_MSG<\/ARBGB>/);
  assert.match(xml, /<MSGNR>001<\/MSGNR>/);
  assert.match(xml, /<TEXT>Plant is required\.<\/TEXT>/);
});
