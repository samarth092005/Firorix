import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { SapTransactionDiscoveryAdapter } from '../src/adapters/sapTransactionDiscoveryAdapter.js';
import { StandardTransactionAnalyzer, STANDARD_ANALYSIS_SCHEMA_VERSION } from '../src/engine/standardTransactionAnalyzer.js';
import { CANONICAL_PROVENANCE } from '../src/engine/technicalEvidenceEngine.js';
import { createServer } from '../src/server.js';
import { officialFioriCatalogueAdapter } from '../src/adapters/officialFioriCatalogueAdapter.js';

function createMockBtpAdapter(routeMap = {}) {
  return {
    executeRequest: async ({ path }) => {
      for (const [pattern, handler] of Object.entries(routeMap)) {
        if (path.includes(pattern)) {
          return typeof handler === 'function' ? handler(path) : handler;
        }
      }
      return { success: false, httpStatus: 404, data: null };
    }
  };
}

describe('FioriX Sprint 4 — Standard Autonomous Transaction Analysis', () => {
  const sampleMainAbap = `
    REPORT SAPM_OVXI_STD.
    TABLES: TVTW, TVTWT.
    PARAMETERS: P_VKORG TYPE VKORG, P_VTWEG TYPE VTWEG.
    INCLUDE MOVXI_TOP.
    SELECT a~vtweg b~vtext FROM tvtw AS a INNER JOIN tvtwt AS b ON a~vtweg = b~vtweg INTO TABLE @lt_data.
    AUTHORITY-CHECK OBJECT 'V_TVTW_VKO' ID 'VKORG' FIELD p_vkorg.
    CALL FUNCTION 'BAPI_SALESORG_GET_LIST'.
    CALL FUNCTION 'RV_DOMAIN_VALUE_CHECK'.
    CREATE OBJECT lo_helper TYPE cl_sd_channel_helper.
    cl_sd_channel_helper=>validate_channel( p_vtweg ).
    CALL TRANSACTION 'OVX5'.
    SUBMIT RS_CH_SYNC.
    CALL SCREEN '0100'.
    IF lv_err IS INITIAL.
      MESSAGE E001(VS0C).
    ENDIF.
    COMPUTE lv_total = lv_a + lv_b.
    UPDATE tvtw SET vtext = lv_txt WHERE vtweg = p_vtweg.
  `;

  const sampleIncludeTop = `
    INCLUDE MOVXI_SUB.
    MODULE status_0100 OUTPUT.
    MODULE user_command_0100 INPUT.
  `;

  const sampleIncludeSub = `
    INCLUDE MOVXI_TOP.
    SELECT * FROM t001w INTO TABLE @lt_plants.
  `;

  const sampleDdicTvtw = `
    <ddic:table name="TVTW">
      <ddic:field name="MANDT" key="true" dataElement="MANDT" domain="MANDT" dataType="CLNT" length="3" label="Client" />
      <ddic:field name="VTWEG" key="true" dataElement="VTWEG" domain="VTWEG" dataType="CHAR" length="2" label="Distribution Channel" checkTable="TVTW" searchHelp="H_TVTW" />
    </ddic:table>
  `;

  const sampleDynpro0100 = `
    <screen program="SAPM_OVXI_STD" screenNumber="0100" guiStatus="MAIN_100">
      PROCESS BEFORE OUTPUT.
        MODULE status_0100.
      PROCESS AFTER INPUT.
        MODULE user_command_0100.
    </screen>
  `;

  it('1-9 & 11 & 14: Extracts ABAP source, recursive & circular includes, DDIC/fields/domains, JOINs/DML, BAPIs/classes, Dynpro, separated auth, dependency graph, and StandardTransactionAnalysis v1.0 for BUILD_NEW', async () => {
    const btpAdapter = createMockBtpAdapter({
      '/programs/SAPM_OVXI_STD/source/main': { success: true, httpStatus: 200, data: sampleMainAbap },
      '/includes/MOVXI_TOP/source/main': { success: true, httpStatus: 200, data: sampleIncludeTop },
      '/includes/MOVXI_SUB/source/main': { success: true, httpStatus: 200, data: sampleIncludeSub },
      '/ddic/tables/TVTW': { success: true, httpStatus: 200, data: sampleDdicTvtw },
      '/programs/SAPM_OVXI_STD/screens/0100': { success: true, httpStatus: 200, data: sampleDynpro0100 }
    });

    const discoveryAdapter = new SapTransactionDiscoveryAdapter({ btpAdapter });
    const analyzer = new StandardTransactionAnalyzer({ discoveryAdapter });

    const result = await analyzer.analyze({
      discovery: {
        tcode: 'OVXI',
        classification: 'STANDARD',
        transactionDescription: 'Distribution channels',
        programName: 'SAPM_OVXI_STD',
        packageName: 'VS0C',
        softwareComponent: 'S4CORE 108',
        dynproScreen: '0100',
        authorizationObject: 'V_TVTW_VKO',
        canonicalProvenance: CANONICAL_PROVENANCE.FIXTURE,
        corroboratingServices: [{ technicalServiceName: 'SD_CHANNEL_SRV' }]
      },
      matchResult: {
        decision: 'BUILD_NEW',
        matchClassification: 'NO_MATCH_CONFIRMED'
      },
      options: {
        enableAdtSourceRead: true,
        enableAdtDdicRead: true,
        enableAdtDynproRead: true
      }
    });

    assert.equal(result.executed, true);
    const a = result.analysis;
    assert.equal(a.schemaVersion, STANDARD_ANALYSIS_SCHEMA_VERSION);
    assert.equal(a.transactionIdentity.tcode, 'OVXI');

    // 1-3: Recursive & circular includes
    assert.equal(a.abapSourceFindings.sourceReadable, true);
    assert.ok(a.includeDependencies.includes.some((i) => i.includeName === 'MOVXI_TOP'));
    assert.ok(a.includeDependencies.includes.some((i) => i.includeName === 'MOVXI_SUB'));
    assert.ok(a.includeDependencies.circularIncludesDetected.some((c) => c.include === 'MOVXI_TOP'));

    // 4-5: DDIC & Data Elements / Domains
    const tvtw = a.ddicObjectsAndFields.objects.find((o) => o.objectName === 'TVTW');
    assert.ok(tvtw && tvtw.accessible);
    const vtwegField = tvtw.fields.find((f) => f.name === 'VTWEG');
    assert.equal(vtwegField.dataElement, 'VTWEG');
    assert.equal(vtwegField.domain, 'VTWEG');
    assert.equal(vtwegField.checkTable, 'TVTW');
    assert.equal(vtwegField.searchHelp, 'H_TVTW');

    // 6: SELECT / JOIN / DML
    assert.ok(a.databaseAccessSignals.selectSources.includes('TVTW'));
    assert.ok(a.databaseAccessSignals.joinSources.includes('TVTWT'));
    assert.ok(a.databaseAccessSignals.dmlOperations.some((d) => d.operation === 'UPDATE' && d.targets.includes('TVTW')));

    // 7: Function modules, BAPIs, classes
    assert.ok(a.functionModuleAndClassDependencies.bapis.includes('BAPI_SALESORG_GET_LIST'));
    assert.ok(a.functionModuleAndClassDependencies.functionModules.includes('RV_DOMAIN_VALUE_CHECK'));
    assert.ok(a.functionModuleAndClassDependencies.classReferences.includes('CL_SD_CHANNEL_HELPER'));

    // 8: Dynpro & PBO/PAI
    assert.equal(a.dynproInformation.verified, true);
    assert.equal(a.dynproInformation.guiStatus, 'MAIN_100');
    assert.ok(a.dynproInformation.pboModules.includes('STATUS_0100'));
    assert.ok(a.dynproInformation.paiModules.includes('USER_COMMAND_0100'));

    // 9: Separated Authorization Findings
    assert.ok(a.authorizationFindings.sourceAuthorityChecks.some((x) => x.object === 'V_TVTW_VKO'));
    assert.equal(a.authorizationFindings.su24Metadata[0].isLiveVerified, false);

    // 11: Provenance & Business Logic static caveat
    assert.equal(a.evidenceSourcesAndProvenance.primaryProvenance, CANONICAL_PROVENANCE.LIVE_VERIFIED);
    assert.equal(a.businessLogicSignals.staticSignalsOnly, true);

    // Dependency graph
    assert.ok(a.dependencyRelationships.nodes.some((n) => n.type === 'BAPI'));
    assert.ok(a.dependencyRelationships.edges.some((e) => e.relation === 'ACCESSES_DDIC'));
  });

  it('10. Partial or inaccessible SAP metadata reports missingInformation honestly without fabricating Dynpro/DDIC', async () => {
    const blockedAdapter = createMockBtpAdapter({
      '/programs/': { success: false, httpStatus: 403, data: null },
      '/ddic/': { success: false, httpStatus: 403, data: null }
    });
    const discoveryAdapter = new SapTransactionDiscoveryAdapter({ btpAdapter: blockedAdapter });
    const analyzer = new StandardTransactionAnalyzer({ discoveryAdapter });

    const res = await analyzer.analyze({
      discovery: {
        tcode: 'OVXI',
        classification: 'STANDARD',
        programName: 'SAPM_OVXI_STD',
        dynproScreen: '0100',
        canonicalProvenance: CANONICAL_PROVENANCE.FIXTURE
      },
      matchResult: { decision: 'BUILD_NEW', matchClassification: 'NO_MATCH_CONFIRMED' },
      options: { enableAdtSourceRead: true, enableAdtDdicRead: true, enableAdtDynproRead: true }
    });

    assert.equal(res.executed, true);
    assert.equal(res.analysis.abapSourceFindings.sourceReadable, false);
    assert.equal(res.analysis.dynproInformation.verified, false);
    assert.ok(res.analysis.missingInformation.length >= 3);
  });

  it('12 & 13. Isolates custom Z/Y transactions and non-BUILD_NEW paths (VERIFIED_MATCH, SEARCH_INCOMPLETE, MATCHING_UNAVAILABLE)', async () => {
    const analyzer = new StandardTransactionAnalyzer();

    const customRes = await analyzer.analyze({
      discovery: { tcode: 'Z_CUSTOM_APP', classification: 'CUSTOM' },
      matchResult: { decision: 'BUILD_NEW', matchClassification: 'NO_MATCH_CONFIRMED' }
    });
    assert.equal(customRes.executed, false);
    assert.equal(customRes.reason, 'CUSTOM_WORKFLOW_EXCLUDED');

    const existingFioriRes = await analyzer.analyze({
      discovery: { tcode: 'F-53', classification: 'STANDARD' },
      matchResult: { decision: 'USE_EXISTING_STANDARD_APP', matchClassification: 'VERIFIED_SUCCESSOR' }
    });
    assert.equal(existingFioriRes.executed, false);

    const incompleteRes = await analyzer.analyze({
      discovery: { tcode: 'OVXI', classification: 'STANDARD' },
      matchResult: { decision: 'SEARCH_INCOMPLETE', matchClassification: 'NO_MATCH_PENDING' }
    });
    assert.equal(incompleteRes.executed, false);

    const unavailableRes = await analyzer.analyze({
      discovery: { tcode: 'OVXI', classification: 'STANDARD' },
      matchResult: { decision: 'MATCHING_UNAVAILABLE', matchClassification: 'MATCHING_UNAVAILABLE' }
    });
    assert.equal(unavailableRes.executed, false);
  });

  it('15. Parser ignores ABAP comments/string literals, preserves line numbers, and handles DDIC/Dynpro 403/404/UNSUPPORTED_FORMAT & completenessStatus', async () => {
    const adapter = new SapTransactionDiscoveryAdapter({
      btpAdapter: createMockBtpAdapter({
        '/ddic/tables/ZAUTH': { success: false, httpStatus: 403, data: null },
        '/ddic/tables/ZTEXT': { success: true, httpStatus: 200, data: 'plain text not xml' },
        '/programs/SAPMV45A/screens/0100': { success: false, httpStatus: 404, data: null }
      })
    });

    const parsed = adapter.parseAbapSourceSignals(`
      * SELECT * FROM FAKE_COMMENT_TBL.
      REPORT ZTEST_PARSER. " CALL FUNCTION 'FAKE_INLINE_COMMENT'
      DATA(lv_sql) = 'SELECT * FROM FAKE_LITERAL_TBL'.
      SELECT SINGLE * FROM vbak INTO @ls_vbak.
      CALL FUNCTION 'BAPI_SALESORDER_GETLIST'.
    `, 'ZTEST_PARSER');

    assert.ok(!parsed.selectSources.includes('FAKE_COMMENT_TBL'));
    assert.ok(!parsed.selectSources.includes('FAKE_LITERAL_TBL'));
    assert.ok(!parsed.functionModules.includes('FAKE_INLINE_COMMENT'));
    assert.ok(parsed.selectSources.includes('VBAK'));
    assert.equal(parsed.signalLocations.selectSources[0].line, 5);
    assert.equal(parsed.signalLocations.selectSources[0].sourceObject, 'ZTEST_PARSER');

    const ddic403 = await adapter.fetchDdicObjectMetadata('ZAUTH');
    assert.equal(ddic403.status, 'AUTHORIZATION_BLOCKED');

    const ddicText = await adapter.fetchDdicObjectMetadata('ZTEXT');
    assert.equal(ddicText.status, 'UNSUPPORTED_FORMAT');

    const dynpro404 = await adapter.fetchDynproMetadata('SAPMV45A', '0100');
    assert.equal(dynpro404.supportedViaAdt, false);
    assert.equal(dynpro404.status, 'UNSUPPORTED_VIA_ADT');
    assert.equal(dynpro404.verified, false);
  });

  it('16. HTTP POST /api/v1/discovery/match integration: invokes StandardTransactionAnalyzer ONLY on standard NO_MATCH_CONFIRMED + BUILD_NEW and excludes F-53, SEARCH_INCOMPLETE, Z*', async () => {
    const server = createServer({ useDatabase: false });
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;

    const postMatch = (body) => new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/v1/discovery/match',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      }, (res) => {
        let data = '';
        res.on('data', (c) => data += c);
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      });
      req.on('error', reject);
      req.write(JSON.stringify(body));
      req.end();
    });

    const origGetCompleteness = officialFioriCatalogueAdapter.getCompletenessMetadata.bind(officialFioriCatalogueAdapter);
    try {
      // A. Existing verified Fiori app (F-53) -> NO standardTransactionAnalysis
      const f53Res = await postMatch({ tcode: 'F-53', systemId: 'S21-200-DEMO' });
      assert.equal(f53Res.status, 200);
      assert.equal(f53Res.body.standardTransactionAnalysis, null);

      // B. Custom Z* -> NO standardTransactionAnalysis
      const customRes = await postMatch({ tcode: 'Z_CUSTOM_99', systemId: 'S21-200-DEMO' });
      assert.equal(customRes.status, 200);
      assert.equal(customRes.body.standardTransactionAnalysis, null);

      // C. Standard SM50 with incomplete catalogue -> SEARCH_INCOMPLETE, NO standardTransactionAnalysis
      const incompleteRes = await postMatch({ tcode: 'SM50', systemId: 'S21-200-DEMO' });
      assert.equal(incompleteRes.status, 200);
      assert.equal(incompleteRes.body.matching.statusCode, 'SEARCH_INCOMPLETE');
      assert.equal(incompleteRes.body.standardTransactionAnalysis, null);

      // D. Standard SM50 with complete catalogue -> NO_MATCH_CONFIRMED + BUILD_NEW -> invokes StandardTransactionAnalysis
      officialFioriCatalogueAdapter.getCompletenessMetadata = () => ({ isComplete: true, completenessState: 'COMPLETE' });
      const buildNewRes = await postMatch({ tcode: 'SM50', systemId: 'S21-200-DEMO' });
      assert.equal(buildNewRes.status, 200);
      assert.equal(buildNewRes.body.matching.decision, 'BUILD_NEW');
      assert.ok(buildNewRes.body.standardTransactionAnalysis);
      assert.equal(buildNewRes.body.standardTransactionAnalysis.schemaVersion, STANDARD_ANALYSIS_SCHEMA_VERSION);
      assert.equal(buildNewRes.body.standardTransactionAnalysis.completenessAndConfidence.completenessStatus, 'INCOMPLETE');
      assert.ok(buildNewRes.body.autonomousModernizationPrep.standardTransactionAnalysis);
    } finally {
      officialFioriCatalogueAdapter.getCompletenessMetadata = origGetCompleteness;
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
