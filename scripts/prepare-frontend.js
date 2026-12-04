/**
 * Prepares the static frontend for Vercel deployment:
 * 1. Copies Bootstrap and @vladmandic/face-api dist + models into frontend/vendor/.
 * 2. If CADETONE_API_URL (or API_BASE_URL) is provided at build time, writes
 *    frontend/js/config.js pointing production traffic to the Netlify API.
 */

const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const vendorDir = path.join(frontendDir, "vendor");
const backendNodeModules = path.join(rootDir, "backend", "node_modules");

function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required source directory: ${src}`);
  }
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
}

copyDirSync(
  path.join(backendNodeModules, "bootstrap", "dist"),
  path.join(vendorDir, "bootstrap")
);
copyDirSync(
  path.join(backendNodeModules, "@vladmandic", "face-api", "dist"),
  path.join(vendorDir, "face-api", "dist")
);
copyDirSync(
  path.join(backendNodeModules, "@vladmandic", "face-api", "model"),
  path.join(vendorDir, "face-api", "model")
);

const rawApiUrl = (
  process.env.CADETONE_API_URL ||
  process.env.NETLIFY_API_URL ||
  process.env.API_BASE_URL ||
  ""
).trim();

if (rawApiUrl) {
  const normalized = rawApiUrl.replace(/\/+$/, "");
  const apiBase = normalized.endsWith("/api") ? normalized : `${normalized}/api`;
  const configBody = `// Generated at build time (never store secrets here)
window.APP_CONFIG = {
  API_BASE_URL:
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? (window.location.port === "5000" ? \`\${window.location.origin}/api\` : "http://localhost:5000/api")
      : ${JSON.stringify(apiBase)},
};
`;
  fs.writeFileSync(path.join(frontendDir, "js", "config.js"), configBody, "utf8");
  console.log(`Configured production API_BASE_URL -> ${apiBase}`);
} else {
  console.log("Prepared frontend/vendor assets (no CADETONE_API_URL override provided).");
}
