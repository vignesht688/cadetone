/**
 * Localhost SQLite database connector (node:sqlite) mirroring Supabase schema.
 * Allows full local development & testing before switching DB_MODE to supabase.
 */

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_DB_PATH = path.resolve(__dirname, "..", "data", "cadetone.db");
const LOCAL_SCHEMA_PATH = path.resolve(__dirname, "..", "..", "database", "local-schema.sql");

function resolveDbPath(inputPath) {
  const raw = inputPath || process.env.LOCAL_DB_PATH || DEFAULT_DB_PATH;
  if (raw === ":memory:") return raw;
  return path.isAbsolute(raw) ? raw : path.resolve(__dirname, "..", raw);
}

/**
 * Opens a SQLite database connection, enables foreign keys, and applies schema.
 * @param {string} [dbPath] Optional file path or ":memory:".
 * @returns {DatabaseSync} Initialized SQLite database instance.
 */
function createDatabase(dbPath) {
  const resolvedPath = resolveDbPath(dbPath);
  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec("PRAGMA foreign_keys = ON;");
  if (resolvedPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }

  const schemaSql = fs.readFileSync(LOCAL_SCHEMA_PATH, "utf8");
  db.exec(schemaSql);

  // Additive column migrations for existing local databases
  const profileCols = db.prepare("PRAGMA table_info(profiles)").all();
  if (!profileCols.some((c) => c.name === "avatar_emoji")) {
    db.exec("ALTER TABLE profiles ADD COLUMN avatar_emoji TEXT NOT NULL DEFAULT '🎖️';");
  }

  return db;
}

let sharedDb = null;

/**
 * Returns the singleton database instance for the backend server.
 * @returns {DatabaseSync}
 */
function getDb() {
  if (!sharedDb) {
    sharedDb = createDatabase();
  }
  return sharedDb;
}

module.exports = {
  createDatabase,
  getDb,
  DEFAULT_DB_PATH,
  LOCAL_SCHEMA_PATH,
};
