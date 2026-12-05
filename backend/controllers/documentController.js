/**
 * Document & Report Generation Controller (Phases 12, 13, 14).
 * Generates DOCX and PDF documents, stores them in protected storage,
 * records metadata in od_documents / attendance_reports, and enforces admin-only downloads.
 */

const crypto = require("node:crypto");
const {
  STORAGE_ROOT,
  saveDocument,
  readDocumentAuthorized,
} = require("../config/storage");
const { generateOdDocx, generateOdPdf } = require("../document-generator/odGenerator");
const {
  generateReportDocx,
  generateReportPdf,
} = require("../document-generator/reportGenerator");
const { computeSessionAttendance } = require("./attendanceController");
const { writeAuditLog } = require("./superAdminController");

function toIsoDateOnly(val) {
  if (!val) return "";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function parseJsonValue(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "string") {
    try {
      return JSON.parse(val || JSON.stringify(fallback));
    } catch {
      return fallback;
    }
  }
  return val;
}

function formatLongDateUpper(yyyyMmDd) {
  const isoDate = toIsoDateOnly(yyyyMmDd);
  if (!isoDate) return "";
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(yyyyMmDd);
  const day = d.getUTCDate();
  const suffix =
    day % 10 === 1 && day !== 11
      ? "ST"
      : day % 10 === 2 && day !== 12
      ? "ND"
      : day % 10 === 3 && day !== 13
      ? "RD"
      : "TH";
  const month = d.toLocaleString("en-US", { month: "long", timeZone: "UTC" }).toUpperCase();
  const year = d.getUTCFullYear();
  return `${day}${suffix} ${month} ${year}`;
}

function createDocumentController(db, options = {}) {
  const storageRoot = options.storageRoot || STORAGE_ROOT;

  async function generateOd(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    let eventId = typeof body.event_id === "string" ? body.event_id.trim() : "";
    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";
    const rawCadetIds = Array.isArray(body.cadet_ids) ? body.cadet_ids : [];
    let cadetIds = [...new Set(rawCadetIds.map((id) => String(id).trim()).filter(Boolean))];
    let particulars =
      typeof body.particulars === "string" && body.particulars.trim()
        ? body.particulars.trim()
        : "";
    let onDutyWording =
      typeof body.on_duty_wording === "string" ? body.on_duty_wording.trim() : "";

    // If session_id is supplied without explicit cadet_ids, auto-select all cadets
    // who completed BOTH sign-in and sign-out in that session.
    if (sessionId) {
      const sessData = await computeSessionAttendance(db, sessionId);
      if (!sessData) {
        return res.status(404).json({ error: "Attendance session not found." });
      }
      if (!eventId) {
        eventId = sessData.event.id;
      }
      if (cadetIds.length === 0) {
        cadetIds = sessData.records
          .filter((r) => Boolean(r.sign_in_at && r.sign_out_at))
          .map((r) => r.cadet_id);
        if (cadetIds.length === 0) {
          return res.status(400).json({
            error: "No cadets have completed both sign-in and sign-out in this session yet.",
          });
        }
      }
    }

    if (!eventId) {
      return res.status(400).json({ error: "event_id or session_id is required." });
    }
    if (cadetIds.length === 0) {
      return res.status(400).json({ error: "Select at least one approved cadet." });
    }
    if (cadetIds.length > 500) {
      return res.status(400).json({ error: "Cannot include more than 500 cadets in a single OD form." });
    }

    const ev = await db.get("SELECT * FROM events WHERE id = ?", eventId);
    if (!ev) {
      return res.status(404).json({ error: "Event not found." });
    }

    if (!particulars) {
      particulars = ev.default_particulars || "NCC ACTIVITY";
    }
    if (!onDutyWording) {
      onDutyWording =
        ev.default_on_duty_wording ||
        `EXEMPTION FROM ALL ACADEMIC WORKS AND REGULAR CLASSES ON ${formatLongDateUpper(ev.start_date)}`;
    }

    const placeholders = cadetIds.map(() => "?").join(", ");
    const cadets = await db.all(
      `SELECT c.id, c.full_name, c.register_number, c.department, c.shift, c.year
       FROM cadets c
       JOIN profiles p ON p.id = c.profile_id
       WHERE c.id IN (${placeholders})
         AND c.approval_status = 'approved'
         AND p.account_status = 'active'
       ORDER BY c.register_number ASC`,
      ...cadetIds
    );

    if (cadets.length !== cadetIds.length) {
      return res.status(400).json({
        error: "All selected cadets must exist, be approved, and have active accounts.",
      });
    }

    // Strict attendance gate: only cadets who completed BOTH sign-in and sign-out
    // may be included in an OD form.
    let completedSet;
    if (sessionId) {
      const rows = await db.all(
        `SELECT cadet_id
         FROM attendance_logs
         WHERE session_id = ?
           AND action IN ('sign_in', 'sign_out')
         GROUP BY cadet_id
         HAVING SUM(CASE WHEN action = 'sign_in' THEN 1 ELSE 0 END) >= 1
            AND SUM(CASE WHEN action = 'sign_out' THEN 1 ELSE 0 END) >= 1`,
        sessionId
      );
      completedSet = new Set(rows.map((r) => r.cadet_id));
    } else {
      const rows = await db.all(
        `SELECT l.cadet_id
         FROM attendance_logs l
         JOIN attendance_sessions s ON s.id = l.session_id
         WHERE s.event_id = ?
           AND l.action IN ('sign_in', 'sign_out')
         GROUP BY l.cadet_id, l.session_id
         HAVING SUM(CASE WHEN l.action = 'sign_in' THEN 1 ELSE 0 END) >= 1
            AND SUM(CASE WHEN l.action = 'sign_out' THEN 1 ELSE 0 END) >= 1`,
        eventId
      );
      completedSet = new Set(rows.map((r) => r.cadet_id));
    }

    const incompleteCadets = cadets.filter((c) => !completedSet.has(c.id));
    if (incompleteCadets.length > 0) {
      const regList = incompleteCadets.map((c) => c.register_number).join(", ");
      return res.status(400).json({
        error: `Only cadets who completed both sign-in and sign-out can be added to the OD form. Incomplete: ${regList}`,
        incomplete_register_numbers: incompleteCadets.map((c) => c.register_number),
      });
    }

    const docId = crypto.randomUUID();
    const [docxBuffer, pdfBuffer] = await Promise.all([
      generateOdDocx({ cadets, particulars, onDutyWording }),
      generateOdPdf({ cadets, particulars, onDutyWording }),
    ]);

    const docxStoragePath = await saveDocument("od-documents", `od-${docId}.docx`, docxBuffer, storageRoot);
    const pdfStoragePath = await saveDocument("od-documents", `od-${docId}.pdf`, pdfBuffer, storageRoot);

    try {
      await db.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO od_documents (
            id, event_id, particulars, on_duty_wording,
            selected_cadets_snapshot, docx_storage_path, pdf_storage_path, generated_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          docId,
          eventId,
          particulars,
          onDutyWording,
          JSON.stringify(cadets),
          docxStoragePath,
          pdfStoragePath,
          req.user.id
        );

        await writeAuditLog(tx, {
          actorId: req.user.id,
          action: "generate_od_document",
          targetTable: "od_documents",
          targetId: docId,
          reason: `Generated OD form for ${cadets.length} cadet(s)`,
          details: { event_id: eventId, cadet_count: cadets.length },
        });
      });
    } catch {
      return res.status(500).json({ error: "Failed to save OD document record." });
    }

    return res.status(201).json({
      message: `Combined OD Form generated for ${cadets.length} cadet(s).`,
      document: {
        id: docId,
        event_id: eventId,
        event_name: ev.event_name,
        particulars,
        on_duty_wording: onDutyWording,
        cadet_count: cadets.length,
        docx_download_url: `/api/admin/documents/download/od/${docId}/docx`,
        pdf_download_url: `/api/admin/documents/download/od/${docId}/pdf`,
      },
    });
  }

  async function listOdDocuments(_req, res) {
    const rows = await db.all(
      `SELECT d.*, e.event_name, p.email AS generated_by_email
       FROM od_documents d
       JOIN events e ON e.id = d.event_id
       LEFT JOIN profiles p ON p.id = d.generated_by
       ORDER BY d.generated_at DESC
       LIMIT 50`
    );

    return res.status(200).json({
      documents: rows.map((r) => {
        const snapshot = parseJsonValue(r.selected_cadets_snapshot, []);
        return {
          id: r.id,
          event_id: r.event_id,
          event_name: r.event_name,
          particulars: r.particulars,
          on_duty_wording: r.on_duty_wording,
          cadet_count: snapshot.length,
          generated_by_email: r.generated_by_email,
          generated_at: r.generated_at,
          docx_download_url: `/api/admin/documents/download/od/${r.id}/docx`,
          pdf_download_url: `/api/admin/documents/download/od/${r.id}/pdf`,
        };
      }),
    });
  }

  async function generateReport(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";

    if (!sessionId) {
      return res.status(400).json({ error: "session_id is required." });
    }

    const data = await computeSessionAttendance(db, sessionId);
    if (!data) {
      return res.status(404).json({ error: "Attendance session not found." });
    }

    const reportId = crypto.randomUUID();
    const generatedAt = new Date().toISOString();

    const [docxBuffer, pdfBuffer] = await Promise.all([
      generateReportDocx({
        ...data,
        generatedByEmail: req.user.email,
        generatedAt,
      }),
      generateReportPdf({
        ...data,
        generatedByEmail: req.user.email,
        generatedAt,
      }),
    ]);

    const docxStoragePath = await saveDocument(
      "attendance-reports",
      `report-${reportId}.docx`,
      docxBuffer,
      storageRoot
    );
    const pdfStoragePath = await saveDocument(
      "attendance-reports",
      `report-${reportId}.pdf`,
      pdfBuffer,
      storageRoot
    );

    const summarySnapshot = {
      event_name: data.event.event_name,
      session_name: data.session.session_name,
      session_date: toIsoDateOnly(data.session.session_date),
      ...data.summary,
    };

    try {
      await db.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO attendance_reports (
            id, session_id, summary_snapshot, docx_storage_path, pdf_storage_path, generated_by, generated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          reportId,
          sessionId,
          JSON.stringify(summarySnapshot),
          docxStoragePath,
          pdfStoragePath,
          req.user.id,
          generatedAt
        );

        await writeAuditLog(tx, {
          actorId: req.user.id,
          action: "generate_attendance_report",
          targetTable: "attendance_reports",
          targetId: reportId,
          reason: `Generated attendance report for ${data.event.event_name} - ${data.session.session_name}`,
          details: summarySnapshot,
        });
      });
    } catch {
      return res.status(500).json({ error: "Failed to save attendance report record." });
    }

    return res.status(201).json({
      message: "Attendance report generated.",
      report: {
        id: reportId,
        session_id: sessionId,
        summary: summarySnapshot,
        generated_by_email: req.user.email,
        generated_at: generatedAt,
        docx_download_url: `/api/admin/documents/download/report/${reportId}/docx`,
        pdf_download_url: `/api/admin/documents/download/report/${reportId}/pdf`,
      },
    });
  }

  async function listReports(_req, res) {
    const rows = await db.all(
      `SELECT r.*, p.email AS generated_by_email
       FROM attendance_reports r
       LEFT JOIN profiles p ON p.id = r.generated_by
       ORDER BY r.generated_at DESC
       LIMIT 50`
    );

    return res.status(200).json({
      reports: rows.map((r) => ({
        id: r.id,
        session_id: r.session_id,
        summary: parseJsonValue(r.summary_snapshot, {}),
        generated_by_email: r.generated_by_email,
        generated_at: r.generated_at,
        docx_download_url: `/api/admin/documents/download/report/${r.id}/docx`,
        pdf_download_url: `/api/admin/documents/download/report/${r.id}/pdf`,
      })),
    });
  }

  async function downloadDocument(req, res) {
    const { type, id, format } = req.params;
    if (!["od", "report"].includes(type)) {
      return res.status(400).json({ error: "Invalid document type." });
    }
    if (!["docx", "pdf"].includes(format)) {
      return res.status(400).json({ error: "Format must be docx or pdf." });
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || "")) {
      return res.status(400).json({ error: "Invalid document ID." });
    }

    const row =
      type === "od"
        ? await db.get("SELECT docx_storage_path, pdf_storage_path FROM od_documents WHERE id = ?", id)
        : await db.get(
            "SELECT docx_storage_path, pdf_storage_path FROM attendance_reports WHERE id = ?",
            id
          );

    if (!row) {
      return res.status(404).json({ error: "Document not found." });
    }

    const storageKey = format === "docx" ? row.docx_storage_path : row.pdf_storage_path;
    if (!storageKey) {
      return res.status(404).json({ error: "Requested file format is not available." });
    }

    let fileBuf;
    try {
      fileBuf = await readDocumentAuthorized(storageKey, req.user.role, storageRoot);
    } catch (err) {
      return res.status(err.statusCode || 404).json({ error: err.message });
    }

    const mime =
      format === "docx"
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : "application/pdf";
    const downloadName = type === "od" ? `NCC-OD-Form-${id}.${format}` : `NCC-Attendance-Report-${id}.${format}`;

    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Disposition", `attachment; filename="${downloadName}"`);
    return res.status(200).send(fileBuf);
  }

  return {
    generateOd,
    listOdDocuments,
    generateReport,
    listReports,
    downloadDocument,
  };
}

module.exports = { createDocumentController };
