const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { createDatabase } = require("../config/db");
const { createApp } = require("../app");
const { provisionSuperAdmin } = require("../services/superAdminService");

function startTestServer() {
  const db = createDatabase(":memory:");
  const app = createApp(db, { rateLimitMax: 200 });
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        db,
        server,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((res) => {
            server.close(() => {
              db.close();
              res();
            });
          }),
      });
    });
  });
}

async function setupAdminAndApprovedCadet(ctx) {
  await provisionSuperAdmin(ctx.db, {
    email: "super@srcas.ac.in",
    password: "SuperPassword#2026",
  });
  const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "super@srcas.ac.in",
      password: "SuperPassword#2026",
    }),
  });
  const adminAuth = await loginRes.json();

  const regRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      full_name: "Cadet Parade",
      register_number: "24NCC701",
      department: "B.Sc. CS",
      shift: "I",
      year: "II",
      email: "parade701@srcas.ac.in",
      password: "Password1234",
    }),
  });
  const regJson = await regRes.json();

  await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: regJson.dev_verification.token }),
  });

  await fetch(`${ctx.baseUrl}/api/admin/cadets/${regJson.cadet.id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${adminAuth.token}`,
    },
    body: JSON.stringify({ approval_status: "approved", reason: "Verified" }),
  });

  return { token: adminAuth.token, cadetId: regJson.cadet.id };
}

test("Phase 9: creates events and sessions, validates dates, and blocks duplicates", async () => {
  const ctx = await startTestServer();
  try {
    const { token } = await setupAdminAndApprovedCadet(ctx);

    // Invalid date order blocked
    const badEv = await fetch(`${ctx.baseUrl}/api/admin/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        event_name: "Camp",
        location: "Ground",
        start_date: "2026-12-10",
        end_date: "2026-12-08",
      }),
    });
    assert.equal(badEv.status, 400);

    // Valid event
    const evRes = await fetch(`${ctx.baseUrl}/api/admin/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        event_name: "Republic Day Drill",
        location: "SRCAS Ground",
        start_date: "2026-12-10",
        end_date: "2026-12-12",
      }),
    });
    assert.equal(evRes.status, 201);
    const { event } = await evRes.json();

    // Out-of-range session date blocked
    const badSess = await fetch(`${ctx.baseUrl}/api/admin/events/${event.id}/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        session_name: "Morning",
        session_date: "2026-12-15",
      }),
    });
    assert.equal(badSess.status, 400);

    // Valid session
    const sessRes = await fetch(`${ctx.baseUrl}/api/admin/events/${event.id}/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        session_name: "Morning",
        session_date: "2026-12-10",
        session_status: "open",
      }),
    });
    assert.equal(sessRes.status, 201);

    // Duplicate session blocked
    const dupSess = await fetch(`${ctx.baseUrl}/api/admin/events/${event.id}/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        session_name: "morning",
        session_date: "2026-12-10",
      }),
    });
    assert.equal(dupSess.status, 409);
  } finally {
    await ctx.close();
  }
});

test("Phase 11: enforces attendance sequence rules, prevents duplicates, and preserves audit trail", async () => {
  const ctx = await startTestServer();
  try {
    const { token, cadetId } = await setupAdminAndApprovedCadet(ctx);

    const evRes = await fetch(`${ctx.baseUrl}/api/admin/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        event_name: "Annual Camp",
        location: "Main Ground",
        start_date: "2026-12-10",
        end_date: "2026-12-10",
      }),
    });
    const { event } = await evRes.json();

    const sessRes = await fetch(`${ctx.baseUrl}/api/admin/events/${event.id}/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        session_name: "Morning",
        session_date: "2026-12-10",
        session_status: "scheduled",
      }),
    });
    const { session } = await sessRes.json();

    // Closed/scheduled session blocks sign-in
    const scheduledTry = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ session_id: session.id, cadet_id: cadetId }),
    });
    assert.equal(scheduledTry.status, 400);

    // Open session
    const openRes = await fetch(`${ctx.baseUrl}/api/admin/sessions/${session.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ session_status: "open" }),
    });
    assert.equal(openRes.status, 200);

    // Sign-out BEFORE sign-in must fail (400)
    const earlySignOut = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ session_id: session.id, cadet_id: cadetId }),
    });
    assert.equal(earlySignOut.status, 400);

    // Valid sign-in
    const signInRes = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        session_id: session.id,
        cadet_id: cadetId,
        verification_method: "manual_verification",
      }),
    });
    assert.equal(signInRes.status, 201);
    const { log: signInLog } = await signInRes.json();

    // Duplicate sign-in blocked (409)
    const dupSignIn = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ session_id: session.id, cadet_id: cadetId }),
    });
    assert.equal(dupSignIn.status, 409);

    // Summary flags missing_sign_out
    const midSummary = await fetch(
      `${ctx.baseUrl}/api/admin/sessions/${session.id}/attendance`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const midJson = await midSummary.json();
    assert.equal(midJson.summary.signed_in_count, 1);
    assert.equal(midJson.summary.missing_sign_out_count, 1);
    assert.equal(midJson.records[0].missing_sign_out, true);

    // Valid sign-out
    const signOutRes = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ session_id: session.id, cadet_id: cadetId }),
    });
    assert.equal(signOutRes.status, 201);

    // Duplicate sign-out blocked (409)
    const dupSignOut = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ session_id: session.id, cadet_id: cadetId }),
    });
    assert.equal(dupSignOut.status, 409);

    // Correction requires reason
    const badCorr = await fetch(`${ctx.baseUrl}/api/admin/attendance/correction`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        session_id: session.id,
        cadet_id: cadetId,
        corrects_log_id: signInLog.id,
        reason: "",
      }),
    });
    assert.equal(badCorr.status, 400);

    // Valid correction preserves original timestamp
    const goodCorr = await fetch(`${ctx.baseUrl}/api/admin/attendance/correction`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        session_id: session.id,
        cadet_id: cadetId,
        corrects_log_id: signInLog.id,
        reason: "Noted arrival delay at gate",
      }),
    });
    assert.equal(goodCorr.status, 201);

    const finalSummary = await fetch(
      `${ctx.baseUrl}/api/admin/sessions/${session.id}/attendance`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const finalJson = await finalSummary.json();
    assert.equal(finalJson.summary.signed_out_count, 1);
    assert.equal(finalJson.summary.missing_sign_out_count, 0);
    assert.equal(finalJson.records[0].sign_in_at, signInLog.recorded_at);
    assert.equal(finalJson.records[0].correction_count, 1);
  } finally {
    await ctx.close();
  }
});
