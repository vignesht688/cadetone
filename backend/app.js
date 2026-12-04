/**
 * Express Application Factory
 * Accepts a database instance so server.js and tests can share identical routing.
 */

const path = require("node:path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

const { createAuthRouter } = require("./routes/authRoutes");
const { createCadetRouter } = require("./routes/cadetRoutes");
const { createFaceRouter } = require("./routes/faceRoutes");
const { createAdminRouter } = require("./routes/adminRoutes");
const { createSuperAdminRouter } = require("./routes/superAdminRoutes");

function createApp(db, options = {}) {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false, // Allow Bootstrap CDN in localhost frontend during dev
    })
  );

  const allowedOrigin = process.env.FRONTEND_ORIGIN || true;
  app.use(
    cors({
      origin: allowedOrigin,
      credentials: true,
    })
  );

  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "ncc-od-backend",
      mode: process.env.DB_MODE || "local",
    });
  });

  app.use("/api/auth", createAuthRouter(db, options));
  app.use("/api/cadets", createCadetRouter(db));
  app.use("/api/face", createFaceRouter(db, options));
  app.use("/api/admin", createAdminRouter(db, options));
  app.use("/api/super-admin", createSuperAdminRouter(db));

  // Serve local face-api and bootstrap assets offline/on localhost
  const faceApiDir = path.dirname(require.resolve("@vladmandic/face-api/package.json"));
  app.use("/vendor/face-api", express.static(faceApiDir));
  const bootstrapDistDir = path.join(path.dirname(require.resolve("bootstrap/package.json")), "dist");
  app.use("/vendor/bootstrap", express.static(bootstrapDistDir));

  // Serve frontend statically on localhost for convenient single-origin local testing
  const frontendDir = path.resolve(__dirname, "..", "frontend");
  app.use(express.static(frontendDir));

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found" });
  });

  return app;
}

module.exports = { createApp };
