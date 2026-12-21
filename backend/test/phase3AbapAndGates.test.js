import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateCdsEntities } from '../src/generation/abap/cdsViewEntityGenerator.js';
import { generatePersistenceTables } from '../src/generation/abap/persistenceTableGenerator.js';
import { generateServiceBindingProposal } from '../src/generation/abap/serviceBindingProposalGenerator.js';
import { defaultStaticValidationEngine } from '../src/generation/validation/staticValidationEngine.js';

describe('Phase 3: ABAP RAP Consistency & Validation Gates', () => {
  it('G3: does not duplicate CreatedAt/CreatedBy in generated CDS views', () => {
    const project = {
      projectId: 'PRJ-G3',
      sourceTransactionCode: 'ZMM_STK_ADJ',
      dataModelSpec: {
        entities: [
          {
            entityId: 'ENT-1',
            name: 'Z_I_StockAdjHeader',
            businessName: 'Stock Adjustment',
            entityType: 'ROOT',
            isRoot: true,
            fields: [
              { name: 'AdjNumber', type: 'abap.char', length: 10, isKey: true },
              { name: 'CreatedBy', type: 'abap.char', length: 12 },
              { name: 'CreatedAt', type: 'timestampl' },
              { name: 'LastChangedBy', type: 'abap.char', length: 12 },
              { name: 'LastChangedAt', type: 'timestampl' },
            ],
            relationships: [],
          },
        ],
      },
    };
    const artifacts = generateCdsEntities(project, {
      rootEntity: { entityId: 'ENT-1', tableName: 'ZMMSTKADJ_H', draftTableName: 'ZMMSTKADJ_H_D' },
      draftDecision: { enabled: true },
    });
    const interfaceCds = artifacts.find((a) => a.artifactType === 'CDS_INTERFACE_VIEW');
    assert.ok(interfaceCds, 'Expected CDS_INTERFACE_VIEW');
    const createdByMatches = (interfaceCds.content.match(/as CreatedBy\b/g) || []).length;
    const createdAtMatches = (interfaceCds.content.match(/as CreatedAt\b/g) || []).length;
    assert.equal(createdByMatches, 1, 'CreatedBy must appear exactly once');
    assert.equal(createdAtMatches, 1, 'CreatedAt must appear exactly once');
  });

  it('G5 & G7: draft table includes audit fields and no Z_ underscore in 2nd position', () => {
    const project = {
      projectId: 'PRJ-G5',
      dataModelSpec: {
        entities: [
          {
            entityId: 'ENT-1',
            name: 'Z_Item',
            businessName: 'Item',
            entityType: 'ROOT',
            isRoot: true,
            fields: [{ name: 'ItemId', type: 'abap.char', length: 10, isKey: true }],
          },
        ],
      },
    };
    const artifacts = generatePersistenceTables(project, {
      rootEntity: { entityId: 'ENT-1', tableName: 'ZZ_ITEM', draftTableName: 'ZZ_ITEM_D' },
      draftDecision: { enabled: true },
    });
    const active = artifacts[0];
    const draft = artifacts[1];
    assert.ok(!/^Z_/.test(active.objectName), `Table name must not have underscore at pos 2: ${active.objectName}`);
    assert.ok(draft.content.includes('created_by'), 'Draft table must include created_by');
    assert.ok(draft.content.includes('created_at'), 'Draft table must include created_at');
    assert.ok(draft.content.includes('local_last_changed_at'), 'Draft table must include local_last_changed_at');
  });

  it('G12: service binding proposal references /IWFND/V4_ADMIN (not /IWFND/MAINT_SERVICE)', () => {
    const project = {
      projectId: 'PRJ-G12',
      sourceTransactionCode: 'ZMM_STK_ADJ',
      targetPackage: 'ZMM_STK_ADJ',
      dataModelSpec: {
        entities: [{ entityId: 'ENT-1', name: 'Header', entityType: 'ROOT', isRoot: true, fields: [] }],
      },
    };
    const [artifact] = generateServiceBindingProposal(project, { draftDecision: { enabled: true } });
    assert.ok(artifact.content.includes('/IWFND/V4_ADMIN'));
    assert.ok(!artifact.content.includes('Execute transaction /IWFND/MAINT_SERVICE'));
  });

  it('E8: staticValidationEngine flags invalid targetPackage names', () => {
    const res = defaultStaticValidationEngine.validateProject({
      projectId: 'PRJ-E8',
      targetPackage: 'BAD PACKAGE!!',
      dataModelSpec: {
        entities: [{ entityId: 'ENT-1', name: 'ZHeader', entityType: 'ROOT', isRoot: true, fields: [] }],
      },
      artifactRegistry: { artifacts: {} },
    });
    assert.ok(
      res.findings.some((f) => f.ruleId === 'RULE_GEN05_INVALID_TARGET_PACKAGE' && f.severity === 'ERROR'),
      'Expected RULE_GEN05_INVALID_TARGET_PACKAGE error'
    );
  });
});
