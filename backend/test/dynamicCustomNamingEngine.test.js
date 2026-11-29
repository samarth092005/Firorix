import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCustomTransactionNaming,
  synthesizeTransactionTitle,
  inferLineOfBusiness
} from '../src/services/standardTransactionKnowledge.js';
import { TransactionDescriptionProvider } from '../src/services/transactionDiscoveryProviders.js';

const FORBIDDEN_TITLE_SUFFIX_RE = /\b(APP|PROGRAM|CUSTOM APPLICATION|GW SERVICE|DYNPRO)\b/i;

test('Dynamic Custom Z/Y Naming Engine handles arbitrary structures without hardcoded T-Code maps', () => {
  const cases = [
    {
      tcode: 'ZFI_TAX_RPT',
      expectedStatus: 'INFERRED',
      expectedModule: 'Finance',
      mustContain: ['Finance', 'Tax', 'Report']
    },
    {
      tcode: 'Y_MM_PO_APPROV',
      expectedStatus: 'INFERRED',
      expectedModule: 'Supply Chain / Procurement',
      mustContain: ['Materials Management', 'Purchase Order']
    },
    {
      tcode: 'ZMATCREATE',
      expectedStatus: 'INFERRED',
      expectedModule: 'Supply Chain / Procurement',
      mustContain: ['Material', 'Create']
    },
    {
      tcode: 'ZFIAPINV01',
      expectedStatus: 'INFERRED',
      expectedModule: 'Finance',
      mustContain: ['Finance', 'Accounts Payable', 'Invoice']
    },
    {
      tcode: 'ZSDORDREL',
      expectedStatus: 'INFERRED',
      expectedModule: 'Sales and Distribution',
      mustContain: ['Sales & Distribution', 'Order', 'Release']
    },
    {
      tcode: 'YHR_LEAVE_REQ_V2',
      expectedStatus: 'INFERRED',
      expectedModule: 'Human Capital Management',
      mustContain: ['Human Resources', 'Leave', 'Request']
    },
    {
      tcode: 'ZXQ99',
      expectedStatus: 'UNKNOWN',
      expectedModule: 'Unverified / Pending Classification',
      mustContain: ['Custom Transaction ZXQ99']
    },
    {
      tcode: 'YABC1234567890',
      expectedStatus: 'UNKNOWN',
      expectedModule: 'Unverified / Pending Classification',
      mustContain: ['Custom Transaction YABC1234567890']
    }
  ];

  for (const tc of cases) {
    const res = normalizeCustomTransactionNaming({ tcode: tc.tcode });
    assert.equal(res.originalTcode, tc.tcode, `Preserves original T-Code for ${tc.tcode}`);
    assert.equal(res.namingEvidenceStatus, tc.expectedStatus, `Evidence status for ${tc.tcode}`);
    assert.equal(res.inferredModule, tc.expectedModule, `Module for ${tc.tcode}`);
    assert.equal(res.technicalClassification, 'Custom SAP Transaction');
    assert.doesNotMatch(res.businessDisplayTitle, FORBIDDEN_TITLE_SUFFIX_RE, `No forbidden technical noise in ${tc.tcode}`);
    for (const token of tc.mustContain) {
      assert.ok(
        res.businessDisplayTitle.includes(token),
        `Expected "${res.businessDisplayTitle}" to include "${token}" for ${tc.tcode}`
      );
    }
  }
});

test('Verified SAP descriptions take priority and normalize ALL CAPS / technical noise', () => {
  const verified1 = normalizeCustomTransactionNaming({
    tcode: 'ZCUSTOM_01',
    sapDescription: 'VENDOR FREIGHT SETTLEMENT APPROVAL'
  });
  assert.equal(verified1.namingEvidenceStatus, 'VERIFIED');
  assert.equal(verified1.businessDisplayTitle, 'Vendor Freight Settlement Approval');
  assert.equal(verified1.originalTcode, 'ZCUSTOM_01');

  const verified2 = normalizeCustomTransactionNaming({
    tcode: 'Z_TEST_APP',
    sapDescription: 'Supplier Quality Claim Custom Application'
  });
  assert.equal(verified2.namingEvidenceStatus, 'VERIFIED');
  assert.equal(verified2.businessDisplayTitle, 'Supplier Quality Claim');
  assert.doesNotMatch(verified2.businessDisplayTitle, FORBIDDEN_TITLE_SUFFIX_RE);
});

test('Technical or ambiguous SAP descriptions do NOT get marked VERIFIED', () => {
  const tech = normalizeCustomTransactionNaming({
    tcode: 'ZXQ_99',
    sapDescription: 'SAPLZXQ99',
    programName: 'SAPLZXQ99'
  });
  assert.notEqual(tech.namingEvidenceStatus, 'VERIFIED');

  const pending = normalizeCustomTransactionNaming({
    tcode: 'ZSD_INV_CHK',
    sapDescription: 'Pending DDIC Read'
  });
  assert.equal(pending.namingEvidenceStatus, 'INFERRED');
  assert.equal(pending.businessDisplayTitle, 'Sales & Distribution Invoice Check');
});

test('TransactionDescriptionProvider propagates namingEvidenceStatus for Z/Y without breaking standard T-Codes', () => {
  const provider = new TransactionDescriptionProvider({
    masterIndex: { lookup: () => null }
  });

  const customInferred = provider.resolveDescription('ZMM_VEND_REL');
  assert.equal(customInferred.namingEvidenceStatus, 'INFERRED');
  assert.equal(customInferred.originalTcode, 'ZMM_VEND_REL');
  assert.equal(customInferred.technicalClassification, 'Custom SAP Transaction');

  const customVerified = provider.resolveDescription('Z99_CUSTOM', {
    adtTx: { description: 'Export Compliance Review', program: 'ZEXP_CHK', packageName: 'ZSD' }
  });
  assert.equal(customVerified.namingEvidenceStatus, 'VERIFIED');
  assert.equal(customVerified.description, 'Export Compliance Review');

  const std = provider.resolveDescription('ME21N');
  assert.equal(std.description, 'Create Purchase Order');
  assert.equal(std.namingEvidenceStatus, undefined);
});

test('Standard SAP transaction naming remains completely unaffected', () => {
  assert.equal(synthesizeTransactionTitle('ME21N'), 'Create Purchase Order');
  assert.equal(synthesizeTransactionTitle('VA01'), 'Create Sales Order');
  assert.equal(synthesizeTransactionTitle('FB50'), 'Enter G/L Account Document');
  assert.equal(inferLineOfBusiness('ME21N'), 'Supply Chain / Procurement');
  assert.equal(inferLineOfBusiness('VA01'), 'Sales and Distribution');
});
