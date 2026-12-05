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

async function loginAs(baseUrl, email, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  return res.json();
}

test("Phase 7: only Super Admin can create/deactivate admins and view audit logs", async () => {
  const ctx = await startTestServer();
  try {
    await provisionSuperAdmin(ctx.db, {
      email: "super@srcas.ac.in",
      password: "SuperPassword#2026",
    });
    const superAuth = await loginAs(ctx.baseUrl, "super@srcas.ac.in", "SuperPassword#2026");

    // Super Admin creates an Admin
    const createRes = await fetch(`${ctx.baseUrl}/api/super-admin/admins`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({
        email: "officer1@srcas.ac.in",
        password: "AdminPassword123",
      }),
    });
    assert.equal(createRes.status, 201);
    const { admin } = await createRes.json();
    assert.equal(admin.role, "admin");

    // Admin logs in
    const adminAuth = await loginAs(ctx.baseUrl, "officer1@srcas.ac.in", "AdminPassword123");

    // Admin CANNOT access /api/super-admin/* (403)
    const adminSuperTry = await fetch(`${ctx.baseUrl}/api/super-admin/admins`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    assert.equal(adminSuperTry.status, 403);

    // Admin CAN access /api/admin/overview
    const adminOverview = await fetch(`${ctx.baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    assert.equal(adminOverview.status, 200);

    // Super Admin deactivates Admin
    const deactRes = await fetch(`${ctx.baseUrl}/api/super-admin/admins/${admin.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ account_status: "deactivated", reason: "Term ended" }),
    });
    assert.equal(deactRes.status, 200);

    // Deactivated admin is blocked immediately
    const blockedTry = await fetch(`${ctx.baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    assert.equal(blockedTry.status, 403);

    // Super Admin views audit logs
    const logsRes = await fetch(`${ctx.baseUrl}/api/super-admin/audit-logs`, {
      headers: { Authorization: `Bearer ${superAuth.token}` },
    });
    assert.equal(logsRes.status, 200);
    const logsJson = await logsRes.json();
    assert.ok(logsJson.logs.some((l) => l.action === "create_admin"));
    assert.ok(logsJson.logs.some((l) => l.action === "update_admin_status"));
  } finally {
    await ctx.close();
  }
});

test("Phase 8: Admin can search, approve verified cadets, and apply audited corrections", async () => {
  const ctx = await startTestServer();
  try {
    await provisionSuperAdmin(ctx.db, {
      email: "super@srcas.ac.in",
      password: "SuperPassword#2026",
    });
    const superAuth = await loginAs(ctx.baseUrl, "super@srcas.ac.in", "SuperPassword#2026");

    // Register cadet
    const regRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "Jaya Vignesh",
        register_number: "25130025",
        department: "B.Sc. CS Cybrsecurity",
        shift: "II",
        year: "II",
        email: "251300253223@srcas.ac.in",
        password: "Password1234",
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    const cadetId = regJson.cadet.id;

    // Cannot approve before email verification
    const prematureApprove = await fetch(`${ctx.baseUrl}/api/admin/cadets/${cadetId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ approval_status: "approved" }),
    });
    assert.equal(prematureApprove.status, 400);

    // Verify cadet email
    await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: regJson.dev_verification.token }),
    });

    // Cadet logs in and CANNOT call admin endpoint
    const cadetAuth = await loginAs(ctx.baseUrl, "251300253223@srcas.ac.in", "Password1234");
    const cadetAdminTry = await fetch(`${ctx.baseUrl}/api/admin/cadets`, {
      headers: { Authorization: `Bearer ${cadetAuth.token}` },
    });
    assert.equal(cadetAdminTry.status, 403);

    // Search cadet by register number
    const searchRes = await fetch(`${ctx.baseUrl}/api/admin/cadets?q=25130025`, {
      headers: { Authorization: `Bearer ${superAuth.token}` },
    });
    assert.equal(searchRes.status, 200);
    const searchJson = await searchRes.json();
    assert.equal(searchJson.cadets.length, 1);
    assert.equal(searchJson.cadets[0].approval_status, "pending");

    // Edit department without reason -> 400
    const missingReason = await fetch(`${ctx.baseUrl}/api/admin/cadets/${cadetId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ department: "B.Sc. CS Cybersecurity" }),
    });
    assert.equal(missingReason.status, 400);

    // Approve + fix department spelling with reason
    const approveRes = await fetch(`${ctx.baseUrl}/api/admin/cadets/${cadetId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({
        department: "B.Sc. Computer Science with Cybersecurity",
        approval_status: "approved",
        reason: "Verified cadet ID and fixed department typo",
      }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = await approveRes.json();
    assert.equal(approveJson.cadet.approval_status, "approved");
    assert.equal(approveJson.cadet.account_status, "active");

    // Cadet /me reflects approved status
    const meRes = await fetch(`${ctx.baseUrl}/api/cadets/me`, {
      headers: { Authorization: `Bearer ${cadetAuth.token}` },
    });
    const meJson = await meRes.json();
    assert.equal(meJson.cadet.approval_status, "approved");
    assert.equal(meJson.cadet.department, "B.Sc. Computer Science with Cybersecurity");
  } finally {
    await ctx.close();
  }
});

test("Super Admin only: remove cadet permanently or deactivate if attendance logs exist", async () => {
  const ctx = await startTestServer();
  try {
    await provisionSuperAdmin(ctx.db, {
      email: "super@srcas.ac.in",
      password: "SuperPassword#2026",
    });
    const superAuth = await loginAs(ctx.baseUrl, "super@srcas.ac.in", "SuperPassword#2026");

    // Create an Admin
    await fetch(`${ctx.baseUrl}/api/super-admin/admins`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ email: "admin1@srcas.ac.in", password: "AdminPassword123" }),
    });
    const adminAuth = await loginAs(ctx.baseUrl, "admin1@srcas.ac.in", "AdminPassword123");

    // Register & verify cadet A (no attendance) and cadet B (with attendance)
    const regA = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "Cadet Remove A",
        register_number: "24NCC901",
        department: "BCA",
        shift: "I",
        year: "I",
        email: "remA@srcas.ac.in",
        password: "Password1234",
      }),
    });
    const aJson = await regA.json();

    // Super Admin list includes face_status ("not_enrolled" before enrollment)
    const listBefore = await fetch(`${ctx.baseUrl}/api/super-admin/cadets`, {
      headers: { Authorization: `Bearer ${superAuth.token}` },
    });
    assert.equal(listBefore.status, 200);
    const listBeforeJson = await listBefore.json();
    assert.equal(listBeforeJson.cadets.length, 1);
    assert.equal(listBeforeJson.cadets[0].face_status, "not_enrolled");
    assert.equal(listBeforeJson.cadets[0].face_sample_count, 0);

    // Regular admin CANNOT remove cadet (403)
    const adminDelTry = await fetch(`${ctx.baseUrl}/api/super-admin/cadets/${aJson.cadet.id}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ reason: "Unauthorized attempt" }),
    });
    assert.equal(adminDelTry.status, 403);

    // Super Admin needs a reason (400)
    const noReasonTry = await fetch(`${ctx.baseUrl}/api/super-admin/cadets/${aJson.cadet.id}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ reason: "" }),
    });
    assert.equal(noReasonTry.status, 400);

    // Super Admin removes cadet A permanently
    const delA = await fetch(`${ctx.baseUrl}/api/super-admin/cadets/${aJson.cadet.id}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ reason: "Duplicate test entry" }),
    });
    assert.equal(delA.status, 200);
    const delAJson = await delA.json();
    assert.equal(delAJson.mode, "deleted");

    // Cadet A no longer appears in lists
    const listAfter = await fetch(`${ctx.baseUrl}/api/super-admin/cadets`, {
      headers: { Authorization: `Bearer ${superAuth.token}` },
    });
    const listAfterJson = await listAfter.json();
    assert.equal(listAfterJson.cadets.length, 0);

    // Register, verify, approve cadet B and log attendance
    const regB = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "Cadet History B",
        register_number: "24NCC902",
        department: "BCA",
        shift: "I",
        year: "II",
        email: "remB@srcas.ac.in",
        password: "Password1234",
      }),
    });
    const bJson = await regB.json();
    await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: bJson.dev_verification.token }),
    });
    await fetch(`${ctx.baseUrl}/api/admin/cadets/${bJson.cadet.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ approval_status: "approved", reason: "Approved" }),
    });
    const ev = await (
      await fetch(`${ctx.baseUrl}/api/admin/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${superAuth.token}`,
        },
        body: JSON.stringify({
          event_name: "Drill",
          location: "Ground",
          start_date: "2026-12-10",
          end_date: "2026-12-10",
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
          session_date: "2026-12-10",
          session_status: "open",
        }),
      })
    ).json();
    await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ session_id: sess.session.id, cadet_id: bJson.cadet.id }),
    });

    // Hard delete blocked (409) when attendance history exists
    const hardDelTry = await fetch(`${ctx.baseUrl}/api/super-admin/cadets/${bJson.cadet.id}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ reason: "Left college" }),
    });
    assert.equal(hardDelTry.status, 409);

    // Deactivate removes from active rosters while preserving attendance logs
    const deactRes = await fetch(`${ctx.baseUrl}/api/super-admin/cadets/${bJson.cadet.id}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ reason: "Left college", deactivate_if_has_logs: true }),
    });
    assert.equal(deactRes.status, 200);
    const deactJson = await deactRes.json();
    assert.equal(deactJson.mode, "deactivated");

    const adminListAfter = await (
      await fetch(`${ctx.baseUrl}/api/admin/cadets`, {
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      })
    ).json();
    assert.equal(adminListAfter.cadets.length, 0);

    // Super Admin can reactivate a deactivated cadet
    const reactRes = await fetch(
      `${ctx.baseUrl}/api/super-admin/cadets/${bJson.cadet.id}/reactivate`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${superAuth.token}`,
        },
        body: JSON.stringify({ reason: "Re-joined NCC" }),
      }
    );
    assert.equal(reactRes.status, 200);

    const adminListRestored = await (
      await fetch(`${ctx.baseUrl}/api/admin/cadets`, {
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      })
    ).json();
    assert.equal(adminListRestored.cadets.length, 1);
    // Regular admin CANNOT approve or reject pending cadets (403)
    const regC = await (
      await fetch(`${ctx.baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: "Cadet Pending C",
          register_number: "24NCC903",
          department: "BCA",
          shift: "I",
          year: "I",
          email: "pendC@srcas.ac.in",
          password: "Password1234",
        }),
      })
    ).json();
    await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: regC.dev_verification.token }),
    });

    const adminApproveTry = await fetch(`${ctx.baseUrl}/api/admin/cadets/${regC.cadet.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ approval_status: "approved", reason: "Admin trying to approve" }),
    });
    assert.equal(adminApproveTry.status, 403);

    // Regular admin CAN edit academic details without changing approval_status
    const adminEditOk = await fetch(`${ctx.baseUrl}/api/admin/cadets/${regC.cadet.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ department: "B.C.A.", reason: "Standardized dept name" }),
    });
    assert.equal(adminEditOk.status, 200);

    // Super Admin CAN approve pending cadet
    const superApproveOk = await fetch(`${ctx.baseUrl}/api/admin/cadets/${regC.cadet.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ approval_status: "approved", reason: "Super Admin approved" }),
    });
    assert.equal(superApproveOk.status, 200);
  } finally {
    await ctx.close();
  }
});
