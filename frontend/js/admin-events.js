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
  const eventsList = document.getElementById("eventsList");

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

  function statusBadgeClass(status) {
    if (status === "open") return "badge text-bg-success";
    if (status === "closed") return "badge text-bg-secondary";
    return "badge text-bg-warning";
  }

  async function loadEvents() {
    try {
      const data = await api("/admin/events");
      if (!data) return;
      eventsList.textContent = "";

      if (data.events.length === 0) {
        const empty = document.createElement("div");
        empty.className = "card border-0 shadow-sm p-4 text-center text-muted";
        empty.textContent = "No events created yet. Use the form on the left to add an NCC event.";
        eventsList.appendChild(empty);
        return;
      }

      for (const ev of data.events) {
        const card = document.createElement("div");
        card.className = "card border-0 shadow-sm";

        const body = document.createElement("div");
        body.className = "card-body";

        const header = document.createElement("div");
        header.className = "d-flex justify-content-between align-items-start mb-2";
        const titleWrap = document.createElement("div");
        const h3 = document.createElement("h3");
        h3.className = "h6 fw-bold mb-0";
        h3.textContent = ev.event_name;
        const meta = document.createElement("div");
        meta.className = "small text-muted";
        meta.textContent = `${ev.location} • ${ev.start_date} to ${ev.end_date} • Particulars: ${ev.default_particulars}`;
        titleWrap.appendChild(h3);
        titleWrap.appendChild(meta);
        header.appendChild(titleWrap);
        body.appendChild(header);

        // Sessions list
        const sessTitle = document.createElement("div");
        sessTitle.className = "small fw-semibold mt-3 mb-2";
        sessTitle.textContent = "Attendance Sessions";
        body.appendChild(sessTitle);

        if (ev.sessions.length === 0) {
          const p = document.createElement("p");
          p.className = "small text-muted mb-2";
          p.textContent = "No sessions added yet.";
          body.appendChild(p);
        } else {
          const ul = document.createElement("ul");
          ul.className = "list-group list-group-flush mb-3";
          for (const s of ev.sessions) {
            const li = document.createElement("li");
            li.className =
              "list-group-item px-0 d-flex flex-wrap justify-content-between align-items-center gap-2 small";

            const info = document.createElement("div");
            info.textContent = `${s.session_name} (${s.session_date}) `;
            const badge = document.createElement("span");
            badge.className = statusBadgeClass(s.session_status);
            badge.textContent = s.session_status.toUpperCase();
            info.appendChild(badge);
            li.appendChild(info);

            const btns = document.createElement("div");
            btns.className = "d-flex gap-1";
            if (s.session_status !== "open") {
              const openBtn = document.createElement("button");
              openBtn.type = "button";
              openBtn.className = "btn btn-outline-success btn-sm";
              openBtn.textContent = "Open";
              openBtn.addEventListener("click", () => updateSessionStatus(s.id, "open"));
              btns.appendChild(openBtn);
            }
            if (s.session_status === "open") {
              const closeBtn = document.createElement("button");
              closeBtn.type = "button";
              closeBtn.className = "btn btn-outline-secondary btn-sm";
              closeBtn.textContent = "Close";
              closeBtn.addEventListener("click", () => updateSessionStatus(s.id, "closed"));
              btns.appendChild(closeBtn);
            }
            const attLink = document.createElement("a");
            attLink.href = `./attendance.html?session_id=${encodeURIComponent(s.id)}`;
            attLink.className = "btn btn-primary btn-sm";
            attLink.textContent = "Attendance";
            btns.appendChild(attLink);

            li.appendChild(btns);
            ul.appendChild(li);
          }
          body.appendChild(ul);
        }

        // Inline add-session form
        const addForm = document.createElement("form");
        addForm.className = "row g-2 align-items-end border-top pt-2";

        const colName = document.createElement("div");
        colName.className = "col-sm-4";
        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.required = true;
        nameInput.className = "form-control form-control-sm";
        nameInput.placeholder = "Session (e.g. Morning)";
        colName.appendChild(nameInput);

        const colDate = document.createElement("div");
        colDate.className = "col-sm-4";
        const dateInput = document.createElement("input");
        dateInput.type = "date";
        dateInput.required = true;
        dateInput.value = ev.start_date;
        dateInput.min = ev.start_date;
        dateInput.max = ev.end_date;
        dateInput.className = "form-control form-control-sm";
        colDate.appendChild(dateInput);

        const colBtn = document.createElement("div");
        colBtn.className = "col-sm-4";
        const addBtn = document.createElement("button");
        addBtn.type = "submit";
        addBtn.className = "btn btn-outline-primary btn-sm w-100";
        addBtn.textContent = "+ Add Session";
        colBtn.appendChild(addBtn);

        addForm.appendChild(colName);
        addForm.appendChild(colDate);
        addForm.appendChild(colBtn);

        addForm.addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            const res = await api(`/admin/events/${ev.id}/sessions`, {
              method: "POST",
              body: JSON.stringify({
                session_name: nameInput.value.trim(),
                session_date: dateInput.value,
                session_status: "open",
              }),
            });
            showAlert(res.message, "success");
            loadEvents();
          } catch (err) {
            showAlert(err.message);
          }
        });

        body.appendChild(addForm);
        card.appendChild(body);
        eventsList.appendChild(card);
      }
    } catch (err) {
      showAlert(err.message);
    }
  }

  async function updateSessionStatus(sessionId, status) {
    try {
      const res = await api(`/admin/sessions/${sessionId}`, {
        method: "PATCH",
        body: JSON.stringify({ session_status: status }),
      });
      showAlert(res.message, "success");
      loadEvents();
    } catch (err) {
      showAlert(err.message);
    }
  }

  document.getElementById("createEventForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/admin/events", {
        method: "POST",
        body: JSON.stringify({
          event_name: document.getElementById("eventName").value.trim(),
          location: document.getElementById("eventLocation").value.trim(),
          start_date: document.getElementById("startDate").value,
          end_date: document.getElementById("endDate").value,
          default_particulars: document.getElementById("defaultParticulars").value.trim(),
          default_on_duty_wording: document.getElementById("defaultOnDuty").value.trim(),
        }),
      });
      showAlert(res.message, "success");
      e.target.reset();
      document.getElementById("defaultParticulars").value = "NCC ACTIVITY";
      loadEvents();
    } catch (err) {
      showAlert(err.message);
    }
  });

  document.getElementById("refreshBtn").addEventListener("click", loadEvents);
  loadEvents();
})();
