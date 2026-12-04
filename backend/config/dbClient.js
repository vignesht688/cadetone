/**
 * Unified async database client supporting:
 * - dialect = "sqlite" (localhost development via node:sqlite)
 * - dialect = "postgres" (Supabase PostgreSQL via pg Pool for Netlify/cloud)
 */

/**
 * Translates '?' placeholders outside single-quoted string literals to '$1, $2, ...'
 * for PostgreSQL queries.
 * @param {string} sql
 * @returns {string}
 */
function toPostgresParams(sql) {
  let out = "";
  let idx = 0;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += sql[++i];
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (ch === "?" && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Wraps a synchronous node:sqlite DatabaseSync instance in the unified async interface.
 * @param {import("node:sqlite").DatabaseSync} rawDb
 */
function wrapSqlite(rawDb) {
  const client = {
    dialect: "sqlite",
    raw: rawDb,
    b: (flag) => (flag ? 1 : 0),
    isTrue: (val) => val === 1 || val === true,
    nowSql: () => "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",

    async get(sql, ...params) {
      return rawDb.prepare(sql).get(...params);
    },

    async all(sql, ...params) {
      return rawDb.prepare(sql).all(...params);
    },

    async run(sql, ...params) {
      const info = rawDb.prepare(sql).run(...params);
      return { changes: info?.changes || 0 };
    },

    async transaction(fn) {
      rawDb.exec("BEGIN");
      try {
        const result = await fn(client);
        rawDb.exec("COMMIT");
        return result;
      } catch (err) {
        try {
          rawDb.exec("ROLLBACK");
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },

    close() {
      rawDb.close();
    },
  };
  return client;
}

/**
 * Wraps a pg Pool connected to Supabase PostgreSQL in the unified async interface.
 * @param {import("pg").Pool} pool
 */
function wrapPostgresPool(pool) {
  const makeExecutor = (queryable) => ({
    dialect: "postgres",
    pool,
    b: (flag) => Boolean(flag),
    isTrue: (val) => val === true || val === 1,
    nowSql: () => "NOW()",

    async get(sql, ...params) {
      const res = await queryable.query(toPostgresParams(sql), params);
      return res.rows[0];
    },

    async all(sql, ...params) {
      const res = await queryable.query(toPostgresParams(sql), params);
      return res.rows;
    },

    async run(sql, ...params) {
      const res = await queryable.query(toPostgresParams(sql), params);
      return { changes: res.rowCount || 0 };
    },
  });

  const root = makeExecutor(pool);
  root.transaction = async (fn) => {
    const pgClient = await pool.connect();
    try {
      await pgClient.query("BEGIN");
      const tx = makeExecutor(pgClient);
      const result = await fn(tx);
      await pgClient.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await pgClient.query("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      pgClient.release();
    }
  };
  root.close = () => pool.end();
  return root;
}

module.exports = {
  toPostgresParams,
  wrapSqlite,
  wrapPostgresPool,
};
