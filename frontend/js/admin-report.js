(() => {
  const token = window.AuthSession.getToken();
  const user = window.AuthSession.getUser();
  if (!token || !user || (user.role !== "admin" && user.role !== "super_admin")) {
    window.location.href = "../login.html";
    return;
  }

  if (user.role === "super_admin") {
    document.getElementById("superAdminNavItem").classList.remove("d-none");
  }
  document.getElementById("logoutBtn").addEventListener("click", () => {
    window.AuthSession.clear();
    window.location.href = "../login.html";
  });

  const alertBox = document.getElementById("alertBox");
  const sessionSelect = document.getElementById("sessionSelect");
  const previewBody = document.getElementById("previewBody");
  const historyBody = document.getElementById("historyBody");
  const summaryText = document.getElementById("summaryText");

  function showAlert(msg, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = msg;
  }

  async function api(path, options = {}) {
    const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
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

  async function downloadProtectedFile(url, filename) {
    const base = window.APP_CONFIG.API_BASE_URL.replace(/\/api\/?$/, "");
    const res = await fetch(`${base}${url}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      showAlert("Download failed or unauthorized.");
      return;
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  }

  function fmtTime(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function fmtDur(m) {
    if (m === null || m === undefined) return "—";
    const h = Math.floor(m / 60);
    const mins = m % 60;
    return h === 0 ? `${mins}m` : `${h}h ${mins}m`;
  }

  async function loadPreview() {
    const sid = sessionSelect.value;
    if (!sid) return;
    const data = await api(`/admin/sessions/${encodeURIComponent(sid)}/attendance`);
    if (!data) return;

    const s = data.summary;
    summaryText.textContent = `Eligible: ${s.total_eligible} | Signed In: ${s.signed_in_count} | Signed Out: ${s.signed_out_count} | Missing Out: ${s.missing_sign_out_count}`;

    previewBody.textContent = "";
    if (data.records.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 8;
      td.className = "text-center text-muted py-3";
      td.textContent = "No eligible cadets found.";
      tr.appendChild(td);
      previewBody.appendChild(tr);
      return;
    }

    data.records.forEach((r, idx) => {
      const tr = document.createElement("tr");
      const vals = [
        String(idx + 1),
        r.full_name,
        r.register_number,
        `${r.year} ${r.department}`,
        r.sign_in_at ? fmtTime(r.sign_in_at) : "Not Recorded",
        r.sign_out_at ? fmtTime(r.sign_out_at) : r.sign_in_at ? "Pending" : "Not Recorded",
        fmtDur(r.duration_minutes),
        r.verification_method || "—",
      ];
      for (const v of vals) {
        const td = document.createElement("td");
        td.textContent = v;
        tr.appendChild(td);
      }
      previewBody.appendChild(tr);
    });
  }

  async function loadHistory() {
    const data = await api("/admin/reports");
    if (!data) return;
    historyBody.textContent = "";
    if (data.reports.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 4;
      td.className = "text-center text-muted py-3";
      td.textContent = "No attendance reports generated yet.";
      tr.appendChild(td);
      historyBody.appendChild(tr);
      return;
    }

    for (const r of data.reports) {
      const tr = document.createElement("tr");
      const sum = r.summary || {};

      const tdTitle = document.createElement("td");
      tdTitle.textContent = `${sum.event_name || "Event"} — ${sum.session_name || "Session"} (${sum.session_date || ""})`;
      tr.appendChild(tdTitle);

      const tdStats = document.createElement("td");
      tdStats.textContent = `${sum.signed_in_count || 0} in / ${sum.signed_out_count || 0} out (of ${sum.total_eligible || 0})`;
      tr.appendChild(tdStats);

      const tdTime = document.createElement("td");
      tdTime.textContent = new Date(r.generated_at).toLocaleString();
      tr.appendChild(tdTime);

      const tdDl = document.createElement("td");
      tdDl.className = "text-nowrap";

      const btnDocx = document.createElement("button");
      btnDocx.type = "button";
      btnDocx.className = "btn btn-outline-primary btn-sm me-1";
      btnDocx.textContent = "Word (.docx)";
      btnDocx.addEventListener("click", () =>
        downloadProtectedFile(r.docx_download_url, `NCC-Attendance-Report-${r.id.slice(0, 8)}.docx`)
      );

      const btnPdf = document.createElement("button");
      btnPdf.type = "button";
      btnPdf.className = "btn btn-outline-danger btn-sm";
      btnPdf.textContent = "PDF (.pdf)";
      btnPdf.addEventListener("click", () =>
        downloadProtectedFile(r.pdf_download_url, `NCC-Attendance-Report-${r.id.slice(0, 8)}.pdf`)
      );

      tdDl.appendChild(btnDocx);
      tdDl.appendChild(btnPdf);
      tr.appendChild(tdDl);
      historyBody.appendChild(tr);
    }
  }

  async function init() {
    try {
      const evRes = await api("/admin/events");
      if (!evRes) return;
      sessionSelect.textContent = "";

      for (const ev of evRes.events || []) {
        for (const s of ev.sessions || []) {
          const opt = document.createElement("option");
          opt.value = s.id;
          opt.textContent = `${ev.event_name} — ${s.session_name} (${s.session_date})`;
          sessionSelect.appendChild(opt);
        }
      }
      if (sessionSelect.options.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "No sessions found — create an event & session first";
        sessionSelect.appendChild(opt);
      }
      await loadPreview();
      await loadHistory();
    } catch (err) {
      showAlert(err.message);
    }
  }

  sessionSelect.addEventListener("change", loadPreview);
  document.getElementById("generateReportBtn").addEventListener("click", async () => {
    const sid = sessionSelect.value;
    if (!sid) {
      showAlert("Select a session first.");
      return;
    }
    const btn = document.getElementById("generateReportBtn");
    btn.disabled = true;
    try {
      const res = await api("/admin/reports/generate", {
        method: "POST",
        body: JSON.stringify({ session_id: sid }),
      });
      showAlert(res.message, "success");
      await loadHistory();
    } catch (err) {
      showAlert(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  init();
})();
