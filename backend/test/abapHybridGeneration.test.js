/**
 * Fiorify — Hybrid ABAP Generation & Read-Only ADT Extraction Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SapAdtReadAdapter,
  parseCdsDdlSource,
  parseDdicTableSource
} from '../src/adapters/sapAdtReadAdapter.js';
import { generateBehaviorImplementationClassHybrid } from '../src/generation/abap/behaviorClassGenerator.js';
import { StaticValidationEngine } from '../src/generation/validation/staticValidationEngine.js';
import { domainModelToDataModelSpec } from '../src/generation/datamodel/dataModelService.js';

test('ABAP Hybrid Generation & Read-Only ADT Extraction', async (t) => {
  await t.test('1. parseCdsDdlSource extracts entity, keys, types, and compositions', () => {
    const sampleCds = `
      @EndUserText.label: 'Vendor Invoice Header'
      define root view entity ZI_VendorInvoice
        as select from zvend_inv
        composition [0..*] of ZI_VendorInvoiceItem as _Items
      {
        key inv_uuid    : sysuuid_x16;
        vendor_id       : abap.char(10);
        gross_amount    : abap.curr(15,2);
        posting_date    : abap.dats;
        _Items
      }
    `;
    const parsed = parseCdsDdlSource(sampleCds);
    assert.strictEqual(parsed.entityName, 'ZI_VendorInvoice');
    assert.strictEqual(parsed.isRoot, true);
    assert.strictEqual(parsed.sourceObject, 'zvend_inv');
    assert.strictEqual(parsed.associations.length, 1);
    assert.strictEqual(parsed.associations[0].target, 'ZI_VendorInvoiceItem');
    assert.strictEqual(parsed.fields.length, 4);
    assert.strictEqual(parsed.fields[0].isKey, true);
    assert.strictEqual(parsed.fields[0].type, 'sysuuid_x16');
    assert.strictEqual(parsed.fields[2].type, 'abap.curr');
    assert.strictEqual(parsed.fields[2].precision, 15);
    assert.strictEqual(parsed.fields[2].scale, 2);
  });

  await t.test('2. parseDdicTableSource extracts table fields excluding client', () => {
    const sampleTable = `
      define table zvend_inv {
        key client    : abap.clnt not null;
        key inv_uuid  : sysuuid_x16 not null;
        status        : abap.char(20);
      }
    `;
    const parsed = parseDdicTableSource(sampleTable);
    assert.strictEqual(parsed.tableName, 'ZVEND_INV');
    assert.strictEqual(parsed.fields.length, 2);
    assert.strictEqual(parsed.fields[0].name, 'inv_uuid');
    assert.strictEqual(parsed.fields[0].isKey, true);
  });

  await t.test('3. SapAdtReadAdapter strictly uses GET and converts to dataModelSpec entities', async () => {
    const calls = [];
    const mockBtp = {
      async executeRequest(req) {
        calls.push(req);
        if (req.path.includes('/ddic/ddl/sources/')) {
          return {
            success: true,
            data: 'define root view entity ZI_ZTEST as select from ztest { key id : sysuuid_x16; amount : abap.curr(15,2); }'
          };
        }
        return {
          success: true,
          data: 'define table ztest { key client : abap.clnt not null; key id : sysuuid_x16 not null; }'
        };
      }
    };

    const adt = new SapAdtReadAdapter(mockBtp);
    const cdsRes = await adt.fetchCdsSource('ZI_ZTEST');
    const tblRes = await adt.fetchDdicTableSource('ZTEST');

    assert.strictEqual(cdsRes.success, true);
    assert.strictEqual(tblRes.success, true);
    assert.strictEqual(calls.length, 2);
    assert.ok(calls.every((c) => c.method === 'GET'));

    const entities = adt.toDataModelEntities([cdsRes.parsed]);
    assert.strictEqual(entities[0].name, 'ZI_ZTEST');
    assert.strictEqual(entities[0].isRoot, true);
    assert.strictEqual(entities[0].provenance, 'LIVE_SAP_S21_ADT_READ');
  });

  await t.test('4. generateBehaviorImplementationClassHybrid injects AI EML and falls back cleanly on error', async () => {
    const mockProject = {
      projectId: 'PROJ-HYBRID-1',
      dataModelSpec: {
        entities: [
          {
            entityId: 'ENT-1',
            name: 'ZInvoice',
            entityType: 'ROOT',
            isRoot: true,
            fields: [
              { name: 'InvUuid', type: 'sysuuid_x16', isKey: true },
              { name: 'Amount', type: 'abap.curr', isMandatory: true }
            ]
          }
        ]
      },
      requirementsSpec: {
        items: [
          { requirementId: 'REQ-1', category: 'VALIDATION', title: 'Validate Positive Amount', status: 'CONFIRMED' },
          { requirementId: 'REQ-2', category: 'ACTION', title: 'Approve Invoice', status: 'CONFIRMED' }
        ]
      }
    };
    const mockArch = { selectedProfile: 'MANAGED_RAP_DRAFT', draftDecision: { enabled: true } };

    const mockAi = {
      async synthesizeBehaviorMethodBody({ requirement }) {
        if (requirement.requirementId === 'REQ-1') {
          return {
            abapBody: '    " AI synthesized check\n    READ ENTITIES OF zi_zinvoice IN LOCAL MODE ENTITY zinvoice ALL FIELDS WITH CORRESPONDING #( keys ) RESULT DATA(lt_inv).',
            notes: 'Mocked AI EML'
          };
        }
        throw new Error('Simulated AI timeout');
      }
    };

    const arts = await generateBehaviorImplementationClassHybrid(mockProject, mockArch, mockAi);
    assert.strictEqual(arts.length, 1);
    const content = arts[0].content;
    assert.ok(content.includes('[Hybrid AI EML]: Mocked AI EML'));
    assert.ok(content.includes('METHOD executeapproveinvoice.'));
    assert.ok(content.includes('READ ENTITIES OF zi_zinvoice IN LOCAL MODE'));
  });

  await t.test('5. StaticValidationEngine flags forbidden non-Clean-Core statements in BP_I_* class', () => {
    const validator = new StaticValidationEngine();
    const project = {
      dataModelSpec: {
        entities: [{ entityId: 'ENT-1', name: 'ZOrder', entityType: 'ROOT', isRoot: true, fields: [] }]
      },
      architectureSpec: { draftDecision: { enabled: false } },
      artifactRegistry: {
        artifacts: {
          ART1: {
            artifactId: 'ART1',
            artifactType: 'RAP_BEHAVIOR_IMPLEMENTATION',
            objectName: 'BP_I_ZORDER',
            filePath: 'src/classes/bp_i_zorder.clas.abap',
            content: 'METHOD test.\n  CALL FUNCTION \'BAPI_PO_CREATE1\'.\nENDMETHOD.'
          }
        }
      }
    };
    const report = validator.validateProject(project);
    assert.ok(report.findings.some((f) => f.ruleId === 'RULE_GEN05_CLEAN_CORE_FORBIDDEN_ABAP'));
  });

  await t.test('6. domainModelToDataModelSpec syncs CAP domainModelSpec into ABAP/Fiori dataModelSpec', () => {
    const domainModel = {
      entities: [
        {
          name: 'PurchaseReq',
          role: 'PRIMARY',
          attributes: [
            { name: 'ReqId', type: 'String', length: 10, isKey: true, mandatory: true },
            { name: 'TotalAmount', type: 'Decimal', precision: 15, scale: 2 }
          ]
        },
        {
          name: 'PurchaseReqItem',
          role: 'CHILD',
          attributes: [
            { name: 'ItemNo', type: 'String', length: 5, isKey: true }
          ]
        }
      ],
      relationships: [
        { name: 'Items', from: 'PurchaseReq', to: 'PurchaseReqItem', type: 'COMPOSITION', cardinality: '0..*' }
      ]
    };

    const dataModel = domainModelToDataModelSpec(domainModel);
    assert.strictEqual(dataModel.entities.length, 2);
    assert.strictEqual(dataModel.entities[0].entityType, 'ROOT');
    assert.strictEqual(dataModel.entities[0].isRoot, true);
    assert.strictEqual(dataModel.entities[1].entityType, 'CHILD');
    assert.strictEqual(dataModel.relationships.length, 1);
    assert.strictEqual(dataModel.relationships[0].relationshipType, 'COMPOSITION');
    assert.strictEqual(dataModel.relationships[0].sourceEntityId, dataModel.entities[0].entityId);
    assert.strictEqual(dataModel.relationships[0].targetEntityId, dataModel.entities[1].entityId);
  });
});
