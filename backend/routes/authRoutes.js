/**
 * Auth routes with rate limiting for public registration and verification endpoints.
 */

const express = require("express");
const rateLimit = require("express-rate-limit");
const { createAuthController } = require("../controllers/authController");
const { createAuthMiddleware } = require("../middleware/authMiddleware");

function createAuthRouter(db, options = {}) {
  const router = express.Router();
  const controller = createAuthController(db);
  const { requireAuth } = createAuthMiddleware(db);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options.rateLimitMax || 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests. Please try again later." },
  });

  router.post("/register", authLimiter, controller.registerCadet);
  router.post("/login", authLimiter, controller.login);
  router.get("/verify-email", authLimiter, controller.verifyEmail);
  router.post("/verify-email", authLimiter, controller.verifyEmail);
  router.post("/resend-verification", authLimiter, controller.resendVerification);
  router.get("/me", requireAuth, controller.getMe);
  router.patch("/profile-emoji", requireAuth, controller.updateProfileEmoji);
  router.patch("/change-password", requireAuth, controller.changePassword);

  return router;
}

module.exports = { createAuthRouter };
