/**
 * Super Admin routes — strictly protected for role='super_admin'.
 */

const express = require("express");
const { asyncHandler } = require("../utils/asyncHandler");
const { createAuthMiddleware } = require("../middleware/authMiddleware");
const { createSuperAdminController } = require("../controllers/superAdminController");

function createSuperAdminRouter(db) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(db);
  const controller = createSuperAdminController(db);

  router.use(asyncHandler(requireAuth), requireRole("super_admin"));

  router.get("/overview", asyncHandler(controller.getOverview));
  router.get("/admins", asyncHandler(controller.listAdmins));
  router.post("/admins", asyncHandler(controller.createAdmin));
  router.patch("/admins/:id", asyncHandler(controller.updateAdminStatus));
  router.get("/cadets", asyncHandler(controller.listCadets));
  router.delete("/cadets/:id", asyncHandler(controller.removeCadet));
  router.patch("/cadets/:id/reactivate", asyncHandler(controller.reactivateCadet));
  router.patch("/cadets/:id/verify-email", asyncHandler(controller.verifyCadetEmail));
  router.get("/audit-logs", asyncHandler(controller.listAuditLogs));

  return router;
}

module.exports = { createSuperAdminRouter };
