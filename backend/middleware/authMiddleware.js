/**
 * Authentication & Role-Based Access Control Middleware.
 * Always verifies token signature and re-reads current role & status from DB.
 */

const {
  SESSION_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  parseCookies,
  verifyAuthToken,
  verifyCsrfToken,
} = require("../utils/security");

const UNSAFE_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

function extractBearerToken(req) {
  const auth = req.headers && req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  return null;
}

function createAuthMiddleware(db) {
  async function requireAuth(req, res, next) {
    try {
      const bearerToken = extractBearerToken(req);
      const cookies = parseCookies(req.headers?.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME] || null;
      const token = bearerToken || cookieToken;
      const usedCookieAuth = !bearerToken && Boolean(cookieToken);

      if (!token) {
        return res.status(401).json({ error: "Authentication required." });
      }

      if (usedCookieAuth && UNSAFE_METHODS.has(String(req.method || "").toUpperCase())) {
        const headerCsrf = req.headers["x-csrf-token"];
        const cookieCsrf = cookies[CSRF_COOKIE_NAME];
        if (!verifyCsrfToken(headerCsrf, cookieCsrf)) {
          return res.status(403).json({ error: "Invalid or missing CSRF token." });
        }
      }

      const claims = verifyAuthToken(token);
      if (!claims || !claims.sub) {
        return res.status(401).json({ error: "Invalid or expired authentication token." });
      }

      const profile = await db.get(
        `SELECT id, email, role, account_status, email_verified, avatar_emoji, token_version
         FROM profiles
         WHERE id = ?`,
        claims.sub
      );

      if (!profile) {
        return res.status(401).json({ error: "Account not found." });
      }
      if (profile.account_status === "deactivated" || profile.account_status === "suspended") {
        return res.status(403).json({ error: "Account is deactivated or suspended." });
      }
      if (!db.isTrue(profile.email_verified)) {
        return res.status(403).json({ error: "Email verification required." });
      }
      if (
        typeof claims.tv === "number" &&
        Number(profile.token_version || 1) !== claims.tv
      ) {
        return res.status(401).json({ error: "Session has expired. Please sign in again." });
      }

      req.user = {
        id: profile.id,
        email: profile.email,
        role: profile.role,
        account_status: profile.account_status,
        email_verified: true,
        avatar_emoji: profile.avatar_emoji || "🎖️",
      };
      req.authMethod = usedCookieAuth ? "cookie" : "bearer";
      return next();
    } catch (err) {
      return next(err);
    }
  }

  function requireRole(...allowedRoles) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required." });
      }
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: "Forbidden: insufficient permissions." });
      }
      return next();
    };
  }

  return { requireAuth, requireRole };
}

module.exports = { createAuthMiddleware };
