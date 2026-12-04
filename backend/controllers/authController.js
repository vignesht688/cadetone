/**
 * Authentication & Cadet Registration Controller (Localhost-first Phase 3).
 * Enforces server-assigned 'cadet' role and email verification before admin approval.
 */

const crypto = require("node:crypto");
const {
  hashPassword,
  verifyPassword,
  createVerificationToken,
  hashToken,
  signAuthToken,
} = require("../utils/security");
const { validateRegistrationInput } = require("../utils/validators");

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Builds localhost verification preview metadata when running outside production.
 * @param {import("express").Request} req
 * @param {string} rawToken
 */
function buildDevVerificationPreview(req, rawToken) {
  if (process.env.NODE_ENV === "production") return undefined;
  const host = req.get("host") || `localhost:${process.env.PORT || 5000}`;
  const protocol = req.protocol || "http";
  return {
    token: rawToken,
    verify_url: `${protocol}://${host}/api/auth/verify-email?token=${encodeURIComponent(rawToken)}`,
  };
}

function createAuthController(db) {
  /**
   * POST /api/auth/register
   * Public cadet registration. Always assigns role='cadet' on the server.
   */
  function registerCadet(req, res) {
    const validation = validateRegistrationInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.errors,
      });
    }

    const { full_name, register_number, department, shift, year, email, password } =
      validation.data;

    // Check duplicates explicitly to return clear, field-specific 409 conflicts
    const existingEmail = db
      .prepare("SELECT id FROM profiles WHERE lower(email) = ?")
      .get(email);
    if (existingEmail) {
      return res.status(409).json({
        error: "An account with this email already exists.",
        field: "email",
      });
    }

    const existingRegNo = db
      .prepare("SELECT id FROM cadets WHERE upper(register_number) = ?")
      .get(register_number);
    if (existingRegNo) {
      return res.status(409).json({
        error: "A cadet with this register number is already registered.",
        field: "register_number",
      });
    }

    const profileId = crypto.randomUUID();
    const cadetId = crypto.randomUUID();
    const passwordHash = hashPassword(password);
    const { rawToken, tokenHash } = createVerificationToken();
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();

    try {
      db.exec("BEGIN");
      db.prepare(
        `INSERT INTO profiles (
          id, email, password_hash, role, account_status,
          email_verified, verification_token_hash, verification_expires_at
        ) VALUES (?, ?, ?, 'cadet', 'pending_verification', 0, ?, ?)`
      ).run(profileId, email, passwordHash, tokenHash, expiresAt);

      db.prepare(
        `INSERT INTO cadets (
          id, profile_id, full_name, register_number, department, shift, year, approval_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
      ).run(cadetId, profileId, full_name, register_number, department, shift, year);

      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch (_) {
        // ignore rollback error
      }
      if (String(err.message).includes("UNIQUE")) {
        return res.status(409).json({
          error: "Duplicate email or register number.",
        });
      }
      return res.status(500).json({ error: "Registration failed." });
    }

    const response = {
      message:
        "Registration successful. Please verify your email address. An admin must approve your account before attendance eligibility.",
      cadet: {
        id: cadetId,
        profile_id: profileId,
        full_name,
        register_number,
        department,
        shift,
        year,
        email,
        role: "cadet",
        account_status: "pending_verification",
        approval_status: "pending",
        email_verified: false,
      },
    };

    const devPreview = buildDevVerificationPreview(req, rawToken);
    if (devPreview) {
      response.dev_verification = devPreview;
    }

    return res.status(201).json(response);
  }

  /**
   * GET/POST /api/auth/verify-email
   * Verifies email token and advances account_status to pending_approval.
   */
  function verifyEmail(req, res) {
    const rawToken =
      (req.query && typeof req.query.token === "string" && req.query.token.trim()) ||
      (req.body && typeof req.body.token === "string" && req.body.token.trim()) ||
      "";

    if (!rawToken) {
      return res.status(400).json({ error: "Verification token is required." });
    }

    const tokenHash = hashToken(rawToken);
    const profile = db
      .prepare(
        `SELECT id, email, email_verified, account_status, verification_expires_at
         FROM profiles
         WHERE verification_token_hash = ?`
      )
      .get(tokenHash);

    if (!profile) {
      return res.status(400).json({ error: "Invalid or already used verification token." });
    }

    if (profile.email_verified === 1) {
      return res.status(200).json({
        message: "Email is already verified.",
        email: profile.email,
        account_status: profile.account_status,
      });
    }

    if (
      profile.verification_expires_at &&
      new Date(profile.verification_expires_at).getTime() < Date.now()
    ) {
      return res.status(400).json({
        error: "Verification token has expired. Please request a new verification link.",
      });
    }

    db.prepare(
      `UPDATE profiles
       SET email_verified = 1,
           account_status = 'pending_approval',
           verification_token_hash = NULL,
           verification_expires_at = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).run(profile.id);

    return res.status(200).json({
      message: "Email verified successfully. Your account is now awaiting admin approval.",
      email: profile.email,
      email_verified: true,
      account_status: "pending_approval",
    });
  }

  /**
   * POST /api/auth/resend-verification
   * Issues a fresh verification token for an unverified cadet profile.
   */
  function resendVerification(req, res) {
    const email =
      req.body && typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    if (!email) {
      return res.status(400).json({ error: "Email is required." });
    }

    const profile = db
      .prepare("SELECT id, email, email_verified FROM profiles WHERE lower(email) = ?")
      .get(email);

    if (!profile) {
      // Avoid user enumeration; return generic 200 message
      return res.status(200).json({
        message: "If an unverified account exists for that email, a verification link was issued.",
      });
    }

    if (profile.email_verified === 1) {
      return res.status(400).json({ error: "Email is already verified." });
    }

    const { rawToken, tokenHash } = createVerificationToken();
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();

    db.prepare(
      `UPDATE profiles
       SET verification_token_hash = ?,
           verification_expires_at = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).run(tokenHash, expiresAt, profile.id);

    const payload = {
      message: "Verification link re-issued.",
    };
    const devPreview = buildDevVerificationPreview(req, rawToken);
    if (devPreview) {
      payload.dev_verification = devPreview;
    }
    return res.status(200).json(payload);
  }

  /**
   * POST /api/auth/login
   * Verifies email + password, enforces verified & non-suspended status, and issues JWT.
   */
  function login(req, res) {
    const email =
      req.body && typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    const password =
      req.body && typeof req.body.password === "string" ? req.body.password : "";

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }

    const profile = db
      .prepare(
        `SELECT id, email, password_hash, role, account_status, email_verified, avatar_emoji
         FROM profiles
         WHERE lower(email) = ?`
      )
      .get(email);

    if (!profile || !verifyPassword(password, profile.password_hash)) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    if (profile.account_status === "deactivated" || profile.account_status === "suspended") {
      return res.status(403).json({ error: "Your account is deactivated or suspended." });
    }

    if (profile.email_verified !== 1) {
      return res.status(403).json({
        error: "Please verify your email address before logging in.",
        code: "EMAIL_NOT_VERIFIED",
      });
    }

    const token = signAuthToken({ sub: profile.id, role: profile.role });
    let displayName = profile.email;
    let registerNumber = null;
    if (profile.role === "cadet") {
      const cad = db
        .prepare("SELECT full_name, register_number FROM cadets WHERE profile_id = ?")
        .get(profile.id);
      if (cad) {
        displayName = cad.full_name;
        registerNumber = cad.register_number;
      }
    }

    return res.status(200).json({
      message: "Login successful.",
      token,
      user: {
        id: profile.id,
        email: profile.email,
        display_name: displayName,
        register_number: registerNumber,
        role: profile.role,
        account_status: profile.account_status,
        email_verified: true,
        avatar_emoji: profile.avatar_emoji || "🎖️",
      },
    });
  }

  const ALLOWED_EMOJIS = [
    "🎖️",
    "🪖",
    "🛡️",
    "🦅",
    "⭐",
    "🦁",
    "🔥",
    "🎯",
    "🧑‍🎓",
    "👩‍🎓",
    "🧑‍✈️",
    "🚀",
    "⚡",
    "🏆",
    "🧭",
    "🫡",
  ];

  function getMe(req, res) {
    let cadet = null;
    if (req.user.role === "cadet") {
      cadet = db
        .prepare(
          "SELECT id, full_name, register_number, department, shift, year, approval_status FROM cadets WHERE profile_id = ?"
        )
        .get(req.user.id);
    }
    return res.status(200).json({
      user: {
        ...req.user,
        display_name: cadet ? cadet.full_name : req.user.email,
        register_number: cadet ? cadet.register_number : null,
      },
      cadet,
      allowed_emojis: ALLOWED_EMOJIS,
    });
  }

  function updateProfileEmoji(req, res) {
    const emoji =
      req.body && typeof req.body.avatar_emoji === "string"
        ? req.body.avatar_emoji.trim()
        : "";

    if (!ALLOWED_EMOJIS.includes(emoji)) {
      return res.status(400).json({
        error: "Please choose one of the supported profile emojis.",
        allowed_emojis: ALLOWED_EMOJIS,
      });
    }

    db.prepare(
      `UPDATE profiles
       SET avatar_emoji = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).run(emoji, req.user.id);

    return res.status(200).json({
      message: "Profile emoji updated.",
      avatar_emoji: emoji,
    });
  }

  function changePassword(req, res) {
    const currentPassword =
      req.body && typeof req.body.current_password === "string"
        ? req.body.current_password
        : "";
    const newPassword =
      req.body && typeof req.body.new_password === "string"
        ? req.body.new_password
        : "";

    if (!currentPassword || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({
        error: "Current password and a new password (8–128 characters) are required.",
      });
    }

    const row = db
      .prepare("SELECT password_hash FROM profiles WHERE id = ?")
      .get(req.user.id);

    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      return res.status(401).json({ error: "Current password is incorrect." });
    }

    const nextHash = hashPassword(newPassword);
    db.prepare(
      `UPDATE profiles
       SET password_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).run(nextHash, req.user.id);

    return res.status(200).json({ message: "Password updated successfully." });
  }

  return {
    registerCadet,
    verifyEmail,
    resendVerification,
    login,
    getMe,
    updateProfileEmoji,
    changePassword,
  };
}

module.exports = { createAuthController };
