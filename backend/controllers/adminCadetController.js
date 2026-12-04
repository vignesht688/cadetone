/**
 * Admin Cadet Management Controller (Phase 8).
 * Accessible to role='admin' and role='super_admin'.
 * All approvals, rejections, corrections, and face resets are recorded in admin_activity_logs.
 */

const { writeAuditLog } = require("./superAdminController");

const REGISTER_NO_RE = /^[A-Z0-9-]{4,30}$/;
const ALLOWED_SHIFTS = new Set(["I", "II", "Shift I", "Shift II"]);
const ALLOWED_YEARS = new Set(["I", "II", "III", "1", "2", "3"]);

function createAdminCadetController(db) {
  function getOverview(_req, res) {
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

    const faces = db
      .prepare(
        "SELECT COUNT(*) AS enrolled_faces FROM face_data WHERE status = 'active'"
      )
      .get();
    const events = db.prepare("SELECT COUNT(*) AS total_events FROM events").get();

    return res.status(200).json({
      overview: {
        total_cadets: cadets?.total_cadets || 0,
        pending_cadets: cadets?.pending_cadets || 0,
        approved_cadets: cadets?.approved_cadets || 0,
        rejected_cadets: cadets?.rejected_cadets || 0,
        enrolled_faces: faces?.enrolled_faces || 0,
        total_events: events?.total_events || 0,
      },
    });
  }

  function listCadets(req, res) {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const department =
      typeof req.query.department === "string" ? req.query.department.trim() : "";
    const year = typeof req.query.year === "string" ? req.query.year.trim() : "";
    const shift = typeof req.query.shift === "string" ? req.query.shift.trim() : "";
    const approvalStatus =
      typeof req.query.approval_status === "string"
        ? req.query.approval_status.trim()
        : "";

    const where = ["p.account_status <> 'deactivated'"];
    const params = [];

    if (q) {
      where.push(
        "(c.full_name LIKE ? OR c.register_number LIKE ? OR p.email LIKE ?)"
      );
      const pattern = `%${q}%`;
      params.push(pattern, pattern.toUpperCase(), pattern.toLowerCase());
    }
    if (department) {
      where.push("lower(c.department) LIKE ?");
      params.push(`%${department.toLowerCase()}%`);
    }
    if (year) {
      where.push("c.year = ?");
      params.push(year);
    }
    if (shift) {
      where.push("c.shift = ?");
      params.push(shift);
    }
    if (approvalStatus) {
      where.push("c.approval_status = ?");
      params.push(approvalStatus);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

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
           c.approved_at,
           c.created_at,
           p.email,
           p.account_status,
           p.email_verified,
           f.status AS face_status,
           f.sample_count AS face_sample_count
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         LEFT JOIN face_data f ON f.cadet_id = c.id AND f.status <> 'deleted'
         ${whereClause}
         ORDER BY
           CASE WHEN c.approval_status = 'pending' THEN 0 ELSE 1 END,
           c.created_at DESC`
      )
      .all(...params);

    return res.status(200).json({
      cadets: rows.map((r) => ({
        id: r.id,
        profile_id: r.profile_id,
        full_name: r.full_name,
        register_number: r.register_number,
        department: r.department,
        shift: r.shift,
        year: r.year,
        email: r.email,
        email_verified: r.email_verified === 1,
        account_status: r.account_status,
        approval_status: r.approval_status,
        approved_at: r.approved_at,
        created_at: r.created_at,
        face_status: r.face_status || "not_enrolled",
        face_sample_count: r.face_sample_count || 0,
      })),
    });
  }

  function updateCadet(req, res) {
    const cadetId = req.params.id;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";

    const existing = db
      .prepare(
        `SELECT c.*, p.email, p.email_verified, p.account_status
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         WHERE c.id = ?`
      )
      .get(cadetId);

    if (!existing) {
      return res.status(404).json({ error: "Cadet not found." });
    }

    const nextFullName =
      typeof body.full_name === "string" ? body.full_name.trim() : existing.full_name;
    const nextRegNo =
      typeof body.register_number === "string"
        ? body.register_number.trim().toUpperCase()
        : existing.register_number;
    const nextDept =
      typeof body.department === "string" ? body.department.trim() : existing.department;
    const nextShift =
      typeof body.shift === "string" ? body.shift.trim() : existing.shift;
    const nextYear = typeof body.year === "string" ? body.year.trim() : existing.year;
    const nextApproval =
      typeof body.approval_status === "string"
        ? body.approval_status.trim()
        : existing.approval_status;

    if (nextFullName.length < 2 || nextFullName.length > 120) {
      return res.status(400).json({ error: "Full name must be 2–120 characters." });
    }
    if (!REGISTER_NO_RE.test(nextRegNo)) {
      return res.status(400).json({ error: "Invalid register number format." });
    }
    if (nextDept.length < 2 || nextDept.length > 100) {
      return res.status(400).json({ error: "Department must be 2–100 characters." });
    }
    if (!ALLOWED_SHIFTS.has(nextShift)) {
      return res.status(400).json({ error: "Invalid shift." });
    }
    if (!ALLOWED_YEARS.has(nextYear)) {
      return res.status(400).json({ error: "Invalid year." });
    }
    if (!["pending", "approved", "rejected"].includes(nextApproval)) {
      return res.status(400).json({ error: "Invalid approval_status." });
    }

    if (nextApproval !== existing.approval_status && req.user.role !== "super_admin") {
      return res.status(403).json({
        error: "Only a Super Admin can approve or reject cadet registrations.",
      });
    }

    if (nextApproval === "approved" && existing.email_verified !== 1) {
      return res.status(400).json({
        error: "Cadet email must be verified before approval.",
      });
    }

    const detailsChanged =
      nextFullName !== existing.full_name ||
      nextRegNo !== existing.register_number ||
      nextDept !== existing.department ||
      nextShift !== existing.shift ||
      nextYear !== existing.year;

    if ((detailsChanged || nextApproval === "rejected") && !reason) {
      return res.status(400).json({
        error: "A reason is required when editing cadet details or rejecting an application.",
      });
    }

    if (nextRegNo !== existing.register_number) {
      const dup = db
        .prepare("SELECT id FROM cadets WHERE upper(register_number) = ? AND id <> ?")
        .get(nextRegNo, cadetId);
      if (dup) {
        return res.status(409).json({ error: "Another cadet already uses that register number." });
      }
    }

    const approvedBy =
      nextApproval === "approved" ? req.user.id : existing.approved_by;
    const approvedAt =
      nextApproval === "approved"
        ? new Date().toISOString()
        : nextApproval === "pending"
        ? null
        : existing.approved_at;

    let nextProfileStatus = existing.account_status;
    if (nextApproval === "approved" && existing.email_verified === 1) {
      nextProfileStatus = "active";
    } else if (nextApproval === "rejected") {
      nextProfileStatus = "suspended";
    } else if (nextApproval === "pending" && existing.email_verified === 1) {
      nextProfileStatus = "pending_approval";
    }

    db.exec("BEGIN");
    try {
      db.prepare(
        `UPDATE cadets
         SET full_name = ?,
             register_number = ?,
             department = ?,
             shift = ?,
             year = ?,
             approval_status = ?,
             approved_by = ?,
             approved_at = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(
        nextFullName,
        nextRegNo,
        nextDept,
        nextShift,
        nextYear,
        nextApproval,
        approvedBy,
        approvedAt,
        cadetId
      );

      if (nextProfileStatus !== existing.account_status) {
        db.prepare(
          `UPDATE profiles
           SET account_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        ).run(nextProfileStatus, existing.profile_id);
      }

      writeAuditLog(db, {
        actorId: req.user.id,
        action:
          nextApproval !== existing.approval_status && !detailsChanged
            ? `cadet_${nextApproval}`
            : "update_cadet_details",
        targetTable: "cadets",
        targetId: cadetId,
        reason: reason || `Approval status set to ${nextApproval}`,
        details: {
          register_number: nextRegNo,
          previous_approval: existing.approval_status,
          next_approval: nextApproval,
          details_changed: detailsChanged,
        },
      });

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to update cadet." });
    }

    return res.status(200).json({
      message: "Cadet updated successfully.",
      cadet: {
        id: cadetId,
        full_name: nextFullName,
        register_number: nextRegNo,
        department: nextDept,
        shift: nextShift,
        year: nextYear,
        approval_status: nextApproval,
        account_status: nextProfileStatus,
      },
    });
  }

  function manageFaceStatus(req, res) {
    const cadetId = req.params.id;
    const action =
      req.body && typeof req.body.action === "string" ? req.body.action.trim() : "";
    const reason =
      req.body && typeof req.body.reason === "string" ? req.body.reason.trim() : "";

    if (!["re_enroll_required", "deleted"].includes(action)) {
      return res.status(400).json({ error: "action must be 're_enroll_required' or 'deleted'." });
    }
    if (!reason) {
      return res.status(400).json({ error: "A reason is required for face data changes." });
    }

    const faceRow = db
      .prepare("SELECT id FROM face_data WHERE cadet_id = ?")
      .get(cadetId);

    if (!faceRow) {
      return res.status(404).json({ error: "No face enrollment record found for this cadet." });
    }

    db.exec("BEGIN");
    try {
      if (action === "deleted") {
        db.prepare(
          `UPDATE face_data
           SET status = 'deleted',
               embedding_encrypted = '',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        ).run(faceRow.id);
      } else {
        db.prepare(
          `UPDATE face_data
           SET status = 're_enroll_required',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        ).run(faceRow.id);
      }

      writeAuditLog(db, {
        actorId: req.user.id,
        action: `face_${action}`,
        targetTable: "face_data",
        targetId: faceRow.id,
        reason,
        details: { cadet_id: cadetId },
      });

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to update face enrollment status." });
    }

    return res.status(200).json({
      message: `Face enrollment marked as ${action}.`,
      status: action,
    });
  }

  return {
    getOverview,
    listCadets,
    updateCadet,
    manageFaceStatus,
  };
}

module.exports = { createAdminCadetController };
