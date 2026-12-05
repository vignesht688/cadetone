/**
 * Security utilities for password hashing, verification tokens, and local JWTs.
 * Uses Node.js built-in crypto (scrypt + timingSafeEqual + HMAC-SHA256).
 */

const crypto = require("node:crypto");

const SCRYPT_KEYLEN = 64;

/**
 * Hashes a plain-text password using a random 16-byte salt and scrypt.
 * @param {string} password
 * @returns {string} Format: "scrypt:<saltHex>:<hashHex>"
 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

/**
 * Verifies a plain-text password against a stored scrypt hash.
 * @param {string} password
 * @param {string} storedHash
 * @returns {boolean}
 */
function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== "string") return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

/**
 * Generates a random URL-safe verification token and its SHA-256 hash.
 * @returns {{ rawToken: string, tokenHash: string }}
 */
function createVerificationToken() {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

/**
 * Hashes a verification token with SHA-256 for safe database storage.
 * @param {string} rawToken
 * @returns {string}
 */
function hashToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken)).digest("hex");
}

function isProductionEnv() {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}

function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || "").trim();
  const isWeak =
    !secret ||
    secret.length < 32 ||
    secret.startsWith("change-this") ||
    secret === "local-dev-only-secret-change-me";
  if (isProductionEnv() && isWeak) {
    throw new Error("A strong JWT_SECRET (at least 32 characters) must be configured in production.");
  }
  return secret || "local-dev-only-secret-change-me";
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(b64, "base64").toString("utf8");
}

/**
 * Signs an HS256 JWT token for localhost authentication.
 * @param {Record<string, unknown>} payload
 * @param {number} [expiresInSeconds=28800] Default 8 hours
 * @returns {string}
 */
function signAuthToken(payload, expiresInSeconds = 8 * 60 * 60) {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { ...payload, iat: now, exp: now + expiresInSeconds };
  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(fullPayload)
  )}`;
  const sig = crypto
    .createHmac("sha256", getJwtSecret())
    .update(signingInput)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${signingInput}.${sig}`;
}

/**
 * Verifies an HS256 JWT token and returns its decoded payload or null.
 * @param {string} token
 * @returns {Record<string, unknown>|null}
 */
function verifyAuthToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64));
    if (!header || header.alg !== "HS256" || (header.typ && header.typ !== "JWT")) {
      return null;
    }
  } catch {
    return null;
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac("sha256", getJwtSecret())
    .update(signingInput)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  const actualBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    const now = Math.floor(Date.now() / 1000);
    if (
      !payload ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.exp !== "number" ||
      payload.exp <= now
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  createVerificationToken,
  hashToken,
  signAuthToken,
  verifyAuthToken,
  getJwtSecret,
};
