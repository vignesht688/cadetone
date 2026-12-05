const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { createDatabase } = require("../config/db");
const { createApp } = require("../app");
const { provisionSuperAdmin } = require("../services/superAdminService");
const { generateOdDocx, generateOdPdf } = require("../document-generator/odGenerator");
const { verifyAuthToken, getJwtSecret, isValidEmail } = require("../utils/security");
const { encryptEmbedding, decryptEmbedding } = require("../services/faceService");

function startTestServer(options = {}) {
  const db = createDatabase(":memory:");
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cadetone-sec-"));
  const app = createApp(db, { rateLimitMax: 200, storageRoot, ...options });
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

function makeVec(seed) {
  const v = [];
  for (let i = 0; i < 128; i++) v.push(Math.sin(seed * (i + 1) * 0.29));
  return v;
}

test("Phase 15: RBAC matrix blocks unauthorized roles and tampered JWTs", async () => {
  const ctx = await startTestServer();
  try {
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

    await fetch(`${ctx.baseUrl}/api/super-admin/admins`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
      body: JSON.stringify({ email: "admin@srcas.ac.in", password: "AdminPassword123" }),
    });
    const adminAuth = await (
      await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "admin@srcas.ac.in", password: "AdminPassword123" }),
      })
    ).json();

    const reg = await (
      await fetch(`${ctx.baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: "Cadet Sec",
          register_number: "24SEC001",
          department: "BSc CS",
          shift: "I",
          year: "II",
          email: "sec001@srcas.ac.in",
          password: "Password1234",
        }),
      })
    ).json();
    await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: reg.dev_verification.token }),
    });
    const cadetAuth = await (
      await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "sec001@srcas.ac.in", password: "Password1234" }),
      })
    ).json();

    // Tampered JWT rejected with 401
    const tampered = `${cadetAuth.token.slice(0, -4)}XXXX`;
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/cadets/me`, { headers: { Authorization: `Bearer ${tampered}` } })).status,
      401
    );

    // Cadet blocked (403) from all admin & super-admin endpoints
    for (const [method, url] of [
      ["GET", "/api/admin/overview"],
      ["GET", "/api/admin/cadets"],
      ["GET", "/api/admin/events"],
      ["GET", "/api/admin/od"],
      ["GET", "/api/admin/reports"],
      ["POST", "/api/admin/face/verify"],
      ["GET", "/api/super-admin/overview"],
      ["GET", "/api/super-admin/admins"],
      ["GET", "/api/super-admin/cadets"],
      ["GET", "/api/super-admin/audit-logs"],
    ]) {
      const r = await fetch(`${ctx.baseUrl}${url}`, {
        method,
        headers: { Authorization: `Bearer ${cadetAuth.token}` },
      });
      assert.equal(r.status, 403, `Expected 403 for cadet on ${method} ${url}`);
    }

    // Admin blocked (403) from all super-admin endpoints & cadet-only endpoints
    for (const [method, url] of [
      ["GET", "/api/super-admin/overview"],
      ["GET", "/api/super-admin/admins"],
      ["POST", "/api/super-admin/admins"],
      ["GET", "/api/super-admin/cadets"],
      ["DELETE", `/api/super-admin/cadets/${reg.cadet.id}`],
      ["GET", "/api/super-admin/audit-logs"],
      ["GET", "/api/cadets/me"],
      ["POST", "/api/face/enroll"],
    ]) {
      const r = await fetch(`${ctx.baseUrl}${url}`, {
        method,
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(r.status, 403, `Expected 403 for admin on ${method} ${url}`);
    }
  } finally {
    await ctx.close();
  }
});

test("Phase 15: protects biometric/secret fields, blocks SQLi, and enforces rate limiting", async () => {
  const ctx = await startTestServer({ rateLimitMax: 5 });
  try {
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

    const reg = await (
      await fetch(`${ctx.baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: "Cadet Privacy",
          register_number: "24SEC002",
          department: "BCA",
          shift: "II",
          year: "I",
          email: "sec002@srcas.ac.in",
          password: "Password1234",
        }),
      })
    ).json();
    await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: reg.dev_verification.token }),
    });
    await fetch(`${ctx.baseUrl}/api/admin/cadets/${reg.cadet.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
      body: JSON.stringify({ approval_status: "approved", reason: "OK" }),
    });
    const cadetAuth = await (
      await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "sec002@srcas.ac.in", password: "Password1234" }),
      })
    ).json();

    await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cadetAuth.token}` },
      body: JSON.stringify({
        consent_given: true,
        embeddings: [
          makeVec(3.1).map((v, i) => v + (i === 0 ? 0.002 : 0)),
          makeVec(3.1).map((v, i) => v + (i === 1 ? 0.002 : 0)),
          makeVec(3.1).map((v, i) => v + (i === 2 ? -0.002 : 0)),
        ],
      }),
    });

    // No password_hash or embedding_encrypted exposed in API responses
    const adminCadets = await (
      await fetch(`${ctx.baseUrl}/api/admin/cadets`, {
        headers: { Authorization: `Bearer ${superAuth.token}` },
      })
    ).text();
    assert.ok(!adminCadets.includes("password_hash"));
    assert.ok(!adminCadets.includes("embedding_encrypted"));

    const cadetMe = await (
      await fetch(`${ctx.baseUrl}/api/cadets/me`, {
        headers: { Authorization: `Bearer ${cadetAuth.token}` },
      })
    ).text();
    assert.ok(!cadetMe.includes("password_hash"));
    assert.ok(!cadetMe.includes("embedding_encrypted"));

    // SQL injection payload in search query returns 0 rows safely
    const sqliRes = await fetch(
      `${ctx.baseUrl}/api/admin/cadets?q=${encodeURIComponent("' OR 1=1 --")}`,
      { headers: { Authorization: `Bearer ${superAuth.token}` } }
    );
    assert.equal(sqliRes.status, 200);
    const sqliJson = await sqliRes.json();
    assert.equal(sqliJson.cadets.length, 0);

    // Rate limit triggers 429 after exceeding max
    let hit429 = false;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "sec002@srcas.ac.in", password: "wrong" }),
      });
      if (r.status === 429) hit429 = true;
    }
    assert.equal(hit429, true);
  } finally {
    await ctx.close();
  }
});

test("Phase 15: multi-page OD generation handles 35 cadets cleanly in DOCX and PDF", async () => {
  const cadets = Array.from({ length: 35 }, (_, idx) => ({
    register_number: `24NCC${String(idx + 1).padStart(3, "0")}`,
    full_name: `CADET TEST ${idx + 1}`,
    department: "B.SC. COMPUTER SCIENCE",
    shift: idx % 2 === 0 ? "I" : "II",
    year: "II",
  }));

  const [docxBuf, pdfBuf] = await Promise.all([
    generateOdDocx({
      cadets,
      particulars: "NCC ANNUAL TRAINING CAMP",
      onDutyWording: "EXEMPTION FROM ALL ACADEMIC WORKS AND REGULAR CLASSES",
    }),
    generateOdPdf({
      cadets,
      particulars: "NCC ANNUAL TRAINING CAMP",
      onDutyWording: "EXEMPTION FROM ALL ACADEMIC WORKS AND REGULAR CLASSES",
    }),
  ]);

  assert.equal(docxBuf.subarray(0, 2).toString("utf8"), "PK");
  assert.ok(docxBuf.length > 5000);
  assert.equal(pdfBuf.subarray(0, 5).toString("utf8"), "%PDF-");
  assert.ok(pdfBuf.length > 3000);
});

test("Phase 15: rejects alg:none JWTs, blocks untrusted CORS in prod, and requires strong prod secrets", async () => {
  const b64url = (obj) =>
    Buffer.from(JSON.stringify(obj))
      .toString("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  const algNoneToken = `${b64url({ alg: "none", typ: "JWT" })}.${b64url({
    sub: "fake-id",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.`;
  assert.equal(verifyAuthToken(algNoneToken), null);

  const prevNodeEnv = process.env.NODE_ENV;
  const prevJwt = process.env.JWT_SECRET;
  const prevOrigin = process.env.FRONTEND_ORIGIN;
  try {
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "weak";
    assert.throws(() => getJwtSecret(), /strong JWT_SECRET/);

    process.env.JWT_SECRET = "a".repeat(64);
    delete process.env.FRONTEND_ORIGIN;
    const ctx = await startTestServer();
    try {
      const evilRes = await fetch(`${ctx.baseUrl}/api/health`, {
        headers: { Origin: "https://evil.example" },
      });
      assert.equal(evilRes.status, 403);
    } finally {
      await ctx.close();
    }
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
    if (prevOrigin === undefined) delete process.env.FRONTEND_ORIGIN;
    else process.env.FRONTEND_ORIGIN = prevOrigin;
  }
});

test("Phase 15: prevents email enumeration, hides Vercel tokens, validates bounds, and sets security headers", async () => {
  const ctx = await startTestServer();
  const prevVercel = process.env.VERCEL;
  try {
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

    // Resend verification returns identical 200 message for missing & verified emails
    const missingRes = await fetch(`${ctx.baseUrl}/api/auth/resend-verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nobody@srcas.ac.in" }),
    });
    const verifiedRes = await fetch(`${ctx.baseUrl}/api/auth/resend-verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "super@srcas.ac.in" }),
    });
    assert.equal(missingRes.status, 200);
    assert.equal(verifiedRes.status, 200);
    assert.deepEqual(await missingRes.json(), await verifiedRes.json());

    // VERCEL=1 hides dev_verification token in registration response
    process.env.VERCEL = "1";
    const regVercel = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "Cadet Vercel",
        register_number: "24VCL001",
        department: "BSc CS",
        shift: "I",
        year: "I",
        email: "vcl001@srcas.ac.in",
        password: "Password1234",
      }),
    });
    assert.equal(regVercel.status, 201);
    const regVercelJson = await regVercel.json();
    assert.equal(regVercelJson.dev_verification, undefined);
    delete process.env.VERCEL;

    // Security headers present on responses
    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
    assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
    assert.ok(healthRes.headers.get("content-security-policy"));

    // Invalid document ID rejected with 400
    const badDoc = await fetch(`${ctx.baseUrl}/api/admin/documents/download/od/not-a-uuid/pdf`, {
      headers: { Authorization: `Bearer ${superAuth.token}` },
    });
    assert.equal(badDoc.status, 400);

    // Out-of-range match_confidence rejected with 400
    const badConf = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
      body: JSON.stringify({
        session_id: "00000000-0000-0000-0000-000000000000",
        cadet_id: "00000000-0000-0000-0000-000000000000",
        match_confidence: 99,
      }),
    });
    assert.equal(badConf.status, 400);

    // Oversized cadet_ids list rejected with 400
    const tooMany = await fetch(`${ctx.baseUrl}/api/admin/od/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
      body: JSON.stringify({
        event_id: "00000000-0000-0000-0000-000000000000",
        cadet_ids: Array.from({ length: 501 }, (_, i) => `id-${i}`),
      }),
    });
    assert.equal(tooMany.status, 400);

    // LIKE wildcard search '%' does not match all rows when no '%' exists in names
    const wildcardRes = await fetch(
      `${ctx.baseUrl}/api/super-admin/cadets?q=${encodeURIComponent("%")}`,
      { headers: { Authorization: `Bearer ${superAuth.token}` } }
    );
    assert.equal(wildcardRes.status, 200);
    const wildcardJson = await wildcardRes.json();
    assert.equal(wildcardJson.cadets.length, 0);
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    await ctx.close();
  }
});

test("Phase 15: issues HttpOnly+SameSite cookies, enforces CSRF, sets no-store, and revokes tokens on password change", async () => {
  const ctx = await startTestServer();
  const prevProd = process.env.NODE_ENV;
  const prevJwt = process.env.JWT_SECRET;
  try {
    await provisionSuperAdmin(ctx.db, {
      email: "super@srcas.ac.in",
      password: "SuperPassword#2026",
    });

    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "s".repeat(64);

    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "super@srcas.ac.in", password: "SuperPassword#2026" }),
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.headers.get("cache-control").includes("no-store"));

    const setCookies = loginRes.headers.getSetCookie();
    const sessionCookieRaw = setCookies.find((c) => c.startsWith("cadetone_session="));
    const csrfCookieRaw = setCookies.find((c) => c.startsWith("cadetone_csrf="));
    assert.ok(sessionCookieRaw, "Missing HttpOnly session cookie");
    assert.ok(csrfCookieRaw, "Missing CSRF cookie");
    assert.ok(sessionCookieRaw.includes("HttpOnly"));
    assert.ok(sessionCookieRaw.includes("SameSite=Lax"));
    assert.ok(sessionCookieRaw.includes("Secure"));
    assert.ok(!csrfCookieRaw.includes("HttpOnly"));
    assert.ok(csrfCookieRaw.includes("SameSite=Lax"));
    assert.ok(csrfCookieRaw.includes("Secure"));

    const sessionPair = sessionCookieRaw.split(";")[0];
    const csrfPair = csrfCookieRaw.split(";")[0];
    const csrfValue = decodeURIComponent(csrfPair.split("=")[1]);
    const cookieHeader = `${sessionPair}; ${csrfPair}`;

    // Cookie auth works on GET without Bearer header
    const meRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(meRes.status, 200);

    // Cookie auth on unsafe method WITHOUT X-CSRF-Token is blocked with 403
    const noCsrf = await fetch(`${ctx.baseUrl}/api/auth/profile-emoji`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({ avatar_emoji: "🦅" }),
    });
    assert.equal(noCsrf.status, 403);

    // Cookie auth WITH matching X-CSRF-Token succeeds
    const withCsrf = await fetch(`${ctx.baseUrl}/api/auth/profile-emoji`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfValue,
      },
      body: JSON.stringify({ avatar_emoji: "🦅" }),
    });
    assert.equal(withCsrf.status, 200);

    // Changing password rotates session cookies and revokes the old session cookie
    const pwdRes = await fetch(`${ctx.baseUrl}/api/auth/change-password`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfValue,
      },
      body: JSON.stringify({
        current_password: "SuperPassword#2026",
        new_password: "NewStrongPassword#2026",
      }),
    });
    assert.equal(pwdRes.status, 200);

    // Old session cookie is now rejected (401)
    const oldSessionTry = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(oldSessionTry.status, 401);

    // New rotated cookie works, and logout clears cookies
    const newCookies = pwdRes.headers.getSetCookie();
    const newSessionPair = newCookies.find((c) => c.startsWith("cadetone_session=")).split(";")[0];
    const newCsrfPair = newCookies.find((c) => c.startsWith("cadetone_csrf=")).split(";")[0];
    const newCsrfVal = decodeURIComponent(newCsrfPair.split("=")[1]);
    const newCookieHeader = `${newSessionPair}; ${newCsrfPair}`;

    const newSessionTry = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: newCookieHeader },
    });
    assert.equal(newSessionTry.status, 200);

    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: newCookieHeader, "X-CSRF-Token": newCsrfVal },
    });
    assert.equal(logoutRes.status, 200);
    const cleared = logoutRes.headers.getSetCookie();
    assert.ok(cleared.some((c) => c.startsWith("cadetone_session=;") && c.includes("Max-Age=0")));
  } finally {
    if (prevProd === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevProd;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
    await ctx.close();
  }
});

test("Phase 15: resists ReDoS, fails closed without APP_ENV, handles malformed/oversized JSON, and hides face-api metadata", async () => {
  const start = Date.now();
  const adversarialEmail = `a@${"a.".repeat(500000)}!`;
  assert.equal(isValidEmail(adversarialEmail), false);
  assert.ok(Date.now() - start < 200, "Email validation must reject 1MB input in <200ms");

  // Fail-closed check when NODE_ENV/APP_ENV/NODE_TEST_CONTEXT are all unset
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAppEnv = process.env.APP_ENV;
  const prevTestCtx = process.env.NODE_TEST_CONTEXT;
  const prevJwt = process.env.JWT_SECRET;
  try {
    delete process.env.NODE_ENV;
    delete process.env.APP_ENV;
    delete process.env.NODE_TEST_CONTEXT;
    process.env.JWT_SECRET = "short";
    assert.throws(() => getJwtSecret(), /strong JWT_SECRET/);
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = prevAppEnv;
    if (prevTestCtx === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = prevTestCtx;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
  }

  const ctx = await startTestServer();
  try {
    // Malformed JSON returns 400 (not 500)
    const badJsonRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-valid-json",
    });
    assert.equal(badJsonRes.status, 400);

    // Oversized JSON (>100kb) returns 413
    const hugeRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "a@b.co", password: "x".repeat(120 * 1024) }),
    });
    assert.equal(hugeRes.status, 413);

    // /vendor/face-api/package.json must NOT be served
    const pkgRes = await fetch(`${ctx.baseUrl}/vendor/face-api/package.json`);
    assert.equal(pkgRes.status, 404);
  } finally {
    await ctx.close();
  }
});

test("Phase 15: enforces face ticket for face_match, blocks duplicate face enrollment, binds AAD, and expires retention", async () => {
  const ctx = await startTestServer();
  try {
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

    const registerAndApprove = async (regNo, email) => {
      const reg = await (
        await fetch(`${ctx.baseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: `Cadet ${regNo}`,
            register_number: regNo,
            department: "BSc CS",
            shift: "I",
            year: "II",
            email,
            password: "Password1234",
          }),
        })
      ).json();
      await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: reg.dev_verification.token }),
      });
      await fetch(`${ctx.baseUrl}/api/admin/cadets/${reg.cadet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
        body: JSON.stringify({ approval_status: "approved", reason: "OK" }),
      });
      const auth = await (
        await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password: "Password1234" }),
        })
      ).json();
      return { cadetId: reg.cadet.id, token: auth.token };
    };

    const c1 = await registerAndApprove("24DUP001", "dup1@srcas.ac.in");
    const c2 = await registerAndApprove("24DUP002", "dup2@srcas.ac.in");

    // AAD binding prevents decrypting cadet1's template with cadet2's ID
    const blob = encryptEmbedding(makeVec(4.2), c1.cadetId);
    assert.throws(() => decryptEmbedding(blob, c2.cadetId));

    const varied = (seed) => [
      makeVec(seed).map((v, i) => v + (i === 0 ? 0.002 : 0)),
      makeVec(seed).map((v, i) => v + (i === 1 ? 0.002 : 0)),
      makeVec(seed).map((v, i) => v + (i === 2 ? -0.002 : 0)),
    ];

    // Identical replayed frames rejected (400)
    const replayTry = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${c1.token}` },
      body: JSON.stringify({
        consent_given: true,
        embeddings: [makeVec(4.2), makeVec(4.2), makeVec(4.2)],
      }),
    });
    assert.equal(replayTry.status, 400);

    // Cadet 1 enrolls face
    const enroll1 = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${c1.token}` },
      body: JSON.stringify({ consent_given: true, embeddings: varied(4.2) }),
    });
    assert.equal(enroll1.status, 201);

    // Cadet 2 enrolling the same face is blocked (409 buddy-punching prevention)
    const dupEnroll = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${c2.token}` },
      body: JSON.stringify({ consent_given: true, embeddings: varied(4.2) }),
    });
    assert.equal(dupEnroll.status, 409);

    // Create event & open session
    const ev = await (
      await fetch(`${ctx.baseUrl}/api/admin/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
        body: JSON.stringify({
          event_name: "Ticket Test",
          location: "Ground",
          start_date: "2026-12-10",
          end_date: "2026-12-10",
        }),
      })
    ).json();
    const sess = await (
      await fetch(`${ctx.baseUrl}/api/admin/events/${ev.event.id}/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
        body: JSON.stringify({
          session_name: "Morning",
          session_date: "2026-12-10",
          session_status: "open",
        }),
      })
    ).json();

    // Forged face_match without verification_ticket is rejected (403)
    const forgedSignIn = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
      body: JSON.stringify({
        session_id: sess.session.id,
        cadet_id: c1.cadetId,
        verification_method: "face_match",
        match_confidence: 0.99,
      }),
    });
    assert.equal(forgedSignIn.status, 403);

    // Real verifyFace issues ticket, and sign-in with that ticket succeeds (201)
    const verifyRes = await (
      await fetch(`${ctx.baseUrl}/api/admin/face/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
        body: JSON.stringify({ session_id: sess.session.id, embedding: makeVec(4.2) }),
      })
    ).json();
    assert.equal(verifyRes.matched, true);
    assert.ok(verifyRes.verification_ticket);

    const validSignIn = await fetch(`${ctx.baseUrl}/api/admin/attendance/sign-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
      body: JSON.stringify({
        session_id: sess.session.id,
        cadet_id: c1.cadetId,
        verification_method: "face_match",
        verification_ticket: verifyRes.verification_ticket,
      }),
    });
    assert.equal(validSignIn.status, 201);

    // Expired biometric retention is purged and cannot match
    await ctx.db.run(
      "UPDATE face_data SET retention_expires_at = '2020-01-01T00:00:00.000Z' WHERE cadet_id = ?",
      c1.cadetId
    );
    const afterExpiry = await (
      await fetch(`${ctx.baseUrl}/api/admin/face/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${superAuth.token}` },
        body: JSON.stringify({ session_id: sess.session.id, embedding: makeVec(4.2) }),
      })
    ).json();
    assert.equal(afterExpiry.matched, false);
    const purgedRow = await ctx.db.get(
      "SELECT status, embedding_encrypted FROM face_data WHERE cadet_id = ?",
      c1.cadetId
    );
    assert.equal(purgedRow.status, "re_enroll_required");
    assert.equal(purgedRow.embedding_encrypted, "");
  } finally {
    await ctx.close();
  }
});
