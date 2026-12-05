/**
 * Protected Document Storage Manager.
 * - DB_MODE=local: stores files in backend/storage/ with path-traversal guards.
 * - DB_MODE=supabase: stores files in Supabase private bucket 'ncc-documents'.
 */

const fs = require("node:fs");
const path = require("node:path");

const STORAGE_ROOT = path.resolve(__dirname, "..", "storage");
const ALLOWED_BUCKETS = new Set(["od-documents", "attendance-reports"]);
const SUPABASE_BUCKET = "ncc-documents";

let cachedSupabase = null;
function getSupabaseStorageClient() {
  if (cachedSupabase) return cachedSupabase;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for Supabase storage."
    );
  }
  const { createClient } = require("@supabase/supabase-js");
  cachedSupabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedSupabase;
}

function isSupabaseStorageMode() {
  return (process.env.DB_MODE || "local").toLowerCase() === "supabase";
}

function ensureStorageDirs(rootDir = STORAGE_ROOT) {
  if (isSupabaseStorageMode()) return;
  for (const bucket of ALLOWED_BUCKETS) {
    fs.mkdirSync(path.join(rootDir, bucket), { recursive: true });
  }
}

function resolveSafeStoragePath(bucket, filename, rootDir = STORAGE_ROOT) {
  if (!ALLOWED_BUCKETS.has(bucket)) {
    throw new Error(`Invalid storage bucket: ${bucket}`);
  }
  if (!filename || typeof filename !== "string") {
    throw new Error("Filename is required");
  }
  const baseName = path.basename(filename);
  if (baseName !== filename || filename.includes("..")) {
    throw new Error("Unsafe storage filename");
  }
  const bucketDir = path.resolve(rootDir, bucket);
  const fullPath = path.resolve(bucketDir, baseName);
  if (!fullPath.startsWith(bucketDir + path.sep)) {
    throw new Error("Path traversal detected");
  }
  return fullPath;
}

/**
 * Saves a document buffer and returns its relative storage key ("bucket/filename").
 */
async function saveDocument(bucket, filename, content, rootDir = STORAGE_ROOT) {
  if (!ALLOWED_BUCKETS.has(bucket)) {
    throw new Error(`Invalid storage bucket: ${bucket}`);
  }
  const baseName = path.basename(filename || "");
  if (!baseName || baseName !== filename || filename.includes("..")) {
    throw new Error("Unsafe storage filename");
  }
  if (!baseName.endsWith(".pdf") && !baseName.endsWith(".docx") && !baseName.endsWith(".txt")) {
    throw new Error("Unsupported document extension");
  }
  const key = `${bucket}/${baseName}`;

  if (isSupabaseStorageMode() && !rootDirOverrideUsed(rootDir)) {
    const supabase = getSupabaseStorageClient();
    const contentType = baseName.endsWith(".pdf")
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const { error } = await supabase.storage.from(SUPABASE_BUCKET).upload(key, content, {
      contentType,
      upsert: true,
    });
    if (error) {
      throw new Error(`Supabase storage upload failed: ${error.message}`);
    }
    return key;
  }

  ensureStorageDirs(rootDir);
  const fullPath = resolveSafeStoragePath(bucket, filename, rootDir);
  fs.writeFileSync(fullPath, content);
  return key;
}

function rootDirOverrideUsed(rootDir) {
  return path.resolve(rootDir) !== STORAGE_ROOT;
}

/**
 * Reads a stored document if caller role is authorized (admin or super_admin).
 * @returns {Promise<Buffer>}
 */
async function readDocumentAuthorized(storageKey, callerRole, rootDir = STORAGE_ROOT) {
  if (callerRole !== "admin" && callerRole !== "super_admin") {
    const err = new Error(
      "Forbidden: only admin or super_admin can access generated documents."
    );
    err.statusCode = 403;
    throw err;
  }
  const parts = String(storageKey || "").split("/");
  if (parts.length !== 2) {
    throw new Error("Invalid storage key format");
  }

  if (isSupabaseStorageMode() && !rootDirOverrideUsed(rootDir)) {
    const supabase = getSupabaseStorageClient();
    const { data, error } = await supabase.storage
      .from(SUPABASE_BUCKET)
      .download(storageKey);
    if (error || !data) {
      throw new Error(`Document download failed: ${error?.message || "Not found"}`);
    }
    const arrBuf = await data.arrayBuffer();
    return Buffer.from(arrBuf);
  }

  const fullPath = resolveSafeStoragePath(parts[0], parts[1], rootDir);
  return fs.readFileSync(fullPath);
}

module.exports = {
  STORAGE_ROOT,
  ALLOWED_BUCKETS,
  ensureStorageDirs,
  resolveSafeStoragePath,
  saveDocument,
  readDocumentAuthorized,
};
