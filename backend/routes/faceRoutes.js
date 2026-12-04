/**
 * Cadet Face Enrollment routes (/api/face/*).
 */

const express = require("express");
const rateLimit = require("express-rate-limit");
const { asyncHandler } = require("../utils/asyncHandler");
const { createAuthMiddleware } = require("../middleware/authMiddleware");
const { createFaceController } = require("../controllers/faceController");

function createFaceRouter(db, options = {}) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(db);
  const controller = createFaceController(db);

  const faceLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options.rateLimitMax || 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many face requests. Please try again later." },
  });

  router.post(
    "/enroll",
    faceLimiter,
    asyncHandler(requireAuth),
    requireRole("cadet"),
    asyncHandler(controller.enrollFace)
  );

  return router;
}

module.exports = { createFaceRouter };
