/**
 * Express Application Factory
 * Accepts a database instance so server.js and tests can share identical routing.
 */

const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const { createAuthRouter } = require("./routes/authRoutes");
const { createCadetRouter } = require("./routes/cadetRoutes");
const { createFaceRouter } = require("./routes/faceRoutes");
const { createAdminRouter } = require("./routes/adminRoutes");
const { createSuperAdminRouter } = require("./routes/superAdminRoutes");

function parseAllowedOrigins() {
  const raw = process.env.FRONTEND_ORIGIN;
  const list = raw
    ? raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  if (list.length > 0) {
    return (origin, callback) => {
      if (!origin || list.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    };
  }

  const isProd = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
  if (isProd) {
    const vercelOrigins = new Set(
      [
        process.env.VERCEL_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL,
        process.env.VERCEL_BRANCH_URL,
      ]
        .filter(Boolean)
        .map((host) => (host.startsWith("http") ? host : `https://${host}`))
    );
    return (origin, callback) => {
      if (!origin || vercelOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    };
  }

  return (origin, callback) => {
    if (
      !origin ||
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    ) {
      return callback(null, true);
    }
    return callback(new Error("Not allowed by CORS"));
  };
}

function createApp(db, options = {}) {
  const app = express();
  app.set("trust proxy", 1);

  app.use(
    helmet({
      frameguard: { action: "deny" },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
          fontSrc: ["'self'", "https://cdnjs.cloudflare.com", "data:"],
          imgSrc: ["'self'", "data:", "blob:"],
          connectSrc: ["'self'", "http://localhost:5000", "http://127.0.0.1:5000"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
    })
  );

  app.use(
    cors({
      origin: parseAllowedOrigins(),
      credentials: true,
    })
  );

  app.use(express.json({ limit: "2mb" }));

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options.apiRateLimitMax || 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many API requests. Please try again later." },
  });
  app.use("/api", apiLimiter, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    return next();
  });

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "ncc-od-backend",
      mode: process.env.DB_MODE || "local",
    });
  });
  app.get("/api/health", (_req, res) => {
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

  // Serve local face-api, bootstrap, and frontend assets when running locally
  try {
    const faceApiDir = path.dirname(require.resolve("@vladmandic/face-api/package.json"));
    app.use("/vendor/face-api", express.static(faceApiDir));
  } catch {
    // Omitted in serverless API-only builds
  }
  try {
    const bootstrapDistDir = path.join(path.dirname(require.resolve("bootstrap/package.json")), "dist");
    app.use("/vendor/bootstrap", express.static(bootstrapDistDir));
  } catch {
    // Omitted in serverless API-only builds
  }

  const frontendDir = path.resolve(__dirname, "..", "frontend");
  if (fs.existsSync(frontendDir)) {
    app.use(express.static(frontendDir));
  }

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found" });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err && err.message === "Not allowed by CORS") {
      return res.status(403).json({ error: "Origin not allowed by CORS" });
    }
    console.error("Unhandled Express error:", err);
    return res.status(err?.statusCode || 500).json({
      error: "Internal server error",
    });
  });

  return app;
}

module.exports = { createApp };
