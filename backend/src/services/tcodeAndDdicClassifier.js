/**
 * Fiorify — Wave 2 (Tasks 2.1, 2.3, 2.4): Pure Metadata Classifiers
 *
 * Strictly read-only, deterministic metadata helpers:
 *   - Task 2.1: TSTCP T-code type classification (all 6 types)
 *   - Task 2.3: DD04T labels, DD07L/T fixed domain values, DD08L/DD05S foreign keys
 *   - Task 2.4: Dynpro mandatory flags, GUI status buttons, text pool, T100 messages
 */

export const TCODE_TYPES = Object.freeze({
  DIALOG: 'DIALOG',
  REPORT: 'REPORT',
  PARAMETER_SM30: 'PARAMETER_SM30',
  VARIANT: 'VARIANT',
  OO_TRANSACTION: 'OO_TRANSACTION',
  STANDARD: 'STANDARD',
});

/**
 * Task 2.1: Classifies a transaction into one of the 6 supported types using
 * TSTC program, package namespace, and TSTCP parameter string.
 */
export function classifyTcodeType({
  tcode = '',
  program = '',
  packageName = '',
  startScreen = '',
  tstcpParams = '',
} = {}) {
  const tc = String(tcode || '').trim().toUpperCase();
  const prog = String(program || '').trim().toUpperCase();
  const pkg = String(packageName || '').trim().toUpperCase();
  const param = String(tstcpParams || '').trim();
  const paramUpper = param.toUpperCase();

  const isCustomPkg = /^[ZY]/.test(pkg) || /^\/[A-Z0-9]+\//.test(pkg);
  const isStandard = tc && !/^[ZY]/.test(tc) && !isCustomPkg;

  if (isStandard) {
    return {
      tcode: tc,
      type: TCODE_TYPES.STANDARD,
      fioriTarget: 'STAGE_2_STANDARD_APP_CHECK',
      targetObject: prog || tc,
    };
  }

  // SM30 / parameter transaction (e.g. /*SM30 VIEWNAME=ZTAB;UPDATE=X;)
  const viewMatch = param.match(/\bVIEWNAME=([A-Z0-9_/$]+)/i);
  if (viewMatch || prog === 'SAPLSVIM' || /\/\*SM30\b/i.test(paramUpper)) {
    return {
      tcode: tc,
      type: TCODE_TYPES.PARAMETER_SM30,
      fioriTarget: 'MAINTENANCE_APP',
      targetObject: viewMatch ? viewMatch[1].toUpperCase() : prog,
      followParameter: true,
    };
  }

  // OO transaction (class + method in TSTCP or program starting with CP)
  const classMatch = param.match(/\bCLASS=([A-Z0-9_/$]+)/i);
  const methodMatch = param.match(/\bMETHOD=([A-Z0-9_~]+)/i);
  if (classMatch || prog.endsWith('CP')) {
    return {
      tcode: tc,
      type: TCODE_TYPES.OO_TRANSACTION,
      fioriTarget: 'READ_CLASS',
      targetObject: classMatch ? classMatch[1].toUpperCase() : prog,
      method: methodMatch ? methodMatch[1].toUpperCase() : null,
    };
  }

  // Variant transaction (START_REPORT or explicit variant parameter)
  const variantMatch = param.match(/\b(?:VARIANT|S_VAR)=([A-Z0-9_/$]+)/i) || param.match(/\bD_SREPOVARI-REPORT=([A-Z0-9_/$]+)/i);
  if (variantMatch || prog === 'START_REPORT' || /^@/.test(param)) {
    return {
      tcode: tc,
      type: TCODE_TYPES.VARIANT,
      fioriTarget: 'BASE_TCODE_WITH_PRESET_FILTERS',
      targetObject: variantMatch ? variantMatch[1].toUpperCase() : prog,
      followParameter: true,
    };
  }

  // Executable report with selection screen 1000
  if (String(startScreen || '').trim() === '1000' || /^Z?R[A-Z0-9_]/i.test(prog)) {
    return {
      tcode: tc,
      type: TCODE_TYPES.REPORT,
      fioriTarget: 'READ_ONLY_CDS_QUERY_LR_OR_ALP',
      targetObject: prog,
    };
  }

  return {
    tcode: tc,
    type: TCODE_TYPES.DIALOG,
    fioriTarget: 'TRANSACTIONAL_RAP_LR_OP',
    targetObject: prog,
  };
}

/**
 * Task 2.3: Builds DDIC enrichment from read-only DD04T (labels), DD07L/T (fixed domain values),
 * and DD08L (foreign key check/text table relations).
 */
export function buildDdicMetadataEnrichment({ dd04tRows = [], dd07Rows = [], dd08Rows = [] } = {}) {
  const labelsByElement = {};
  for (const r of dd04tRows) {
    const key = String(r.rollname || r.ROLLNAME || '').toUpperCase();
    if (!key) continue;
    labelsByElement[key] = {
      shortText: r.scrtext_s || r.SCRTEXT_S || '',
      mediumText: r.scrtext_m || r.SCRTEXT_M || '',
      longText: r.scrtext_l || r.SCRTEXT_L || '',
      heading: r.reptext || r.REPTEXT || r.ddtext || r.DDTEXT || '',
    };
  }

  const fixedValuesByDomain = {};
  for (const r of dd07Rows) {
    const dom = String(r.domname || r.DOMNAME || '').toUpperCase();
    const code = String(r.domvalue_l ?? r.DOMVALUE_L ?? '').trim();
    if (!dom || !code) continue;
    if (!fixedValuesByDomain[dom]) fixedValuesByDomain[dom] = [];
    fixedValuesByDomain[dom].push({
      code,
      text: r.ddtext || r.DDTEXT || code,
    });
  }

  const foreignKeys = [];
  for (const r of dd08Rows) {
    const table = String(r.tabname || r.TABNAME || '').toUpperCase();
    const field = String(r.fieldname || r.FIELDNAME || '').toUpperCase();
    const checkTable = String(r.checktable || r.CHECKTABLE || '').toUpperCase();
    if (!table || !field || !checkTable) continue;
    const isTextTable = String(r.frkart || r.FRKART || '').toUpperCase() === 'TEXT';
    foreignKeys.push({
      table,
      field,
      checkTable,
      role: isTextTable ? 'TEXT_TABLE' : 'CHECK_TABLE',
      cardinality: r.card || r.CARD || '0..1',
    });
  }

  return { labelsByElement, fixedValuesByDomain, foreignKeys };
}

/**
 * Task 2.4: Normalizes Dynpro screen fields, GUI status buttons, text pool labels,
 * and T100 message texts into structured discovery evidence.
 */
export function extractScreenAndGuiSummary({ dynproFields = [], guiButtons = [], textPool = [], t100Messages = [] } = {}) {
  const mandatoryFields = [];
  const screenFields = [];
  for (const f of dynproFields) {
    const name = String(f.fnam || f.name || '').trim();
    if (!name) continue;
    const mandatory = f.oblig === 'X' || f.mandatory === true || f.required === true;
    const entry = {
      screen: String(f.dynpro || f.screen || ''),
      name,
      label: f.text || f.label || name,
      mandatory,
      readOnly: f.input === ' ' || f.readOnly === true,
    };
    screenFields.push(entry);
    if (mandatory) mandatoryFields.push(entry);
  }

  const SKIP_FCODES = new Set(['BACK', 'EXIT', 'CANC', 'CANCEL', 'UP', 'RW', 'ENTR', 'ENTER', '%EX', 'P+', 'P-', 'P++', 'P--']);
  const actions = [];
  for (const b of guiButtons) {
    const fcode = String(b.fcode || b.code || '').toUpperCase().trim();
    if (!fcode || SKIP_FCODES.has(fcode)) continue;
    actions.push({ fcode, label: b.text || b.label || fcode });
  }

  const texts = {};
  for (const t of textPool) {
    const key = String(t.key || t.id || '').trim();
    if (key) texts[key] = t.entry || t.text || '';
  }

  const messages = {};
  for (const m of t100Messages) {
    const cls = String(m.arbgb || m.messageClass || '').toUpperCase().trim();
    const num = String(m.msgnr || m.number || '').trim();
    if (cls && num) messages[`${cls}:${num}`] = m.text || '';
  }

  return { screenFields, mandatoryFields, actions, texts, messages };
}
