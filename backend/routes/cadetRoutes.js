/**
 * Cadet routes — restricted strictly to authenticated cadets reading their own record.
 */

const express = require("express");
const { asyncHandler } = require("../utils/asyncHandler");
const { createAuthMiddleware } = require("../middleware/authMiddleware");
const { createCadetController } = require("../controllers/cadetController");

function createCadetRouter(db) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(db);
  const controller = createCadetController(db);

  router.get("/me", asyncHandler(requireAuth), requireRole("cadet"), asyncHandler(controller.getOwnProfile));

  return router;
}

module.exports = { createCadetRouter };
