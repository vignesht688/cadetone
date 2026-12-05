/**
 * Biometric Face Embedding Encryption & Verification Service (Phases 4 & 10).
 * - Encrypts embeddings at rest using AES-256-GCM.
 * - Never exposes raw embeddings to client browsers.
 * - Performs server-side similarity matching against approved, active cadets.
 */

const crypto = require("node:crypto");

const EMBEDDING_DIM = 128;
const MODEL_VERSION = "face-api-128d-v1";
const ENROLL_MIN_COSINE = 0.85;
const VERIFY_MAX_DISTANCE = 0.48;

function getEncryptionKey() {
  const isProd = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
  const explicitKey = (process.env.FACE_ENCRYPTION_KEY || "").trim();
  if (isProd) {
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
    if (!Number.isFinite(v)) {
      throw new Error("Embedding contains non-finite values.");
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
  if (!Array.isArray(rawSamples) || rawSamples.length < 3) {
    throw new Error("At least 3 quality face samples are required for enrollment.");
  }
  const normalized = rawSamples.map(normalizeEmbedding);
  const anchor = normalized[0];
  for (let i = 1; i < normalized.length; i++) {
    const sim = cosineSimilarity(anchor, normalized[i]);
    if (sim < ENROLL_MIN_COSINE) {
      throw new Error(
        "Face samples were inconsistent. Keep the same face centered in good lighting and try again."
      );
    }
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
 * Encrypts an embedding vector with AES-256-GCM.
 * @param {number[]} embedding
 * @returns {string} Format: "v1:<ivHex>:<tagHex>:<cipherHex>"
 */
function encryptEmbedding(embedding) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(embedding);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts an AES-256-GCM encrypted embedding vector.
 * @param {string} payload
 * @returns {number[]}
 */
function decryptEmbedding(payload) {
  if (!payload || typeof payload !== "string") {
    throw new Error("Missing encrypted embedding.");
  }
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Unsupported embedding cipher format.");
  }
  const [, ivHex, tagHex, cipherHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, "hex")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(decrypted);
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
  VERIFY_MAX_DISTANCE,
  normalizeEmbedding,
  euclideanDistance,
  cosineSimilarity,
  buildConsistentCentroid,
  encryptEmbedding,
  decryptEmbedding,
  distanceToConfidence,
};
