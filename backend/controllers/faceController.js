/**
 * Face Enrollment & Admin Face Verification Controller (Phases 4 & 10).
 */

const crypto = require("node:crypto");
const {
  MODEL_VERSION,
  VERIFY_MAX_DISTANCE,
  normalizeEmbedding,
  buildConsistentCentroid,
  encryptEmbedding,
  decryptEmbedding,
  euclideanDistance,
  distanceToConfidence,
} = require("../services/faceService");
const { writeAuditLog } = require("./superAdminController");

const RETENTION_DAYS = 365;

function createFaceController(db) {
  /**
   * POST /api/face/enroll
   * Cadet-only, consent-required biometric enrollment.
   */
  function enrollFace(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const consentGiven = body.consent_given === true;
    const samples = body.embeddings;
    const modelVersion =
      typeof body.model_version === "string" && body.model_version.trim()
        ? body.model_version.trim()
        : MODEL_VERSION;

    if (!consentGiven) {
      return res.status(400).json({
        error: "Informed biometric consent is required before face enrollment.",
      });
    }

    const cadet = db
      .prepare(
        `SELECT c.id, c.register_number, c.approval_status, p.account_status
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         WHERE c.profile_id = ?`
      )
      .get(req.user.id);

    if (!cadet) {
      return res.status(404).json({ error: "Cadet record not found." });
    }
    if (cadet.approval_status !== "approved" || cadet.account_status !== "active") {
      return res.status(403).json({
        error: "Your cadet account must be approved by an admin before face enrollment.",
      });
    }

    const existing = db
      .prepare("SELECT id, status FROM face_data WHERE cadet_id = ?")
      .get(cadet.id);

    const isRecapture = Boolean(existing && existing.status === "active");

    let centroid;
    try {
      centroid = buildConsistentCentroid(samples);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const encrypted = encryptEmbedding(centroid);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(
      Date.now() + RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    let faceDataId;
    db.exec("BEGIN");
    try {
      if (existing) {
        faceDataId = existing.id;
        db.prepare(
          `UPDATE face_data
           SET embedding_encrypted = ?,
               model_version = ?,
               sample_count = ?,
               consent_given = 1,
               consent_timestamp = ?,
               retention_expires_at = ?,
               status = 'active',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        ).run(encrypted, modelVersion, samples.length, nowIso, expiresIso, existing.id);
      } else {
        faceDataId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO face_data (
            id, cadet_id, embedding_encrypted, model_version, sample_count,
            consent_given, consent_timestamp, retention_expires_at, status
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, 'active')`
        ).run(
          faceDataId,
          cadet.id,
          encrypted,
          modelVersion,
          samples.length,
          nowIso,
          expiresIso
        );
      }

      if (isRecapture) {
        writeAuditLog(db, {
          actorId: req.user.id,
          action: "cadet_face_recapture",
          targetTable: "face_data",
          targetId: faceDataId,
          reason: "Cadet recaptured face embedding with informed consent",
          details: { cadet_id: cadet.id, register_number: cadet.register_number },
        });
      }

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to save face enrollment." });
    }

    return res.status(201).json({
      message: isRecapture
        ? "Face recaptured and updated successfully."
        : "Face enrolled successfully with informed consent.",
      enrollment: {
        cadet_id: cadet.id,
        register_number: cadet.register_number,
        model_version: modelVersion,
        sample_count: samples.length,
        status: "active",
        consent_timestamp: nowIso,
        retention_expires_at: expiresIso,
        recaptured: isRecapture,
      },
    });
  }

  /**
   * POST /api/admin/face/verify
   * Admin/Super Admin only. Compares probe embedding against approved active cadets.
   * Does NOT record attendance automatically; admin must confirm candidate identity.
   */
  function verifyFace(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";

    let probe;
    try {
      probe = normalizeEmbedding(body.embedding);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    if (sessionId) {
      const session = db
        .prepare("SELECT id, session_status FROM attendance_sessions WHERE id = ?")
        .get(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Attendance session not found." });
      }
      if (session.session_status !== "open") {
        return res.status(400).json({
          error: `Session is '${session.session_status}'. Open the session before verification.`,
        });
      }
    }

    const enrolled = db
      .prepare(
        `SELECT
           f.cadet_id,
           f.embedding_encrypted,
           f.model_version,
           c.full_name,
           c.register_number,
           c.department,
           c.shift,
           c.year
         FROM face_data f
         JOIN cadets c ON c.id = f.cadet_id
         JOIN profiles p ON p.id = c.profile_id
         WHERE f.status = 'active'
           AND c.approval_status = 'approved'
           AND p.account_status = 'active'`
      )
      .all();

    if (enrolled.length === 0) {
      return res.status(200).json({
        status: "unverified",
        matched: false,
        candidate: null,
        confidence: 0,
        message: "Unverified — no enrolled approved cadets found. Use manual verification.",
      });
    }

    let best = null;
    let secondBestDist = Infinity;

    for (const row of enrolled) {
      let storedVec;
      try {
        storedVec = decryptEmbedding(row.embedding_encrypted);
      } catch {
        continue;
      }
      const dist = euclideanDistance(probe, storedVec);
      if (!best || dist < best.distance) {
        if (best) secondBestDist = Math.min(secondBestDist, best.distance);
        best = { row, distance: dist };
      } else if (dist < secondBestDist) {
        secondBestDist = dist;
      }
    }

    if (!best || best.distance > VERIFY_MAX_DISTANCE) {
      return res.status(200).json({
        status: "unverified",
        matched: false,
        candidate: null,
        confidence: best ? distanceToConfidence(best.distance) : 0,
        distance: best ? Number(best.distance.toFixed(4)) : null,
        message: "Unverified — no reliable match found. Use manual verification if cadet is present.",
      });
    }

    let sessionAttendance = null;
    if (sessionId) {
      const logs = db
        .prepare(
          `SELECT action, recorded_at
           FROM attendance_logs
           WHERE session_id = ? AND cadet_id = ? AND action IN ('sign_in', 'sign_out')`
        )
        .all(sessionId, best.row.cadet_id);
      const signIn = logs.find((l) => l.action === "sign_in");
      const signOut = logs.find((l) => l.action === "sign_out");
      sessionAttendance = {
        signed_in: Boolean(signIn),
        sign_in_at: signIn ? signIn.recorded_at : null,
        signed_out: Boolean(signOut),
        sign_out_at: signOut ? signOut.recorded_at : null,
      };
    }

    const confidence = distanceToConfidence(best.distance);
    writeAuditLog(db, {
      actorId: req.user.id,
      action: "face_verify_candidate",
      targetTable: "cadets",
      targetId: best.row.cadet_id,
      reason: "Admin face verification lookup",
      details: {
        session_id: sessionId || null,
        register_number: best.row.register_number,
        confidence,
      },
    });

    return res.status(200).json({
      status: "matched",
      matched: true,
      confidence,
      distance: Number(best.distance.toFixed(4)),
      candidate: {
        cadet_id: best.row.cadet_id,
        full_name: best.row.full_name,
        register_number: best.row.register_number,
        department: best.row.department,
        shift: best.row.shift,
        year: best.row.year,
      },
      session_attendance: sessionAttendance,
    });
  }

  return { enrollFace, verifyFace };
}

module.exports = { createFaceController };
