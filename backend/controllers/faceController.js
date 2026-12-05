/**
 * Face Enrollment & Admin Face Verification Controller (Phases 4 & 10).
 */

const crypto = require("node:crypto");
const {
  MODEL_VERSION,
  ALLOWED_MODEL_VERSIONS,
  VERIFY_MAX_DISTANCE,
  normalizeEmbedding,
  buildConsistentCentroid,
  encryptEmbedding,
  decryptEmbedding,
  euclideanDistance,
  distanceToConfidence,
  signFaceVerificationTicket,
} = require("../services/faceService");
const { writeAuditLog } = require("./superAdminController");

const RETENTION_DAYS = 365;

async function purgeExpiredFaceTemplates(db) {
  const nowIso = new Date().toISOString();
  const expiredRows = await db.all(
    `SELECT id, cadet_id
     FROM face_data
     WHERE status = 'active'
       AND retention_expires_at IS NOT NULL
       AND retention_expires_at <= ?`,
    nowIso
  );
  if (!expiredRows || expiredRows.length === 0) return 0;

  await db.run(
    `UPDATE face_data
     SET status = 're_enroll_required',
         embedding_encrypted = '',
         updated_at = ?
     WHERE status = 'active'
       AND retention_expires_at IS NOT NULL
       AND retention_expires_at <= ?`,
    nowIso,
    nowIso
  );
  return expiredRows.length;
}

function createFaceController(db) {
  async function enrollFace(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const consentGiven = body.consent_given === true;
    const samples = body.embeddings;
    const modelVersion =
      typeof body.model_version === "string" && body.model_version.trim()
        ? body.model_version.trim()
        : MODEL_VERSION;

    if (modelVersion.length > 50 || !ALLOWED_MODEL_VERSIONS.has(modelVersion)) {
      return res.status(400).json({ error: "Unsupported face recognition model_version." });
    }

    if (!consentGiven) {
      return res.status(400).json({
        error: "Informed biometric consent is required before face enrollment.",
      });
    }

    const cadet = await db.get(
      `SELECT c.id, c.register_number, c.approval_status, p.account_status
       FROM cadets c
       JOIN profiles p ON p.id = c.profile_id
       WHERE c.profile_id = ?`,
      req.user.id
    );

    if (!cadet) {
      return res.status(404).json({ error: "Cadet record not found." });
    }
    if (cadet.approval_status !== "approved" || cadet.account_status !== "active") {
      return res.status(403).json({
        error: "Your cadet account must be approved by an admin before face enrollment.",
      });
    }

    const existing = await db.get(
      "SELECT id, status FROM face_data WHERE cadet_id = ?",
      cadet.id
    );

    const isRecapture = Boolean(existing && existing.status === "active");

    let centroid;
    try {
      centroid = buildConsistentCentroid(samples);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    await purgeExpiredFaceTemplates(db);

    const otherFaces = await db.all(
      `SELECT f.cadet_id, f.embedding_encrypted
       FROM face_data f
       JOIN cadets c ON c.id = f.cadet_id
       JOIN profiles p ON p.id = c.profile_id
       WHERE f.cadet_id <> ?
         AND f.status = 'active'
         AND p.account_status = 'active'`,
      cadet.id
    );
    for (const other of otherFaces) {
      try {
        const otherVec = decryptEmbedding(other.embedding_encrypted, other.cadet_id);
        if (euclideanDistance(centroid, otherVec) <= VERIFY_MAX_DISTANCE) {
          return res.status(409).json({
            error: "This face matches an already enrolled cadet. Duplicate face enrollment is blocked.",
          });
        }
      } catch {
        // Ignore corrupted/unreadable legacy rows
      }
    }

    const encrypted = encryptEmbedding(centroid, cadet.id);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(
      Date.now() + RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    try {
      await db.transaction(async (tx) => {
        let faceDataId;
        if (existing) {
          faceDataId = existing.id;
          await tx.run(
            `UPDATE face_data
             SET embedding_encrypted = ?,
                 model_version = ?,
                 sample_count = ?,
                 consent_given = ?,
                 consent_timestamp = ?,
                 retention_expires_at = ?,
                 status = 'active',
                 updated_at = ?
             WHERE id = ?`,
            encrypted,
            modelVersion,
            samples.length,
            tx.b(true),
            nowIso,
            expiresIso,
            nowIso,
            existing.id
          );
        } else {
          faceDataId = crypto.randomUUID();
          await tx.run(
            `INSERT INTO face_data (
              id, cadet_id, embedding_encrypted, model_version, sample_count,
              consent_given, consent_timestamp, retention_expires_at, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
            faceDataId,
            cadet.id,
            encrypted,
            modelVersion,
            samples.length,
            tx.b(true),
            nowIso,
            expiresIso
          );
        }

        if (isRecapture) {
          await writeAuditLog(tx, {
            actorId: req.user.id,
            action: "cadet_face_recapture",
            targetTable: "face_data",
            targetId: faceDataId,
            reason: "Cadet recaptured face embedding with informed consent",
            details: { cadet_id: cadet.id, register_number: cadet.register_number },
          });
        }
      });
    } catch {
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

  async function verifyFace(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";

    let probe;
    try {
      probe = normalizeEmbedding(body.embedding);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    if (sessionId) {
      const session = await db.get(
        "SELECT id, session_status FROM attendance_sessions WHERE id = ?",
        sessionId
      );
      if (!session) {
        return res.status(404).json({ error: "Attendance session not found." });
      }
      if (session.session_status !== "open") {
        return res.status(400).json({
          error: `Session is '${session.session_status}'. Open the session before verification.`,
        });
      }
    }

    await purgeExpiredFaceTemplates(db);
    const nowIso = new Date().toISOString();
    const enrolled = await db.all(
      `SELECT
         f.cadet_id,
         f.embedding_encrypted,
         f.model_version,
         f.retention_expires_at,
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
         AND p.account_status = 'active'
         AND (f.retention_expires_at IS NULL OR f.retention_expires_at > ?)`,
      nowIso
    );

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
    for (const row of enrolled) {
      let storedVec;
      try {
        storedVec = decryptEmbedding(row.embedding_encrypted, row.cadet_id);
      } catch {
        continue;
      }
      const dist = euclideanDistance(probe, storedVec);
      if (!best || dist < best.distance) {
        best = { row, distance: dist };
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
      const logs = await db.all(
        `SELECT action, recorded_at
         FROM attendance_logs
         WHERE session_id = ? AND cadet_id = ? AND action IN ('sign_in', 'sign_out')`,
        sessionId,
        best.row.cadet_id
      );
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
    const verificationTicket = signFaceVerificationTicket({
      cadetId: best.row.cadet_id,
      sessionId: sessionId || null,
      confidence,
    });
    await writeAuditLog(db, {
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
      verification_ticket: verificationTicket,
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

module.exports = { createFaceController, purgeExpiredFaceTemplates };
