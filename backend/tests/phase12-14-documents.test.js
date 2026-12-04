const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { createDatabase } = require("../config/db");
const { createApp } = require("../app");
const { provisionSuperAdmin } = require("../services/superAdminService");

function startTestServer() {
  const db = createDatabase(":memory:");
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cadetone-docs-"));
  const app = createApp(db, { rateLimitMax: 200, storageRoot });
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        db,
        server,
        storageRoot,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((res) => {
            if (typeof server.closeAllConnections === "function") {
              server.closeAllConnections();
            }
            server.close(() => {
              db.close();
              fs.rmSync(storageRoot, { recursive: true, force: true });
              res();
            });
          }),
      });
    });
  });
}

async function seedFixture(ctx) {
  await provisionSuperAdmin(ctx.db, {
    email: "super@srcas.ac.in",
    password: "SuperPassword#2026",
  });
  const superAuth = await (
    await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "super@srcas.ac.in", password: "SuperPassword#2026" }),
    })
  ).json();

  const cadetDefs = [
    {
      full_name: "AKASH S",
      register_number: "24104070",
      department: "BCOM CA",
      shift: "II",
      year: "III",
      email: "akash@srcas.ac.in",
      password: "Password1234",
    },
    {
      full_name: "ANBUSELVAM P",
      register_number: "24115002",
      department: "BSC MATHS",
      shift: "I",
      year: "III",
      email: "anbu@srcas.ac.in",
      password: "Password1234",
    },
  ];

  const cadetIds = [];
  let firstCadetToken = null;
  for (const def of cadetDefs) {
    const r = await (
      await fetch(`${ctx.baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(def),
      })
    ).json();
    await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: r.dev_verification.token }),
    });
    await fetch(`${ctx.baseUrl}/api/admin/cadets/${r.cadet.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ approval_status: "approved", reason: "Approved" }),
    });
    if (!firstCadetToken) {
      const login = await (
        await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: def.email, password: def.password }),
        })
      ).json();
      firstCadetToken = login.token;
    }
    cadetIds.push(r.cadet.id);
  }

  const ev = await (
    await fetch(`${ctx.baseUrl}/api/admin/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({
        event_name: "NCC Parade",
        location: "College Ground",
        start_date: "2026-12-04",
        end_date: "2026-12-04",
      }),
    })
  ).json();

  const sess = await (
    await fetch(`${ctx.baseUrl}/api/admin/events/${ev.event.id}/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({
        session_name: "Morning",
        session_date: "2026-12-04",
        session_status: "open",
      }),
    })
  ).json();

  // Sign in both cadets, sign out only first cadet
  await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
    body: JSON.stringify({ session_id: sess.session.id, cadet_id: cadetIds[0] }),
  });
  await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-out`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
    body: JSON.stringify({ session_id: sess.session.id, cadet_id: cadetIds[0] }),
  });
  await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
    body: JSON.stringify({ session_id: sess.session.id, cadet_id: cadetIds[1] }),
  });

  return {
    adminToken: superAuth.token,
    cadetToken: firstCadetToken,
    eventId: ev.event.id,
    sessionId: sess.session.id,
    cadetIds,
  };
}

test("Phases 12-14: generates combined OD Form & Attendance Report in DOCX/PDF with protected downloads", async () => {
  const ctx = await startTestServer();
  try {
    const fx = await seedFixture(ctx);

    // Attempting to include a cadet who only signed in (did NOT sign out) MUST fail (400)
    const incompleteTry = await fetch(`${ctx.baseUrl}/api/admin/od/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fx.adminToken}`,
      },
      body: JSON.stringify({
        event_id: fx.eventId,
        session_id: fx.sessionId,
        cadet_ids: fx.cadetIds,
        particulars: "NCC PARADE",
        on_duty_wording: "EXEMPTION FROM ALL ACADEMIC WORKS AND REGULAR CLASSES ON 4TH DECEMBER 2026",
      }),
    });
    assert.equal(incompleteTry.status, 400);
    const incompleteJson = await incompleteTry.json();
    assert.match(incompleteJson.error, /24115002/);

    // Generate combined OD Form for cadet who completed BOTH sign-in and sign-out (Phase 12)
    const odRes = await fetch(`${ctx.baseUrl}/api/admin/od/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fx.adminToken}`,
      },
      body: JSON.stringify({
        event_id: fx.eventId,
        session_id: fx.sessionId,
        cadet_ids: [fx.cadetIds[0]],
        particulars: "NCC PARADE",
        on_duty_wording: "EXEMPTION FROM ALL ACADEMIC WORKS AND REGULAR CLASSES ON 4TH DECEMBER 2026",
      }),
    });
    assert.equal(odRes.status, 201);
    const odJson = await odRes.json();
    assert.equal(odJson.document.cadet_count, 1);

    // Download OD DOCX (admin authorized)
    const odDocxRes = await fetch(`${ctx.baseUrl}${odJson.document.docx_download_url}`, {
      headers: { Authorization: `Bearer ${fx.adminToken}` },
    });
    assert.equal(odDocxRes.status, 200);
    assert.match(odDocxRes.headers.get("content-type"), /wordprocessingml/);
    const odDocxBuf = Buffer.from(await odDocxRes.arrayBuffer());
    assert.equal(odDocxBuf.subarray(0, 2).toString("utf8"), "PK"); // Valid ZIP/DOCX container

    // Download OD PDF (admin authorized)
    const odPdfRes = await fetch(`${ctx.baseUrl}${odJson.document.pdf_download_url}`, {
      headers: { Authorization: `Bearer ${fx.adminToken}` },
    });
    assert.equal(odPdfRes.status, 200);
    assert.equal(odPdfRes.headers.get("content-type"), "application/pdf");
    const odPdfBuf = Buffer.from(await odPdfRes.arrayBuffer());
    assert.equal(odPdfBuf.subarray(0, 5).toString("utf8"), "%PDF-");

    // Generate Attendance Report (Phase 13)
    const repRes = await fetch(`${ctx.baseUrl}/api/admin/reports/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fx.adminToken}`,
      },
      body: JSON.stringify({ session_id: fx.sessionId }),
    });
    assert.equal(repRes.status, 201);
    const repJson = await repRes.json();
    assert.equal(repJson.report.summary.signed_in_count, 2);
    assert.equal(repJson.report.summary.signed_out_count, 1);
    assert.equal(repJson.report.summary.missing_sign_out_count, 1);

    // Download Report DOCX & PDF
    const repDocx = await fetch(`${ctx.baseUrl}${repJson.report.docx_download_url}`, {
      headers: { Authorization: `Bearer ${fx.adminToken}` },
    });
    assert.equal(repDocx.status, 200);
    const repDocxBuf = Buffer.from(await repDocx.arrayBuffer());
    assert.equal(repDocxBuf.subarray(0, 2).toString("utf8"), "PK");

    const repPdf = await fetch(`${ctx.baseUrl}${repJson.report.pdf_download_url}`, {
      headers: { Authorization: `Bearer ${fx.adminToken}` },
    });
    assert.equal(repPdf.status, 200);
    const repPdfBuf = Buffer.from(await repPdf.arrayBuffer());
    assert.equal(repPdfBuf.subarray(0, 5).toString("utf8"), "%PDF-");

    // Cadet & unauthenticated downloads MUST be blocked (Phase 14)
    const unauthTry = await fetch(`${ctx.baseUrl}${odJson.document.docx_download_url}`);
    assert.equal(unauthTry.status, 401);
    await unauthTry.arrayBuffer();

    const cadetTry = await fetch(`${ctx.baseUrl}${repJson.report.pdf_download_url}`, {
      headers: { Authorization: `Bearer ${fx.cadetToken}` },
    });
    assert.equal(cadetTry.status, 403);
    await cadetTry.arrayBuffer();

    // One-click session-based OD generation automatically includes ONLY cadets who both signed in AND signed out
    const autoOdRes = await fetch(`${ctx.baseUrl}/api/admin/od/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fx.adminToken}`,
      },
      body: JSON.stringify({ session_id: fx.sessionId }),
    });
    assert.equal(autoOdRes.status, 201);
    const autoOdJson = await autoOdRes.json();
    assert.equal(autoOdJson.document.cadet_count, 1);
    assert.match(autoOdJson.document.on_duty_wording, /4TH DECEMBER 2026/);
  } finally {
    await ctx.close();
  }
});
