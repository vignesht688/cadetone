/**
 * Auth routes with rate limiting for public registration and verification endpoints.
 */

const express = require("express");
const rateLimit = require("express-rate-limit");
const { asyncHandler } = require("../utils/asyncHandler");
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

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options.rateLimitMax || 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many login attempts. Please try again later." },
  });

  router.post("/register", authLimiter, asyncHandler(controller.registerCadet));
  router.post("/login", loginLimiter, asyncHandler(controller.login));
  router.post("/logout", authLimiter, asyncHandler(controller.logout));
  router.get("/verify-email", authLimiter, asyncHandler(controller.verifyEmail));
  router.post("/verify-email", authLimiter, asyncHandler(controller.verifyEmail));
  router.post("/resend-verification", authLimiter, asyncHandler(controller.resendVerification));
  router.get("/me", authLimiter, asyncHandler(requireAuth), asyncHandler(controller.getMe));
  router.patch("/profile-emoji", authLimiter, asyncHandler(requireAuth), asyncHandler(controller.updateProfileEmoji));
  router.patch("/change-password", loginLimiter, asyncHandler(requireAuth), asyncHandler(controller.changePassword));

  return router;
}

module.exports = { createAuthRouter };
