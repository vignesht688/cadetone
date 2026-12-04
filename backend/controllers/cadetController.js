/**
 * Cadet Controller (Cadet-only endpoints).
 * Strictly scopes queries to the authenticated user's own profile_id;
 * never exposes other cadets' records or raw biometric embeddings.
 */

function createCadetController(db) {
  /**
   * GET /api/cadets/me
   * Returns only the signed-in cadet's own profile and face-enrollment status.
   */
  function getOwnProfile(req, res) {
    const row = db
      .prepare(
        `SELECT
           c.id AS cadet_id,
           c.full_name,
           c.register_number,
           c.department,
           c.shift,
           c.year,
           c.approval_status,
           c.approved_at,
           p.email,
           p.role,
           p.account_status,
           p.email_verified,
           p.avatar_emoji,
           f.status AS face_status,
           f.model_version AS face_model_version,
           f.sample_count AS face_sample_count,
           f.consent_given AS face_consent_given,
           f.consent_timestamp AS face_consent_timestamp
         FROM cadets c
         JOIN profiles p ON p.id = c.profile_id
         LEFT JOIN face_data f ON f.cadet_id = c.id AND f.status <> 'deleted'
         WHERE c.profile_id = ?`
      )
      .get(req.user.id);

    if (!row) {
      return res.status(404).json({ error: "Cadet profile not found." });
    }

    return res.status(200).json({
      cadet: {
        id: row.cadet_id,
        full_name: row.full_name,
        register_number: row.register_number,
        department: row.department,
        shift: row.shift,
        year: row.year,
        email: row.email,
        role: row.role,
        account_status: row.account_status,
        email_verified: row.email_verified === 1,
        avatar_emoji: row.avatar_emoji || "🎖️",
        approval_status: row.approval_status,
        approved_at: row.approved_at,
        face_enrollment: {
          enrolled: Boolean(row.face_status && row.face_status === "active"),
          status: row.face_status || "not_enrolled",
          model_version: row.face_model_version || null,
          sample_count: row.face_sample_count || 0,
          consent_given: row.face_consent_given === 1,
          consent_timestamp: row.face_consent_timestamp || null,
        },
      },
    });
  }

  return { getOwnProfile };
}

module.exports = { createCadetController };
