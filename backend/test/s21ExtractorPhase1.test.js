import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SapAdtReadAdapter,
  extractAbapIncludes,
  extractReferencedTables,
  parseAdtSearchResponse,
  parseAdtTransactionXml
} from '../src/adapters/sapAdtReadAdapter.js';
import { S21ExtractorService } from '../src/services/s21ExtractorService.js';

const MOCK_SEARCH_XML = `<?xml version="1.0" encoding="utf-8"?>
<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">
  <adtcore:objectReference adtcore:uri="/sap/bc/adt/vit/wb/object_type/trant/object_name/zgatepass" adtcore:type="TRAN/T" adtcore:name="ZGATEPASS" adtcore:packageName="ZLOGISTICS" adtcore:description="Gate Pass Management"/>
</adtcore:objectReferences>`;

const MOCK_TRAN_XML = `<?xml version="1.0" encoding="utf-8"?>
<trant:transaction xmlns:adtcore="http://www.sap.com/adt/core" xmlns:trant="http://www.sap.com/adt/vit/wb/trant" adtcore:name="ZGATEPASS" adtcore:description="Gate Pass Management" adtcore:packageName="ZLOGISTICS" program="SAPMZGATEPASS" screen="0100" authorizationObject="Z_GATEPASS"/>`;

const MOCK_PROG_SOURCE = `
REPORT sapmzgatepass.
INCLUDE mzgatepasstop.
INCLUDE mzgatepass_pai.
`;

const MOCK_TOP_INCLUDE = `
TABLES: zgatepass_hdr, zgatepass_itm.
DATA: ls_hdr TYPE zgatepass_hdr.
`;

const MOCK_PAI_INCLUDE = `
MODULE user_command_0100 INPUT.
  SELECT SINGLE * FROM zgatepass_hdr INTO @ls_hdr WHERE pass_id = @gv_pass_id.
  IF sy-subrc <> 0.
    MESSAGE 'Gate pass not found' TYPE 'E'.
  ENDIF.
ENDMODULE.
`;

const MOCK_HDR_TABL = `
define table zgatepass_hdr {
  key client : abap.clnt not null;
  key pass_id : abap.char(12) not null;
  purpose : abap.char(100);
  amount : abap.curr(13,2);
  currency : abap.cuky;
}
`;

const MOCK_ITM_TABL = `
define table zgatepass_itm {
  key client : abap.clnt not null;
  key pass_id : abap.char(12) not null;
  key item_no : abap.numc(4) not null;
  qty : abap.quan(13,3);
  uom : abap.unit;
}
`;

describe('Phase 1 Option A — Read-Only ADT Custom T-Code Extractor', () => {
  it('parses ADT quickSearch and TRAN XML metadata', () => {
    const refs = parseAdtSearchResponse(MOCK_SEARCH_XML);
    assert.equal(refs.length, 1);
    assert.equal(refs[0].name, 'ZGATEPASS');
    assert.equal(refs[0].packageName, 'ZLOGISTICS');

    const meta = parseAdtTransactionXml(MOCK_TRAN_XML, 'ZGATEPASS');
    assert.equal(meta.tcode, 'ZGATEPASS');
    assert.equal(meta.programName, 'SAPMZGATEPASS');
    assert.equal(meta.screenNumber, '0100');
    assert.equal(meta.authObject, 'Z_GATEPASS');
  });

  it('extracts ABAP INCLUDEs and Z/Y referenced tables ignoring comments', () => {
    const includes = extractAbapIncludes(MOCK_PROG_SOURCE + '\n* INCLUDE zfake_comment.');
    assert.deepEqual(includes, ['MZGATEPASSTOP', 'MZGATEPASS_PAI']);

    const tables = extractReferencedTables(MOCK_TOP_INCLUDE + '\n' + MOCK_PAI_INCLUDE);
    assert.ok(tables.includes('ZGATEPASS_HDR'));
    assert.ok(tables.includes('ZGATEPASS_ITM'));
  });

  it('extracts full custom t-code payload using strictly GET requests', async () => {
    const methodsSeen = [];
    const mockBtpAdapter = {
      async executeRequest({ path, method }) {
        methodsSeen.push({ path, method });
        if (path.includes('quickSearch') && path.includes('ZGATEPASS')) {
          return { success: true, data: MOCK_SEARCH_XML };
        }
        if (path === '/sap/bc/adt/vit/wb/object_type/trant/object_name/zgatepass') {
          return { success: true, data: MOCK_TRAN_XML };
        }
        if (path === '/sap/bc/adt/programs/programs/sapmzgatepass/source/main') {
          return { success: true, data: MOCK_PROG_SOURCE };
        }
        if (path === '/sap/bc/adt/programs/includes/mzgatepasstop/source/main') {
          return { success: true, data: MOCK_TOP_INCLUDE };
        }
        if (path === '/sap/bc/adt/programs/includes/mzgatepass_pai/source/main') {
          return { success: true, data: MOCK_PAI_INCLUDE };
        }
        if (path === '/sap/bc/adt/ddic/tables/zgatepass_hdr/source/main') {
          return { success: true, data: MOCK_HDR_TABL };
        }
        if (path === '/sap/bc/adt/ddic/tables/zgatepass_itm/source/main') {
          return { success: true, data: MOCK_ITM_TABL };
        }
        return { success: false, statusCode: 'NOT_FOUND', httpStatus: 404, errorMessage: 'Not found' };
      }
    };

    const adtAdapter = new SapAdtReadAdapter(mockBtpAdapter);
    const service = new S21ExtractorService(adtAdapter);

    const res = await service.extractCustomTcode('zgatepass');
    assert.equal(res.success, true);
    assert.equal(res.status, 'FOUND');
    assert.equal(res.provenance, 'LIVE_SAP_S21_ADT_READ');
    assert.equal(res.transaction.programName, 'SAPMZGATEPASS');
    assert.equal(res.program.includes.length, 2);
    assert.equal(res.tables.length, 2);
    assert.equal(res.tables[0].tableName, 'ZGATEPASS_HDR');
    assert.ok(res.tables[0].fields.some((f) => f.name === 'pass_id' && f.isKey));
    assert.ok(methodsSeen.every((m) => m.method === 'GET'));
  });

  it('distinguishes NOT_FOUND from LIVE_CONNECTION_FAILED and SYNTAX_INVALID', async () => {
    const adtNotFound = new SapAdtReadAdapter({
      async executeRequest() {
        return { success: true, data: '<adtcore:objectReferences/>' };
      }
    });
    const svcNotFound = new S21ExtractorService(adtNotFound);

    const badSyntax = await svcNotFound.extractCustomTcode('BAD TCODE!');
    assert.equal(badSyntax.success, false);
    assert.equal(badSyntax.status, 'SYNTAX_INVALID');

    const missing = await svcNotFound.extractCustomTcode('ZNOPE99');
    assert.equal(missing.success, false);
    assert.equal(missing.status, 'NOT_FOUND');

    const adtDown = new SapAdtReadAdapter({
      async executeRequest() {
        return { success: false, statusCode: 'DESTINATION_TIMEOUT', httpStatus: 504, errorMessage: 'Cloud Connector unreachable' };
      }
    });
    const svcDown = new S21ExtractorService(adtDown);
    const downRes = await svcDown.extractCustomTcode('ZGATEPASS');
    assert.equal(downRes.success, false);
    assert.equal(downRes.status, 'LIVE_CONNECTION_FAILED');
  });
});
