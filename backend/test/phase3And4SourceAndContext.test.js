import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBlueprintFromProject } from '../src/generation/blueprint/blueprintBuilder.js';
import {
  buildContextFingerprint,
  evaluateContextMatch,
  CONTEXT_VERDICTS,
  FIXED_FUNCTIONAL_CHECKLIST,
} from '../src/generation/evidence/contextFingerprint.js';

test('blueprintBuilder emits explicit STARTER_ONLY warning when entities are empty (#7)', () => {
  const bp = buildBlueprintFromProject({ tcode: 'ZMM_EMPTY' });
  assert.equal(bp.contextSummary.basis, 'STARTER_ONLY');
  assert.ok(bp.contextSummary.warnings.length > 0);
});

test('blueprintBuilder marks STRUCTURED_MODEL when real entities are provided (#7)', () => {
  const bp = buildBlueprintFromProject({
    tcode: 'ZMM_STOCK_ADJ',
    entities: [
      {
        name: 'Header',
        role: 'root',
        label: 'Stock Adjustment',
        labelPlural: 'Stock Adjustments',
        fields: [{ name: 'Plant', label: 'Plant', edmType: 'Edm.String', maxLength: 4 }],
      },
    ],
  });
  assert.equal(bp.contextSummary.basis, 'STRUCTURED_MODEL');
  assert.equal(bp.contextSummary.warnings.length, 0);
});

test('contextFingerprint detects S21 DDIC primary basis and catches ME21N PO screenshot in Stock Adjustment (#8)', () => {
  const fp = buildContextFingerprint({
    sourceTransactionCode: 'ZMM_STOCK_ADJ',
    projectName: 'Stock Adjustment',
    s21Extraction: {
      tables: [
        {
          tableName: 'MARD',
          fields: [
            { fieldName: 'MATNR', label: 'Material' },
            { fieldName: 'WERKS', label: 'Plant' },
            { fieldName: 'LGORT', label: 'Storage Location' },
            { fieldName: 'LABST', label: 'Book Quantity' },
          ],
        },
      ],
    },
    requirementsSpec: {
      items: [{ category: 'ACTION', title: 'Post Adjustment', statement: 'Post stock count variance' }],
    },
  });

  assert.equal(fp.basis, 'S21_VERIFIED');
  assert.ok(fp.expectedTables.includes('MARD'));
  assert.equal(fp.expectedDomain, 'MM-IM');

  // Matching screenshot
  const good = evaluateContextMatch(
    [
      { type: 'FIELD', value: { label: 'Material' } },
      { type: 'FIELD', value: { label: 'Plant' } },
      { type: 'FIELD', value: { label: 'Storage Location' } },
      { type: 'ACTION', value: { label: 'Post Adjustment' } },
    ],
    { transactionCode: 'ZMM_STOCK_ADJ', screenTitle: 'Stock Adjustment' },
    fp
  );
  assert.equal(good.verdict, CONTEXT_VERDICTS.CONTEXT_MATCH);
  assert.equal(good.autoExclude, false);

  // Wrong domain screenshot (cropped ME21N PO without status bar T-code!)
  const bad = evaluateContextMatch(
    [
      { type: 'FIELD', value: { label: 'Vendor' } },
      { type: 'FIELD', value: { label: 'Purchase Order' } },
      { type: 'FIELD', value: { label: 'NetPrice' } },
      { type: 'FIELD', value: { label: 'Purchasing Group' } },
    ],
    { transactionCode: null, screenTitle: 'Create Purchase Order' },
    fp
  );
  assert.equal(bad.verdict, CONTEXT_VERDICTS.CONTEXT_MISMATCH);
  assert.equal(bad.autoExclude, true);
  assert.equal(bad.detectedDomain, 'MM-PUR');
});

test('contextFingerprint returns INSUFFICIENT_CONTEXT + hardBlock on MINIMAL project', () => {
  const fp = buildContextFingerprint({ sourceTransactionCode: 'ZCUSTOM' });
  assert.equal(fp.basis, 'MINIMAL');
  const res = evaluateContextMatch([{ type: 'FIELD', value: { label: 'Field A' } }], null, fp);
  assert.equal(res.verdict, CONTEXT_VERDICTS.INSUFFICIENT_CONTEXT);
  assert.equal(res.hardBlock, true);
});

test('FIXED_FUNCTIONAL_CHECKLIST covers approval, SNRO, posting, org auth, change docs, output/attachments (#21, #36-#38)', () => {
  const ids = FIXED_FUNCTIONAL_CHECKLIST.map((q) => q.id);
  for (const required of ['FC_APPROVAL', 'FC_NUMBER_RANGE', 'FC_STANDARD_POSTING', 'FC_ORG_AUTH', 'FC_CHANGE_DOCS', 'FC_OUTPUT_ATTACH']) {
    assert.ok(ids.includes(required), `Missing checklist item ${required}`);
  }
});
