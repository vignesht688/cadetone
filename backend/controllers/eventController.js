/**
 * Admin Event & Attendance Session Controller (Phase 9).
 * Accessible to role='admin' and role='super_admin'.
 */

const crypto = require("node:crypto");
const { writeAuditLog } = require("./superAdminController");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function createEventController(db) {
  function listEvents(_req, res) {
    const events = db
      .prepare(
        `SELECT e.*, p.email AS created_by_email
         FROM events e
         LEFT JOIN profiles p ON p.id = e.created_by
         ORDER BY e.start_date DESC, e.created_at DESC`
      )
      .all();

    const sessions = db
      .prepare(
        `SELECT s.*, p.email AS created_by_email
         FROM attendance_sessions s
         LEFT JOIN profiles p ON p.id = s.created_by
         ORDER BY s.session_date ASC, s.created_at ASC`
      )
      .all();

    const sessionsByEvent = new Map();
    for (const s of sessions) {
      if (!sessionsByEvent.has(s.event_id)) {
        sessionsByEvent.set(s.event_id, []);
      }
      sessionsByEvent.get(s.event_id).push(s);
    }

    return res.status(200).json({
      events: events.map((ev) => ({
        ...ev,
        sessions: sessionsByEvent.get(ev.id) || [],
      })),
    });
  }

  function createEvent(req, res) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const eventName = typeof body.event_name === "string" ? body.event_name.trim() : "";
    const location = typeof body.location === "string" ? body.location.trim() : "";
    const startDate = typeof body.start_date === "string" ? body.start_date.trim() : "";
    const endDate = typeof body.end_date === "string" ? body.end_date.trim() : "";
    const defaultParticulars =
      typeof body.default_particulars === "string" && body.default_particulars.trim()
        ? body.default_particulars.trim()
        : "NCC ACTIVITY";
    const defaultOnDutyWording =
      typeof body.default_on_duty_wording === "string"
        ? body.default_on_duty_wording.trim()
        : null;

    if (eventName.length < 2 || eventName.length > 160) {
      return res.status(400).json({ error: "Event name must be 2–160 characters." });
    }
    if (location.length < 2 || location.length > 160) {
      return res.status(400).json({ error: "Location must be 2–160 characters." });
    }
    if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) {
      return res.status(400).json({ error: "start_date and end_date must be YYYY-MM-DD." });
    }
    if (endDate < startDate) {
      return res.status(400).json({ error: "end_date cannot be earlier than start_date." });
    }

    const id = crypto.randomUUID();
    db.exec("BEGIN");
    try {
      db.prepare(
        `INSERT INTO events (
          id, event_name, location, start_date, end_date,
          default_particulars, default_on_duty_wording, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        eventName,
        location,
        startDate,
        endDate,
        defaultParticulars,
        defaultOnDutyWording,
        req.user.id
      );

      writeAuditLog(db, {
        actorId: req.user.id,
        action: "create_event",
        targetTable: "events",
        targetId: id,
        reason: `Created event: ${eventName}`,
        details: { event_name: eventName, location, start_date: startDate, end_date: endDate },
      });

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to create event." });
    }

    const created = db.prepare("SELECT * FROM events WHERE id = ?").get(id);
    return res.status(201).json({
      message: "Event created successfully.",
      event: { ...created, sessions: [] },
    });
  }

  function createSession(req, res) {
    const eventId = req.params.id;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionName =
      typeof body.session_name === "string" ? body.session_name.trim() : "";
    const sessionDate =
      typeof body.session_date === "string" ? body.session_date.trim() : "";
    const sessionStatus =
      typeof body.session_status === "string" ? body.session_status.trim() : "scheduled";

    const ev = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
    if (!ev) {
      return res.status(404).json({ error: "Event not found." });
    }

    if (sessionName.length < 2 || sessionName.length > 80) {
      return res.status(400).json({ error: "session_name must be 2–80 characters." });
    }
    if (!DATE_RE.test(sessionDate)) {
      return res.status(400).json({ error: "session_date must be YYYY-MM-DD." });
    }
    if (sessionDate < ev.start_date || sessionDate > ev.end_date) {
      return res.status(400).json({
        error: `session_date must be between ${ev.start_date} and ${ev.end_date}.`,
      });
    }
    if (!["scheduled", "open", "closed"].includes(sessionStatus)) {
      return res.status(400).json({ error: "Invalid session_status." });
    }

    const dup = db
      .prepare(
        "SELECT id FROM attendance_sessions WHERE event_id = ? AND lower(session_name) = ? AND session_date = ?"
      )
      .get(eventId, sessionName.toLowerCase(), sessionDate);
    if (dup) {
      return res.status(409).json({
        error: "A session with that name and date already exists for this event.",
      });
    }

    const id = crypto.randomUUID();
    db.exec("BEGIN");
    try {
      db.prepare(
        `INSERT INTO attendance_sessions (
          id, event_id, session_name, session_date, session_status, created_by
        ) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, eventId, sessionName, sessionDate, sessionStatus, req.user.id);

      writeAuditLog(db, {
        actorId: req.user.id,
        action: "create_session",
        targetTable: "attendance_sessions",
        targetId: id,
        reason: `Created session ${sessionName} (${sessionDate})`,
        details: { event_id: eventId, session_name: sessionName, session_date: sessionDate },
      });

      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      if (String(err.message).includes("UNIQUE")) {
        return res.status(409).json({ error: "Duplicate session for event and date." });
      }
      return res.status(500).json({ error: "Failed to create session." });
    }

    const created = db.prepare("SELECT * FROM attendance_sessions WHERE id = ?").get(id);
    return res.status(201).json({
      message: "Attendance session created.",
      session: created,
    });
  }

  function updateSessionStatus(req, res) {
    const sessionId = req.params.id;
    const status =
      req.body && typeof req.body.session_status === "string"
        ? req.body.session_status.trim()
        : "";

    if (!["scheduled", "open", "closed"].includes(status)) {
      return res.status(400).json({
        error: "session_status must be 'scheduled', 'open', or 'closed'.",
      });
    }

    const existing = db
      .prepare("SELECT * FROM attendance_sessions WHERE id = ?")
      .get(sessionId);
    if (!existing) {
      return res.status(404).json({ error: "Attendance session not found." });
    }

    db.exec("BEGIN");
    try {
      db.prepare(
        `UPDATE attendance_sessions
         SET session_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(status, sessionId);

      writeAuditLog(db, {
        actorId: req.user.id,
        action: "update_session_status",
        targetTable: "attendance_sessions",
        targetId: sessionId,
        reason: `Changed session status from ${existing.session_status} to ${status}`,
        details: { previous: existing.session_status, next: status },
      });

      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      return res.status(500).json({ error: "Failed to update session status." });
    }

    return res.status(200).json({
      message: `Session status updated to ${status}.`,
      session: { ...existing, session_status: status },
    });
  }

  return {
    listEvents,
    createEvent,
    createSession,
    updateSessionStatus,
  };
}

module.exports = { createEventController };
