/**
 * Fiorify — Task 1.2: abapGit Repository Formatter
 *
 * Produces official flat `src/` abapGit layout + valid `.abapgit.xml` + per-object
 * `.xml` metadata descriptors so exported ZIPs can be pulled directly into an empty
 * SAP package via abapGit without manual copy-paste.
 *
 * Note: Planning-only artifacts (`*.srvb.json`, `contract/*`, `VERIFY_ON_S21.md`,
 * `TODO.md`) and human-readable SQL (`docs/sql/*.tabl.sql`) are placed OUTSIDE `src/`.
 */

const xmlEsc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function buildAbapGitConfigXml() {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    ' <asx:values>',
    '  <DATA>',
    '   <MASTER_LANGUAGE>E</MASTER_LANGUAGE>',
    '   <STARTING_FOLDER>/src/</STARTING_FOLDER>',
    '   <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>',
    '  </DATA>',
    ' </asx:values>',
    '</asx:abap>',
    '',
  ].join('\n');
}

export function buildDdlsXml(name, description = '') {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_DDLS" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <DDLS>',
    `    <DDLNAME>${xmlEsc(name.toUpperCase())}</DDLNAME>`,
    '    <DDLANGUAGE>E</DDLANGUAGE>',
    `    <DDTEXT>${xmlEsc(description || name)}</DDTEXT>`,
    '    <SOURCE_TYPE>W</SOURCE_TYPE>',
    '   </DDLS>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

export function buildDdlxXml(name, description = '') {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_DDLX" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <DDLX>',
    `    <DDLXNAME>${xmlEsc(name.toUpperCase())}</DDLXNAME>`,
    '    <DDLANGUAGE>E</DDLANGUAGE>',
    `    <DDTEXT>${xmlEsc(description || name)}</DDTEXT>`,
    '   </DDLX>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

export function buildDclsXml(name, description = '') {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_DCLS" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <DCLS>',
    `    <DCLNAME>${xmlEsc(name.toUpperCase())}</DCLNAME>`,
    '    <DDLANGUAGE>E</DDLANGUAGE>',
    `    <DDTEXT>${xmlEsc(description || name)}</DDTEXT>`,
    '   </DCLS>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

export function buildBdefXml(name, description = '') {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_BDEF" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <BDEF>',
    '    <METADATA>',
    `     <NAME>${xmlEsc(name.toUpperCase())}</NAME>`,
    '     <TYPE>BDEF/BDO</TYPE>',
    `     <DESCRIPTION>${xmlEsc(description || name)}</DESCRIPTION>`,
    '     <LANGUAGE>EN</LANGUAGE>',
    '     <MASTER_LANGUAGE>EN</MASTER_LANGUAGE>',
    '    </METADATA>',
    '   </BDEF>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

export function buildClasXml(name, description = '') {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_CLAS" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <VSEOCLASS>',
    `    <CLSNAME>${xmlEsc(name.toUpperCase())}</CLSNAME>`,
    '    <LANGU>E</LANGU>',
    `    <DESCRIPT>${xmlEsc(description || name)}</DESCRIPT>`,
    '    <STATE>1</STATE>',
    '    <CLSCCINCL>X</CLSCCINCL>',
    '    <FIXPT>X</FIXPT>',
    '    <UNICODE>X</UNICODE>',
    '    <CLSFINAL>X</CLSFINAL>',
    '    <CATEGORY>06</CATEGORY>',
    '   </VSEOCLASS>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

/**
 * Task 3.4: Generates official abapGit T100 Message Class XML (.msag.xml).
 */
export function buildMsagXml(msgClassName, description = '', messages = []) {
  const name = String(msgClassName || 'ZFIORIFY_MSG').toUpperCase().slice(0, 20);
  const t100Rows = (messages.length ? messages : [{ number: '001', text: 'Operation completed successfully.' }])
    .map((m) => [
      '    <T100>',
      '     <SPRSL>E</SPRSL>',
      `     <ARBGB>${xmlEsc(name)}</ARBGB>`,
      `     <MSGNR>${xmlEsc(String(m.number || '001').padStart(3, '0'))}</MSGNR>`,
      `     <TEXT>${xmlEsc(String(m.text || '').slice(0, 73))}</TEXT>`,
      '    </T100>',
    ].join('\n'))
    .join('\n');

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_MSAG" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <T100A>',
    `    <ARBGB>${xmlEsc(name)}</ARBGB>`,
    '    <MASTERLANG>E</MASTERLANG>',
    `    <STEXT>${xmlEsc(description || name)}</STEXT>`,
    '   </T100A>',
    '   <T100>',
    t100Rows,
    '   </T100>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

export function buildSrvdXml(name, description = '') {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_SRVD" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <SRVD>',
    '    <METADATA>',
    `     <NAME>${xmlEsc(name.toUpperCase())}</NAME>`,
    '     <TYPE>SRVD/SRV</TYPE>',
    `     <DESCRIPTION>${xmlEsc(description || name)}</DESCRIPTION>`,
    '     <LANGUAGE>EN</LANGUAGE>',
    '     <MASTER_LANGUAGE>EN</MASTER_LANGUAGE>',
    '    </METADATA>',
    '   </SRVD>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

/**
 * Converts a table DDL string (`define table ... { ... }`) into a valid abapGit `.tabl.xml`.
 */
export function buildTablXmlFromDdl(tableName, ddlContent = '') {
  const fields = [];
  const lines = String(ddlContent || '').split(/\r?\n/);
  let pos = 1;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('/*') || line.startsWith('@') || line.startsWith('define ') || line === '{' || line === '}') continue;
    const inc = line.match(/^"?%admin"?\s*:\s*include\s+([a-z0-9_]+)/i);
    if (inc) {
      fields.push({ name: '.INCLUDE', key: false, notNull: false, datatype: '', leng: 0, dec: 0, rollname: inc[1].toUpperCase(), pos: pos++ });
      continue;
    }
    const m = line.match(/^(key\s+)?([a-z0-9_]+)\s*:\s*([a-z0-9_.(),"\s]+?)(?:\s+not\s+null)?\s*;?$/i);
    if (!m) continue;
    const isKey = Boolean(m[1]);
    const fieldName = m[2].toUpperCase();
    const typeSpec = m[3].trim();
    const notNull = /not\s+null/i.test(line);
    let datatype = '';
    let leng = 0;
    let dec = 0;
    let rollname = '';

    const abapCall = typeSpec.match(/^abap\.([a-z0-9]+)(?:\((\d+)(?:,(\d+))?\))?$/i);
    if (abapCall) {
      const kind = abapCall[1].toUpperCase();
      datatype = kind === 'CLNT' ? 'CLNT' : kind === 'CHAR' ? 'CHAR' : kind === 'NUMC' ? 'NUMC' : kind === 'INT4' ? 'INT4' : kind === 'INT8' ? 'INT8' : kind === 'DEC' ? 'DEC' : kind === 'CURR' ? 'CURR' : kind === 'QUAN' ? 'QUAN' : kind === 'CUKY' ? 'CUKY' : kind === 'UNIT' ? 'UNIT' : kind === 'DATS' ? 'DATS' : kind === 'TIMS' ? 'TIMS' : kind === 'UTCLONG' ? 'UTCL' : 'CHAR';
      leng = Number(abapCall[2] || (kind === 'CLNT' ? 3 : kind === 'DATS' ? 8 : kind === 'TIMS' ? 6 : kind === 'INT4' ? 10 : kind === 'CUKY' ? 5 : kind === 'UNIT' ? 3 : 0));
      dec = Number(abapCall[3] || 0);
    } else {
      rollname = typeSpec.toUpperCase();
    }
    fields.push({ name: fieldName, key: isKey, notNull, datatype, leng, dec, rollname, pos: pos++ });
  }

  const fieldXml = fields
    .map((f) => [
      '    <DD03P>',
      `     <FIELDNAME>${xmlEsc(f.name)}</FIELDNAME>`,
      ...(f.key ? ['     <KEYFLAG>X</KEYFLAG>'] : []),
      ...(f.rollname ? [`     <ROLLNAME>${xmlEsc(f.rollname)}</ROLLNAME>`] : []),
      ...(f.datatype ? [`     <DATATYPE>${xmlEsc(f.datatype)}</DATATYPE>`] : []),
      ...(f.leng ? [`     <LENG>${String(f.leng).padStart(6, '0')}</LENG>`] : []),
      ...(f.dec ? [`     <DECIMALS>${String(f.dec).padStart(6, '0')}</DECIMALS>`] : []),
      ...(f.notNull ? ['     <NOTNULL>X</NOTNULL>'] : []),
      '    </DD03P>',
    ].join('\n'))
    .join('\n');

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_TABL" serializer_version="v1.0.0">',
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">',
    '  <asx:values>',
    '   <DD02V>',
    `    <TABNAME>${xmlEsc(tableName.toUpperCase())}</TABNAME>`,
    '    <DDLANGUAGE>E</DDLANGUAGE>',
    '    <TABCLASS>TRANSP</TABCLASS>',
    '    <CLIDEP>X</CLIDEP>',
    `    <DDTEXT>${xmlEsc(tableName.toUpperCase())}</DDTEXT>`,
    '    <MAINFLAG>N</MAINFLAG>',
    '    <CONTFLAG>A</CONTFLAG>',
    '    <EXCLASS>1</EXCLASS>',
    '   </DD02V>',
    '   <DD09L>',
    `    <TABNAME>${xmlEsc(tableName.toUpperCase())}</TABNAME>`,
    '    <AS4LOCAL>A</AS4LOCAL>',
    '    <TABKAT>0</TABKAT>',
    '    <TABART>APPL0</TABART>',
    '    <BUFALLOW>N</BUFALLOW>',
    '   </DD09L>',
    '   <DD03P_TABLE>',
    fieldXml,
    '   </DD03P_TABLE>',
    '  </asx:values>',
    ' </asx:abap>',
    '</abapGit>',
    '',
  ].join('\n');
}

/**
 * Returns { sourcePath, xmlPath, xmlContent, extraDocPath } for a single ABAP artifact.
 */
export function mapAbapArtifactToAbapGit({ artifactType, objectName, filePath, content }) {
  const type = String(artifactType || '');
  const obj = String(objectName || 'ZOBJ').toLowerCase().replace(/[^a-z0-9_]/g, '');
  const fPath = String(filePath || '');

  if (type === 'DDL_SOURCE' || fPath.includes('tables/')) {
    return {
      sourcePath: `src/${obj}.tabl.xml`,
      sourceContent: buildTablXmlFromDdl(obj, content),
      xmlPath: null,
      xmlContent: null,
      extraDocPath: `docs/sql/${obj}.tabl.sql`,
      extraDocContent: content || '',
    };
  }
  if (type === 'CDS_INTERFACE_VIEW' || type === 'CDS_PROJECTION_VIEW' || type === 'CDS_CHILD_VIEW' || type === 'CDS_VIEW_ENTITY') {
    return { sourcePath: `src/${obj}.ddls.asddls`, xmlPath: `src/${obj}.ddls.xml`, xmlContent: buildDdlsXml(obj) };
  }
  if (type === 'CDS_METADATA_EXTENSION' || type === 'METADATA_EXTENSION') {
    return { sourcePath: `src/${obj}.ddlx.asddlxs`, xmlPath: `src/${obj}.ddlx.xml`, xmlContent: buildDdlxXml(obj) };
  }
  if (type === 'DCL_ACCESS_CONTROL' || type === 'CDS_ACCESS_CONTROL') {
    return { sourcePath: `src/${obj}.dcls.asdcls`, xmlPath: `src/${obj}.dcls.xml`, xmlContent: buildDclsXml(obj) };
  }
  if (type === 'RAP_BEHAVIOR_DEFINITION') {
    return { sourcePath: `src/${obj}.bdef.asbdef`, xmlPath: `src/${obj}.bdef.xml`, xmlContent: buildBdefXml(obj) };
  }
  if (type === 'RAP_BEHAVIOR_IMPLEMENTATION' || type === 'ABAP_BEHAVIOR_IMPLEMENTATION_CLASS' || type === 'RAP_BEHAVIOR_POOL') {
    return { sourcePath: `src/${obj}.clas.abap`, xmlPath: `src/${obj}.clas.xml`, xmlContent: buildClasXml(obj) };
  }
  if (type === 'RAP_SERVICE_DEFINITION') {
    return { sourcePath: `src/${obj}.srvd.srvdsrv`, xmlPath: `src/${obj}.srvd.xml`, xmlContent: buildSrvdXml(obj) };
  }
  return null;
}
