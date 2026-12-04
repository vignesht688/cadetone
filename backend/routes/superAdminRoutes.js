/**
 * Super Admin routes — strictly protected for role='super_admin'.
 */

const express = require("express");
const { createAuthMiddleware } = require("../middleware/authMiddleware");
const { createSuperAdminController } = require("../controllers/superAdminController");

function createSuperAdminRouter(db) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(db);
  const controller = createSuperAdminController(db);

  router.use(requireAuth, requireRole("super_admin"));

  router.get("/overview", controller.getOverview);
  router.get("/admins", controller.listAdmins);
  router.post("/admins", controller.createAdmin);
  router.patch("/admins/:id", controller.updateAdminStatus);
  router.get("/cadets", controller.listCadets);
  router.delete("/cadets/:id", controller.removeCadet);
  router.patch("/cadets/:id/reactivate", controller.reactivateCadet);
  router.patch("/cadets/:id/verify-email", controller.verifyCadetEmail);
  router.get("/audit-logs", controller.listAuditLogs);

  return router;
}

module.exports = { createSuperAdminRouter };
