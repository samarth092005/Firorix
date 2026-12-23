import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';

function assertBudget(bp, label) {
  const app = bp.naming.resolved.app;
  assert.ok(app.serviceDefinition.length <= 30, `[${label}] SRVD > 30: ${app.serviceDefinition}`);
  assert.ok(app.serviceBinding.length <= 26, `[${label}] SRVB > 26: ${app.serviceBinding}`);
  assert.ok(app.behaviorClass.length <= 30, `[${label}] BDEF class > 30: ${app.behaviorClass}`);
  assert.ok(app.authorizationObject.length <= 10, `[${label}] Auth > 10: ${app.authorizationObject}`);
  assert.ok(app.numberRangeObject.length <= 10, `[${label}] NR > 10: ${app.numberRangeObject}`);

  const seenCds = new Set();
  const seenTables = new Set();
  const seenEntitySets = new Set();

  for (const ent of bp.entities) {
    const res = bp.naming.resolved.entity[ent.name];
    assert.ok(res, `[${label}] missing resolved entry for ${ent.name}`);
    assert.ok(res.interfaceCds.length <= 30, `[${label}] ZI > 30: ${res.interfaceCds}`);
    assert.ok(res.projectionCds.length <= 30, `[${label}] ZC > 30: ${res.projectionCds}`);
    assert.ok(!seenCds.has(res.interfaceCds.toUpperCase()), `[${label}] duplicate ZI: ${res.interfaceCds}`);
    assert.ok(!seenCds.has(res.projectionCds.toUpperCase()), `[${label}] duplicate ZC: ${res.projectionCds}`);
    seenCds.add(res.interfaceCds.toUpperCase());
    seenCds.add(res.projectionCds.toUpperCase());

    assert.ok(!seenEntitySets.has(ent.entitySet.toUpperCase()), `[${label}] duplicate entitySet: ${ent.entitySet}`);
    seenEntitySets.add(ent.entitySet.toUpperCase());

    if (res.table) {
      assert.ok(res.table.length <= 16, `[${label}] table > 16: ${res.table}`);
      assert.ok(!/^Z_/.test(res.table), `[${label}] table starts with Z_: ${res.table}`);
      assert.ok(!seenTables.has(res.table), `[${label}] duplicate table: ${res.table}`);
      seenTables.add(res.table);
    }
    if (res.draftTable) {
      assert.ok(res.draftTable.length <= 16, `[${label}] draft table > 16: ${res.draftTable}`);
      assert.ok(!seenTables.has(res.draftTable), `[${label}] duplicate draft table: ${res.draftTable}`);
      seenTables.add(res.draftTable);
    }
  }
}

test('Fixture 1: Short custom Z T-code (ZGP)', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZGP',
    entities: [
      { name: 'GatePass', role: 'root', fields: [{ name: 'GatePassNo', edmType: 'Edm.String', maxLength: 10 }] },
      { name: 'GatePassItem', role: 'item', fields: [{ name: 'ItemNo', edmType: 'Edm.String', maxLength: 4 }] },
    ],
  });
  assertBudget(bp, 'ZGP');
});

test('Fixture 2: S21-style ZMM_STOCK_ADJ with repeated T-code prefix in entity names', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZMM_STOCK_ADJ',
    entities: [
      { name: 'Z_I_ZMMSTOCKADJ', role: 'root', fields: [{ name: 'DocNo', edmType: 'Edm.String', maxLength: 10 }] },
      { name: 'Z_I_ZMMSTOCKADJ_ITM', role: 'item', fields: [{ name: 'ItemNo', edmType: 'Edm.String', maxLength: 4 }] },
      { name: 'Z_I_ZMMSTOCKADJ_ITM2', role: 'item', fields: [{ name: 'NoteText', edmType: 'Edm.String', maxLength: 60 }] },
    ],
  });
  assertBudget(bp, 'ZMM_STOCK_ADJ_S21');
  const rootRes = bp.naming.resolved.entity[bp.entities[0].name];
  assert.ok(!/MmStockAdjMmStockAdj/i.test(rootRes.interfaceCds), `T-code repeated in ${rootRes.interfaceCds}`);
});

test('Fixture 3: Very long 22-char custom T-code with multiple items', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZSD_CUSTOMER_PRICE_APPROVAL',
    entities: [
      { name: 'CustomerPriceApprovalHeader', role: 'root', fields: [{ name: 'ReqNo', edmType: 'Edm.String', maxLength: 10 }] },
      { name: 'CustomerPriceApprovalLineItem', role: 'item', fields: [{ name: 'LineNo', edmType: 'Edm.String', maxLength: 4 }] },
      { name: 'CustomerPriceApprovalLineItemDetail', role: 'item', fields: [{ name: 'DetailNo', edmType: 'Edm.String', maxLength: 4 }] },
    ],
  });
  assertBudget(bp, 'LONG_TCODE');
});

test('Fixture 4: Multi-child collision test (identical truncated prefixes)', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZPP_WORK_ORDER',
    entities: [
      { name: 'Header', role: 'root', fields: [{ name: 'OrderNo', edmType: 'Edm.String', maxLength: 12 }] },
      { name: 'ConfirmationOperationDetailRecord', role: 'item', fields: [{ name: 'OpNo', edmType: 'Edm.String', maxLength: 4 }] },
      { name: 'ConfirmationOperationDetailReason', role: 'item', fields: [{ name: 'ReasonCode', edmType: 'Edm.String', maxLength: 4 }] },
    ],
  });
  assertBudget(bp, 'MULTI_CHILD_COLLISION');
});

test('Fixture 5: Y* namespace T-code', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'YFI_INV_PARK',
    entities: [
      { name: 'Y_I_YFIINVPARK', role: 'root', fields: [{ name: 'InvNo', edmType: 'Edm.String', maxLength: 10 }] },
      { name: 'Y_I_YFIINVPARK_ITEM', role: 'item', fields: [{ name: 'LineNo', edmType: 'Edm.String', maxLength: 4 }] },
    ],
  });
  assertBudget(bp, 'Y_NAMESPACE');
});
