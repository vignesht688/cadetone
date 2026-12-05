/**
 * Database connector supporting:
 * - DB_MODE=local (default): SQLite via node:sqlite (for localhost development & unit tests)
 * - DB_MODE=supabase: PostgreSQL via pg Pool (for Netlify + Supabase cloud deployment)
 */

const fs = require("node:fs");
const path = require("node:path");
const { wrapSqlite, wrapPostgresPool } = require("./dbClient");

const DEFAULT_DB_PATH = path.resolve(__dirname, "..", "data", "cadetone.db");
const LOCAL_SCHEMA_PATH = path.resolve(__dirname, "..", "..", "database", "local-schema.sql");
const SUPABASE_CA_PATH = path.resolve(__dirname, "supabase-prod-ca-2021.crt");

function getPostgresSslConfig() {
  const caFromEnv = process.env.SUPABASE_CA_CERT;
  if (caFromEnv && caFromEnv.trim()) {
    return { rejectUnauthorized: true, ca: caFromEnv.replace(/\\n/g, "\n") };
  }
  if (fs.existsSync(SUPABASE_CA_PATH)) {
    return { rejectUnauthorized: true, ca: fs.readFileSync(SUPABASE_CA_PATH, "utf8") };
  }
  return { rejectUnauthorized: true };
}

function resolveDbPath(inputPath) {
  const raw = inputPath || process.env.LOCAL_DB_PATH || DEFAULT_DB_PATH;
  if (raw === ":memory:") return raw;
  return path.isAbsolute(raw) ? raw : path.resolve(__dirname, "..", raw);
}

/**
 * Creates a raw node:sqlite DatabaseSync connection (kept for tests & local mode).
 * @param {string} [dbPath]
 */
function createRawSqliteDatabase(dbPath) {
  const { DatabaseSync } = require("node:sqlite");
  const resolvedPath = resolveDbPath(dbPath);
  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const rawDb = new DatabaseSync(resolvedPath);
  rawDb.exec("PRAGMA foreign_keys = ON;");
  if (resolvedPath !== ":memory:") {
    rawDb.exec("PRAGMA journal_mode = WAL;");
  }

  const schemaSql = fs.readFileSync(LOCAL_SCHEMA_PATH, "utf8");
  rawDb.exec(schemaSql);

  const profileCols = rawDb.prepare("PRAGMA table_info(profiles)").all();
  if (!profileCols.some((c) => c.name === "avatar_emoji")) {
    rawDb.exec("ALTER TABLE profiles ADD COLUMN avatar_emoji TEXT NOT NULL DEFAULT '🎖️';");
  }
  if (!profileCols.some((c) => c.name === "token_version")) {
    rawDb.exec("ALTER TABLE profiles ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;");
  }
  rawDb.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_session_cadet_action ON attendance_logs(session_id, cadet_id, action) WHERE action IN ('sign_in', 'sign_out');"
  );

  return rawDb;
}

/**
 * Creates an initialized async dbClient (SQLite by default, or `:memory:` for tests).
 * @param {string} [dbPath]
 */
function createDatabase(dbPath) {
  return wrapSqlite(createRawSqliteDatabase(dbPath));
}

let sharedDb = null;

function normalizePostgresConnectionString(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    // pg >= 8.13 treats sslmode=require as verify-full, which rejects Supabase pooler certs
    // unless sslmode is omitted when passing explicit ssl: { rejectUnauthorized: false }.
    parsed.searchParams.delete("sslmode");
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Returns the singleton database client based on DB_MODE ("local" or "supabase").
 */
function getDb() {
  if (sharedDb) return sharedDb;

  const mode = (process.env.DB_MODE || "local").toLowerCase();
  if (mode === "supabase") {
    const rawConnectionString =
      process.env.SUPABASE_DB_URL ||
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      "";
    if (!rawConnectionString) {
      throw new Error(
        "SUPABASE_DB_URL (or DATABASE_URL / POSTGRES_URL) must be set when DB_MODE=supabase."
      );
    }
    const { Pool } = require("pg");
    const pool = new Pool({
      connectionString: normalizePostgresConnectionString(rawConnectionString),
      ssl: getPostgresSslConfig(),
      max: 5,
      idleTimeoutMillis: 25000,
    });
    sharedDb = wrapPostgresPool(pool);
    return sharedDb;
  }

  sharedDb = createDatabase();
  return sharedDb;
}

module.exports = {
  createDatabase,
  createRawSqliteDatabase,
  getDb,
  DEFAULT_DB_PATH,
  LOCAL_SCHEMA_PATH,
};
