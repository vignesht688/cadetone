/**
 * Admin routes — accessible to role='admin' and role='super_admin'.
 */

const express = require("express");
const { asyncHandler } = require("../utils/asyncHandler");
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

  router.use(asyncHandler(requireAuth), requireRole("admin", "super_admin"));

  router.get("/overview", asyncHandler(cadetCtrl.getOverview));
  router.get("/cadets", asyncHandler(cadetCtrl.listCadets));
  router.patch("/cadets/:id", asyncHandler(cadetCtrl.updateCadet));
  router.patch("/cadets/:id/face-status", asyncHandler(cadetCtrl.manageFaceStatus));

  // Phase 9: Events & Sessions
  router.get("/events", asyncHandler(eventCtrl.listEvents));
  router.post("/events", asyncHandler(eventCtrl.createEvent));
  router.post("/events/:id/sessions", asyncHandler(eventCtrl.createSession));
  router.patch("/sessions/:id", asyncHandler(eventCtrl.updateSessionStatus));

  // Phase 10 & 11: Face Verification & Attendance Sign-in / Sign-out
  router.post("/face/verify", asyncHandler(faceCtrl.verifyFace));
  router.get("/sessions/:id/attendance", asyncHandler(attendanceCtrl.getSessionAttendance));
  router.post("/attendance/sign-in", asyncHandler(attendanceCtrl.recordSignIn));
  router.post("/attendance/sign-out", asyncHandler(attendanceCtrl.recordSignOut));
  router.post("/attendance/correction", asyncHandler(attendanceCtrl.recordCorrection));

  // Phases 12, 13, 14: Combined OD Form, Attendance Reports & Protected Downloads
  router.get("/od", asyncHandler(docCtrl.listOdDocuments));
  router.post("/od/generate", asyncHandler(docCtrl.generateOd));
  router.get("/reports", asyncHandler(docCtrl.listReports));
  router.post("/reports/generate", asyncHandler(docCtrl.generateReport));
  router.get("/documents/download/:type/:id/:format", asyncHandler(docCtrl.downloadDocument));

  return router;
}

module.exports = { createAdminRouter };
