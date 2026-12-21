import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';
import { emitFioriAppFiles } from '../src/generation/blueprint/blueprintFioriEmitter.js';

describe('AppBlueprint v2 Modular Fiori Compiler (All 4 Floorplans)', () => {
  it('1. ListReportObjectPage: multi-level composition, full action namespace, F4 value helps, INR, 0 path errors', () => {
    const bp = buildBlueprintFromProject({
      tcode: 'ZMM_STK_ADJ',
      title: 'Manage Stock Adjustments',
      defaultCurrency: 'INR',
      floorplan: 'ListReportObjectPage',
      uxFeatures: { sectionLayout: 'Tabs', flexibleColumnLayout: true, enablePaste: true },
      entities: [
        {
          name: 'Header',
          role: 'root',
          label: 'Stock Adjustment',
          labelPlural: 'Stock Adjustments',
          fields: [
            { name: 'AdjustmentNumber', label: 'Adjustment', maxLength: 10, semanticKey: true },
            { name: 'Plant', label: 'Plant', maxLength: 4, mandatory: true },
            { name: 'TotalAmount', label: 'Total Amount', type: 'currency' },
          ],
        },
        {
          name: 'Item',
          role: 'item',
          label: 'Item',
          labelPlural: 'Items',
          fields: [
            { name: 'ItemNumber', label: 'Item', maxLength: 4, semanticKey: true },
            { name: 'Material', label: 'Material', maxLength: 40, mandatory: true },
            { name: 'CountedQuantity', label: 'Counted Qty', type: 'quantity' },
          ],
        },
        {
          name: 'CountRound',
          role: 'subitem',
          parent: 'Item',
          label: 'Count Round',
          labelPlural: 'Count Rounds',
          fields: [
            { name: 'RoundNumber', label: 'Round', type: 'int' },
            { name: 'CountedQuantity', label: 'Counted Qty', type: 'quantity' },
          ],
        },
        {
          name: 'StatusLog',
          role: 'log',
          label: 'Status Change',
          labelPlural: 'Status History',
          operations: { create: false, update: false, delete: false },
          fields: [{ name: 'LogComment', label: 'Comment', maxLength: 255 }],
        },
      ],
      valueHelps: [
        {
          id: 'PlantVH',
          label: 'Plant',
          entitySet: 'PlantVH',
          source: { kind: 'sap_cds', name: 'I_PlantStdVH' },
          keyField: 'Plant',
          textField: 'PlantName',
          fields: [
            { name: 'Plant', label: 'Plant', maxLength: 4 },
            { name: 'PlantName', label: 'Plant Name', maxLength: 30 },
          ],
          usedBy: [{ entity: 'Header', field: 'Plant' }],
        },
      ],
      actions: [
        { name: 'Submit', label: 'Submit', enabledIn: ['01', '05'], targetStatus: '02', emphasis: 'positive' },
        {
          name: 'PostAdjustment',
          label: 'Post',
          enabledIn: ['03'],
          targetStatus: '04',
          emphasis: 'positive',
          parameters: [{ name: 'PostingDate', label: 'Posting Date', type: 'date', mandatory: true }],
        },
      ],
    });

    const out = emitFioriAppFiles(bp);
    assert.equal(out.floorplan, 'ListReportObjectPage');
    assert.equal(out.defaultCurrency, 'INR');
    assert.equal(out.routeCount, 4); // List + Header + Item + CountRound
    assert.equal(out.validation.valid, true, `Validation errors: ${out.validation.errors.join('; ')}`);

    const ann = out.files['app/webapp/annotations/annotation.xml'];
    assert.ok(ann.includes(`${bp.exportContract.service.metadataNamespace}.PostAdjustment`));
    assert.ok(ann.includes('Common.ValueList'));
    assert.ok(out.files['app/ui5-deploy.yaml'].includes('ZMM_STK_ADJ'));
    assert.ok(out.files['TODO.md'].includes('/IWFND/V4_ADMIN'));
    assert.ok(out.files['VERIFY_ON_S21.md'].includes('VERIFY_ON_S21'));
    assert.ok(out.files[`app/webapp/localService/mainService/data/${bp.entities[0].entitySet}.js`]);

    const manifest = JSON.parse(out.files['app/webapp/manifest.json']);
    assert.equal(manifest['sap.ui5'].routing.config.routerClass, 'sap.f.routing.Router');
    assert.equal(
      manifest['sap.ui5'].routing.targets[`${bp.entities[0].entitySet}ObjectPage`].options.settings.sectionLayout,
      'Tabs'
    );
  });

  it('2. Worklist: hides filter bar, enables tab counts, 0 path errors', () => {
    const bp = buildBlueprintFromProject({
      tcode: 'ZMM_EXP_MON',
      title: 'Contract Expiry Monitor',
      floorplan: 'Worklist',
      entities: [
        {
          name: 'Contract',
          role: 'root',
          label: 'Contract',
          labelPlural: 'Contracts',
          fields: [
            { name: 'ContractNo', label: 'Contract', maxLength: 10, semanticKey: true },
            { name: 'Value', label: 'Value', type: 'currency' },
          ],
        },
      ],
    });
    const out = emitFioriAppFiles(bp);
    assert.equal(out.floorplan, 'Worklist');
    assert.equal(out.validation.valid, true, `Validation errors: ${out.validation.errors.join('; ')}`);
    const manifest = JSON.parse(out.files['app/webapp/manifest.json']);
    const listSettings = manifest['sap.ui5'].routing.targets[`${bp.entities[0].entitySet}List`].options.settings;
    assert.equal(listSettings.hideFilterBar, true);
    assert.equal(listSettings.views.showCounts, true);
  });

  it('3. FormEntryObjectPage: starts directly on ObjectPage (no List route), 0 path errors', () => {
    const bp = buildBlueprintFromProject({
      tcode: 'ZFI_EXPENSE_CLAIM',
      title: 'Submit Expense Claim',
      floorplan: 'FormEntryObjectPage',
      defaultCurrency: 'INR',
      entities: [
        {
          name: 'Claim',
          role: 'root',
          label: 'Expense Claim',
          labelPlural: 'Expense Claims',
          fields: [
            { name: 'EmployeeId', label: 'Employee', maxLength: 10, mandatory: true },
            { name: 'ClaimAmount', label: 'Amount', type: 'currency', mandatory: true },
          ],
        },
      ],
    });
    const out = emitFioriAppFiles(bp);
    assert.equal(out.floorplan, 'FormEntryObjectPage');
    assert.equal(out.defaultCurrency, 'INR');
    assert.equal(out.routeCount, 1);
    assert.equal(out.validation.valid, true, `Validation errors: ${out.validation.errors.join('; ')}`);
  });

  it('4. AnalyticalListPage: chart + table, NO draft, NO new DB tables, 0 path errors', () => {
    const bp = buildBlueprintFromProject({
      tcode: 'ZFI_AGING',
      title: 'Vendor Aging Analysis',
      readOnly: true,
      entities: [
        {
          name: 'AgingRow',
          role: 'root',
          label: 'Aging Entry',
          labelPlural: 'Aging Entries',
          fields: [
            { name: 'Vendor', label: 'Vendor', maxLength: 10, dimension: true },
            { name: 'OpenAmount', label: 'Open Amount', type: 'currency', measure: true },
          ],
        },
      ],
    });
    assert.equal(bp.target.floorplan, 'AnalyticalListPage');
    assert.equal(bp.ux.draft.enabled, false);
    assert.equal(bp.naming.resolved.entity.AgingRow.table, null);

    const out = emitFioriAppFiles(bp);
    assert.equal(out.validation.valid, true, `Validation errors: ${out.validation.errors.join('; ')}`);
    assert.ok(out.files['app/webapp/annotations/annotation.xml'].includes('UI.Chart'));
    const manifest = JSON.parse(out.files['app/webapp/manifest.json']);
    assert.equal(manifest['sap.fiori'].archeType, 'analytical');
  });
});
