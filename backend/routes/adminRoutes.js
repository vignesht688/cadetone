/**
 * Admin routes — accessible to role='admin' and role='super_admin'.
 */

const express = require("express");
const { createAuthMiddleware } = require("../middleware/authMiddleware");
const { createAdminCadetController } = require("../controllers/adminCadetController");
const { createEventController } = require("../controllers/eventController");
const { createAttendanceController } = require("../controllers/attendanceController");
const { createFaceController } = require("../controllers/faceController");
const { createDocumentController } = require("../controllers/documentController");

function createAdminRouter(db, options = {}) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(db);
  const cadetCtrl = createAdminCadetController(db);
  const eventCtrl = createEventController(db);
  const attendanceCtrl = createAttendanceController(db);
  const faceCtrl = createFaceController(db);
  const docCtrl = createDocumentController(db, options);

  router.use(requireAuth, requireRole("admin", "super_admin"));

  router.get("/overview", cadetCtrl.getOverview);
  router.get("/cadets", cadetCtrl.listCadets);
  router.patch("/cadets/:id", cadetCtrl.updateCadet);
  router.patch("/cadets/:id/face-status", cadetCtrl.manageFaceStatus);

  // Phase 9: Events & Sessions
  router.get("/events", eventCtrl.listEvents);
  router.post("/events", eventCtrl.createEvent);
  router.post("/events/:id/sessions", eventCtrl.createSession);
  router.patch("/sessions/:id", eventCtrl.updateSessionStatus);

  // Phase 10 & 11: Face Verification & Attendance Sign-in / Sign-out
  router.post("/face/verify", faceCtrl.verifyFace);
  router.get("/sessions/:id/attendance", attendanceCtrl.getSessionAttendance);
  router.post("/attendance/sign-in", attendanceCtrl.recordSignIn);
  router.post("/attendance/sign-out", attendanceCtrl.recordSignOut);
  router.post("/attendance/correction", attendanceCtrl.recordCorrection);

  // Phases 12, 13, 14: Combined OD Form, Attendance Reports & Protected Downloads
  router.get("/od", docCtrl.listOdDocuments);
  router.post("/od/generate", docCtrl.generateOd);
  router.get("/reports", docCtrl.listReports);
  router.post("/reports/generate", docCtrl.generateReport);
  router.get("/documents/download/:type/:id/:format", docCtrl.downloadDocument);

  return router;
}

module.exports = { createAdminRouter };
