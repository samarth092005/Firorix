import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAbapGitConfigXml,
  buildTablXmlFromDdl,
  mapAbapArtifactToAbapGit,
} from '../src/generation/export/abapGitFormatter.js';

test('Task 1.2: .abapgit.xml defines STARTING_FOLDER=/src/ and FOLDER_LOGIC=PREFIX', () => {
  const xml = buildAbapGitConfigXml();
  assert.match(xml, /<STARTING_FOLDER>\/src\/<\/STARTING_FOLDER>/);
  assert.match(xml, /<FOLDER_LOGIC>PREFIX<\/FOLDER_LOGIC>/);
  assert.match(xml, /<MASTER_LANGUAGE>E<\/MASTER_LANGUAGE>/);
});

test('Task 1.2: table DDL converts to valid src/*.tabl.xml and places .tabl.sql under docs/sql/', () => {
  const ddl = `
    define table zmmstkaj_h {
      key client : abap.clnt not null;
      key adjuuid : sysuuid_x16 not null;
      doc_status : abap.char(2);
      total_amount : abap.curr(15,2);
      currency : abap.cuky(5);
      created_at : abp_creation_tstmpl;
    }
  `;
  const mapped = mapAbapArtifactToAbapGit({
    artifactType: 'DDL_SOURCE',
    objectName: 'ZMMSTKAJ_H',
    filePath: 'src/tables/zmmstkaj_h.tabl.sql',
    content: ddl,
  });
  assert.equal(mapped.sourcePath, 'src/zmmstkaj_h.tabl.xml');
  assert.equal(mapped.extraDocPath, 'docs/sql/zmmstkaj_h.tabl.sql');
  assert.match(mapped.sourceContent, /serializer="LCL_OBJECT_TABL"/);
  assert.match(mapped.sourceContent, /<TABNAME>ZMMSTKAJ_H<\/TABNAME>/);
  assert.match(mapped.sourceContent, /<DATATYPE>CURR<\/DATATYPE>/);
  assert.match(mapped.sourceContent, /<LENG>000015<\/LENG>/);
  assert.match(mapped.sourceContent, /<DECIMALS>000002<\/DECIMALS>/);
  assert.match(mapped.sourceContent, /<DATATYPE>CUKY<\/DATATYPE>/);
  assert.match(mapped.sourceContent, /<ROLLNAME>ABP_CREATION_TSTMPL<\/ROLLNAME>/);
});

test('Task 1.2: CDS, MDE, DCL, BDEF, CLAS, and SRVD all map flat into src/ with metadata XML', () => {
  const cases = [
    ['CDS_INTERFACE_VIEW', 'ZI_MmStockAdj', 'src/zi_mmstockadj.ddls.asddls', 'src/zi_mmstockadj.ddls.xml', 'LCL_OBJECT_DDLS'],
    ['CDS_METADATA_EXTENSION', 'ZC_MmStockAdj', 'src/zc_mmstockadj.ddlx.asddlxs', 'src/zc_mmstockadj.ddlx.xml', 'LCL_OBJECT_DDLX'],
    ['DCL_ACCESS_CONTROL', 'ZI_MmStockAdj', 'src/zi_mmstockadj.dcls.asdcls', 'src/zi_mmstockadj.dcls.xml', 'LCL_OBJECT_DCLS'],
    ['RAP_BEHAVIOR_DEFINITION', 'ZI_MmStockAdj', 'src/zi_mmstockadj.bdef.asbdef', 'src/zi_mmstockadj.bdef.xml', 'LCL_OBJECT_BDEF'],
    ['RAP_BEHAVIOR_IMPLEMENTATION', 'ZBP_I_MmStockAdj', 'src/zbp_i_mmstockadj.clas.abap', 'src/zbp_i_mmstockadj.clas.xml', 'LCL_OBJECT_CLAS'],
    ['RAP_SERVICE_DEFINITION', 'ZUI_MMSTOCKADJ', 'src/zui_mmstockadj.srvd.srvdsrv', 'src/zui_mmstockadj.srvd.xml', 'LCL_OBJECT_SRVD'],
  ];
  for (const [artifactType, objectName, expectedSrc, expectedXml, serializer] of cases) {
    const mapped = mapAbapArtifactToAbapGit({ artifactType, objectName, content: '' });
    assert.equal(mapped.sourcePath, expectedSrc);
    assert.equal(mapped.xmlPath, expectedXml);
    assert.ok(mapped.xmlContent.includes(`serializer="${serializer}"`), `Missing ${serializer} for ${artifactType}`);
  }
});
