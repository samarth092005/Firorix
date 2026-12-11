import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SapTransactionDiscoveryAdapter } from '../src/adapters/sapTransactionDiscoveryAdapter.js';
import { buildEntitiesFromS21DdicTables } from '../src/generation/datamodel/dataModelService.js';

describe('Phase 2 — S21 Extractor Wiring into Discovery & Data Model', () => {
  it('enriches custom Z-tcode discovery with live S21 extraction metadata', async () => {
    const mockBtpAdapter = {
      async executeRequest({ path }) {
        if (path === '/sap/bc/adt/discovery') {
          return { success: true, httpStatus: 200, data: '<app:service/>' };
        }
        if (path.includes('quickSearch') && path.includes('ZGATEPASS')) {
          return {
            success: true,
            httpStatus: 200,
            data: '<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="/sap/bc/adt/vit/wb/object_type/trant/object_name/zgatepass" adtcore:type="TRAN/T" adtcore:name="ZGATEPASS" adtcore:packageName="ZLOGISTICS" adtcore:description="Gate Pass"/></adtcore:objectReferences>'
          };
        }
        return { success: false, httpStatus: 404, statusCode: 'NOT_FOUND', errorMessage: 'Not found' };
      }
    };

    const mockGatewayAdapter = {
      async getCatalogServices() {
        return { success: true, services: [], totalCount: 0 };
      }
    };

    const mockExtractor = {
      async extractCustomTcode(tcode) {
        return {
          success: true,
          tcode,
          status: 'FOUND',
          provenance: 'LIVE_SAP_S21_ADT_READ',
          transaction: {
            tcode,
            description: 'Gate Pass Management',
            packageName: 'ZLOGISTICS',
            programName: 'SAPMZGATEPASS',
            screenNumber: '0100',
            authObject: 'Z_GATEPASS'
          },
          program: { name: 'SAPMZGATEPASS', includes: [{ name: 'MZGATEPASSTOP' }] },
          referencedTableNames: ['ZGATEPASS_HDR', 'ZGATEPASS_ITM'],
          tables: [
            {
              tableName: 'ZGATEPASS_HDR',
              fields: [
                { name: 'pass_id', type: 'abap.char', length: 12, isKey: true, isMandatory: true }
              ]
            }
          ]
        };
      }
    };

    const adapter = new SapTransactionDiscoveryAdapter({
      btpAdapter: mockBtpAdapter,
      gatewayAdapter: mockGatewayAdapter,
      s21Extractor: mockExtractor
    });

    const result = await adapter.discoverTransaction('ZGATEPASS');
    assert.equal(result.success, true);
    assert.equal(result.verificationStatus, 'FOUND');
    assert.equal(result.transaction.program.value, 'SAPMZGATEPASS');
    assert.equal(result.transaction.package.value, 'ZLOGISTICS');
    assert.equal(result.transaction.screenNumber, '0100');
    assert.equal(result.transaction.primaryAuthObject, 'Z_GATEPASS');
    assert.deepEqual(result.transaction.sourceTables, ['ZGATEPASS_HDR', 'ZGATEPASS_ITM']);
    assert.equal(result.transaction.metadataSource, 'LIVE_SAP_S21_ADT_READ');
    assert.ok(result.transaction.s21Extraction?.success);
    assert.ok(result.evidence.some((e) => e.includes('S21 Custom T-Code Extraction: Verified from S21')));
  });

  it('converts extracted S21 DDIC tables into Data Model entities with source DDIC', () => {
    const model = buildEntitiesFromS21DdicTables(
      [
        {
          tableName: 'ZGATEPASS_HDR',
          fields: [
            { name: 'pass_id', type: 'abap.char', length: 12, isKey: true, isMandatory: true },
            { name: 'purpose', type: 'abap.char', length: 100, isKey: false, isMandatory: false }
          ]
        },
        {
          tableName: 'ZGATEPASS_ITM',
          fields: [
            { name: 'pass_id', type: 'abap.char', length: 12, isKey: true, isMandatory: true },
            { name: 'item_no', type: 'abap.numc', length: 4, isKey: true, isMandatory: true }
          ]
        }
      ],
      'ZGATEPASS'
    );

    assert.ok(model);
    assert.equal(model.entities.length, 2);
    assert.equal(model.entities[0].entityType, 'ROOT');
    assert.equal(model.entities[0].dataSource, 'ZGATEPASS_HDR');
    assert.equal(model.entities[0].persistenceStrategy, 'EXISTING_TABLE');
    assert.equal(model.entities[0].sourceProvenance, 'LIVE_SAP_S21');
    assert.equal(model.entities[0].fields[0].sourceFieldReference, 'ZGATEPASS_HDR.pass_id');
    assert.equal(model.entities[1].entityType, 'CHILD');
    assert.equal(model.entities[1].dataSource, 'ZGATEPASS_ITM');
    assert.equal(model.relationships.length, 1);
    assert.equal(model.relationships[0].relationshipType, 'COMPOSITION');
  });
});
