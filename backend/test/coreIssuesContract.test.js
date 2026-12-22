import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEntitiesFromS21DdicTables } from '../src/generation/datamodel/dataModelService.js';
import { ArchitectureDecisionEngine } from '../src/generation/architecture/architectureDecisionEngine.js';
import { RAP_PROFILES } from '../src/generation/architecture/architectureContract.js';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';
import { AbapGeneratorEngine } from '../src/generation/abap/abapGeneratorEngine.js';
import { FioriGeneratorEngine } from '../src/generation/fiori/fioriGeneratorEngine.js';

function makeInMemoryStore(project) {
  let state = structuredClone(project);
  return {
    async getProject() { return structuredClone(state); },
    async updateProject(_id, patch) {
      state = { ...state, ...patch };
      return structuredClone(state);
    },
    getState() { return state; },
  };
}

function makeFixture({ projectId, tcode, rootName, childName }) {
  return {
    projectId,
    sourceTransactionCode: tcode,
    projectName: 'Stock Adjustment',
    lifecycleStatus: 'DATA_MODEL_APPROVED',
    requirementsSpec: {
      specVersion: 1,
      approval: { approved: true, specVersion: 1 },
      uiPreferences: { floorplan: 'LIST_REPORT_OBJECT_PAGE', customActions: ['Submit for Approval', 'Close Adjustment'] },
      items: [
        { id: 'R1', requirementId: 'R1', category: 'ACTION', title: 'Submit for Approval', description: 'Submit when Draft', status: 'APPROVED', ruleSpec: { actionLabel: 'Submit for Approval', allowedFrom: ['Draft'], targetField: 'DocStatus' } },
        { id: 'R2', requirementId: 'R2', category: 'ACTION', title: 'Close Adjustment', description: 'Close adjustment', status: 'APPROVED', ruleSpec: { actionLabel: 'Close Adjustment', targetField: 'DocStatus' } },
      ],
    },
    dataModelSpec: {
      entities: [
        {
          entityId: 'E_ROOT',
          name: rootName,
          entityType: 'ROOT',
          isRoot: true,
          businessName: 'Stock Adjustment',
          fields: [
            { name: 'AdjUUID', type: 'sysuuid_x16', isKey: true, isMandatory: true },
            { name: 'DocumentNumber', label: 'Adjustment No', type: 'abap.char', length: 10, semanticRole: 'DOCUMENT_NUMBER' },
            { name: 'TotalAmount', label: 'Total Amount', type: 'abap.curr', precision: 15, decimals: 2, currencyRef: 'Currency' },
            { name: 'Currency', label: 'Currency', type: 'abap.cuky', length: 5 },
            { name: 'DocStatus', label: 'Status', type: 'abap.char', length: 20, semanticRole: 'STATUS' },
          ],
        },
        ...(childName
          ? [{
              entityId: 'E_ITEM',
              name: childName,
              entityType: 'CHILD',
              businessName: 'Stock Adjustment Item',
              fields: [
                { name: 'ItemUUID', type: 'sysuuid_x16', isKey: true, isMandatory: true },
                { name: 'ItemNo', label: 'Item No', type: 'abap.numc', length: 4, semanticRole: 'DOCUMENT_NUMBER' },
              ],
            }]
          : []),
      ],
      relationships: childName
        ? [{
            relationshipId: 'REL_1',
            name: `_${childName}`,
            sourceEntityId: 'E_ROOT',
            targetEntityId: 'E_ITEM',
            relationshipType: 'COMPOSITION',
            cardinality: '0..*',
          }]
        : [],
    },
  };
}

async function verifyRealPipelineContract(fixture, label) {
  const store = makeInMemoryStore(fixture);
  const abapEngine = new AbapGeneratorEngine(store);
  const fioriEngine = new FioriGeneratorEngine(store);

  const abapRes = await abapEngine.generateAbapArtifacts(fixture.projectId, { forceOverwrite: true });
  const fioriRes = await fioriEngine.generateFioriApplication(fixture.projectId, { forceOverwrite: true });

  const abapArts = abapRes.artifacts || [];
  const fioriArts = fioriRes.artifacts || [];

  const srvd = abapArts.find((a) => String(a.filePath || '').endsWith('.srvd.srvdsrv'));
  const srvbArt = abapArts.find((a) => String(a.filePath || '').endsWith('.srvb.json'));
  const bpClass = abapArts.find((a) => String(a.filePath || '').includes('.clas.abap'));
  const manifestArt = fioriArts.find((a) => String(a.filePath || '').endsWith('manifest.json'));
  const cdsViews = abapArts.filter((a) => String(a.filePath || '').endsWith('.ddls.asddls'));

  assert.ok(srvd, `[${label}] SRVD missing`);
  assert.ok(srvbArt, `[${label}] SRVB proposal missing`);
  assert.ok(bpClass, `[${label}] BP class missing`);
  assert.ok(manifestArt, `[${label}] manifest.json missing`);

  const srvb = JSON.parse(srvbArt.content);
  const manifest = JSON.parse(manifestArt.content);
  const manifestUri = manifest['sap.app'].dataSources.mainService.uri.toLowerCase();

  // 1 & 2: Every "expose X as Y;" in SRVD -> X exists in generated CDS files AND Y matches manifest/routes
  const exposes = [...srvd.content.matchAll(/expose\s+(\S+)\s+as\s+(\S+);/g)];
  assert.ok(exposes.length >= 1, `[${label}] SRVD has no expose statements`);
  const cdsNames = new Set(cdsViews.map((c) => c.objectName.toUpperCase()));
  for (const [, viewName, entitySet] of exposes) {
    assert.ok(
      cdsNames.has(viewName.toUpperCase()),
      `[${label}] SRVD exposes "${viewName}" which does NOT exist in generated CDS: ${[...cdsNames].join(', ')}`
    );
    const routePattern = JSON.stringify(manifest['sap.ui5'].routing.routes || {});
    assert.ok(
      routePattern.includes(entitySet),
      `[${label}] SRVD alias "${entitySet}" does NOT match Fiori manifest routes: ${routePattern}`
    );
  }

  // 3: Binding + SRVD name match manifest URI
  assert.ok(
    manifestUri.includes(`/${srvb.bindingName.toLowerCase()}/srvd/sap/${srvd.objectName.toLowerCase()}/`),
    `[${label}] Manifest URI "${manifestUri}" mismatch with SRVB="${srvb.bindingName}" SRVD="${srvd.objectName}"`
  );

  // 4: Every Status = 'NN' in BP class exists in blueprint codeList (01..07)
  const bpCodes = new Set(
    (store.getState().architectureSpec?.blueprint?.codeLists?.[0]?.values || []).map((v) => v.code)
  );
  for (const m of bpClass.content.matchAll(/DocStatus\s*=\s*'([^']+)'/g)) {
    assert.ok(
      bpCodes.has(m[1]),
      `[${label}] BP class writes status '${m[1]}' which is NOT in blueprint codeList: ${[...bpCodes].join(', ')}`
    );
  }

  // 5: No text status literal inside get_instance_features
  const featMatch = bpClass.content.match(/METHOD get_instance_features\.[\s\S]*?ENDMETHOD\./);
  if (featMatch) {
    assert.doesNotMatch(
      featMatch[0],
      /=\s*'(Draft|Closed|Cancelled|Submitted|Approved|Rejected|Pending Approval)'/i,
      `[${label}] get_instance_features contains text status literal:\n${featMatch[0]}`
    );
  }

  // Status column in generated root DB table must be abap.char(2)
  const rootTbl = abapArts.find((a) => String(a.filePath || '').endsWith('.tabl.sql') && !String(a.filePath || '').includes('_d.'));
  if (rootTbl) {
    assert.match(rootTbl.content, /doc_?status\s*:\s*abap\.char\(2\)/i, `[${label}] DB status column must be abap.char(2)`);
  }
}

test('#10/#11/#14 real-engine contract: Fixture 1 (S21-style Z_I_ZMMSTOCKADJ)', async () => {
  const f = makeFixture({ projectId: 'PRJ_F1', tcode: 'ZMM_STOCK_ADJ', rootName: 'Z_I_ZMMSTOCKADJ', childName: null });
  await verifyRealPipelineContract(f, 'S21_Z_I_');
});

test('#10/#11/#14 real-engine contract: Fixture 2 (user-style StockAdj + StockAdjItem)', async () => {
  const f = makeFixture({ projectId: 'PRJ_F2', tcode: 'ZMM_STOCK_ADJ', rootName: 'StockAdj', childName: 'StockAdjItem' });
  await verifyRealPipelineContract(f, 'USER_StockAdj');
});

test('#5: REFERENCE entity (T001W) NEVER produces a Z table, BDEF persistent table, or child CDS view', async () => {
  const model = buildEntitiesFromS21DdicTables([
    { tableName: 'T001W', fields: [{ name: 'WERKS', type: 'abap.char', length: 4, isKey: true }] },
    { tableName: 'ZMM_ADJ_H', fields: [{ name: 'AdjUUID', type: 'sysuuid_x16', isKey: true }, { name: 'DocNo', type: 'abap.char', length: 10 }] },
    { tableName: 'MARA', fields: [{ name: 'MATNR', type: 'abap.char', length: 18, isKey: true }] },
  ], 'MMSTKAJ');
  const fixture = {
    projectId: 'PRJ_REF5',
    sourceTransactionCode: 'ZMM_STOCK_ADJ',
    lifecycleStatus: 'DATA_MODEL_APPROVED',
    requirementsSpec: { specVersion: 1, approval: { approved: true, specVersion: 1 }, items: [{ id: 'R1', category: 'FUNCTIONAL', title: 'Manage', status: 'APPROVED' }] },
    dataModelSpec: { entities: model.entities.map((e) => ({ ...e, persistenceStrategy: e.entityType === 'ROOT' ? 'NEW_TABLE' : 'EXISTING_TABLE' })), relationships: model.relationships },
  };
  const store = makeInMemoryStore(fixture);
  const res = await new AbapGeneratorEngine(store).generateAbapArtifacts(fixture.projectId, { forceOverwrite: true });
  const tables = res.artifacts.filter((a) => String(a.filePath || '').endsWith('.tabl.sql')).map((a) => a.objectName);
  assert.ok(!tables.some((n) => n.includes('T001W') || n.includes('MARA')), `Unexpected REFERENCE table in ${tables}`);
  const bdef = res.artifacts.find((a) => String(a.filePath || '').endsWith('.bdef.asbdef'));
  assert.doesNotMatch(bdef.content, /persistent table\s+(z)?t001w/i);
  assert.doesNotMatch(bdef.content, /persistent table\s+(z)?mara/i);
});

test('#4: String actions normalize into distinct {name, label} objects', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZMM_STOCK_ADJ',
    actions: ['Submit for Approval', 'Close Pass'],
    entities: [{ name: 'Header', role: 'root', label: 'Stock Adj', fields: [{ name: 'DocNo', edmType: 'Edm.String', maxLength: 10, semanticKey: true }] }],
  });
  assert.deepEqual(bp.actions.map((a) => a.name), ['SubmitForApproval', 'ClosePass']);
});

test('#6: ArchitectureDecisionEngine forces UNMANAGED_RAP when Z* touches standard SAP table', () => {
  const engine = new ArchitectureDecisionEngine();
  const res = engine.evaluate({
    projectId: 'PRJ_C6',
    sourceTransactionCode: 'ZMM_STOCK_ADJ',
    requirementsSpec: { specVersion: 1, approval: { approved: true, specVersion: 1 }, items: [{ id: 'R1', status: 'APPROVED', category: 'ACTION', title: 'Create and Post' }] },
    dataModelSpec: { entities: [{ entityId: 'E1', name: 'Adj', entityType: 'ROOT', isRoot: true, dataSource: 'MARD', persistenceStrategy: 'EXISTING_TABLE', fields: [{ name: 'MATNR', type: 'abap.char', length: 18, isKey: true }] }] },
  });
  assert.equal(res.selectedProfile, RAP_PROFILES.UNMANAGED_RAP);
});
