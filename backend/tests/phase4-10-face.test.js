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
            if (typeof server.closeAllConnections === "function") {
              server.closeAllConnections();
            }
            server.close(() => {
              db.close();
              res();
            });
          }),
      });
    });
  });
}

function makeVec(seed, jitter = 0) {
  const vec = [];
  for (let i = 0; i < 128; i++) {
    vec.push(Math.sin(seed * (i + 1) * 0.37) + jitter * ((i % 3) - 1));
  }
  return vec;
}

async function setupUsers(ctx) {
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

  const regRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      full_name: "Cadet Face",
      register_number: "24NCC801",
      department: "B.Sc. CS",
      shift: "I",
      year: "II",
      email: "face801@srcas.ac.in",
      password: "Password1234",
    }),
  });
  const regJson = await regRes.json();

  await fetch(`${ctx.baseUrl}/api/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: regJson.dev_verification.token }),
  });

  const cadetAuth = await (
    await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "face801@srcas.ac.in", password: "Password1234" }),
    })
  ).json();

  return { superAuth, cadetAuth, cadetId: regJson.cadet.id };
}

test("Phase 4: enforces approval, informed consent, sample consistency, encrypted storage, and admin-controlled re-enrollment", async () => {
  const ctx = await startTestServer();
  try {
    const { superAuth, cadetAuth, cadetId } = await setupUsers(ctx);

    const sampleA = makeVec(1.5, 0.001);
    const sampleB = makeVec(1.5, 0.002);
    const sampleC = makeVec(1.5, -0.001);

    // Unapproved cadet blocked (403)
    const unapprovedTry = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({ consent_given: true, embeddings: [sampleA, sampleB, sampleC] }),
    });
    assert.equal(unapprovedTry.status, 403);

    // Approve cadet
    await fetch(`${ctx.baseUrl}/api/admin/cadets/${cadetId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ approval_status: "approved", reason: "Verified" }),
    });

    // Missing consent blocked (400)
    const noConsentTry = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({ consent_given: false, embeddings: [sampleA, sampleB, sampleC] }),
    });
    assert.equal(noConsentTry.status, 400);

    // Inconsistent face samples blocked (400)
    const inconsistentTry = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({
        consent_given: true,
        embeddings: [sampleA, sampleB, makeVec(9.9)],
      }),
    });
    assert.equal(inconsistentTry.status, 400);

    // Valid enrollment succeeds (201)
    const enrollRes = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({
        consent_given: true,
        embeddings: [sampleA, sampleB, sampleC],
      }),
    });
    assert.equal(enrollRes.status, 201);

    // Stored embedding is encrypted (v2:iv:tag:cipher with cadetId AAD)
    const row = await ctx.db.get("SELECT embedding_encrypted, status FROM face_data WHERE cadet_id = ?", cadetId);
    assert.equal(row.status, "active");
    assert.ok(row.embedding_encrypted.startsWith("v2:"));

    // Cadet can self-recapture active face template (201) and logs audit entry
    const selfRecapture = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({
        consent_given: true,
        embeddings: [makeVec(2.4, 0.001), makeVec(2.4, 0.002), makeVec(2.4, -0.001)],
      }),
    });
    assert.equal(selfRecapture.status, 201);
    const recaptureJson = await selfRecapture.json();
    assert.equal(recaptureJson.enrollment.recaptured, true);

    const rowAfterRecapture = await ctx.db.get(
      "SELECT embedding_encrypted FROM face_data WHERE cadet_id = ?",
      cadetId
    );
    assert.notEqual(rowAfterRecapture.embedding_encrypted, row.embedding_encrypted);

    // Admin marks re_enroll_required -> cadet can also re-enroll
    const resetRes = await fetch(`${ctx.baseUrl}/api/admin/cadets/${cadetId}/face-status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ action: "re_enroll_required", reason: "Blurry lighting earlier" }),
    });
    assert.equal(resetRes.status, 200);

    const reEnrollRes = await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({ consent_given: true, embeddings: [sampleA, sampleB, sampleC] }),
    });
    assert.equal(reEnrollRes.status, 201);
  } finally {
    await ctx.close();
  }
});

test("Phase 10: admin face verification matches candidate, returns Unverified on mismatch, and serves local models", async () => {
  const ctx = await startTestServer();
  try {
    const { superAuth, cadetAuth, cadetId } = await setupUsers(ctx);

    await fetch(`${ctx.baseUrl}/api/admin/cadets/${cadetId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ approval_status: "approved", reason: "Approved" }),
    });

    const enrollVecs = [makeVec(2.2, 0.001), makeVec(2.2, 0.002), makeVec(2.2, -0.001)];
    await fetch(`${ctx.baseUrl}/api/face/enroll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({ consent_given: true, embeddings: enrollVecs }),
    });

    const ev = await (
      await fetch(`${ctx.baseUrl}/api/admin/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${superAuth.token}`,
        },
        body: JSON.stringify({
          event_name: "Parade",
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

    // Cadet cannot call admin face verify (403)
    const cadetVerifyTry = await fetch(`${ctx.baseUrl}/api/admin/face/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cadetAuth.token}`,
      },
      body: JSON.stringify({ session_id: sess.session.id, embedding: makeVec(2.2, 0) }),
    });
    assert.equal(cadetVerifyTry.status, 403);

    // Matching probe returns candidate WITHOUT auto-recording attendance
    const matchRes = await fetch(`${ctx.baseUrl}/api/admin/face/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ session_id: sess.session.id, embedding: makeVec(2.2, 0.005) }),
    });
    assert.equal(matchRes.status, 200);
    const matchJson = await matchRes.json();
    assert.equal(matchJson.matched, true);
    assert.equal(matchJson.status, "matched");
    assert.equal(matchJson.candidate.register_number, "24NCC801");
    assert.equal(matchJson.session_attendance.signed_in, false);

    // Unrelated probe returns Unverified
    const missRes = await fetch(`${ctx.baseUrl}/api/admin/face/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${superAuth.token}`,
      },
      body: JSON.stringify({ session_id: sess.session.id, embedding: makeVec(8.7, 0) }),
    });
    assert.equal(missRes.status, 200);
    const missJson = await missRes.json();
    assert.equal(missJson.matched, false);
    assert.equal(missJson.status, "unverified");

    // Local face-api bundle and model weights are served offline/locally
    const bundleRes = await fetch(`${ctx.baseUrl}/vendor/face-api/dist/face-api.js`);
    assert.equal(bundleRes.status, 200);
    await bundleRes.arrayBuffer();
    const modelRes = await fetch(
      `${ctx.baseUrl}/vendor/face-api/model/tiny_face_detector_model-weights_manifest.json`
    );
    assert.equal(modelRes.status, 200);
    await modelRes.json();
  } finally {
    await ctx.close();
  }
});
