import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAbapSources,
  toRequirementItemsFromAbapAnalysis
} from '../src/services/abapCodeAnalyzer.js';

const SAMPLE_TOP = `
CONTROLS tc_items TYPE TABLEVIEW USING SCREEN 0100.
`;

const SAMPLE_PBO = `
MODULE status_0100 OUTPUT.
  gs_hdr-created_on = sy-datum.
  gs_hdr-created_by = sy-uname.
ENDMODULE.
`;

const SAMPLE_PAI = `
MODULE user_command_0100 INPUT.
  AUTHORITY-CHECK OBJECT 'Z_GATEPASS' ID 'ACTVT' FIELD '02'.
  CALL FUNCTION 'ENQUEUE_EZGATEPASS' EXPORTING pass_id = gs_hdr-pass_id.
  CALL FUNCTION 'NUMBER_GET_NEXT' EXPORTING nr_range_nr = '01'.
  CASE sy-ucomm.
    WHEN 'BACK'.
      LEAVE TO SCREEN 0.
    WHEN 'SUBMIT'.
      IF gs_hdr-purpose IS INITIAL.
        MESSAGE 'Purpose is mandatory' TYPE 'E'.
      ENDIF.
      CALL FUNCTION 'BAPI_TRANSACTION_COMMIT'.
    WHEN 'CLOSE_PASS'.
      PERFORM close_gate_pass.
  ENDCASE.
ENDMODULE.
`;

const SAMPLE_ALV = `
REPORT zgatepass_rep.
CALL FUNCTION 'REUSE_ALV_GRID_DISPLAY' EXPORTING i_callback_program = sy-repid.
`;

describe('Phase 3 — Rule-Based ABAP → RAP Code Analyzer', () => {
  it('extracts validations, determinations, numbering, locks, auth, actions, and table controls with line refs', () => {
    const analysis = analyzeAbapSources([
      { name: 'MZGATEPASSTOP', source: SAMPLE_TOP },
      { name: 'MZGATEPASS_PBO', source: SAMPLE_PBO },
      { name: 'MZGATEPASS_PAI', source: SAMPLE_PAI }
    ]);

    assert.equal(analysis.archetype, 'MODULE_POOL_HEADER_ITEM');
    const kinds = new Set(analysis.rules.map((r) => r.kind));
    assert.ok(kinds.has('RAP_CHILD_ENTITY'));
    assert.ok(kinds.has('RAP_DETERMINATION'));
    assert.ok(kinds.has('RAP_AUTHORIZATION'));
    assert.ok(kinds.has('RAP_LOCK'));
    assert.ok(kinds.has('RAP_NUMBERING'));
    assert.ok(kinds.has('RAP_VALIDATION'));
    assert.ok(kinds.has('RAP_ACTION'));
    assert.ok(kinds.has('RAP_BAPI_ACTION'));

    // Standard navigation BACK must be ignored, while SUBMIT and CLOSE_PASS are captured
    const actions = analysis.rules.filter((r) => r.kind === 'RAP_ACTION').map((r) => r.name);
    assert.ok(actions.includes('SUBMIT'));
    assert.ok(actions.includes('CLOSE_PASS'));
    assert.ok(!actions.includes('BACK'));

    // Every rule must have VERIFIED_FROM_CODE and sourceRef
    for (const r of analysis.rules) {
      assert.equal(r.confidence, 'VERIFIED_FROM_CODE');
      assert.match(r.sourceRef, /^[A-Z0-9_]+:\d+$/);
    }

    const reqs = toRequirementItemsFromAbapAnalysis(analysis);
    assert.equal(reqs.length, analysis.rules.length);
    assert.equal(reqs[0].provenance, 'VERIFIED_FROM_CODE');
    assert.equal(reqs[0].status, 'DRAFT');
  });

  it('detects ALV_READ_ONLY_REPORT archetype', () => {
    const analysis = analyzeAbapSources([{ name: 'ZGATEPASS_REP', source: SAMPLE_ALV }]);
    assert.equal(analysis.archetype, 'ALV_READ_ONLY_REPORT');
    assert.equal(analysis.summary.hasAlv, true);
  });
});
