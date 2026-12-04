/**
 * Super Admin Controller (Phase 7).
 * Only accessible to role='super_admin'. All mutations record immutable audit logs.
 */

const crypto = require("node:crypto");
const { hashPassword } = require("../utils/security");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function writeAuditLog(db, { actorId, action, targetTable, targetId, reason, details }) {
  db.prepare(
    `INSERT INTO admin_activity_logs (
      id, actor_id, action, target_table, target_id, reason, details
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    actorId,
    action,
    targetTable || null,
    targetId || null,
    reason || null,
    details ? JSON.stringify(details) : null
  );
}

function createSuperAdminController(db) {
  function getOverview(_req, res) {
    const admins = db
      .prepare(
        `SELECT
           SUM(CASE WHEN role = 'admin' AND account_status = 'active' THEN 1 ELSE 0 END) AS active_admins,
           SUM(CASE WHEN role = 'admin' AND account_status <> 'active' THEN 1 ELSE 0 END) AS inactive_admins,
           SUM(CASE WHEN role = 'super_admin' THEN 1 ELSE 0 END) AS super_admins
         FROM profiles`
      )
      .get();

    const cadets = db
      .prepare(
        `SELECT
           COUNT(*) AS total_cadets,
           SUM(CASE WHEN c.approval_status = 'pending' THEN 1 ELSE 0 END) AS pending_cadets,
           SUM(CASE WHEN c.approval_status = 'approved' THEN 1 ELSE 0 END) AS approved_cadets,
           SUM(CASE WHEN c.approval_status = 'rejected' THEN 1 ELSE 0 END) AS rejected_cadets
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         WHERE p.account_status <> 'deactivated'`
      )
      .get();

    const events = db.prepare("SELECT COUNT(*) AS total_events FROM events").get();
    const audits = db.prepare("SELECT COUNT(*) AS total_audit_logs FROM admin_activity_logs").get();

    return res.status(200).json({
      overview: {
        active_admins: admins?.active_admins || 0,
        inactive_admins: admins?.inactive_admins || 0,
        super_admins: admins?.super_admins || 0,
        total_cadets: cadets?.total_cadets || 0,
        pending_cadets: cadets?.pending_cadets || 0,
        approved_cadets: cadets?.approved_cadets || 0,
        rejected_cadets: cadets?.rejected_cadets || 0,
        total_events: events?.total_events || 0,
        total_audit_logs: audits?.total_audit_logs || 0,
      },
    });
  }

  function listAdmins(_req, res) {
    const rows = db
      .prepare(
        `SELECT id, email, role, account_status, email_verified, created_at, updated_at
         FROM profiles
         WHERE role IN ('admin', 'super_admin')
         ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, created_at DESC`
      )
      .all();

    return res.status(200).json({
      admins: rows.map((r) => ({ ...r, email_verified: r.email_verified === 1 })),
    });
  }

  function createAdmin(req, res) {
    const email =
      req.body && typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    const password =
      req.body && typeof req.body.password === "string" ? req.body.password : "";

    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "A valid admin email is required." });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: "Password must be between 8 and 128 characters." });
    }

    const existing = db
      .prepare("SELECT id FROM profiles WHERE lower(email) = ?")
      .get(email);
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }

    const id = crypto.randomUUID();
    const passwordHash = hashPassword(password);

    db.exec("BEGIN");
    try {
      db.prepare(
        `INSERT INTO profiles (
          id, email, password_hash, role, account_status, email_verified
        ) VALUES (?, ?, ?, 'admin', 'active', 1)`
      ).run(id, email, passwordHash);

      writeAuditLog(db, {
        actorId: req.user.id,
        action: "create_admin",
        targetTable: "profiles",
        targetId: id,
        reason: "Admin account created by Super Admin",
        details: { email },
      });

      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to create admin." });
    }

    return res.status(201).json({
      message: "Admin account created.",
      admin: { id, email, role: "admin", account_status: "active", email_verified: true },
    });
  }

  function updateAdminStatus(req, res) {
    const targetId = req.params.id;
    const status =
      req.body && typeof req.body.account_status === "string"
        ? req.body.account_status.trim()
        : "";
    const reason =
      req.body && typeof req.body.reason === "string" ? req.body.reason.trim() : "";

    if (!["active", "deactivated", "suspended"].includes(status)) {
      return res.status(400).json({
        error: "account_status must be 'active', 'deactivated', or 'suspended'.",
      });
    }
    if (targetId === req.user.id) {
      return res.status(400).json({ error: "You cannot modify your own Super Admin status." });
    }

    const target = db
      .prepare("SELECT id, email, role, account_status FROM profiles WHERE id = ?")
      .get(targetId);

    if (!target) {
      return res.status(404).json({ error: "Admin account not found." });
    }
    if (target.role !== "admin") {
      return res.status(403).json({ error: "Only admin accounts can be managed via this endpoint." });
    }

    db.exec("BEGIN");
    try {
      db.prepare(
        `UPDATE profiles
         SET account_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(status, targetId);

      writeAuditLog(db, {
        actorId: req.user.id,
        action: "update_admin_status",
        targetTable: "profiles",
        targetId,
        reason: reason || `Status changed from ${target.account_status} to ${status}`,
        details: { email: target.email, previous: target.account_status, next: status },
      });

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to update admin status." });
    }

    return res.status(200).json({
      message: `Admin account updated to ${status}.`,
      admin: { id: target.id, email: target.email, role: target.role, account_status: status },
    });
  }

  function listAuditLogs(req, res) {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const logs = db
      .prepare(
        `SELECT
           l.id,
           l.actor_id,
           p.email AS actor_email,
           p.role AS actor_role,
           l.action,
           l.target_table,
           l.target_id,
           l.reason,
           l.details,
           l.created_at
         FROM admin_activity_logs l
         LEFT JOIN profiles p ON p.id = l.actor_id
         ORDER BY l.created_at DESC
         LIMIT ?`
      )
      .all(limit);

    return res.status(200).json({
      logs: logs.map((row) => ({
        ...row,
        details: row.details ? JSON.parse(row.details) : null,
      })),
    });
  }

  function listCadets(req, res) {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const approvalStatus =
      typeof req.query.approval_status === "string"
        ? req.query.approval_status.trim()
        : "";
    const includeDeactivated = req.query.include_deactivated === "true";
    const where = includeDeactivated ? [] : ["p.account_status <> 'deactivated'"];
    const params = [];

    if (q) {
      where.push(
        "(c.full_name LIKE ? OR c.register_number LIKE ? OR p.email LIKE ?)"
      );
      const pattern = `%${q}%`;
      params.push(pattern, pattern.toUpperCase(), pattern.toLowerCase());
    }
    if (approvalStatus) {
      where.push("c.approval_status = ?");
      params.push(approvalStatus);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const rows = db
      .prepare(
        `SELECT
           c.id,
           c.profile_id,
           c.full_name,
           c.register_number,
           c.department,
           c.shift,
           c.year,
           c.approval_status,
           p.email,
           p.email_verified,
           p.account_status
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         ${whereSql}
         ORDER BY CASE WHEN c.approval_status = 'pending' THEN 0 ELSE 1 END, c.created_at DESC`
      )
      .all(...params);

    return res.status(200).json({
      cadets: rows.map((r) => ({
        ...r,
        email_verified: r.email_verified === 1,
      })),
    });
  }

  function removeCadet(req, res) {
    const cadetId = req.params.id;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const deactivateIfHasLogs = Boolean(body.deactivate_if_has_logs);

    if (!reason || reason.length < 3) {
      return res.status(400).json({
        error: "A reason (minimum 3 characters) is required to remove a cadet.",
      });
    }

    const existing = db
      .prepare(
        `SELECT c.id, c.profile_id, c.full_name, c.register_number, c.department, p.email
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         WHERE c.id = ?`
      )
      .get(cadetId);

    if (!existing) {
      return res.status(404).json({ error: "Cadet not found." });
    }

    const attendanceCountRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM attendance_logs WHERE cadet_id = ?")
      .get(cadetId);
    const hasAttendance = (attendanceCountRow?.cnt || 0) > 0;

    if (hasAttendance && !deactivateIfHasLogs) {
      return res.status(409).json({
        error:
          "Cadet has immutable attendance logs and cannot be hard-deleted. Confirm deactivation to remove them from active rosters while preserving attendance history.",
        has_attendance_logs: true,
      });
    }

    db.exec("BEGIN");
    try {
      if (hasAttendance) {
        db.prepare(
          `UPDATE profiles
           SET account_status = 'deactivated',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        ).run(existing.profile_id);

        db.prepare(
          `UPDATE face_data
           SET status = 'deleted',
               embedding_encrypted = '',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE cadet_id = ?`
        ).run(cadetId);

        writeAuditLog(db, {
          actorId: req.user.id,
          action: "deactivate_cadet",
          targetTable: "cadets",
          targetId: cadetId,
          reason,
          details: {
            full_name: existing.full_name,
            register_number: existing.register_number,
            email: existing.email,
            mode: "deactivated_due_to_attendance_history",
          },
        });
      } else {
        // Delete profile (cascades to cadets and face_data)
        db.prepare("DELETE FROM profiles WHERE id = ?").run(existing.profile_id);

        writeAuditLog(db, {
          actorId: req.user.id,
          action: "remove_cadet",
          targetTable: "cadets",
          targetId: cadetId,
          reason,
          details: {
            full_name: existing.full_name,
            register_number: existing.register_number,
            department: existing.department,
            email: existing.email,
            mode: "hard_deleted",
          },
        });
      }

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to remove cadet." });
    }

    return res.status(200).json({
      message: hasAttendance
        ? `Cadet ${existing.register_number} deactivated and removed from active rosters (attendance history preserved).`
        : `Cadet ${existing.register_number} permanently removed.`,
      mode: hasAttendance ? "deactivated" : "deleted",
    });
  }

  function reactivateCadet(req, res) {
    const cadetId = req.params.id;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim()
        : "Reactivated by Super Admin";

    const existing = db
      .prepare(
        `SELECT c.id, c.profile_id, c.register_number, p.email, p.email_verified, p.account_status
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         WHERE c.id = ?`
      )
      .get(cadetId);

    if (!existing) {
      return res.status(404).json({ error: "Cadet not found." });
    }

    const nextProfileStatus = existing.email_verified === 1 ? "active" : "pending_verification";

    db.exec("BEGIN");
    try {
      db.prepare(
        `UPDATE profiles
         SET account_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(nextProfileStatus, existing.profile_id);

      db.prepare(
        `UPDATE cadets
         SET approval_status = 'approved',
             approved_by = ?,
             approved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(req.user.id, cadetId);

      writeAuditLog(db, {
        actorId: req.user.id,
        action: "reactivate_cadet",
        targetTable: "cadets",
        targetId: cadetId,
        reason,
        details: { register_number: existing.register_number, email: existing.email },
      });

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to reactivate cadet." });
    }

    return res.status(200).json({
      message: `Cadet ${existing.register_number} reactivated (${nextProfileStatus}).`,
    });
  }

  function verifyCadetEmail(req, res) {
    const cadetId = req.params.id;
    const existing = db
      .prepare(
        `SELECT c.id, c.profile_id, c.register_number, p.email, p.email_verified, p.account_status
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         WHERE c.id = ?`
      )
      .get(cadetId);

    if (!existing) {
      return res.status(404).json({ error: "Cadet not found." });
    }
    if (existing.email_verified === 1) {
      return res.status(200).json({ message: "Cadet email is already verified." });
    }

    const nextStatus =
      existing.account_status === "pending_verification"
        ? "pending_approval"
        : existing.account_status;

    db.exec("BEGIN");
    try {
      db.prepare(
        `UPDATE profiles
         SET email_verified = 1,
             account_status = ?,
             verification_token_hash = NULL,
             verification_expires_at = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(nextStatus, existing.profile_id);

      writeAuditLog(db, {
        actorId: req.user.id,
        action: "super_admin_verify_cadet_email",
        targetTable: "profiles",
        targetId: existing.profile_id,
        reason: "Super Admin manually verified cadet email",
        details: { register_number: existing.register_number, email: existing.email },
      });

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to verify cadet email." });
    }

    return res.status(200).json({
      message: `Email verified for ${existing.register_number}. You can now click Approve.`,
    });
  }

  return {
    getOverview,
    listAdmins,
    createAdmin,
    updateAdminStatus,
    listAuditLogs,
    listCadets,
    removeCadet,
    reactivateCadet,
    verifyCadetEmail,
  };
}

module.exports = { createSuperAdminController, writeAuditLog };
