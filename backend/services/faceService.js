/**
 * Biometric Face Embedding Encryption & Verification Service (Phases 4 & 10).
 * - Encrypts embeddings at rest using AES-256-GCM.
 * - Never exposes raw embeddings to client browsers.
 * - Performs server-side similarity matching against approved, active cadets.
 */

const crypto = require("node:crypto");
const { isProductionEnv, getJwtSecret } = require("../utils/security");

const EMBEDDING_DIM = 128;
const MODEL_VERSION = "face-api-128d-v1";
const ALLOWED_MODEL_VERSIONS = new Set([MODEL_VERSION]);
const ENROLL_MIN_COSINE = 0.85;
const VERIFY_MAX_DISTANCE = 0.48;
const FACE_TICKET_TTL_SECONDS = 5 * 60;

function getEncryptionKey() {
  const explicitKey = (process.env.FACE_ENCRYPTION_KEY || "").trim();
  if (isProductionEnv()) {
    const isWeak =
      !explicitKey ||
      explicitKey.length < 32 ||
      explicitKey.startsWith("change-this") ||
      explicitKey === "local-dev-face-encryption-secret";
    if (isWeak) {
      throw new Error(
        "A strong FACE_ENCRYPTION_KEY (at least 32 characters) must be configured in production."
      );
    }
    return crypto.createHash("sha256").update(explicitKey).digest();
  }
  const secret =
    explicitKey ||
    process.env.JWT_SECRET ||
    "local-dev-face-encryption-secret";
  return crypto.createHash("sha256").update(String(secret)).digest();
}

/**
 * Validates and L2-normalizes a 128-D face embedding vector.
 * @param {unknown} rawVec
 * @returns {number[]}
 */
function normalizeEmbedding(rawVec) {
  if (!Array.isArray(rawVec) || rawVec.length !== EMBEDDING_DIM) {
    throw new Error(`Embedding must be an array of ${EMBEDDING_DIM} numbers.`);
  }
  const vec = rawVec.map((n) => Number(n));
  let sumSq = 0;
  for (const v of vec) {
    if (!Number.isFinite(v) || Math.abs(v) > 10) {
      throw new Error("Embedding contains invalid or out-of-range values.");
    }
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-6) {
    throw new Error("Embedding vector has zero magnitude.");
  }
  return vec.map((v) => v / norm);
}

/**
 * Computes Euclidean distance between two equal-length vectors.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
function euclideanDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Computes cosine similarity between two L2-normalized vectors.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
function cosineSimilarity(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

/**
 * Validates multiple enrollment samples for intra-person consistency and returns
 * the L2-normalized centroid embedding.
 * @param {unknown[]} rawSamples
 * @returns {number[]}
 */
function buildConsistentCentroid(rawSamples) {
  if (!Array.isArray(rawSamples) || rawSamples.length < 3 || rawSamples.length > 10) {
    throw new Error("Between 3 and 10 quality face samples are required for enrollment.");
  }
  const normalized = rawSamples.map(normalizeEmbedding);
  const anchor = normalized[0];
  let maxDist = 0;
  for (let i = 1; i < normalized.length; i++) {
    const sim = cosineSimilarity(anchor, normalized[i]);
    if (sim < ENROLL_MIN_COSINE) {
      throw new Error(
        "Face samples were inconsistent. Keep the same face centered in good lighting and try again."
      );
    }
    const d = euclideanDistance(anchor, normalized[i]);
    if (d > maxDist) maxDist = d;
  }
  if (maxDist < 1e-6) {
    throw new Error(
      "Live face variation is required across samples (identical replayed frames rejected)."
    );
  }

  const centroid = new Array(EMBEDDING_DIM).fill(0);
  for (const vec of normalized) {
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      centroid[i] += vec[i];
    }
  }
  return normalizeEmbedding(centroid);
}

/**
 * Encrypts an embedding vector with AES-256-GCM bound to cadetId via AAD.
 * @param {number[]} embedding
 * @param {string} cadetId
 * @returns {string} Format: "v2:<ivHex>:<tagHex>:<cipherHex>"
 */
function encryptEmbedding(embedding, cadetId) {
  if (!cadetId) {
    throw new Error("cadetId is required for AAD-bound biometric encryption.");
  }
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(String(cadetId), "utf8"));
  const plaintext = JSON.stringify(embedding);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts an AES-256-GCM encrypted embedding vector (v2 with cadetId AAD, or legacy v1).
 * @param {string} payload
 * @param {string} [cadetId]
 * @returns {number[]}
 */
function decryptEmbedding(payload, cadetId) {
  if (!payload || typeof payload !== "string") {
    throw new Error("Missing encrypted embedding.");
  }
  const parts = payload.split(":");
  if (parts.length !== 4 || (parts[0] !== "v2" && parts[0] !== "v1")) {
    throw new Error("Unsupported embedding cipher format.");
  }
  const [version, ivHex, tagHex, cipherHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  if (version === "v2") {
    if (!cadetId) {
      throw new Error("cadetId is required to decrypt v2 biometric template.");
    }
    decipher.setAAD(Buffer.from(String(cadetId), "utf8"));
  }
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, "hex")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(decrypted);
}

function b64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function b64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(b64, "base64").toString("utf8");
}

function signFaceVerificationTicket({ cadetId, sessionId = null, confidence }) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    typ: "FACE_TICKET",
    cadet_id: String(cadetId),
    session_id: sessionId ? String(sessionId) : null,
    confidence: Number(Number(confidence).toFixed(4)),
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + FACE_TICKET_TTL_SECONDS,
  };
  const body = b64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac("sha256", getJwtSecret())
    .update(body)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${body}.${sig}`;
}

function verifyFaceVerificationTicket(ticket, { cadetId, sessionId }) {
  if (!ticket || typeof ticket !== "string") return null;
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto
    .createHmac("sha256", getJwtSecret())
    .update(body)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(b64UrlDecode(body));
    const now = Math.floor(Date.now() / 1000);
    if (
      !payload ||
      payload.typ !== "FACE_TICKET" ||
      typeof payload.exp !== "number" ||
      payload.exp <= now ||
      payload.cadet_id !== String(cadetId)
    ) {
      return null;
    }
    if (payload.session_id && payload.session_id !== String(sessionId)) {
      return null;
    }
    if (
      typeof payload.confidence !== "number" ||
      !Number.isFinite(payload.confidence) ||
      payload.confidence < 0 ||
      payload.confidence > 1
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Converts Euclidean distance (for normalized 128-D face embeddings) into a 0..1 confidence score.
 * @param {number} distance
 * @returns {number}
 */
function distanceToConfidence(distance) {
  const clamped = Math.max(0, Math.min(1, 1 - distance / 0.95));
  return Number(clamped.toFixed(4));
}

module.exports = {
  EMBEDDING_DIM,
  MODEL_VERSION,
  ALLOWED_MODEL_VERSIONS,
  ENROLL_MIN_COSINE,
  VERIFY_MAX_DISTANCE,
  normalizeEmbedding,
  euclideanDistance,
  cosineSimilarity,
  buildConsistentCentroid,
  encryptEmbedding,
  decryptEmbedding,
  distanceToConfidence,
  signFaceVerificationTicket,
  verifyFaceVerificationTicket,
};
