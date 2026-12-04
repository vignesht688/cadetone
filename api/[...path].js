/**
 * Vercel Serverless Function catch-all entrypoint for the CadetOne Express API.
 * Handles all `/api/*` routes (and `/health` via vercel.json rewrite).
 */

const { getDb } = require("../backend/config/db");
const { createApp } = require("../backend/app");

let cachedApp = null;

function getApp() {
  if (cachedApp) return cachedApp;

  if (!process.env.DB_MODE && (process.env.SUPABASE_DB_URL || process.env.DATABASE_URL)) {
    process.env.DB_MODE = "supabase";
  }

  if (
    process.env.VERCEL &&
    (process.env.DB_MODE || "local").toLowerCase() !== "supabase"
  ) {
    throw new Error(
      "Cloud database not configured: set DB_MODE=supabase and SUPABASE_DB_URL in Vercel Environment Variables."
    );
  }

  const db = getDb();
  cachedApp = createApp(db);
  return cachedApp;
}

module.exports = (req, res) => {
  const app = getApp();
  return app(req, res);
};
