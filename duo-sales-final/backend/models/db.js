const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const bcrypt = require('bcryptjs');
const { Pool, types } = require('pg');

// Parse Postgres int8 (COUNT/SUM) and numeric into JS numbers
types.setTypeParser(20, val => parseInt(val, 10));
types.setTypeParser(1700, val => parseFloat(val));

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../duo_sales.db');

function coerceSqlArg(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

function normalizeSqlArgs(args) {
  if (args.length === 1 && Array.isArray(args[0])) {
    return args[0].map(coerceSqlArg);
  }
  if (
    args.length === 1 &&
    args[0] &&
    typeof args[0] === 'object' &&
    !Buffer.isBuffer(args[0]) &&
    !(args[0] instanceof Uint8Array)
  ) {
    const out = {};
    for (const [k, v] of Object.entries(args[0])) out[k] = coerceSqlArg(v);
    return [out];
  }
  return args.map(coerceSqlArg);
}

function createNodeSqliteAdapter(dbPath) {
  const sqlite = require('node:sqlite');
  const NativeDb = sqlite.Database || sqlite.DatabaseSync;
  const raw = new NativeDb(dbPath);

  return {
    exec(sql) {
      return raw.exec(sql);
    },
    pragma(sql, opts) {
      if (String(sql).includes('=')) {
        raw.exec(`PRAGMA ${sql}`);
        return [];
      }
      const rows = raw.prepare(`PRAGMA ${sql}`).all().map(r => ({ ...r }));
      if (opts && opts.simple) {
        if (!rows.length) return undefined;
        const first = rows[0];
        return first[Object.keys(first)[0]];
      }
      return rows;
    },
    prepare(sql) {
      const stmt = raw.prepare(sql);
      if (typeof stmt.setAllowBareNamedParameters === 'function') {
        stmt.setAllowBareNamedParameters(true);
      }
      return {
        get(...args) {
          const row = stmt.get(...normalizeSqlArgs(args));
          return row ? { ...row } : undefined;
        },
        all(...args) {
          return stmt.all(...normalizeSqlArgs(args)).map(r => ({ ...r }));
        },
        run(...args) {
          const res = stmt.run(...normalizeSqlArgs(args));
          return {
            changes: Number(res.changes || 0),
            lastInsertRowid: typeof res.lastInsertRowid === 'bigint'
              ? Number(res.lastInsertRowid)
              : res.lastInsertRowid,
          };
        },
      };
    },
    transaction(fn) {
      return (...args) => {
        if (raw.isTransaction) return fn(...args);
        raw.exec('BEGIN IMMEDIATE');
        try {
          const result = fn(...args);
          raw.exec('COMMIT');
          return result;
        } catch (err) {
          try { raw.exec('ROLLBACK'); } catch {}
          throw err;
        }
      };
    },
    close() {
      return raw.close();
    },
  };
}

function openSqliteFile(dbPath) {
  try {
    const Database = require('better-sqlite3');
    return new Database(dbPath);
  } catch (err) {
    if (err && (err.code === 'ERR_DLOPEN_FAILED' || err.code === 'MODULE_NOT_FOUND')) {
      try {
        return createNodeSqliteAdapter(dbPath);
      } catch (fallbackErr) {
        err.message += ` (node:sqlite fallback also failed: ${fallbackErr.message})`;
      }
    }
    throw err;
  }
}

function parsePgConfig() {
  const urlStr = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
  if (urlStr) {
    let host, port, database, user, password;
    try {
      const u = new URL(urlStr);
      host = u.hostname;
      port = parseInt(u.port || '5432', 10);
      database = (u.pathname || '/postgres').replace(/^\//, '') || 'postgres';
      user = decodeURIComponent(u.username);
      password = decodeURIComponent(u.password);
    } catch {
      const m = urlStr.match(/^postgres(?:ql)?:\/\/([^:]+):(.+)@([^:/?#]+):(\d+)\/([^?#]+)/);
      if (!m) throw new Error('Invalid DATABASE_URL format');
      user = m[1]; password = m[2]; host = m[3]; port = parseInt(m[4], 10); database = m[5];
    }
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    return {
      host,
      port,
      database,
      user,
      password,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    };
  }
  if (process.env.PGHOST) {
    const host = process.env.PGHOST;
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    return {
      host,
      port: parseInt(process.env.PGPORT || '5432', 10),
      database: process.env.PGDATABASE || 'postgres',
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || '',
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    };
  }
  return null;
}

function convertPlaceholders(sql) {
  const SQ = String.fromCharCode(39);
  const DQ = String.fromCharCode(34);
  let out = '';
  let idx = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === SQ && !inDouble) {
      out += ch;
      if (inSingle && sql[i + 1] === SQ) {
        out += sql[++i];
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === DQ && !inSingle) {
      out += ch;
      inDouble = !inDouble;
    } else if (ch === '?' && !inSingle && !inDouble) {
      idx += 1;
      out += '$' + idx;
    } else {
      out += ch;
    }
  }
  return out;
}

function makePgRunner(executor) {
  return {
    isPostgres: true,
    async exec(sql) {
      return executor.query(sql);
    },
    async all(sql, ...params) {
      const pgSql = convertPlaceholders(sql);
      const res = await executor.query(pgSql, normalizeSqlArgs(params));
      return res.rows;
    },
    async get(sql, ...params) {
      const rows = await this.all(sql, ...params);
      return rows[0];
    },
    async run(sql, ...params) {
      let pgSql = convertPlaceholders(sql).trim();
      if (/^INSERT\b/i.test(pgSql) && !/\bRETURNING\b/i.test(pgSql)) {
        pgSql += ' RETURNING id';
      }
      const res = await executor.query(pgSql, normalizeSqlArgs(params));
      return {
        changes: res.rowCount || 0,
        lastInsertRowid: res.rows && res.rows[0] && res.rows[0].id !== undefined ? res.rows[0].id : null,
      };
    },
    query(sql, params = []) {
      return executor.query(sql, params);
    },
  };
}

const pgConfig = parsePgConfig();
const useSqlite = process.env.DB_CLIENT === 'sqlite'
  || (Boolean(process.env.DB_PATH) && process.env.DB_CLIENT !== 'pg')
  || !pgConfig;

let db;
let sqliteRaw = null;
let pgPool = null;

if (!useSqlite) {
  pgPool = new Pool(pgConfig);
  const base = makePgRunner(pgPool);
  db = {
    ...base,
    pool: pgPool,
    async transaction(fn) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        const tx = makePgRunner(client);
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch {}
        throw err;
      } finally {
        client.release();
      }
    },
    close() {
      return pgPool.end();
    },
  };
} else {
  sqliteRaw = openSqliteFile(DB_PATH);
  sqliteRaw.pragma('journal_mode = WAL');
  sqliteRaw.pragma('foreign_keys = ON');
  const sqliteApi = {
    isPostgres: false,
    raw: sqliteRaw,
    async exec(sql) { return sqliteRaw.exec(sql); },
    async get(sql, ...params) { return sqliteRaw.prepare(sql).get(...params); },
    async all(sql, ...params) { return sqliteRaw.prepare(sql).all(...params); },
    async run(sql, ...params) { return sqliteRaw.prepare(sql).run(...params); },
  };
  db = {
    ...sqliteApi,
    async transaction(fn) {
      sqliteRaw.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(sqliteApi);
        sqliteRaw.exec('COMMIT');
        return result;
      } catch (err) {
        try { sqliteRaw.exec('ROLLBACK'); } catch {}
        throw err;
      }
    },
    close() { return sqliteRaw.close(); },
  };
}

let initPromise = null;
async function runInit() {
  if (db.isPostgres) {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id                SERIAL PRIMARY KEY,
        name              TEXT NOT NULL,
        email             TEXT UNIQUE NOT NULL,
        password          TEXT NOT NULL,
        role              TEXT NOT NULL DEFAULT 'agent',
        sales_cycle_start INTEGER DEFAULT 1,
        created_at        TEXT DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      );

      CREATE TABLE IF NOT EXISTS sales (
        id              SERIAL PRIMARY KEY,
        date            TEXT,
        agent_name      TEXT,
        carrier_name    TEXT,
        email           TEXT,
        lane_details    TEXT,
        amount          DOUBLE PRECISION DEFAULT 0,
        purpose         TEXT,
        lane_start_date TEXT,
        truck           TEXT,
        phone_number    TEXT,
        company_name    TEXT,
        address         TEXT,
        acc_type        TEXT,
        status          TEXT DEFAULT 'Pending',
        closed_by       TEXT,
        notes           TEXT,
        created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at      TEXT DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        updated_at      TEXT DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id         SERIAL PRIMARY KEY,
        user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
        message    TEXT,
        type       TEXT DEFAULT 'info',
        read       INTEGER DEFAULT 0,
        created_at TEXT DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      );

      CREATE TABLE IF NOT EXISTS notes (
        id           SERIAL PRIMARY KEY,
        user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title        TEXT DEFAULT '',
        body         TEXT DEFAULT '',
        content_html TEXT DEFAULT '',
        color        TEXT DEFAULT 'default',
        is_pinned    INTEGER DEFAULT 0,
        is_archived  INTEGER DEFAULT 0,
        is_trashed   INTEGER DEFAULT 0,
        sort_order   INTEGER DEFAULT 0,
        trashed_at   TEXT,
        created_at   TEXT DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        updated_at   TEXT DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      );

      CREATE INDEX IF NOT EXISTS idx_notes_user_collection ON notes(user_id, is_trashed, is_archived);
      CREATE INDEX IF NOT EXISTS idx_notes_user_sort       ON notes(user_id, is_pinned, sort_order);
      CREATE INDEX IF NOT EXISTS idx_sales_agent_date      ON sales(agent_name, date);
    `);
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS sales_cycle_start INTEGER DEFAULT 1');
    await db.exec("ALTER TABLE notes ADD COLUMN IF NOT EXISTS content_html TEXT DEFAULT ''");
  } else {
    sqliteRaw.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        email      TEXT UNIQUE NOT NULL,
        password   TEXT NOT NULL,
        role       TEXT NOT NULL DEFAULT 'agent',
        sales_cycle_start INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS sales (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        date            TEXT,
        agent_name      TEXT,
        carrier_name    TEXT,
        email           TEXT,
        lane_details    TEXT,
        amount          REAL DEFAULT 0,
        purpose         TEXT,
        lane_start_date TEXT,
        truck           TEXT,
        phone_number    TEXT,
        company_name    TEXT,
        address         TEXT,
        acc_type        TEXT,
        status          TEXT DEFAULT 'Pending',
        closed_by       TEXT,
        notes           TEXT,
        created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at      TEXT DEFAULT (datetime('now')),
        updated_at      TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS notifications (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
        message    TEXT,
        type       TEXT DEFAULT 'info',
        read       INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS notes (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title        TEXT DEFAULT '',
        body         TEXT DEFAULT '',
        color        TEXT DEFAULT 'default',
        is_pinned    INTEGER DEFAULT 0,
        is_archived  INTEGER DEFAULT 0,
        is_trashed   INTEGER DEFAULT 0,
        sort_order   INTEGER DEFAULT 0,
        trashed_at   TEXT,
        created_at   TEXT DEFAULT (datetime('now')),
        updated_at   TEXT DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_notes_user_collection ON notes(user_id, is_trashed, is_archived);
      CREATE INDEX IF NOT EXISTS idx_notes_user_sort       ON notes(user_id, is_pinned, sort_order);
    `);
    const userColumns = sqliteRaw.prepare('PRAGMA table_info(users)').all();
    const hasSalesCycle = userColumns.some(col => col.name === 'sales_cycle_start');
    const hasOldBilling = userColumns.some(col => col.name === 'billing_cycle_start');
    if (!hasSalesCycle && !hasOldBilling) {
      sqliteRaw.exec('ALTER TABLE users ADD COLUMN sales_cycle_start INTEGER DEFAULT 1');
    } else if (!hasSalesCycle && hasOldBilling) {
      sqliteRaw.exec('ALTER TABLE users ADD COLUMN sales_cycle_start INTEGER DEFAULT 1');
      sqliteRaw.prepare('UPDATE users SET sales_cycle_start = billing_cycle_start').run();
    }
    const noteColumns = sqliteRaw.prepare('PRAGMA table_info(notes)').all();
    if (!noteColumns.some(col => col.name === 'content_html')) {
      sqliteRaw.exec("ALTER TABLE notes ADD COLUMN content_html TEXT DEFAULT ''");
    }
  }

  const existing = await db.get('SELECT id FROM users WHERE role = ? LIMIT 1', 'admin');
  if (!existing) {
    const hash = bcrypt.hashSync('admin123', 10);
    await db.run(
      "INSERT INTO users (name, email, password, role, sales_cycle_start) VALUES ('Admin', 'admin@duoenterprizes.com', ?, 'admin', 1)",
      hash
    );
    console.log('Default admin created: admin@duoenterprizes.com / admin123');
  }
}

db.init = function init() {
  if (!initPromise) {
    initPromise = runInit().catch(err => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
};

function getSalesPeriod(cycleStartDay, referenceDate) {
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  const day = ref.getDate();
  const month = ref.getMonth();
  const year = ref.getFullYear();
  let periodStart, periodEnd;
  const isCurrentCycleActive = day >= cycleStartDay;
  if (day >= cycleStartDay) {
    periodStart = new Date(year, month, cycleStartDay);
    periodEnd = new Date(year, month + 1, cycleStartDay - 1);
  } else {
    periodStart = new Date(year, month - 1, cycleStartDay);
    periodEnd = new Date(year, month, cycleStartDay - 1);
  }
  const fmt = d => d.toISOString().split('T')[0];
  return { periodStart: fmt(periodStart), periodEnd: fmt(periodEnd), isCurrentCycleActive };
}

const CURSOR_DAY = 8;

function getDisplayPeriod(cycleStartDay, referenceDate) {
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  const day = ref.getDate();
  const month = ref.getMonth();
  const year = ref.getFullYear();
  const fmt = d => d.toISOString().split('T')[0];
  if (day >= CURSOR_DAY) {
    const periodStart = new Date(year, month, cycleStartDay);
    const today = new Date(year, month, day);
    let fps, fpe;
    if (cycleStartDay === 1) {
      fps = new Date(year, month, 1);
      fpe = new Date(year, month + 1, 0);
    } else {
      fps = new Date(year, month, cycleStartDay);
      fpe = new Date(year, month + 1, cycleStartDay - 1);
    }
    return {
      periodStart: fmt(periodStart),
      periodEnd: fmt(today),
      isCurrentCycleActive: true,
      cycleLabel: 'Current Cycle (in progress)',
      fullPeriodStart: fmt(fps),
      fullPeriodEnd: fmt(fpe),
    };
  }
  if (day >= cycleStartDay) {
    if (cycleStartDay === 1) {
      return {
        periodStart: fmt(new Date(year, month - 1, 1)),
        periodEnd: fmt(new Date(year, month, 0)),
        isCurrentCycleActive: false,
        cycleLabel: 'Previous Cycle (completed)',
        fullPeriodStart: fmt(new Date(year, month - 1, 1)),
        fullPeriodEnd: fmt(new Date(year, month, 0)),
      };
    }
    return {
      periodStart: fmt(new Date(year, month - 1, cycleStartDay)),
      periodEnd: fmt(new Date(year, month, cycleStartDay - 1)),
      isCurrentCycleActive: false,
      cycleLabel: 'Previous Cycle (completed)',
      fullPeriodStart: fmt(new Date(year, month - 1, cycleStartDay)),
      fullPeriodEnd: fmt(new Date(year, month, cycleStartDay - 1)),
    };
  }
  return {
    periodStart: fmt(new Date(year, month - 1, cycleStartDay)),
    periodEnd: fmt(new Date(year, month, day)),
    isCurrentCycleActive: false,
    cycleLabel: 'Previous Cycle (in progress)',
    fullPeriodStart: fmt(new Date(year, month - 1, cycleStartDay)),
    fullPeriodEnd: fmt(new Date(year, month, cycleStartDay - 1)),
  };
}

async function getAgentSalesCycles() {
  return db.all("SELECT name, sales_cycle_start FROM users WHERE role = 'agent'");
}

module.exports = { db, getSalesPeriod, getDisplayPeriod, getAgentSalesCycles, openSqliteFile };
