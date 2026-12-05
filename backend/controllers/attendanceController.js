/**
 * Admin Attendance Controller (Phase 11).
 * Enforces:
 * - Only approved cadets are eligible.
 * - Session must be open for sign-in / sign-out.
 * - No duplicate sign-ins or sign-outs.
 * - No sign-out before sign-in.
 * - Server-recorded timestamps & immutable append-only attendance_logs.
 * - Corrections preserve original logs and require a mandatory audit reason.
 */

const crypto = require("node:crypto");
const { writeAuditLog } = require("./superAdminController");
const { verifyFaceVerificationTicket } = require("../services/faceService");

const ALLOWED_METHODS = new Set(["face_match", "manual_verification"]);

function resolveMethodAndConfidence(body, { cadetId, sessionId }) {
  const rawMethod = body.verification_method;
  const method =
    rawMethod === undefined || rawMethod === null || rawMethod === ""
      ? "manual_verification"
      : typeof rawMethod === "string"
      ? rawMethod.trim()
      : "";

  if (!ALLOWED_METHODS.has(method)) {
    return { errorStatus: 400, error: "verification_method must be 'face_match' or 'manual_verification'." };
  }

  if (method === "face_match") {
    const ticket = verifyFaceVerificationTicket(body.verification_ticket, {
      cadetId,
      sessionId,
    });
    if (!ticket) {
      return {
        errorStatus: 403,
        error: "A valid server-signed face verification ticket is required for face_match.",
      };
    }
    return { method, confidence: ticket.confidence };
  }

  const rawConfidence = body.match_confidence;
  if (rawConfidence !== undefined && rawConfidence !== null) {
    if (
      typeof rawConfidence !== "number" ||
      !Number.isFinite(rawConfidence) ||
      rawConfidence < 0 ||
      rawConfidence > 1
    ) {
      return {
        errorStatus: 400,
        error: "match_confidence must be a number between 0 and 1.",
      };
    }
    return { method, confidence: Number(rawConfidence.toFixed(4)) };
  }
  return { method, confidence: null };
}

async function computeSessionAttendance(db, sessionId) {
  const session = await db.get("SELECT * FROM attendance_sessions WHERE id = ?", sessionId);
  if (!session) return null;

  const event = await db.get("SELECT * FROM events WHERE id = ?", session.event_id);

  const eligibleCadets = await db.all(
    `SELECT c.id, c.full_name, c.register_number, c.department, c.shift, c.year
     FROM cadets c
     JOIN profiles p ON p.id = c.profile_id
     WHERE c.approval_status = 'approved' AND p.account_status = 'active'
     ORDER BY c.register_number ASC`
  );

  const logs = await db.all(
    `SELECT l.*, c.full_name, c.register_number, p.email AS recorded_by_email
     FROM attendance_logs l
     JOIN cadets c ON c.id = l.cadet_id
     LEFT JOIN profiles p ON p.id = l.recorded_by
     WHERE l.session_id = ?
     ORDER BY l.recorded_at ASC`,
    sessionId
  );

  const byCadet = new Map();
  for (const log of logs) {
    if (!byCadet.has(log.cadet_id)) {
      byCadet.set(log.cadet_id, { signIn: null, signOut: null, corrections: [] });
    }
    const bucket = byCadet.get(log.cadet_id);
    if (log.action === "sign_in" && !bucket.signIn) bucket.signIn = log;
    if (log.action === "sign_out" && !bucket.signOut) bucket.signOut = log;
    if (log.action === "correction") bucket.corrections.push(log);
  }

  let signedInCount = 0;
  let signedOutCount = 0;
  let missingSignOutCount = 0;

  const records = eligibleCadets.map((cadet) => {
    const entry = byCadet.get(cadet.id) || { signIn: null, signOut: null, corrections: [] };
    const signInAt = entry.signIn ? entry.signIn.recorded_at : null;
    const signOutAt = entry.signOut ? entry.signOut.recorded_at : null;

    if (signInAt) signedInCount += 1;
    if (signOutAt) signedOutCount += 1;
    if (signInAt && !signOutAt) missingSignOutCount += 1;

    let durationMinutes = null;
    if (signInAt && signOutAt) {
      const diffMs = new Date(signOutAt).getTime() - new Date(signInAt).getTime();
      if (diffMs >= 0) durationMinutes = Math.round(diffMs / 60000);
    }

    return {
      cadet_id: cadet.id,
      full_name: cadet.full_name,
      register_number: cadet.register_number,
      department: cadet.department,
      shift: cadet.shift,
      year: cadet.year,
      sign_in_log_id: entry.signIn ? entry.signIn.id : null,
      sign_in_at: signInAt,
      sign_out_log_id: entry.signOut ? entry.signOut.id : null,
      sign_out_at: signOutAt,
      verification_method: entry.signIn ? entry.signIn.verification_method : null,
      duration_minutes: durationMinutes,
      missing_sign_out: Boolean(signInAt && !signOutAt),
      correction_count: entry.corrections.length,
    };
  });

  return {
    event,
    session,
    summary: {
      total_eligible: eligibleCadets.length,
      signed_in_count: signedInCount,
      signed_out_count: signedOutCount,
      missing_sign_out_count: missingSignOutCount,
    },
    records,
    logs,
  };
}

function createAttendanceController(db) {
  async function getSessionAttendance(req, res) {
    const data = await computeSessionAttendance(db, req.params.id);
    if (!data) {
      return res.status(404).json({ error: "Attendance session not found." });
    }
    return res.status(200).json(data);
  }

  async function validateEligibility(sessionId, cadetId) {
    if (!sessionId || !cadetId) {
      return { status: 400, error: "session_id and cadet_id are required." };
    }

    const session = await db.get("SELECT * FROM attendance_sessions WHERE id = ?", sessionId);
    if (!session) {
      return { status: 404, error: "Attendance session not found." };
    }
    if (session.session_status !== "open") {
      return {
        status: 400,
        error: `Session is '${session.session_status}'. Open the session before recording attendance.`,
      };
    }

    const cadet = await db.get(
      `SELECT c.id, c.full_name, c.register_number, c.approval_status, p.account_status
       FROM cadets c
       JOIN profiles p ON p.id = c.profile_id
       WHERE c.id = ?`,
      cadetId
    );

    if (!cadet) {
      return { status: 404, error: "Cadet not found." };
    }
    if (cadet.approval_status !== "approved" || cadet.account_status !== "active") {
      return {
        status: 403,
        error: "Cadet must be approved and active before recording attendance.",
      };
    }

    return { session, cadet };
  }

  async function recordSignIn(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";
    const cadetId = typeof body.cadet_id === "string" ? body.cadet_id.trim() : "";
    const methodCheck = resolveMethodAndConfidence(body, { cadetId, sessionId });
    if (methodCheck.error) {
      return res.status(methodCheck.errorStatus).json({ error: methodCheck.error });
    }
    const { method, confidence } = methodCheck;

    const check = await validateEligibility(sessionId, cadetId);
    if (check.error) {
      return res.status(check.status).json({ error: check.error });
    }

    const logId = crypto.randomUUID();
    const recordedAt = new Date().toISOString();

    const duplicate = await db.transaction(async (tx) => {
      const existingSignIn = await tx.get(
        "SELECT id, recorded_at FROM attendance_logs WHERE session_id = ? AND cadet_id = ? AND action = 'sign_in' LIMIT 1",
        sessionId,
        cadetId
      );
      if (existingSignIn) return existingSignIn;

      await tx.run(
        `INSERT INTO attendance_logs (
          id, cadet_id, session_id, action, recorded_at,
          verification_method, match_confidence, recorded_by
        ) VALUES (?, ?, ?, 'sign_in', ?, ?, ?, ?)`,
        logId,
        cadetId,
        sessionId,
        recordedAt,
        method,
        confidence,
        req.user.id
      );
      return null;
    });

    if (duplicate) {
      return res.status(409).json({
        error: "Duplicate sign-in blocked: cadet is already signed in for this session.",
        existing_log: duplicate,
      });
    }

    return res.status(201).json({
      message: `Sign-in recorded for ${check.cadet.register_number}.`,
      log: {
        id: logId,
        cadet_id: cadetId,
        session_id: sessionId,
        action: "sign_in",
        recorded_at: recordedAt,
        verification_method: method,
        match_confidence: confidence,
        recorded_by: req.user.id,
      },
    });
  }

  async function recordSignOut(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";
    const cadetId = typeof body.cadet_id === "string" ? body.cadet_id.trim() : "";
    const methodCheck = resolveMethodAndConfidence(body, { cadetId, sessionId });
    if (methodCheck.error) {
      return res.status(methodCheck.errorStatus).json({ error: methodCheck.error });
    }
    const { method, confidence } = methodCheck;

    const check = await validateEligibility(sessionId, cadetId);
    if (check.error) {
      return res.status(check.status).json({ error: check.error });
    }

    const logId = crypto.randomUUID();
    const recordedAt = new Date().toISOString();

    const outcome = await db.transaction(async (tx) => {
      const existingSignIn = await tx.get(
        "SELECT id FROM attendance_logs WHERE session_id = ? AND cadet_id = ? AND action = 'sign_in' LIMIT 1",
        sessionId,
        cadetId
      );
      if (!existingSignIn) {
        return { errorStatus: 400, error: "Sign-out blocked: cadet has not signed in for this session." };
      }

      const existingSignOut = await tx.get(
        "SELECT id, recorded_at FROM attendance_logs WHERE session_id = ? AND cadet_id = ? AND action = 'sign_out' LIMIT 1",
        sessionId,
        cadetId
      );
      if (existingSignOut) {
        return {
          errorStatus: 409,
          error: "Duplicate sign-out blocked: cadet is already signed out for this session.",
          existing_log: existingSignOut,
        };
      }

      await tx.run(
        `INSERT INTO attendance_logs (
          id, cadet_id, session_id, action, recorded_at,
          verification_method, match_confidence, recorded_by
        ) VALUES (?, ?, ?, 'sign_out', ?, ?, ?, ?)`,
        logId,
        cadetId,
        sessionId,
        recordedAt,
        method,
        confidence,
        req.user.id
      );
      return { ok: true };
    });

    if (outcome.error) {
      return res.status(outcome.errorStatus).json({
        error: outcome.error,
        ...(outcome.existing_log ? { existing_log: outcome.existing_log } : {}),
      });
    }

    return res.status(201).json({
      message: `Sign-out recorded for ${check.cadet.register_number}.`,
      log: {
        id: logId,
        cadet_id: cadetId,
        session_id: sessionId,
        action: "sign_out",
        recorded_at: recordedAt,
        verification_method: method,
        match_confidence: confidence,
        recorded_by: req.user.id,
      },
    });
  }

  async function recordCorrection(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";
    const cadetId = typeof body.cadet_id === "string" ? body.cadet_id.trim() : "";
    const correctsLogId =
      typeof body.corrects_log_id === "string" && body.corrects_log_id.trim()
        ? body.corrects_log_id.trim()
        : null;
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";

    if (!sessionId || !cadetId) {
      return res.status(400).json({ error: "session_id and cadet_id are required." });
    }
    if (!reason || reason.length < 3) {
      return res.status(400).json({
        error: "A clear audit reason (minimum 3 characters) is required for corrections.",
      });
    }

    const session = await db.get("SELECT id FROM attendance_sessions WHERE id = ?", sessionId);
    if (!session) {
      return res.status(404).json({ error: "Attendance session not found." });
    }

    const cadet = await db.get("SELECT id, register_number FROM cadets WHERE id = ?", cadetId);
    if (!cadet) {
      return res.status(404).json({ error: "Cadet not found." });
    }

    if (correctsLogId) {
      const targetLog = await db.get(
        "SELECT id FROM attendance_logs WHERE id = ? AND session_id = ? AND cadet_id = ?",
        correctsLogId,
        sessionId,
        cadetId
      );
      if (!targetLog) {
        return res.status(404).json({ error: "Referenced attendance log entry not found." });
      }
    }

    const logId = crypto.randomUUID();
    const recordedAt = new Date().toISOString();

    try {
      await db.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO attendance_logs (
            id, cadet_id, session_id, action, recorded_at,
            verification_method, recorded_by, reason, is_correction, corrects_log_id
          ) VALUES (?, ?, ?, 'correction', ?, 'admin_correction', ?, ?, ?, ?)`,
          logId,
          cadetId,
          sessionId,
          recordedAt,
          req.user.id,
          reason,
          db.b(true),
          correctsLogId
        );

        await writeAuditLog(tx, {
          actorId: req.user.id,
          action: "attendance_correction",
          targetTable: "attendance_logs",
          targetId: logId,
          reason,
          details: {
            session_id: sessionId,
            cadet_id: cadetId,
            register_number: cadet.register_number,
            corrects_log_id: correctsLogId,
          },
        });
      });
    } catch {
      return res.status(500).json({ error: "Failed to record attendance correction." });
    }

    return res.status(201).json({
      message: "Correction logged without altering original timestamps.",
      correction_log_id: logId,
    });
  }

  return {
    getSessionAttendance,
    recordSignIn,
    recordSignOut,
    recordCorrection,
  };
}

module.exports = { createAttendanceController, computeSessionAttendance };
