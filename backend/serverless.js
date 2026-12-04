/**
 * Serverless HTTP handler wrapping the Express API for Netlify Functions.
 */

const serverless = require("serverless-http");
const { getDb } = require("./config/db");
const { createApp } = require("./app");

let cachedHandler = null;

function getHandler() {
  if (cachedHandler) return cachedHandler;

  if (!process.env.DB_MODE && (process.env.SUPABASE_DB_URL || process.env.DATABASE_URL)) {
    process.env.DB_MODE = "supabase";
  }

  const db = getDb();
  const app = createApp(db);

  cachedHandler = serverless(app, {
    basePath: "/.netlify/functions/api",
    binary: [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/octet-stream",
    ],
  });
  return cachedHandler;
}

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  const handler = getHandler();
  return handler(event, context);
};
