/**
 * Vercel Serverless Function entrypoint for the CadetOne Express API.
 * Handles `/health` and all `/api/*` routes via vercel.json rewrites.
 */

const { getDb } = require("../backend/config/db");
const { createApp } = require("../backend/app");

let cachedApp = null;

function getApp() {
  if (cachedApp) return cachedApp;

  if (
    !process.env.DB_MODE &&
    (process.env.SUPABASE_DB_URL ||
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL)
  ) {
    process.env.DB_MODE = "supabase";
  }

  if (
    process.env.VERCEL &&
    (process.env.DB_MODE || "local").toLowerCase() !== "supabase"
  ) {
    throw new Error(
      "Cloud database not configured: set DB_MODE=supabase and SUPABASE_DB_URL (or POSTGRES_URL) in Vercel Environment Variables."
    );
  }

  const db = getDb();
  cachedApp = createApp(db);
  return cachedApp;
}

module.exports = (req, res) => {
  const parsed = new URL(req.url || "/", "http://localhost");
  const rewrittenPath = parsed.searchParams.get("__path");
  if (rewrittenPath !== null) {
    parsed.searchParams.delete("__path");
    const qs = parsed.searchParams.toString();
    const normalizedPath = rewrittenPath.replace(/^\/+/, "");
    const targetPath = normalizedPath === "health" ? "/health" : `/api/${normalizedPath}`;
    req.url = qs ? `${targetPath}?${qs}` : targetPath;
  }

  const app = getApp();
  return app(req, res);
};
