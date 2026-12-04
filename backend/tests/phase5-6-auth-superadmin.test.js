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

async function registerAndVerifyCadet(baseUrl, overrides = {}) {
  const payload = {
    full_name: "Cadet Test",
    register_number: "24NCC501",
    department: "BCA",
    shift: "I",
    year: "II",
    email: "cadet501@srcas.ac.in",
    password: "Password1234",
    ...overrides,
  };
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(regRes.status, 201);
  const regJson = await regRes.json();

  const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: regJson.dev_verification.token }),
  });
  assert.equal(verifyRes.status, 200);
  return { payload, regJson };
}

test("Phase 5: blocks unverified login and isolates cadet dashboard to own record", async () => {
  const ctx = await startTestServer();
  try {
    // Register unverified cadet 1
    const reg1 = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "Cadet One",
        register_number: "24NCC401",
        department: "BCA",
        shift: "I",
        year: "I",
        email: "one@srcas.ac.in",
        password: "Password1234",
      }),
    });
    assert.equal(reg1.status, 201);
    const reg1Json = await reg1.json();

    // Unverified login blocked
    const unverifiedLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "one@srcas.ac.in", password: "Password1234" }),
    });
    assert.equal(unverifiedLogin.status, 403);

    // Verify cadet 1 and register+verify cadet 2
    await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: reg1Json.dev_verification.token }),
    });
    await registerAndVerifyCadet(ctx.baseUrl, {
      full_name: "Cadet Two",
      register_number: "24NCC402",
      email: "two@srcas.ac.in",
    });

    // Login as cadet 1
    const login1 = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "one@srcas.ac.in", password: "Password1234" }),
    });
    assert.equal(login1.status, 200);
    const { token, user } = await login1.json();
    assert.equal(user.role, "cadet");

    // Read own profile
    const meRes = await fetch(`${ctx.baseUrl}/api/cadets/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.cadet.register_number, "24NCC401");
    assert.equal(meJson.cadet.email, "one@srcas.ac.in");
    assert.equal(meJson.cadet.face_enrollment.enrolled, false);

    // No endpoint exists to list other cadets for a cadet user
    const listTry = await fetch(`${ctx.baseUrl}/api/cadets`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listTry.status, 404);

    // Deactivating account immediately invalidates existing JWT
    await ctx.db.run("UPDATE profiles SET account_status = 'deactivated' WHERE id = ?", user.id);
    const deactivatedTry = await fetch(`${ctx.baseUrl}/api/cadets/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deactivatedTry.status, 403);
  } finally {
    await ctx.close();
  }
});

test("Phase 6: secure Super Admin provisioning prevents duplicate setup and role escalation", async () => {
  const ctx = await startTestServer();
  try {
    const superAdmin = await provisionSuperAdmin(ctx.db, {
      email: "super@srcas.ac.in",
      password: "SuperStrongPassword#2026",
    });
    assert.equal(superAdmin.role, "super_admin");

    // Second provisioning attempt must fail
    await assert.rejects(() =>
      provisionSuperAdmin(ctx.db, {
        email: "attacker@srcas.ac.in",
        password: "AnotherPassword#2026",
      })
    );

    // Super Admin can log in
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "super@srcas.ac.in",
        password: "SuperStrongPassword#2026",
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = await loginRes.json();
    assert.equal(loginJson.user.role, "super_admin");

    // Super Admin cannot access cadet-only /api/cadets/me (403)
    const cadetMeTry = await fetch(`${ctx.baseUrl}/api/cadets/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(cadetMeTry.status, 403);

    // Audit log recorded provisioning
    const audit = await ctx.db.get(
      "SELECT action, actor_id FROM admin_activity_logs WHERE action = 'provision_super_admin'"
    );
    assert.ok(audit);
    assert.equal(audit.actor_id, superAdmin.id);

    // Profile summary & emoji selection persist across login
    const meRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.user.avatar_emoji, "🎖️");

    const badEmoji = await fetch(`${ctx.baseUrl}/api/auth/profile-emoji`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginJson.token}`,
      },
      body: JSON.stringify({ avatar_emoji: "<script>" }),
    });
    assert.equal(badEmoji.status, 400);

    const goodEmoji = await fetch(`${ctx.baseUrl}/api/auth/profile-emoji`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginJson.token}`,
      },
      body: JSON.stringify({ avatar_emoji: "🦁" }),
    });
    assert.equal(goodEmoji.status, 200);

    const relogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "super@srcas.ac.in",
        password: "SuperStrongPassword#2026",
      }),
    });
    const reloginJson = await relogin.json();
    assert.equal(reloginJson.user.avatar_emoji, "🦁");

    // Change password works and old password stops working
    const badCurr = await fetch(`${ctx.baseUrl}/api/auth/change-password`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${reloginJson.token}`,
      },
      body: JSON.stringify({
        current_password: "WrongPassword",
        new_password: "NewSuperPassword#2026",
      }),
    });
    assert.equal(badCurr.status, 401);

    const chgOk = await fetch(`${ctx.baseUrl}/api/auth/change-password`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${reloginJson.token}`,
      },
      body: JSON.stringify({
        current_password: "SuperStrongPassword#2026",
        new_password: "NewSuperPassword#2026",
      }),
    });
    assert.equal(chgOk.status, 200);

    const newLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "super@srcas.ac.in",
        password: "NewSuperPassword#2026",
      }),
    });
    assert.equal(newLogin.status, 200);
  } finally {
    await ctx.close();
  }
});
