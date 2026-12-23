/**
 * Fiorify — Rule-Based ABAP → RAP Code Analyzer (Phase 3)
 *
 * Deterministically inspects extracted ABAP program & include sources to detect
 * validations, determinations, numbering, locks, authorizations, BAPIs, custom
 * UI actions, table controls (child entities), and ALV reports — attaching exact
 * `sourceInclude` and `lineNumber` references (`VERIFIED_FROM_CODE`).
 */

const STANDARD_NAV_FCODES = new Set([
  'BACK', 'EXIT', 'CANC', 'CANCEL', 'UP', 'RW', 'ENTR', 'ENTER', '%EX', 'P+', 'P-', 'P++', 'P--'
]);

/**
 * Task 2.5: Splits ABAP source into full statements (handles multi-line statements
 * terminated by '.', preserving original starting lineNumber and ignoring comments).
 */
export function splitAbapStatements(source = '') {
  const lines = String(source || '').split(/\r?\n/);
  const statements = [];
  let buf = '';
  let startLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('*') || trimmed.startsWith('"')) continue;
    const noComment = trimmed.replace(/\s+"[^']*$/, '').trim();
    if (!noComment) continue;

    if (!buf) startLine = i + 1;
    buf = buf ? `${buf} ${noComment}` : noComment;

    if (buf.endsWith('.')) {
      statements.push({ lineNumber: startLine, text: buf.slice(0, -1).trim() });
      buf = '';
    }
  }
  if (buf) statements.push({ lineNumber: startLine, text: buf.trim() });
  return statements;
}

/**
 * Analyzes a list of ABAP source units (`[{ name, source }]`) and returns
 * structured RAP rule candidates, table read/write access (Task 2.2), and
 * detected t-code archetype (Task 2.5 multi-line statement parser).
 */
export function analyzeAbapSources(sources = []) {
  const units = (Array.isArray(sources) ? sources : []).filter((u) => u && u.source);
  const rules = [];
  const seenKeys = new Set();
  const tableAccessMap = new Map();

  const recordTableAccess = (tableRaw, op) => {
    const tbl = String(tableRaw || '').toUpperCase().replace(/[^A-Z0-9_/$]/g, '');
    if (!tbl || tbl.length < 2 || ['SY', 'LV', 'LS', 'LT', 'LO', 'ME', 'INTO', 'FROM', 'WHERE', 'TABLE'].includes(tbl)) return;
    if (!tableAccessMap.has(tbl)) tableAccessMap.set(tbl, { table: tbl, reads: 0, writes: 0, ops: new Set() });
    const entry = tableAccessMap.get(tbl);
    entry.ops.add(op);
    if (op === 'SELECT') entry.reads++;
    else entry.writes++;
  };

  const addRule = (rule) => {
    const dedupKey = `${rule.kind}:${rule.name}:${rule.sourceInclude}:${rule.lineNumber}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    rules.push({
      ...rule,
      confidence: 'VERIFIED_FROM_CODE',
      sourceRef: `${rule.sourceInclude}:${rule.lineNumber}`
    });
  };

  let hasTableControl = false;
  let hasAlv = false;
  let bapiCount = 0;
  let hasModulePool = false;

  for (const unit of units) {
    const includeName = String(unit.name || 'MAIN').toUpperCase();
    const lines = String(unit.source || '').split(/\r?\n/);

    let currentBlock = null; // 'PBO' | 'PAI' | 'FORM' | null
    let inUcommCase = false;

    for (let i = 0; i < lines.length; i++) {
      const lineNumber = i + 1;
      const rawLine = lines[i];
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('*') || trimmed.startsWith('"')) continue;

      // Strip trailing inline comment
      const code = trimmed.replace(/\s+"[^']*$/, '').trim();
      const upper = code.toUpperCase();

      // Track PBO / PAI / FORM blocks
      if (/^MODULE\s+[A-Z0-9_]+\s+OUTPUT\b/i.test(upper)) {
        currentBlock = 'PBO';
        hasModulePool = true;
      } else if (/^MODULE\s+[A-Z0-9_]+\s+INPUT\b/i.test(upper)) {
        currentBlock = 'PAI';
        hasModulePool = true;
      } else if (/^FORM\s+[A-Z0-9_]+/i.test(upper)) {
        currentBlock = 'FORM';
      } else if (/^(ENDMODULE|ENDFORM)\b/i.test(upper)) {
        currentBlock = null;
        inUcommCase = false;
      }

      // 1. PAI / Form Error Messages -> RAP Validation
      const msgMatch = code.match(/\bMESSAGE\s+(['"][^'"]+['"]|[A-Z0-9_()]+)\s+TYPE\s+'([EA])'/i);
      if (msgMatch) {
        const prevLine = i > 0 ? lines[i - 1].trim() : '';
        addRule({
          kind: 'RAP_VALIDATION',
          category: 'Validation',
          name: `Validate_${includeName}_L${lineNumber}`,
          description: `Error check (${msgMatch[1]}) in ${currentBlock || 'program'}${prevLine ? ` near "${prevLine.slice(0, 60)}"` : ''}`,
          sourceInclude: includeName,
          lineNumber,
          block: currentBlock || 'PROGRAM',
          snippet: code
        });
      }

      // 2. PBO Defaults -> RAP Determination
      if (currentBlock === 'PBO') {
        const assignMatch = code.match(/^([A-Z0-9_\->]+)\s*=\s*(sy-datum|sy-uzeit|sy-uname|'[^']*')\s*\./i);
        if (assignMatch && !/^SY-/i.test(assignMatch[1])) {
          addRule({
            kind: 'RAP_DETERMINATION',
            category: 'Determination',
            name: `Default_${assignMatch[1].replace(/[^A-Za-z0-9_]/g, '_')}`,
            description: `Initialize ${assignMatch[1]} = ${assignMatch[2]} during PBO`,
            targetField: assignMatch[1],
            defaultValue: assignMatch[2],
            sourceInclude: includeName,
            lineNumber,
            block: 'PBO',
            snippet: code
          });
        }
      }

      // 3. NUMBER_GET_NEXT -> Early Numbering
      if (/\bCALL\s+FUNCTION\s+'NUMBER_GET_NEXT'/i.test(upper)) {
        addRule({
          kind: 'RAP_NUMBERING',
          category: 'Numbering',
          name: 'EarlyNumbering_NumberRange',
          description: 'Number range assignment via NUMBER_GET_NEXT (map to RAP early numbering)',
          sourceInclude: includeName,
          lineNumber,
          block: currentBlock || 'PROGRAM',
          snippet: code
        });
      }

      // 4. ENQUEUE_* -> RAP Lock
      const enqueueMatch = code.match(/\bCALL\s+FUNCTION\s+'(ENQUEUE_[A-Z0-9_]+)'/i);
      if (enqueueMatch) {
        addRule({
          kind: 'RAP_LOCK',
          category: 'Lock',
          name: enqueueMatch[1].toUpperCase(),
          description: `Pessimistic lock via ${enqueueMatch[1].toUpperCase()} (map to RAP lock master)`,
          lockObject: enqueueMatch[1].toUpperCase(),
          sourceInclude: includeName,
          lineNumber,
          block: currentBlock || 'PROGRAM',
          snippet: code
        });
      }

      // 5. AUTHORITY-CHECK OBJECT -> Authorization / DCL
      const authMatch = code.match(/\bAUTHORITY-CHECK\s+OBJECT\s+'([A-Z0-9_\/]+)'/i);
      if (authMatch) {
        addRule({
          kind: 'RAP_AUTHORIZATION',
          category: 'Authorization',
          name: authMatch[1].toUpperCase(),
          description: `Authorization check on object ${authMatch[1].toUpperCase()} (map to RAP instance/global auth + DCL)`,
          authObject: authMatch[1].toUpperCase(),
          sourceInclude: includeName,
          lineNumber,
          block: currentBlock || 'PROGRAM',
          snippet: code
        });
      }

      // 6. BAPI_* -> Unmanaged Save / Action
      const bapiMatch = code.match(/\bCALL\s+FUNCTION\s+'(BAPI_[A-Z0-9_]+)'/i);
      if (bapiMatch) {
        bapiCount += 1;
        addRule({
          kind: 'RAP_BAPI_ACTION',
          category: 'Integration',
          name: bapiMatch[1].toUpperCase(),
          description: `Calls ${bapiMatch[1].toUpperCase()} (candidate for Unmanaged RAP save or action implementation)`,
          bapiName: bapiMatch[1].toUpperCase(),
          sourceInclude: includeName,
          lineNumber,
          block: currentBlock || 'PROGRAM',
          snippet: code
        });
      }

      // 7. CASE sy-ucomm / ok_code -> Custom Actions
      if (/^CASE\s+(?:SY-UCOMM|OK_CODE|GV_OKCODE|GV_UCOMM)\b/i.test(upper)) {
        inUcommCase = true;
      } else if (inUcommCase && /^ENDCASE\b/i.test(upper)) {
        inUcommCase = false;
      } else if (inUcommCase) {
        const whenMatch = code.match(/^WHEN\s+'([A-Z0-9_%\+\-]+)'/i);
        if (whenMatch) {
          const fcode = whenMatch[1].toUpperCase();
          if (!STANDARD_NAV_FCODES.has(fcode)) {
            addRule({
              kind: 'RAP_ACTION',
              category: 'Action',
              name: fcode,
              description: `UI Function Code '${fcode}' handled in ${currentBlock || 'program'} (map to RAP custom action)`,
              functionCode: fcode,
              sourceInclude: includeName,
              lineNumber,
              block: currentBlock || 'PROGRAM',
              snippet: code
            });
          }
        }
      }

      // 8. CONTROLS ... TYPE TABLEVIEW -> Child Entity
      const tcMatch = code.match(/^CONTROLS\s*:?\s*([A-Z0-9_]+)\s+TYPE\s+TABLEVIEW\b/i);
      if (tcMatch) {
        hasTableControl = true;
        addRule({
          kind: 'RAP_CHILD_ENTITY',
          category: 'DataModel',
          name: tcMatch[1].toUpperCase(),
          description: `Dynpro Table Control '${tcMatch[1].toUpperCase()}' (map to RAP Child Entity / Composition)`,
          tableControl: tcMatch[1].toUpperCase(),
          sourceInclude: includeName,
          lineNumber,
          block: 'TOP',
          snippet: code
        });
      }

      // 9. ALV Grid / SALV -> Read-only List Report signal
      if (/\b(?:REUSE_ALV_GRID_DISPLAY|REUSE_ALV_LIST_DISPLAY|CL_SALV_TABLE|CL_GUI_ALV_GRID)\b/i.test(upper)) {
        hasAlv = true;
        addRule({
          kind: 'RAP_READ_ONLY_ALV',
          category: 'Archetype',
          name: 'ALV_REPORT_DISPLAY',
          description: 'Uses ALV output (candidate for Fiori Elements List Report on existing tables)',
          sourceInclude: includeName,
          lineNumber,
          block: currentBlock || 'PROGRAM',
          snippet: code
        });
      }
    }
  }

  let archetype = 'SIMPLE_CRUD';
  if (bapiCount >= 2) archetype = 'BAPI_HEAVY_UNMANAGED';
  else if (hasModulePool || hasTableControl) archetype = 'MODULE_POOL_HEADER_ITEM';
  else if (hasAlv) archetype = 'ALV_READ_ONLY_REPORT';

    // Task 2.5 & 2.2: Multi-line statement pass (short MESSAGE, non-BAPI FMs, forms, workflow, change docs, CALL TRANSACTION, table R/W)
  for (const unit of units) {
    const includeName = String(unit.name || 'MAIN').toUpperCase();
    for (const stmt of splitAbapStatements(unit.source)) {
      const s = stmt.text;
      const lineNumber = stmt.lineNumber;

      // Table R/W tracking
      for (const m of s.matchAll(/\bSELECT\b[\s\S]*?\bFROM\s+([A-Z0-9_/$]+)/gi)) recordTableAccess(m[1], 'SELECT');
      for (const m of s.matchAll(/\b(INSERT|UPDATE|MODIFY|DELETE)\s+(?:FROM\s+)?([A-Z0-9_/$]+)/gi)) {
        const op = m[1].toUpperCase();
        if (!/^(INTO|TABLE|SCREEN)$/i.test(m[2])) recordTableAccess(m[2], op);
      }

      // Short-form MESSAGE e001(zmm) / a002(zfi)
      const shortMsg = s.match(/^MESSAGE\s+([ea])(\d{3})(?:\(([A-Z0-9_/$]+)\))?/i);
      if (shortMsg) {
        addRule({
          kind: 'RAP_VALIDATION',
          category: 'Validation',
          name: `Validate_${includeName}_L${lineNumber}`,
          description: `Short-form error message ${shortMsg[1].toUpperCase()}${shortMsg[2]}${shortMsg[3] ? `(${shortMsg[3].toUpperCase()})` : ''}`,
          sourceInclude: includeName,
          lineNumber,
        });
      }

      // Non-BAPI Function Calls, Workflow, Output Forms, Change Documents
      const fmCall = s.match(/\bCALL\s+FUNCTION\s+'([A-Z0-9_/$]+)'/i);
      if (fmCall) {
        const fm = fmCall[1].toUpperCase();
        if (/^(SAP_WAPI_|SWE_EVENT_CREATE)/i.test(fm)) {
          addRule({ kind: 'WORKFLOW_INTEGRATION', category: 'Workflow', name: fm, description: `Workflow/event call ${fm}`, sourceInclude: includeName, lineNumber });
        } else if (/^(SSF_FUNCTION_MODULE_NAME|FP_FUNCTION_MODULE_NAME|OPEN_FORM)/i.test(fm)) {
          addRule({ kind: 'OUTPUT_FORM', category: 'Output', name: fm, description: `Form/print call ${fm}`, sourceInclude: includeName, lineNumber });
        } else if (/^(CHANGEDOCUMENT_|.*_WRITE_DOCUMENT)/i.test(fm)) {
          addRule({ kind: 'CHANGE_DOCUMENT', category: 'Audit', name: fm, description: `Change document call ${fm}`, sourceInclude: includeName, lineNumber });
        } else if (!fm.startsWith('BAPI_') && !fm.startsWith('ENQUEUE_') && !fm.startsWith('DEQUEUE_') && fm !== 'NUMBER_GET_NEXT') {
          addRule({ kind: 'EXTERNAL_FM_CALL', category: 'Integration', name: fm, description: `Function module call ${fm}`, sourceInclude: includeName, lineNumber });
        }
      }

      // CALL TRANSACTION / SUBMIT navigation
      const navMatch = s.match(/\b(CALL\s+TRANSACTION\s+'([A-Z0-9_/$]+)'|SUBMIT\s+([A-Z0-9_/$]+))/i);
      if (navMatch) {
        const target = (navMatch[2] || navMatch[3]).toUpperCase();
        addRule({ kind: 'NAVIGATION_FOLLOWUP', category: 'Navigation', name: target, description: `Navigation/follow-up to ${target}`, sourceInclude: includeName, lineNumber });
      }
    }
  }

  const tableAccess = [...tableAccessMap.values()].map((t) => ({ ...t, ops: [...t.ops] }));

  return {
    archetype,
    rules,
    tableAccess,
    summary: {
      totalRules: rules.length,
      validations: rules.filter((r) => r.kind === 'RAP_VALIDATION').length,
      determinations: rules.filter((r) => r.kind === 'RAP_DETERMINATION').length,
      actions: rules.filter((r) => r.kind === 'RAP_ACTION').length,
      authorizations: rules.filter((r) => r.kind === 'RAP_AUTHORIZATION').length,
      bapis: bapiCount,
      externalFms: rules.filter((r) => r.kind === 'EXTERNAL_FM_CALL').length,
      workflowCalls: rules.filter((r) => r.kind === 'WORKFLOW_INTEGRATION').length,
      outputForms: rules.filter((r) => r.kind === 'OUTPUT_FORM').length,
      changeDocs: rules.filter((r) => r.kind === 'CHANGE_DOCUMENT').length,
      navigations: rules.filter((r) => r.kind === 'NAVIGATION_FOLLOWUP').length,
      tablesAccessed: tableAccess.length,
      hasTableControl,
      hasAlv
    }
  };
}

/**
 * Converts analyzed ABAP rules into canonical Fiorify requirement items
 * tagged with `VERIFIED_FROM_CODE` and exact `sourceRef`.
 */
export function toRequirementItemsFromAbapAnalysis(analysis = {}) {
  const rules = Array.isArray(analysis.rules) ? analysis.rules : [];
  return rules.map((r, idx) => ({
    id: `REQ-CODE-${idx + 1}`,
    title: `${r.category}: ${r.name}`,
    description: `${r.description} [Source: ${r.sourceRef}]`,
    category: r.category,
    ruleKind: r.kind,
    status: 'DRAFT',
    confidence: r.confidence || 'VERIFIED_FROM_CODE',
    provenance: 'VERIFIED_FROM_CODE',
    sourceRef: r.sourceRef,
    sourceInclude: r.sourceInclude,
    lineNumber: r.lineNumber
  }));
}
