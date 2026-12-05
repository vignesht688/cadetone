/**
 * Authentication & Cadet Registration Controller.
 * Supports both localhost SQLite and cloud Supabase PostgreSQL via dbClient.
 */

const crypto = require("node:crypto");
const {
  SESSION_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  DUMMY_SCRYPT_HASH,
  isValidEmail,
  isProductionEnv,
  hashPasswordAsync,
  verifyPasswordAsync,
  createVerificationToken,
  hashToken,
  signAuthToken,
  parseCookies,
  createCsrfToken,
  setSessionCookies,
  clearSessionCookies,
  verifyCsrfToken,
} = require("../utils/security");
const { validateRegistrationInput } = require("../utils/validators");

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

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

function buildDevVerificationPreview(req, rawToken) {
  if (isProductionEnv()) return undefined;
  const host = req.get("host") || `localhost:${process.env.PORT || 5000}`;
  const protocol = req.protocol || "http";
  return {
    token: rawToken,
    verify_url: `${protocol}://${host}/api/auth/verify-email?token=${encodeURIComponent(rawToken)}`,
  };
}

function createAuthController(db) {
  async function registerCadet(req, res) {
    const validation = validateRegistrationInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.errors,
      });
    }

    const { full_name, register_number, department, shift, year, email, password } =
      validation.data;

    const existingEmail = await db.get(
      "SELECT id FROM profiles WHERE lower(email) = ?",
      email
    );
    if (existingEmail) {
      return res.status(409).json({
        error: "An account with this email already exists.",
        field: "email",
      });
    }

    const existingRegNo = await db.get(
      "SELECT id FROM cadets WHERE upper(register_number) = ?",
      register_number
    );
    if (existingRegNo) {
      return res.status(409).json({
        error: "A cadet with this register number is already registered.",
        field: "register_number",
      });
    }

    const profileId = crypto.randomUUID();
    const cadetId = crypto.randomUUID();
    const passwordHash = await hashPasswordAsync(password);
    const { rawToken, tokenHash } = createVerificationToken();
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();

    try {
      await db.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO profiles (
            id, email, password_hash, role, account_status,
            email_verified, verification_token_hash, verification_expires_at
          ) VALUES (?, ?, ?, 'cadet', 'pending_verification', ?, ?, ?)`,
          profileId,
          email,
          passwordHash,
          tx.b(false),
          tokenHash,
          expiresAt
        );

        await tx.run(
          `INSERT INTO cadets (
            id, profile_id, full_name, register_number, department, shift, year, approval_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
          cadetId,
          profileId,
          full_name,
          register_number,
          department,
          shift,
          year
        );
      });
    } catch (err) {
      if (err.code === "23505" || String(err.message).includes("UNIQUE")) {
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

  async function verifyEmail(req, res) {
    const rawToken =
      (req.query && typeof req.query.token === "string" && req.query.token.trim()) ||
      (req.body && typeof req.body.token === "string" && req.body.token.trim()) ||
      "";

    if (!rawToken) {
      return res.status(400).json({ error: "Verification token is required." });
    }

    const tokenHash = hashToken(rawToken);
    const profile = await db.get(
      `SELECT id, email, email_verified, account_status, verification_expires_at
       FROM profiles
       WHERE verification_token_hash = ?`,
      tokenHash
    );

    if (!profile) {
      return res.status(400).json({ error: "Invalid or already used verification token." });
    }

    if (db.isTrue(profile.email_verified)) {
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

    await db.run(
      `UPDATE profiles
       SET email_verified = ?,
           account_status = 'pending_approval',
           verification_token_hash = NULL,
           verification_expires_at = NULL,
           updated_at = ?
       WHERE id = ?`,
      db.b(true),
      new Date().toISOString(),
      profile.id
    );

    return res.status(200).json({
      message: "Email verified successfully. Your account is now awaiting admin approval.",
      email: profile.email,
      email_verified: true,
      account_status: "pending_approval",
    });
  }

  async function resendVerification(req, res) {
    const email =
      req.body && typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "A valid email address is required." });
    }

    const profile = await db.get(
      "SELECT id, email, email_verified FROM profiles WHERE lower(email) = ?",
      email
    );

    if (!profile || db.isTrue(profile.email_verified)) {
      return res.status(200).json({
        message: "If an unverified account exists for that email, a verification link was issued.",
      });
    }

    const { rawToken, tokenHash } = createVerificationToken();
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();

    await db.run(
      `UPDATE profiles
       SET verification_token_hash = ?,
           verification_expires_at = ?,
           updated_at = ?
       WHERE id = ?`,
      tokenHash,
      expiresAt,
      new Date().toISOString(),
      profile.id
    );

    const payload = {
      message: "Verification link re-issued.",
    };
    const devPreview = buildDevVerificationPreview(req, rawToken);
    if (devPreview) {
      payload.dev_verification = devPreview;
    }
    return res.status(200).json(payload);
  }

  async function login(req, res) {
    const email =
      req.body && typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    const password =
      req.body && typeof req.body.password === "string" ? req.body.password : "";

    if (!isValidEmail(email) || !password || password.length > 128) {
      return res.status(400).json({ error: "Valid email and password are required." });
    }

    const profile = await db.get(
      `SELECT id, email, password_hash, role, account_status, email_verified, avatar_emoji, token_version
       FROM profiles
       WHERE lower(email) = ?`,
      email
    );

    const passwordValid = profile
      ? await verifyPasswordAsync(password, profile.password_hash)
      : await verifyPasswordAsync(password, DUMMY_SCRYPT_HASH).then(() => false);

    if (!profile || !passwordValid) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    if (profile.account_status === "deactivated" || profile.account_status === "suspended") {
      return res.status(403).json({ error: "Your account is deactivated or suspended." });
    }

    if (!db.isTrue(profile.email_verified)) {
      return res.status(403).json({
        error: "Please verify your email address before logging in.",
        code: "EMAIL_NOT_VERIFIED",
      });
    }

    const tokenVersion = Number(profile.token_version || 1);
    const token = signAuthToken({ sub: profile.id, role: profile.role, tv: tokenVersion });
    const csrfToken = createCsrfToken();
    setSessionCookies(req, res, token, csrfToken);

    let displayName = profile.email;
    let registerNumber = null;
    if (profile.role === "cadet") {
      const cad = await db.get(
        "SELECT full_name, register_number FROM cadets WHERE profile_id = ?",
        profile.id
      );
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

  async function getMe(req, res) {
    let cadet = null;
    if (req.user.role === "cadet") {
      cadet = await db.get(
        "SELECT id, full_name, register_number, department, shift, year, approval_status FROM cadets WHERE profile_id = ?",
        req.user.id
      );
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

  async function updateProfileEmoji(req, res) {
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

    await db.run(
      `UPDATE profiles
       SET avatar_emoji = ?, updated_at = ?
       WHERE id = ?`,
      emoji,
      new Date().toISOString(),
      req.user.id
    );

    return res.status(200).json({
      message: "Profile emoji updated.",
      avatar_emoji: emoji,
    });
  }

  async function changePassword(req, res) {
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

    const row = await db.get(
      "SELECT password_hash, role, token_version FROM profiles WHERE id = ?",
      req.user.id
    );

    if (!row || !(await verifyPasswordAsync(currentPassword, row.password_hash))) {
      return res.status(401).json({ error: "Current password is incorrect." });
    }

    const nextHash = await hashPasswordAsync(newPassword);
    const nextTokenVersion = Number(row.token_version || 1) + 1;
    await db.run(
      `UPDATE profiles
       SET password_hash = ?, token_version = ?, updated_at = ?
       WHERE id = ?`,
      nextHash,
      nextTokenVersion,
      new Date().toISOString(),
      req.user.id
    );

    const nextToken = signAuthToken({
      sub: req.user.id,
      role: row.role,
      tv: nextTokenVersion,
    });
    setSessionCookies(req, res, nextToken, createCsrfToken());

    return res.status(200).json({ message: "Password updated successfully." });
  }

  async function logout(req, res) {
    const cookies = parseCookies(req.headers?.cookie);
    if (cookies[SESSION_COOKIE_NAME]) {
      const headerCsrf = req.headers["x-csrf-token"];
      const cookieCsrf = cookies[CSRF_COOKIE_NAME];
      if (cookieCsrf && !verifyCsrfToken(headerCsrf, cookieCsrf)) {
        return res.status(403).json({ error: "Invalid or missing CSRF token." });
      }
    }
    clearSessionCookies(req, res);
    return res.status(200).json({ message: "Logged out." });
  }

  return {
    registerCadet,
    verifyEmail,
    resendVerification,
    login,
    logout,
    getMe,
    updateProfileEmoji,
    changePassword,
  };
}

module.exports = { createAuthController };
