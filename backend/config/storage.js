/**
 * Local private document storage manager (mirrors Supabase 'ncc-documents' bucket).
 * Only authorized admin/super_admin routes may read or write generated files.
 */

const fs = require("fs");
const path = require("path");

const STORAGE_ROOT = path.resolve(__dirname, "..", "storage");
const ALLOWED_BUCKETS = new Set(["od-documents", "attendance-reports"]);

/**
 * Ensures local storage directories exist.
 * @param {string} [rootDir]
 */
function ensureStorageDirs(rootDir = STORAGE_ROOT) {
  for (const bucket of ALLOWED_BUCKETS) {
    fs.mkdirSync(path.join(rootDir, bucket), { recursive: true });
  }
}

/**
 * Resolves a safe storage path inside an allowed bucket, rejecting path traversal.
 * @param {"od-documents"|"attendance-reports"} bucket
 * @param {string} filename
 * @param {string} [rootDir]
 * @returns {string}
 */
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
 * Saves a buffer to local protected storage and returns its relative storage key.
 * @param {"od-documents"|"attendance-reports"} bucket
 * @param {string} filename
 * @param {Buffer|string} content
 * @param {string} [rootDir]
 * @returns {string} Relative storage path (e.g., "od-documents/file.docx").
 */
function saveDocument(bucket, filename, content, rootDir = STORAGE_ROOT) {
  ensureStorageDirs(rootDir);
  const fullPath = resolveSafeStoragePath(bucket, filename, rootDir);
  fs.writeFileSync(fullPath, content);
  return `${bucket}/${filename}`;
}

/**
 * Reads a stored document if caller role is authorized (admin or super_admin).
 * @param {string} storageKey Relative key ("bucket/filename")
 * @param {string} callerRole Role verified by server middleware
 * @param {string} [rootDir]
 * @returns {Buffer}
 */
function readDocumentAuthorized(storageKey, callerRole, rootDir = STORAGE_ROOT) {
  if (callerRole !== "admin" && callerRole !== "super_admin") {
    const err = new Error("Forbidden: only admin or super_admin can access generated documents.");
    err.statusCode = 403;
    throw err;
  }
  const parts = String(storageKey || "").split("/");
  if (parts.length !== 2) {
    throw new Error("Invalid storage key format");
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
