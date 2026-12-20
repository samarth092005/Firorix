import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';
import { emitFioriAppFiles } from '../src/generation/blueprint/blueprintFioriEmitter.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');

describe('AppBlueprint Builder & Fiori Elements V4 Emitter', () => {
  it('defaults currency to INR and prevents duplicate admin fields (G3)', () => {
    const bp = buildBlueprintFromProject({
      tcode: 'ZFI_EXPENSE_CLAIM',
      title: 'Manage Expense Claims',
      entities: [
        {
          name: 'Claim',
          role: 'root',
          label: 'Expense Claim',
          labelPlural: 'Expense Claims',
          fields: [
            { name: 'ClaimNumber', label: 'Claim No', edmType: 'Edm.String', maxLength: 10, semanticKey: true },
            { name: 'TotalAmount', label: 'Total Amount', edmType: 'Edm.Decimal', type: 'currency' },
            { name: 'CreatedAt', label: 'Created On', edmType: 'Edm.DateTimeOffset' },
            { name: 'CreatedBy', label: 'Created By', edmType: 'Edm.String', maxLength: 12 },
          ],
        },
        {
          name: 'ExpenseItem',
          role: 'item',
          label: 'Expense Item',
          labelPlural: 'Expense Items',
          fields: [
            { name: 'LineNo', label: 'Line', edmType: 'Edm.String', maxLength: 4 },
            { name: 'Amount', label: 'Amount', edmType: 'Edm.Decimal', type: 'currency' },
          ],
        },
      ],
    });

    assert.equal(bp.app.defaultCurrency, 'INR');
    const rootFields = bp.entities[0].fields;
    assert.equal(rootFields.filter((f) => f.name === 'CreatedAt').length, 1);
    assert.equal(rootFields.filter((f) => f.name === 'CreatedBy').length, 1);
    assert.ok(rootFields.some((f) => f.name === 'TotalAmount' && f.currencyField === 'Currency'));
    assert.ok(rootFields.some((f) => f.name === 'Currency'));

    const emitted = emitFioriAppFiles(bp);
    assert.equal(emitted.defaultCurrency, 'INR');
    assert.equal(emitted.routeCount, 3); // List + Claim ObjectPage + ExpenseItem ObjectPage
    assert.equal(
      sha(emitted.files['contract/metadata.xml']),
      sha(emitted.files['app/webapp/localService/mainService/metadata.xml'])
    );
    assert.ok(emitted.files['app/webapp/annotations/annotation.xml'].includes(`SELF.${bp.entities[0].entitySet}Type`));
    assert.ok(emitted.files['app/webapp/annotations/annotation.xml'].includes(`SELF.${bp.entities[1].entitySet}Type`));
    assert.ok(emitted.files['app/webapp/index.html'].includes('data-height="100%"'));
  });

  it('produces non-colliding table and CDS names for ZMM_STOCK_ADJ vs ZMM_STOCK_TRF (B6)', () => {
    const bpAdj = buildBlueprintFromProject({ tcode: 'ZMM_STOCK_ADJ', title: 'Stock Adjustment' });
    const bpTrf = buildBlueprintFromProject({ tcode: 'ZMM_STOCK_TRF', title: 'Stock Transfer' });

    assert.notEqual(bpAdj.naming.resolved.entity.Header.table, bpTrf.naming.resolved.entity.Header.table);
    assert.notEqual(bpAdj.naming.resolved.app.serviceDefinition, bpTrf.naming.resolved.app.serviceDefinition);
    assert.ok(bpAdj.naming.resolved.entity.Header.table.length <= 16);
    assert.ok(bpTrf.naming.resolved.entity.Header.table.length <= 16);
  });
});
