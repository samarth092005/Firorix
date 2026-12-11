import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';

const BACKEND_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..', '..', '..');
const DEFAULT_SQLITE_PATH = path.resolve(BACKEND_ROOT, 'data', 'fiorify.sqlite');

const NOOP_SQL_RE = /^\s*(CREATE\s+EXTENSION|ALTER\s+TABLE\s+\S+\s+(?:ENABLE|DISABLE|FORCE)\s+ROW\s+LEVEL\s+SECURITY|ALTER\s+TABLE\s+\S+\s+ALTER\s+COLUMN\b|CREATE\s+POLICY|DROP\s+POLICY|DO\s+\$\$|DISCARD\s+ALL|SET\s+LOCAL|SELECT\s+set_config\b)/i;
const MUTATING_SQL_RE = /^\s*(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|REPLACE|TRUNCATE|COMMIT)\b/i;

function stripCommentsAndSplitStatements(sql) {
  const stmts = [];
  let current = '';
  let inSingle = false;
  let inDollar = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next2 = sql.slice(i, i + 2);
    if (!inSingle && next2 === '$$') {
      inDollar = !inDollar;
      current += next2;
      i++;
      continue;
    }
    if (!inDollar && ch === "'") {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (!inSingle && !inDollar && next2 === '--') {
      const nl = sql.indexOf('\n', i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (!inSingle && !inDollar && ch === ';') {
      if (current.trim()) stmts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) stmts.push(current.trim());
  return stmts;
}

function translatePgSqlToSqlite(rawSql) {
  let sql = String(rawSql || '').trim();
  if (!sql) return '';

  // Remove PostgreSQL index method clauses (USING GIN / BTREE / GIST) & operator classes
  sql = sql.replace(/\s+USING\s+(GIN|BTREE|GIST|HASH)\b/gi, '');
  sql = sql.replace(/\b(gin_trgm_ops|gin_ops|jsonb_path_ops|text_pattern_ops|varchar_pattern_ops)\b/gi, '');
  // SQLite does not support ADD COLUMN IF NOT EXISTS
  sql = sql.replace(/\bADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\b/gi, 'ADD COLUMN');
  // Remove PostgreSQL type casts (including array casts) and ARRAY[] literals
  sql = sql.replace(/::[a-zA-Z_][a-zA-Z0-9_]*(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?(?:\s*\[\s*\])?/gi, '');
  sql = sql.replace(/\bARRAY\s*\[\s*\]/gi, "'[]'");
  // Translate DDL / PG functions
  sql = sql.replace(/\bBIGSERIAL\s+PRIMARY\s+KEY\b/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT');
  sql = sql.replace(/\bSERIAL\s+PRIMARY\s+KEY\b/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT');
  sql = sql.replace(/\bJSONB\b/gi, 'TEXT');
  sql = sql.replace(/\bTIMESTAMPTZ\b/gi, 'TEXT');
  sql = sql.replace(/\b(?:VARCHAR\s*\(\s*\d+\s*\)|TEXT|INTEGER|INT|BIGINT)\s*\[\s*\]/gi, 'TEXT');
  sql = sql.replace(/\bBOOLEAN\b/gi, 'INTEGER');
  sql = sql.replace(/\bNOW\s*\(\s*\)/gi, 'CURRENT_TIMESTAMP');
  sql = sql.replace(/\bILIKE\b/gi, 'LIKE');
  // Convert $1, $2 -> ?1, ?2 for sql.js positional binding
  sql = sql.replace(/\$(\d+)/g, '?$1');
  return sql;
}

function normalizeParam(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') return JSON.stringify(val);
  return val;
}

function hydrateRow(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'string' && ((v.startsWith('{') && v.endsWith('}')) || (v.startsWith('[') && v.endsWith(']')))) {
      try {
        out[k] = JSON.parse(v);
        continue;
      } catch {
        // leave as string
      }
    }
    out[k] = v;
  }
  return out;
}

export class SqlitePool {
  constructor(db, dbPath) {
    this.db = db;
    this.dbPath = dbPath;
    this._inTx = false;
  }

  static async create(dbPath = process.env.SQLITE_DB_PATH || DEFAULT_SQLITE_PATH) {
    const isMemory = dbPath === ':memory:';
    const resolved = isMemory ? ':memory:' : path.resolve(dbPath);
    if (!isMemory) {
      const dir = path.dirname(resolved);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }

    const SQL = await initSqlJs();
    const db = !isMemory && fs.existsSync(resolved)
      ? new SQL.Database(fs.readFileSync(resolved))
      : new SQL.Database();

    const pool = new SqlitePool(db, resolved);
    pool._ensureSapSystemColumns();
    pool._ensureAssessmentColumns();
    return pool;
  }

  _ensureColumns(tableName, requiredCols) {
    try {
      const res = this.db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name='${tableName}';`);
      if (!res.length || !res[0].values.length) return;
      const info = this.db.exec(`PRAGMA table_info(${tableName});`);
      const existingCols = new Set((info[0]?.values || []).map((row) => String(row[1]).toLowerCase()));
      let added = false;
      for (const [col, def] of requiredCols) {
        if (!existingCols.has(col)) {
          this.db.run(`ALTER TABLE ${tableName} ADD COLUMN ${col} ${def};`);
          added = true;
        }
      }
      if (added) this._persist();
    } catch {
      // Safe non-fatal guard
    }
  }

  _ensureAssessmentColumns() {
    this._ensureColumns('assessments', [
      ['readiness_state', "VARCHAR(64) NOT NULL DEFAULT 'REVIEW'"],
      ['scoring_breakdown', "TEXT NOT NULL DEFAULT '{}'"]
    ]);
  }

  _ensureSapSystemColumns() {
    this._ensureColumns('sap_system_profiles', [
      ['deployment_type', "VARCHAR(64) NOT NULL DEFAULT 'Private Edition'"],
      ['connection_mode', "VARCHAR(64) NOT NULL DEFAULT 'DIRECT_HTTP'"],
      ['base_url', 'VARCHAR(512)'],
      ['gateway_catalog_path', "VARCHAR(255) NOT NULL DEFAULT '/sap/opu/odata/IWFND/CATALOGSERVICE;v=2/ServiceCollection'"],
      ['adt_discovery_path', "VARCHAR(255) NOT NULL DEFAULT '/sap/bc/adt/discovery'"],
      ['auth_type', "VARCHAR(64) NOT NULL DEFAULT 'BASIC'"],
      ['auth_secret_ref', 'VARCHAR(128)'],
      ['tls_config', "TEXT NOT NULL DEFAULT '{\"rejectUnauthorized\": true}'"],
      ['is_read_only', 'INTEGER NOT NULL DEFAULT 1'],
      ['connection_state', "VARCHAR(64) NOT NULL DEFAULT 'NOT_CONFIGURED'"],
      ['last_diagnostic_at', 'TEXT'],
      ['last_successful_connection_at', 'TEXT'],
      ['last_error', 'TEXT'],
      ['diagnostics', "TEXT NOT NULL DEFAULT '{}'"]
    ]);
  }

  _persist() {
    if (this._inTx || this.dbPath === ':memory:') return;
    try {
      const data = this.db.export();
      fs.writeFileSync(this.dbPath, Buffer.from(data));
    } catch (err) {
      console.warn('[SqlitePool] Persist warning:', err.message);
    }
  }

  async query(rawSql, params = []) {
    const trimmed = String(rawSql || '').trim();
    if (!trimmed) return { rows: [], rowCount: 0 };

    if (/^\s*SELECT\s+version\s*\(/i.test(trimmed)) {
      return {
        rows: [{ version: 'SQLite 3 (sql.js)', time: new Date().toISOString() }],
        rowCount: 1
      };
    }

    const statements = stripCommentsAndSplitStatements(trimmed);
    let lastResult = { rows: [], rowCount: 0 };
    const bound = Array.isArray(params) ? params.map(normalizeParam) : [];
    let mutated = false;

    for (const stmtSql of statements) {
      if (NOOP_SQL_RE.test(stmtSql)) {
        continue;
      }
      if (/^\s*BEGIN\b/i.test(stmtSql)) {
        this._txDepth = (this._txDepth || 0) + 1;
        this._inTx = true;
        if (this._txDepth === 1) {
          this.db.run('BEGIN;');
        }
        continue;
      }
      if (/^\s*COMMIT\b/i.test(stmtSql)) {
        this._txDepth = Math.max(0, (this._txDepth || 1) - 1);
        if (this._txDepth === 0) {
          this._inTx = false;
          this.db.run('COMMIT;');
          mutated = true;
        }
        continue;
      }
      if (/^\s*ROLLBACK\b/i.test(stmtSql)) {
        this._txDepth = 0;
        this._inTx = false;
        try { this.db.run('ROLLBACK;'); } catch {}
        continue;
      }

      const sql = translatePgSqlToSqlite(stmtSql);
      if (!sql) continue;

      // SQLite supports only one clause per ALTER TABLE and does not support ALTER COLUMN
      const alterMatch = sql.match(/^\s*ALTER\s+TABLE\s+([^\s]+)\s+([\s\S]+)$/i);
      const subSqlList = alterMatch
        ? alterMatch[2]
            .split(/,\s*(?=(?:ADD|DROP|ALTER|RENAME)\s+)/i)
            .map((part) => part.trim())
            .filter((part) => part && !/^ALTER\s+COLUMN\b/i.test(part))
            .map((part) => `ALTER TABLE ${alterMatch[1]} ${part}`)
        : [sql];

      for (const subSql of subSqlList) {
        const hasReturning = /\bRETURNING\b/i.test(subSql);
        const isSelect = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(subSql) || hasReturning;

        if (isSelect) {
          const stmt = this.db.prepare(subSql);
          try {
            if (bound.length > 0) stmt.bind(bound);
            const rows = [];
            while (stmt.step()) {
              rows.push(hydrateRow(stmt.getAsObject()));
            }
            lastResult = { rows, rowCount: rows.length };
          } finally {
            stmt.free();
          }
          if (hasReturning || MUTATING_SQL_RE.test(subSql)) mutated = true;
        } else {
          try {
            this.db.run(subSql, bound);
            const changes = this.db.getRowsModified();
            lastResult = { rows: [], rowCount: changes };
            if (MUTATING_SQL_RE.test(subSql)) mutated = true;
          } catch (runErr) {
            if (/duplicate column name:/i.test(runErr?.message || '')) {
              continue;
            }
            throw runErr;
          }
        }
      }
    }

    if (mutated) this._persist();
    return lastResult;
  }

  async connect() {
    const self = this;
    return {
      query: (sql, params) => self.query(sql, params),
      release: () => {}
    };
  }

  async end() {
    this._persist();
    try {
      this.db.close();
    } catch {
      // ignore close
    }
  }
}
