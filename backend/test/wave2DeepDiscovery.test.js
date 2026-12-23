import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TCODE_TYPES,
  classifyTcodeType,
  buildDdicMetadataEnrichment,
  extractScreenAndGuiSummary,
} from '../src/services/tcodeAndDdicClassifier.js';
import { splitAbapStatements, analyzeAbapSources } from '../src/services/abapCodeAnalyzer.js';

test('Task 2.1: classifyTcodeType detects all 6 T-code types', () => {
  assert.equal(classifyTcodeType({ tcode: 'ZMM_ADJ', program: 'ZMM_ADJ_MP', packageName: 'ZMM' }).type, TCODE_TYPES.DIALOG);
  assert.equal(classifyTcodeType({ tcode: 'ZMM_REP', program: 'ZMM_STOCK_REP', packageName: 'ZMM', startScreen: '1000' }).type, TCODE_TYPES.REPORT);
  const sm30 = classifyTcodeType({ tcode: 'Z_MAINT', program: 'SAPLSVIM', packageName: 'ZMM', tstcpParams: '/*SM30 VIEWNAME=ZMM_REASON;UPDATE=X;' });
  assert.equal(sm30.type, TCODE_TYPES.PARAMETER_SM30);
  assert.equal(sm30.targetObject, 'ZMM_REASON');
  assert.equal(classifyTcodeType({ tcode: 'Z_VAR', program: 'START_REPORT', packageName: 'ZMM', tstcpParams: 'D_SREPOVARI-REPORT=ZMM_REP' }).type, TCODE_TYPES.VARIANT);
  assert.equal(classifyTcodeType({ tcode: 'Z_OO', program: 'ZCL_ADJ_CP', packageName: 'ZMM', tstcpParams: 'CLASS=ZCL_ADJ;METHOD=RUN' }).type, TCODE_TYPES.OO_TRANSACTION);
  assert.equal(classifyTcodeType({ tcode: 'ME21N', program: 'RM_MEPO_GUI', packageName: 'ME' }).type, TCODE_TYPES.STANDARD);
});

test('Task 2.3: buildDdicMetadataEnrichment maps DD04T labels, DD07 domain values, and DD08 foreign keys', () => {
  const enriched = buildDdicMetadataEnrichment({
    dd04tRows: [{ rollname: 'LGORT_D', scrtext_m: 'Storage Location', scrtext_l: 'Storage Location' }],
    dd07Rows: [
      { domname: 'ZMM_STATUS', domvalue_l: '01', ddtext: 'New' },
      { domname: 'ZMM_STATUS', domvalue_l: '05', ddtext: 'Posted' },
    ],
    dd08Rows: [
      { tabname: 'ZMM_ADJ_H', fieldname: 'WERKS', checktable: 'T001W', frkart: '' },
      { tabname: 'ZMM_ADJ_T', fieldname: 'ID', checktable: 'ZMM_ADJ_H', frkart: 'TEXT' },
    ],
  });
  assert.equal(enriched.labelsByElement.LGORT_D.mediumText, 'Storage Location');
  assert.equal(enriched.fixedValuesByDomain.ZMM_STATUS.length, 2);
  assert.equal(enriched.foreignKeys[0].role, 'CHECK_TABLE');
  assert.equal(enriched.foreignKeys[1].role, 'TEXT_TABLE');
});

test('Task 2.4: extractScreenAndGuiSummary extracts mandatory fields, business buttons, and T100 messages', () => {
  const summary = extractScreenAndGuiSummary({
    dynproFields: [
      { dynpro: '0100', fnam: 'WERKS', text: 'Plant', oblig: 'X' },
      { dynpro: '0100', fnam: 'REMARK', text: 'Remark', oblig: ' ' },
    ],
    guiButtons: [
      { fcode: 'BACK', text: 'Back' },
      { fcode: 'POST', text: 'Post Adjustment' },
    ],
    textPool: [{ key: 'S01', entry: 'Plant' }],
    t100Messages: [{ arbgb: 'ZMM', msgnr: '001', text: 'Plant is required' }],
  });
  assert.equal(summary.mandatoryFields.length, 1);
  assert.equal(summary.mandatoryFields[0].name, 'WERKS');
  assert.deepEqual(summary.actions.map((a) => a.fcode), ['POST']);
  assert.equal(summary.messages['ZMM:001'], 'Plant is required');
});

test('Task 2.5 & 2.2: multi-line ABAP statement parser detects short MESSAGE, non-BAPI FM, forms, workflow, change docs, CALL TRANSACTION, and table R/W', () => {
  const src = `
    SELECT * FROM mard
      INTO TABLE lt_mard.
    UPDATE zmm_adj_h
      SET status = '05'.
    MESSAGE e001(zmm).
    CALL FUNCTION 'Z_CUSTOM_POST'
      EXPORTING
        iv_doc = lv_doc.
    CALL FUNCTION 'SAP_WAPI_CREATE_EVENT'
      EXPORTING
        object_type = 'BUS2012'.
    CALL FUNCTION 'SSF_FUNCTION_MODULE_NAME'
      EXPORTING
        formname = 'ZMM_ADJ_FORM'.
    CALL FUNCTION 'CHANGEDOCUMENT_OPEN'
      EXPORTING
        objectclass = 'ZMM_ADJ'.
    CALL TRANSACTION 'MMBE'.
  `;
  const stmts = splitAbapStatements(src);
  assert.ok(stmts.length >= 7);

  const result = analyzeAbapSources([{ name: 'ZMM_ADJ_MAIN', source: src }]);
  const kinds = new Set(result.rules.map((r) => r.kind));
  assert.ok(kinds.has('RAP_VALIDATION'), 'Expected short MESSAGE e001(zmm) as RAP_VALIDATION');
  assert.ok(kinds.has('EXTERNAL_FM_CALL'), 'Expected non-BAPI FM detection');
  assert.ok(kinds.has('WORKFLOW_INTEGRATION'), 'Expected workflow detection');
  assert.ok(kinds.has('OUTPUT_FORM'), 'Expected form detection');
  assert.ok(kinds.has('CHANGE_DOCUMENT'), 'Expected change document detection');
  assert.ok(kinds.has('NAVIGATION_FOLLOWUP'), 'Expected CALL TRANSACTION detection');

  const mard = result.tableAccess.find((t) => t.table === 'MARD');
  const zmm = result.tableAccess.find((t) => t.table === 'ZMM_ADJ_H');
  assert.equal(mard.reads, 1);
  assert.equal(mard.writes, 0);
  assert.equal(zmm.writes, 1);
});
