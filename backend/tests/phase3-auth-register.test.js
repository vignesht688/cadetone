const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { createDatabase } = require("../config/db");
const { createApp } = require("../app");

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

test("Phase 3: valid registration ignores client role escalation and verifies email", async () => {
  const ctx = await startTestServer();
  try {
    const regRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "Test Cadet One",
        register_number: "24ncc101",
        department: "B.Sc. Computer Science",
        shift: "I",
        year: "II",
        email: "Test.Cadet1@srcas.ac.in",
        password: "StrongPassword123!",
        role: "super_admin", // must be ignored
        approval_status: "approved", // must be ignored
      }),
    });

    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    assert.equal(regJson.cadet.role, "cadet");
    assert.equal(regJson.cadet.account_status, "pending_verification");
    assert.equal(regJson.cadet.approval_status, "pending");
    assert.equal(regJson.cadet.register_number, "24NCC101");
    assert.equal(regJson.cadet.email, "test.cadet1@srcas.ac.in");
    assert.ok(regJson.dev_verification && regJson.dev_verification.token);

    // Verify email using issued token
    const token = regJson.dev_verification.token;
    const verifyRes = await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.email_verified, true);
    assert.equal(verifyJson.account_status, "pending_approval");

    // Reusing the same token must fail
    const reuseRes = await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    assert.equal(reuseRes.status, 400);
  } finally {
    await ctx.close();
  }
});

test("Phase 3: rejects duplicate email and duplicate register_number with 409", async () => {
  const ctx = await startTestServer();
  try {
    const basePayload = {
      full_name: "Cadet Alpha",
      register_number: "24NCC200",
      department: "BCA",
      shift: "II",
      year: "I",
      email: "alpha@srcas.ac.in",
      password: "Password1234",
    };

    const first = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(basePayload),
    });
    assert.equal(first.status, 201);

    // Duplicate email
    const dupEmail = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...basePayload,
        register_number: "24NCC201",
        email: "ALPHA@srcas.ac.in",
      }),
    });
    assert.equal(dupEmail.status, 409);
    const dupEmailJson = await dupEmail.json();
    assert.equal(dupEmailJson.field, "email");

    // Duplicate register number
    const dupReg = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...basePayload,
        register_number: " 24ncc200 ",
        email: "beta@srcas.ac.in",
      }),
    });
    assert.equal(dupReg.status, 409);
    const dupRegJson = await dupReg.json();
    assert.equal(dupRegJson.field, "register_number");
  } finally {
    await ctx.close();
  }
});

test("Phase 3: validates invalid inputs and supports resend verification", async () => {
  const ctx = await startTestServer();
  try {
    const badRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "A",
        register_number: "bad",
        department: "",
        shift: "III",
        year: "IV",
        email: "not-an-email",
        password: "123",
      }),
    });
    assert.equal(badRes.status, 400);
    const badJson = await badRes.json();
    assert.ok(Array.isArray(badJson.details) && badJson.details.length >= 4);

    // Register valid cadet, resend verification, verify with new token
    const reg = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "Cadet Resend",
        register_number: "24NCC301",
        department: "B.Com",
        shift: "I",
        year: "III",
        email: "resend@srcas.ac.in",
        password: "Password1234",
      }),
    });
    assert.equal(reg.status, 201);
    const regJson = await reg.json();
    const oldToken = regJson.dev_verification.token;

    const resend = await fetch(`${ctx.baseUrl}/api/auth/resend-verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "resend@srcas.ac.in" }),
    });
    assert.equal(resend.status, 200);
    const resendJson = await resend.json();
    const newToken = resendJson.dev_verification.token;
    assert.notEqual(newToken, oldToken);

    // Old token invalid, new token valid
    const oldTry = await fetch(`${ctx.baseUrl}/api/auth/verify-email?token=${oldToken}`);
    assert.equal(oldTry.status, 400);

    const newTry = await fetch(`${ctx.baseUrl}/api/auth/verify-email?token=${newToken}`);
    assert.equal(newTry.status, 200);
  } finally {
    await ctx.close();
  }
});
