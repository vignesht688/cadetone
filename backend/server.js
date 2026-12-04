/**
 * NCC OD Form Generator - Backend Entry Point
 */

const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });

const { getDb } = require("./config/db");
const { ensureStorageDirs } = require("./config/storage");
const { createApp } = require("./app");

const PORT = Number(process.env.PORT) || 5000;

function startServer() {
  ensureStorageDirs();
  const db = getDb();
  const app = createApp(db);

  return app.listen(PORT, () => {
    console.log(`NCC OD Backend running at http://localhost:${PORT} (mode: ${process.env.DB_MODE || "local"})`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
