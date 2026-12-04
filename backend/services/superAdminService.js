/**
 * Secure Super Admin Provisioning Service (Phase 6).
 * Only runs from controlled server-side CLI/setup, never exposed as a public HTTP route.
 */

const crypto = require("node:crypto");
const { hashPassword } = require("../utils/security");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Provisions the initial Super Admin account in the database.
 * Fails if any Super Admin already exists or if the email is already registered.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {{ email: string, password: string }} input
 */
function provisionSuperAdmin(db, input) {
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input?.password === "string" ? input.password : "";

  if (!EMAIL_RE.test(email)) {
    throw new Error("A valid Super Admin email is required.");
  }
  if (password.length < 10) {
    throw new Error("Super Admin password must be at least 10 characters.");
  }

  const existingSuper = db
    .prepare("SELECT id, email FROM profiles WHERE role = 'super_admin' LIMIT 1")
    .get();
  if (existingSuper) {
    throw new Error("A Super Admin already exists; duplicate provisioning is blocked.");
  }

  const existingEmail = db
    .prepare("SELECT id FROM profiles WHERE lower(email) = ? LIMIT 1")
    .get(email);
  if (existingEmail) {
    throw new Error("Email already exists in profiles; cannot escalate an existing account.");
  }

  const profileId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const passwordHash = hashPassword(password);

  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO profiles (
        id, email, password_hash, role, account_status, email_verified
      ) VALUES (?, ?, ?, 'super_admin', 'active', 1)`
    ).run(profileId, email, passwordHash);

    db.prepare(
      `INSERT INTO admin_activity_logs (
        id, actor_id, action, target_table, target_id, reason, details
      ) VALUES (?, ?, 'provision_super_admin', 'profiles', ?, 'Initial secure Super Admin setup', ?)`
    ).run(auditId, profileId, profileId, JSON.stringify({ email }));

    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  }

  return { id: profileId, email, role: "super_admin", account_status: "active" };
}

module.exports = { provisionSuperAdmin };
