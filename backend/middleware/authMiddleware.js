/**
 * Authentication & Role-Based Access Control Middleware.
 * Always verifies token signature and re-reads current role & status from DB.
 */

const { verifyAuthToken } = require("../utils/security");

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
      const token = extractBearerToken(req);
      if (!token) {
        return res.status(401).json({ error: "Authentication required." });
      }

      const claims = verifyAuthToken(token);
      if (!claims || !claims.sub) {
        return res.status(401).json({ error: "Invalid or expired authentication token." });
      }

      const profile = await db.get(
        `SELECT id, email, role, account_status, email_verified, avatar_emoji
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

      req.user = {
        id: profile.id,
        email: profile.email,
        role: profile.role,
        account_status: profile.account_status,
        email_verified: true,
        avatar_emoji: profile.avatar_emoji || "🎖️",
      };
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
