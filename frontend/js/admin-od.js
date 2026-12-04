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
  const eventSelect = document.getElementById("eventSelect");
  const sessionPick = document.getElementById("sessionPick");
  const particularsInput = document.getElementById("particularsInput");
  const onDutyInput = document.getElementById("onDutyInput");
  const cadetChecklist = document.getElementById("cadetChecklist");
  const previewBody = document.getElementById("previewBody");
  const historyBody = document.getElementById("historyBody");

  let eventsData = [];
  let approvedCadets = [];
  const selectedIds = new Set();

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

  function formatDept(c) {
    const dept = String(c.department || "").trim().toUpperCase();
    const yr = String(c.year || "").trim().toUpperCase();
    if (!yr || /^(I|II|III|1|2|3)\b/.test(dept)) return dept;
    return `${yr} ${dept}`;
  }

  function formatShift(s) {
    const clean = String(s || "").trim().replace(/^shift[-\s]*/i, "");
    return clean ? `SHIFT-${clean.toUpperCase()}` : "—";
  }

  function renderPreview() {
    previewBody.textContent = "";
    const chosen = approvedCadets.filter((c) => selectedIds.has(c.id));
    if (chosen.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 7;
      td.className = "text-center text-muted py-3";
      td.textContent = "Select cadets to preview the combined OD table.";
      tr.appendChild(td);
      previewBody.appendChild(tr);
      return;
    }

    chosen.forEach((c, idx) => {
      const tr = document.createElement("tr");
      const vals = [
        { text: String(idx + 1), center: true },
        { text: c.register_number, center: true },
        { text: c.full_name.toUpperCase(), center: false },
        { text: formatDept(c), center: false },
        { text: formatShift(c.shift), center: true },
      ];
      for (const v of vals) {
        const td = document.createElement("td");
        if (v.center) td.className = "text-center";
        td.textContent = v.text;
        tr.appendChild(td);
      }

      if (idx === 0) {
        const tdPart = document.createElement("td");
        tdPart.rowSpan = chosen.length;
        tdPart.className = "text-center";
        tdPart.textContent = particularsInput.value.trim() || "—";
        tr.appendChild(tdPart);

        const tdOd = document.createElement("td");
        tdOd.rowSpan = chosen.length;
        tdOd.className = "text-center";
        tdOd.textContent = onDutyInput.value.trim() || "—";
        tr.appendChild(tdOd);
      }
      previewBody.appendChild(tr);
    });
  }

  function renderChecklist() {
    cadetChecklist.textContent = "";
    if (approvedCadets.length === 0) {
      cadetChecklist.textContent =
        "No cadets have completed both sign-in and sign-out for this session yet.";
      return;
    }
    for (const c of approvedCadets) {
      const div = document.createElement("div");
      div.className = "form-check small";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "form-check-input";
      cb.id = `cad_${c.id}`;
      cb.checked = selectedIds.has(c.id);
      cb.addEventListener("change", () => {
        if (cb.checked) selectedIds.add(c.id);
        else selectedIds.delete(c.id);
        renderPreview();
      });

      const lbl = document.createElement("label");
      lbl.className = "form-check-label";
      lbl.htmlFor = cb.id;
      lbl.textContent = `${c.register_number} — ${c.full_name} (${formatDept(c)})`;

      div.appendChild(cb);
      div.appendChild(lbl);
      cadetChecklist.appendChild(div);
    }
  }

  async function syncCompletedFromSession(silent = false) {
    const sid = sessionPick.value;
    if (!sid) {
      approvedCadets = [];
      selectedIds.clear();
      renderChecklist();
      renderPreview();
      return;
    }
    try {
      const data = await api(`/admin/sessions/${encodeURIComponent(sid)}/attendance`);
      if (!data) return;
      const completed = data.records
        .filter((r) => Boolean(r.sign_in_at && r.sign_out_at))
        .map((r) => ({
          id: r.cadet_id,
          full_name: r.full_name,
          register_number: r.register_number,
          department: r.department,
          shift: r.shift,
          year: r.year,
        }));
      const incompleteCount = data.records.filter(
        (r) => Boolean(r.sign_in_at && !r.sign_out_at)
      ).length;

      approvedCadets = completed;
      selectedIds.clear();
      for (const c of completed) {
        selectedIds.add(c.id);
      }
      renderChecklist();
      renderPreview();
      const note = document.getElementById("autoSyncNote");
      if (note) {
        note.textContent =
          `${completed.length} cadet(s) completed both sign-in & sign-out` +
          (incompleteCount > 0
            ? ` (${incompleteCount} missing sign-out excluded).`
            : ".");
      }
      if (!silent) {
        showAlert(
          `Synced ${completed.length} completed cadet(s) (signed in & signed out) from session.`,
          "info"
        );
      }
    } catch (err) {
      if (!silent) showAlert(err.message);
    }
  }

  async function populateSessionsForEvent() {
    const ev = eventsData.find((e) => e.id === eventSelect.value);
    sessionPick.textContent = "";
    if (!ev) return;

    if (ev.default_particulars) particularsInput.value = ev.default_particulars;
    if (ev.default_on_duty_wording) {
      onDutyInput.value = ev.default_on_duty_wording;
    } else {
      const d = new Date(`${ev.start_date}T00:00:00Z`);
      const day = Number.isNaN(d.getTime()) ? ev.start_date : d.getUTCDate();
      const month = Number.isNaN(d.getTime())
        ? ""
        : d.toLocaleString("en-US", { month: "long", timeZone: "UTC" }).toUpperCase();
      const yr = Number.isNaN(d.getTime()) ? "" : d.getUTCFullYear();
      const formatted = month ? `${day}TH ${month} ${yr}` : ev.start_date;
      onDutyInput.value = `EXEMPTION FROM ALL ACADEMIC WORKS AND REGULAR CLASSES ON ${formatted}`;
    }

    for (const s of ev.sessions || []) {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = `${s.session_name} (${s.session_date})`;
      sessionPick.appendChild(opt);
    }
    if ((ev.sessions || []).length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No sessions in this event";
      sessionPick.appendChild(opt);
    }
    await syncCompletedFromSession(true);
  }

  async function loadHistory() {
    const data = await api("/admin/od");
    if (!data) return;
    historyBody.textContent = "";
    if (data.documents.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 4;
      td.className = "text-center text-muted py-3";
      td.textContent = "No OD forms generated yet.";
      tr.appendChild(td);
      historyBody.appendChild(tr);
      return;
    }

    for (const d of data.documents) {
      const tr = document.createElement("tr");

      const tdEv = document.createElement("td");
      tdEv.textContent = d.event_name;
      tr.appendChild(tdEv);

      const tdCnt = document.createElement("td");
      tdCnt.textContent = `${d.cadet_count} cadet(s)`;
      tr.appendChild(tdCnt);

      const tdTime = document.createElement("td");
      tdTime.textContent = new Date(d.generated_at).toLocaleString();
      tr.appendChild(tdTime);

      const tdDl = document.createElement("td");
      tdDl.className = "text-nowrap";

      const btnDocx = document.createElement("button");
      btnDocx.type = "button";
      btnDocx.className = "btn btn-outline-primary btn-sm me-1";
      btnDocx.textContent = "Word (.docx)";
      btnDocx.addEventListener("click", () =>
        downloadProtectedFile(d.docx_download_url, `NCC-OD-Form-${d.id.slice(0, 8)}.docx`)
      );

      const btnPdf = document.createElement("button");
      btnPdf.type = "button";
      btnPdf.className = "btn btn-outline-danger btn-sm";
      btnPdf.textContent = "PDF (.pdf)";
      btnPdf.addEventListener("click", () =>
        downloadProtectedFile(d.pdf_download_url, `NCC-OD-Form-${d.id.slice(0, 8)}.pdf`)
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

      eventsData = evRes.events || [];

      eventSelect.textContent = "";
      for (const ev of eventsData) {
        const opt = document.createElement("option");
        opt.value = ev.id;
        opt.textContent = `${ev.event_name} (${ev.start_date})`;
        eventSelect.appendChild(opt);
      }
      if (eventsData.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "No events found — create an event first";
        eventSelect.appendChild(opt);
      }

      await populateSessionsForEvent();
      await loadHistory();
    } catch (err) {
      showAlert(err.message);
    }
  }

  document.getElementById("loadAttendeesBtn").addEventListener("click", () => {
    syncCompletedFromSession(false);
  });
  sessionPick.addEventListener("change", () => {
    syncCompletedFromSession(true);
  });

  document.getElementById("selectAllBtn").addEventListener("click", () => {
    approvedCadets.forEach((c) => selectedIds.add(c.id));
    renderChecklist();
    renderPreview();
  });

  document.getElementById("clearAllBtn").addEventListener("click", () => {
    selectedIds.clear();
    renderChecklist();
    renderPreview();
  });

  eventSelect.addEventListener("change", populateSessionsForEvent);
  particularsInput.addEventListener("input", renderPreview);
  onDutyInput.addEventListener("input", renderPreview);

  document.getElementById("odForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!eventSelect.value) {
      showAlert("Create and select an event first.");
      return;
    }
    if (selectedIds.size === 0) {
      showAlert("Select at least one approved cadet.");
      return;
    }
    const btn = document.getElementById("generateBtn");
    btn.disabled = true;
    try {
      const res = await api("/admin/od/generate", {
        method: "POST",
        body: JSON.stringify({
          event_id: eventSelect.value,
          session_id: sessionPick.value || undefined,
          cadet_ids: Array.from(selectedIds),
          particulars: particularsInput.value.trim() || "NCC ACTIVITY",
          on_duty_wording: onDutyInput.value.trim(),
        }),
      });
      showAlert(`${res.message} Downloading Word (.docx)...`, "success");
      await loadHistory();
      await downloadProtectedFile(
        res.document.docx_download_url,
        `NCC-OD-Form-${res.document.id.slice(0, 8)}.docx`
      );
    } catch (err) {
      showAlert(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  init();
})();
