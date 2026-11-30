import pg from 'pg';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from '../../adapters/btpDestinationAdapter.js';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// Auto-load environment configuration
loadLocalEnv();

const { Pool } = pg;

let globalPool = null;
let embeddedInstance = null;
let activeConfig = null;

export class DatabasePool {
  static async getPool(customConfig = {}) {
    if (customConfig.connectionString) {
      const config = {
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 15000,
        ...customConfig
      };
      if (customConfig.connectionString.includes('sslmode=') || process.env.PGSSL === 'true') {
        config.ssl = config.ssl || { rejectUnauthorized: true };
      }
      return new Pool(config);
    }

    if (globalPool) {
      return globalPool;
    }

    const persistenceMode = String(process.env.FIORIFY_PERSISTENCE || process.env.FIORIFY_DB_DIALECT || '').toLowerCase();
    if (persistenceMode === 'sqlite' && !customConfig.connectionString) {
      const { SqlitePool } = await import('./sqlitePool.js');
      globalPool = await SqlitePool.create();
      activeConfig = { host: 'sqlite-local', database: globalPool.dbPath };
      try {
        const { MigrationRunner } = await import('./migrator.js');
        const runner = new MigrationRunner();
        await runner.migrateUp();
      } catch (migErr) {
        console.warn('[DatabasePool] SQLite migration notice:', migErr.message);
      }
      return globalPool;
    }

    let connectionString = customConfig.connectionString || process.env.DATABASE_URL;

    // Support Cloud Foundry user-provided services
    if (!connectionString && process.env.VCAP_SERVICES) {
      try {
        const vcap = typeof process.env.VCAP_SERVICES === 'string'
          ? JSON.parse(process.env.VCAP_SERVICES)
          : process.env.VCAP_SERVICES;
        const userProvided = vcap['user-provided'] || [];
        const pgService = userProvided.find(s =>
          s.name?.toLowerCase().includes('postgres') ||
          s.name?.toLowerCase().includes('fiorify') ||
          s.credentials?.DATABASE_URL
        );
        if (pgService?.credentials?.DATABASE_URL) {
          connectionString = pgService.credentials.DATABASE_URL;
        }
      } catch {}
    }
    let config = {
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      ...customConfig
    };

    if (connectionString) {
      config.connectionString = connectionString;
      if (connectionString.includes('sslmode=') || process.env.PGSSL === 'true') {
        // Enforce strict TLS certificate verification against trusted root CAs
        config.ssl = config.ssl || { rejectUnauthorized: true };
      }
    } else {
      config.host = customConfig.host || process.env.PGHOST || '127.0.0.1';
      config.port = customConfig.port || (process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : ((process.env.Fiorify_ALLOW_EMBEDDED_PG === 'true' || process.env.FIORIFY_ALLOW_EMBEDDED_PG === 'true') ? 54334 : 5432));
      config.user = customConfig.user || process.env.PGUSER || 'postgres';
      config.password = customConfig.password || process.env.PGPASSWORD || (process.env.NODE_ENV === 'production' ? undefined : 'password');
      const defaultDb = process.env.NODE_ENV === 'test' ? 'fiorify_test' : 'fiorify';
      config.database = customConfig.database || process.env.PGDATABASE || defaultDb;
    }

    // Attempt direct connection to configured PostgreSQL
    let pool = new Pool(config);
    try {
      const client = await pool.connect();
      await client.query('SELECT 1;');
      client.release();
      globalPool = pool;
      activeConfig = config;
      return globalPool;
    } catch (directConnErr) {
      // If direct connection failed and local embedded auto-start is permitted (e.g. tests or local dev)
      if (process.env.Fiorify_ALLOW_EMBEDDED_PG === 'true' || process.env.FIORIFY_ALLOW_EMBEDDED_PG === 'true' || process.env.NODE_ENV === 'test') {
        pool.end().catch(() => {});
        return await DatabasePool.initEmbedded(customConfig);
      }
      throw directConnErr;
    }
  }

  static async initEmbedded(options = {}) {
    if (globalPool) return globalPool;

    try {
      const { default: EmbeddedPostgres } = await import('embedded-postgres');
      const port = options.port || (process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 54334);
      const dataDir = path.resolve(BACKEND_ROOT, 'data', 'db');
      
      embeddedInstance = new EmbeddedPostgres({
        port,
        user: options.user || 'postgres',
        password: options.password || 'password',
        database: 'postgres',
        persistent: true
      });

      // First check if already listening on port
      const pingPool = new Pool({
        host: '127.0.0.1',
        port,
        user: options.user || 'postgres',
        password: options.password || 'password',
        database: 'postgres',
        connectionTimeoutMillis: 1500
      });
      let alreadyRunning = false;
      try {
        const cl = await pingPool.connect();
        await cl.query('SELECT 1;');
        cl.release();
        alreadyRunning = true;
      } catch {
        alreadyRunning = false;
      } finally {
        await pingPool.end().catch(() => {});
      }

      if (!alreadyRunning) {
        const pidPath = path.join(dataDir, 'postmaster.pid');
        if (fs.existsSync(pidPath)) {
          try { fs.unlinkSync(pidPath); } catch {}
        }
        if (!fs.existsSync(dataDir)) {
          await embeddedInstance.initialise();
        }
        await embeddedInstance.start();
      }

      const config = {
        host: '127.0.0.1',
        port,
        user: options.user || 'postgres',
        password: options.password || 'password',
        database: 'postgres',
        max: 10
      };

      globalPool = new Pool(config);
      activeConfig = config;

      // Ensure target database exists
      const targetDb = (options.database || process.env.PGDATABASE || 'fiorify').toLowerCase();
      if (targetDb !== 'postgres') {
        const adminClient = await globalPool.connect();
        const checkDb = await adminClient.query(
          'SELECT 1 FROM pg_database WHERE datname = $1;',
          [targetDb]
        );
        if (checkDb.rowCount === 0) {
          // PostgreSQL identifier quoting for safety
          await adminClient.query(`CREATE DATABASE "${targetDb}";`);
        }
        adminClient.release();
        await globalPool.end();

        config.database = targetDb;
        globalPool = new Pool(config);
        activeConfig = config;
      }

      try {
        const { MigrationRunner } = await import('./migrator.js');
        const runner = new MigrationRunner();
        await runner.migrateUp();
      } catch (migErr) {
        console.warn('[DatabasePool] Embedded PG migration notice:', migErr.message);
      }

      return globalPool;
    } catch (err) {
      throw new Error(`Failed to initialize embedded PostgreSQL: ${err?.message || err}`);
    }
  }

  static async query(text, params = []) {
    const pool = await DatabasePool.getPool();
    return await pool.query(text, params);
  }

  static async getClient() {
    const pool = await DatabasePool.getPool();
    return await pool.connect();
  }

  /**
   * Executes a callback within an isolated tenant session context, guaranteeing DISCARD ALL
   * cleanup upon release so no session context leaks across tenants in the pool.
   */
  static async withTenantClient(tenantId, fn) {
    const pool = await DatabasePool.getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN;');
      await client.query("SELECT set_config('app.current_tenant', $1, true);", [tenantId]);
      const result = await fn(client);
      await client.query('COMMIT;');
      return result;
    } catch (err) {
      await client.query('ROLLBACK;').catch(() => {});
      throw err;
    } finally {
      await client.query('DISCARD ALL;').catch(() => {});
      client.release();
    }
  }

  static async healthCheck() {
    try {
      const pool = await DatabasePool.getPool();
      const res = await pool.query('SELECT version(), CURRENT_TIMESTAMP as time;');
      return {
        healthy: true,
        version: res.rows[0].version,
        timestamp: res.rows[0].time,
        config: {
          host: activeConfig?.host || 'remote',
          port: activeConfig?.port,
          database: activeConfig?.database
        }
      };
    } catch (err) {
      return {
        healthy: false,
        error: err.message
      };
    }
  }

  static async close() {
    if (globalPool) {
      await globalPool.end();
      globalPool = null;
    }
    if (embeddedInstance) {
      try {
        await embeddedInstance.stop();
      } catch (e) {
        // ignore shutdown error
      }
      embeddedInstance = null;
    }
    activeConfig = null;
  }
}

export default DatabasePool;
