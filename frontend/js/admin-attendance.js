(() => {
  const user = window.AuthSession.getUser();
  if (!user || (user.role !== "admin" && user.role !== "super_admin")) {
    window.location.href = "../login.html";
    return;
  }

  if (user.role === "super_admin") {
    document.getElementById("superAdminNavItem").classList.remove("d-none");
  }
  document.getElementById("logoutBtn").addEventListener("click", () => {
    window.AuthSession.logout("../login.html");
  });

  const alertBox = document.getElementById("alertBox");
  const sessionSelect = document.getElementById("sessionSelect");
  const cadetSelect = document.getElementById("cadetSelect");
  const attendanceBody = document.getElementById("attendanceBody");
  const videoEl = document.getElementById("cameraVideo");
  const scanSignInBtn = document.getElementById("scanSignInBtn");
  const scanSignOutBtn = document.getElementById("scanSignOutBtn");
  const faceVerifyFeedback = document.getElementById("faceVerifyFeedback");
  const matchResultBox = document.getElementById("matchResultBox");
  let mediaStream = null;

  function showAlert(msg, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = msg;
  }

  async function api(path, options = {}) {
    const res = await window.AuthSession.apiFetch(`${window.APP_CONFIG.API_BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    if (res.status === 401 || res.status === 403) {
      window.AuthSession.clear();
      window.location.href = "../login.html";
      return null;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data;
  }

  function formatTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  async function loadSessions() {
    const data = await api("/admin/events");
    if (!data) return;
    sessionSelect.textContent = "";

    const urlSessionId = new URLSearchParams(window.location.search).get("session_id");
    let count = 0;
    for (const ev of data.events) {
      for (const s of ev.sessions) {
        const opt = document.createElement("option");
        opt.value = s.id;
        opt.textContent = `${ev.event_name} — ${s.session_name} (${s.session_date}) [${s.session_status}]`;
        if (urlSessionId && urlSessionId === s.id) opt.selected = true;
        sessionSelect.appendChild(opt);
        count += 1;
      }
    }

    if (count === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No sessions found — create an event & session first";
      sessionSelect.appendChild(opt);
      return;
    }

    await loadSessionAttendance();
  }

  async function loadSessionAttendance() {
    const sessionId = sessionSelect.value;
    if (!sessionId) return;

    try {
      const data = await api(`/admin/sessions/${encodeURIComponent(sessionId)}/attendance`);
      if (!data) return;

      document.getElementById("sessionStatusLabel").textContent =
        data.session.session_status.toUpperCase();
      document.getElementById("sumEligible").textContent = data.summary.total_eligible;
      document.getElementById("sumIn").textContent = data.summary.signed_in_count;
      document.getElementById("sumOut").textContent = data.summary.signed_out_count;
      document.getElementById("sumMissing").textContent = data.summary.missing_sign_out_count;

      const prevCadet = cadetSelect.value;
      cadetSelect.textContent = "";
      attendanceBody.textContent = "";

      if (data.records.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "No approved cadets available";
        cadetSelect.appendChild(opt);

        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 7;
        td.className = "text-center text-muted py-4";
        td.textContent = "No approved cadets found. Approve cadets first.";
        tr.appendChild(td);
        attendanceBody.appendChild(tr);
        return;
      }

      for (const r of data.records) {
        const opt = document.createElement("option");
        opt.value = r.cadet_id;
        opt.textContent = `${r.register_number} — ${r.full_name}`;
        if (prevCadet && prevCadet === r.cadet_id) opt.selected = true;
        cadetSelect.appendChild(opt);

        const tr = document.createElement("tr");
        for (const val of [
          r.register_number,
          r.full_name,
          r.department,
          formatTime(r.sign_in_at),
          r.sign_out_at ? formatTime(r.sign_out_at) : r.sign_in_at ? "Pending" : "—",
          r.verification_method || "—",
        ]) {
          const td = document.createElement("td");
          td.textContent = val;
          tr.appendChild(td);
        }

        const tdFlag = document.createElement("td");
        const b = document.createElement("span");
        if (r.sign_in_at && r.sign_out_at) {
          b.className = "badge text-bg-success";
          b.textContent = "Completed";
        } else if (r.missing_sign_out) {
          b.className = "badge text-bg-warning";
          b.textContent = "Missing Sign-Out";
        } else {
          b.className = "badge text-bg-secondary";
          b.textContent = "Not Signed In";
        }
        tdFlag.appendChild(b);
        tr.appendChild(tdFlag);
        attendanceBody.appendChild(tr);
      }
    } catch (err) {
      showAlert(err.message);
    }
  }

  async function submitAttendance(
    endpoint,
    overrideCadetId,
    method = "manual_verification",
    confidence = null,
    verificationTicket = null
  ) {
    const sessionId = sessionSelect.value;
    const cadetId = overrideCadetId || cadetSelect.value;
    if (!sessionId || !cadetId) {
      showAlert("Select both an open session and an approved cadet.");
      return;
    }
    try {
      const payload = {
        session_id: sessionId,
        cadet_id: cadetId,
        verification_method: method,
        match_confidence: confidence,
      };
      if (verificationTicket) {
        payload.verification_ticket = verificationTicket;
      }
      const res = await api(endpoint, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showAlert(res.message, "success");
      await loadSessionAttendance();
    } catch (err) {
      showAlert(err.message);
    }
  }

  function renderMatchResult(data, scanMode) {
    matchResultBox.classList.remove("d-none");
    matchResultBox.textContent = "";

    if (!data.matched || !data.candidate) {
      matchResultBox.className = "p-2 rounded border border-warning bg-warning-subtle small";
      const strong = document.createElement("strong");
      strong.textContent = "Unverified: ";
      matchResultBox.appendChild(strong);
      matchResultBox.appendChild(
        document.createTextNode(
          data.message || "No reliable face match found. Use manual verification if the cadet is present."
        )
      );
      return;
    }

    matchResultBox.className = "p-2 rounded border border-success bg-success-subtle small";
    const c = data.candidate;
    const pct = Math.round((data.confidence || 0) * 100);

    const header = document.createElement("div");
    header.className = "fw-bold mb-1";
    header.textContent = `Candidate: ${c.full_name} (${c.register_number}) — ${pct}% match`;
    matchResultBox.appendChild(header);

    const meta = document.createElement("div");
    meta.className = "text-muted mb-2";
    meta.textContent = `${c.department} • Shift ${c.shift} / Year ${c.year}`;
    matchResultBox.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "d-flex flex-wrap gap-2 align-items-center";

    const sessState = data.session_attendance || {};
    if (scanMode === "sign_in") {
      if (!sessState.signed_in) {
        const btnIn = document.createElement("button");
        btnIn.type = "button";
        btnIn.className = "btn btn-success btn-sm";
        btnIn.textContent = "Confirm & Record Sign-In";
        btnIn.addEventListener("click", async () => {
          await submitAttendance(
            "/admin/attendance/sign-in",
            c.cadet_id,
            "face_match",
            data.confidence,
            data.verification_ticket
          );
          matchResultBox.classList.add("d-none");
        });
        actions.appendChild(btnIn);
      } else {
        const doneNote = document.createElement("span");
        doneNote.className = "badge text-bg-info";
        doneNote.textContent = `Already signed in (${formatTime(sessState.sign_in_at)})`;
        actions.appendChild(doneNote);
      }
    } else if (scanMode === "sign_out") {
      if (!sessState.signed_in) {
        const warnNote = document.createElement("span");
        warnNote.className = "badge text-bg-danger";
        warnNote.textContent = "Cannot sign out before signing in — use Scan Sign-In first.";
        actions.appendChild(warnNote);
      } else if (!sessState.signed_out) {
        const btnOut = document.createElement("button");
        btnOut.type = "button";
        btnOut.className = "btn btn-warning btn-sm";
        btnOut.textContent = "Confirm & Record Sign-Out";
        btnOut.addEventListener("click", async () => {
          await submitAttendance(
            "/admin/attendance/sign-out",
            c.cadet_id,
            "face_match",
            data.confidence,
            data.verification_ticket
          );
          matchResultBox.classList.add("d-none");
        });
        actions.appendChild(btnOut);
      } else {
        const doneNote = document.createElement("span");
        doneNote.className = "badge text-bg-info";
        doneNote.textContent = `Already signed out (${formatTime(sessState.sign_out_at)})`;
        actions.appendChild(doneNote);
      }
    }

    matchResultBox.appendChild(actions);
  }

  document.getElementById("signInBtn").addEventListener("click", () => submitAttendance("/admin/attendance/sign-in"));
  document.getElementById("signOutBtn").addEventListener("click", () => submitAttendance("/admin/attendance/sign-out"));
  document.getElementById("refreshBtn").addEventListener("click", loadSessionAttendance);
  sessionSelect.addEventListener("change", loadSessionAttendance);

  document.getElementById("oneClickOdBtn").addEventListener("click", async () => {
    const sessionId = sessionSelect.value;
    if (!sessionId) {
      showAlert("Select a session first.");
      return;
    }
    const btn = document.getElementById("oneClickOdBtn");
    btn.disabled = true;
    try {
      const data = await api("/admin/od/generate", {
        method: "POST",
        body: JSON.stringify({ session_id: sessionId }),
      });
      if (!data) return;

      const base = window.APP_CONFIG.API_BASE_URL.replace(/\/api\/?$/, "");
      const dlRes = await window.AuthSession.apiFetch(`${base}${data.document.docx_download_url}`);
      if (!dlRes.ok) {
        showAlert("OD generated, but automatic download failed. Open OD Form page to download.");
        return;
      }
      const blob = await dlRes.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `NCC-OD-Form-${data.document.id.slice(0, 8)}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);

      showAlert(`${data.message} Word (.docx) downloaded.`, "success");
    } catch (err) {
      showAlert(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("startCamBtn").addEventListener("click", async () => {
    try {
      const facing = document.getElementById("cameraFacing").value || "user";
      if (mediaStream) {
        mediaStream.getTracks().forEach((t) => t.stop());
      }
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 } },
      });
      videoEl.srcObject = mediaStream;
      await new Promise((resolve) => {
        videoEl.onloadedmetadata = () => resolve();
      });
      await window.FaceHelper.ensureModelsLoaded((msg) => {
        faceVerifyFeedback.textContent = msg;
      });
      scanSignInBtn.disabled = false;
      scanSignOutBtn.disabled = false;
      faceVerifyFeedback.textContent =
        "Camera & face models ready. Choose 'Scan Sign-In' or 'Scan Sign-Out'.";
    } catch (err) {
      showAlert(err.message || "Camera access denied or unavailable. Use manual verification.", "warning");
    }
  });

  document.getElementById("stopCamBtn").addEventListener("click", () => {
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
      videoEl.srcObject = null;
    }
    scanSignInBtn.disabled = true;
    scanSignOutBtn.disabled = true;
    faceVerifyFeedback.textContent = "Camera stopped.";
  });

  async function runFaceScan(scanMode) {
    const sessionId = sessionSelect.value;
    if (!sessionId) {
      showAlert("Select an open session before scanning.");
      return;
    }
    scanSignInBtn.disabled = true;
    scanSignOutBtn.disabled = true;
    try {
      faceVerifyFeedback.textContent = "Checking face quality & liveness (blink or slight head move)...";
      const frame1 = await window.FaceHelper.captureValidatedSample(videoEl);
      if (!frame1.ok) {
        faceVerifyFeedback.textContent = frame1.reason;
        return;
      }
      await new Promise((r) => setTimeout(r, 450));
      const frame2 = await window.FaceHelper.captureValidatedSample(videoEl);
      if (!frame2.ok) {
        faceVerifyFeedback.textContent = frame2.reason;
        return;
      }
      const livenessCheck = window.FaceHelper.checkLivenessVariation([frame1, frame2]);
      if (!livenessCheck.ok) {
        faceVerifyFeedback.textContent = livenessCheck.reason;
        return;
      }
      faceVerifyFeedback.textContent = "Matching face embedding on server...";
      const res = await api("/admin/face/verify", {
        method: "POST",
        body: JSON.stringify({
          session_id: sessionId,
          embedding: frame2.embedding,
        }),
      });
      if (!res) return;
      faceVerifyFeedback.textContent = `Quality & liveness OK (score ${frame2.score}, light ${frame2.brightness}).`;
      renderMatchResult(res, scanMode);
    } catch (err) {
      showAlert(err.message);
    } finally {
      if (mediaStream) {
        scanSignInBtn.disabled = false;
        scanSignOutBtn.disabled = false;
      }
    }
  }

  scanSignInBtn.addEventListener("click", () => runFaceScan("sign_in"));
  scanSignOutBtn.addEventListener("click", () => runFaceScan("sign_out"));

  loadSessions();
})();
