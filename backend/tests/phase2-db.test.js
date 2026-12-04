const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createDatabase } = require("../config/db");
const {
  saveDocument,
  readDocumentAuthorized,
  resolveSafeStoragePath,
} = require("../config/storage");

const uuid = () => crypto.randomUUID();

test("Phase 2: creates all 9 blueprint tables in local SQLite", () => {
  const db = createDatabase(":memory:");
  const rows = db.raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();
  const tableNames = rows.map((r) => r.name);

  const expected = [
    "admin_activity_logs",
    "attendance_logs",
    "attendance_reports",
    "attendance_sessions",
    "cadets",
    "events",
    "face_data",
    "od_documents",
    "profiles",
  ];
  for (const name of expected) {
    assert.ok(tableNames.includes(name), `Missing table: ${name}`);
  }
  db.close();
});

test("Phase 2: enforces unique email, unique register_number, and role constraints", () => {
  const db = createDatabase(":memory:");
  const p1 = uuid();
  const p2 = uuid();

  db.raw.prepare("INSERT INTO profiles (id, email, role) VALUES (?, ?, ?)").run(
    p1,
    "cadet1@srcas.ac.in",
    "cadet"
  );

  // Duplicate email rejected
  assert.throws(() => {
    db.raw.prepare("INSERT INTO profiles (id, email, role) VALUES (?, ?, ?)").run(
      p2,
      "cadet1@srcas.ac.in",
      "cadet"
    );
  });

  // Invalid role rejected
  assert.throws(() => {
    db.raw.prepare("INSERT INTO profiles (id, email, role) VALUES (?, ?, ?)").run(
      p2,
      "cadet2@srcas.ac.in",
      "root"
    );
  });

  db.raw.prepare("INSERT INTO profiles (id, email, role) VALUES (?, ?, ?)").run(
    p2,
    "cadet2@srcas.ac.in",
    "cadet"
  );

  db.raw.prepare(
    "INSERT INTO cadets (id, profile_id, full_name, register_number, department, shift, year) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(uuid(), p1, "Test Cadet 1", "24NCC001", "BCA", "I", "II");

  // Duplicate register_number rejected
  assert.throws(() => {
    db.raw.prepare(
      "INSERT INTO cadets (id, profile_id, full_name, register_number, department, shift, year) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(uuid(), p2, "Test Cadet 2", "24NCC001", "BCA", "I", "II");
  });

  db.close();
});

test("Phase 2: enforces informed consent on face_data and append-only immutability on logs", () => {
  const db = createDatabase(":memory:");
  const adminProfileId = uuid();
  const cadetProfileId = uuid();
  const cadetId = uuid();
  const eventId = uuid();
  const sessionId = uuid();
  const logId = uuid();
  const auditId = uuid();

  db.raw.prepare("INSERT INTO profiles (id, email, role, account_status) VALUES (?, ?, ?, ?)").run(
    adminProfileId,
    "admin@srcas.ac.in",
    "admin",
    "active"
  );
  db.raw.prepare("INSERT INTO profiles (id, email, role, account_status) VALUES (?, ?, ?, ?)").run(
    cadetProfileId,
    "cadet@srcas.ac.in",
    "cadet",
    "active"
  );
  db.raw.prepare(
    "INSERT INTO cadets (id, profile_id, full_name, register_number, department, shift, year, approval_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(cadetId, cadetProfileId, "Test Cadet", "24NCC002", "BSc CS", "I", "II", "approved");

  // Face data without consent_given = 1 must fail
  assert.throws(() => {
    db.raw.prepare(
      "INSERT INTO face_data (id, cadet_id, embedding_encrypted, model_version, consent_given) VALUES (?, ?, ?, ?, ?)"
    ).run(uuid(), cadetId, "enc-vec", "v1", 0);
  });

  db.raw.prepare(
    "INSERT INTO events (id, event_name, location, start_date, end_date, created_by) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(eventId, "Parade", "College Ground", "2026-12-05", "2026-12-05", adminProfileId);

  db.raw.prepare(
    "INSERT INTO attendance_sessions (id, event_id, session_name, session_date, session_status, created_by) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(sessionId, eventId, "Morning", "2026-12-05", "open", adminProfileId);

  db.raw.prepare(
    "INSERT INTO attendance_logs (id, cadet_id, session_id, action, verification_method, recorded_by) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(logId, cadetId, sessionId, "sign_in", "manual_verification", adminProfileId);

  // Immutable attendance_logs: UPDATE & DELETE must fail
  assert.throws(() => {
    db.raw.prepare("UPDATE attendance_logs SET action = 'sign_out' WHERE id = ?").run(logId);
  });
  assert.throws(() => {
    db.raw.prepare("DELETE FROM attendance_logs WHERE id = ?").run(logId);
  });

  db.raw.prepare(
    "INSERT INTO admin_activity_logs (id, actor_id, action, target_table, target_id) VALUES (?, ?, ?, ?, ?)"
  ).run(auditId, adminProfileId, "approve_cadet", "cadets", cadetId);

  // Immutable admin_activity_logs: UPDATE & DELETE must fail
  assert.throws(() => {
    db.raw.prepare("UPDATE admin_activity_logs SET action = 'tampered' WHERE id = ?").run(auditId);
  });
  assert.throws(() => {
    db.raw.prepare("DELETE FROM admin_activity_logs WHERE id = ?").run(auditId);
  });

  db.close();
});

test("Phase 2: local storage enforces role authorization and blocks path traversal", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cadetone-storage-"));
  try {
    const key = await saveDocument("od-documents", "sample-od.txt", "OD CONTENT", tmpRoot);
    assert.equal(key, "od-documents/sample-od.txt");

    // Cadet cannot read stored documents
    await assert.rejects(
      () => readDocumentAuthorized(key, "cadet", tmpRoot),
      (err) => err.statusCode === 403
    );

    // Admin can read stored documents
    const content = await readDocumentAuthorized(key, "admin", tmpRoot);
    assert.equal(content.toString("utf8"), "OD CONTENT");

    // Path traversal blocked
    assert.throws(() => resolveSafeStoragePath("od-documents", "../secret.txt", tmpRoot));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 2: Supabase schema.sql defines RLS and storage policies for all tables", () => {
  const schemaPath = path.resolve(__dirname, "..", "..", "database", "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  for (const tbl of [
    "profiles",
    "cadets",
    "face_data",
    "events",
    "attendance_sessions",
    "attendance_logs",
    "od_documents",
    "attendance_reports",
    "admin_activity_logs",
  ]) {
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`, "i"));
  }
  assert.match(sql, /ncc-documents/);
});
