(() => {
  const token = window.AuthSession.getToken();
  const user = window.AuthSession.getUser();
  if (!token || !user || user.role !== "super_admin") {
    window.location.href = "../login.html";
    return;
  }

  document.getElementById("signedInEmail").textContent = `Signed in as ${user.email}`;
  document.getElementById("logoutBtn").addEventListener("click", () => {
    window.AuthSession.clear();
    window.location.href = "../login.html";
  });

  const alertBox = document.getElementById("alertBox");
  function showError(msg) {
    alertBox.className = "alert alert-danger";
    alertBox.textContent = msg;
  }

  async function apiGet(path) {
    const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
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

  async function loadDashboard() {
    try {
      const [ov, audit] = await Promise.all([
        apiGet("/super-admin/overview"),
        apiGet("/super-admin/audit-logs?limit=25"),
      ]);
      if (!ov || !audit) return;

      document.getElementById("statAdmins").textContent = ov.overview.active_admins;
      document.getElementById("statPending").textContent = ov.overview.pending_cadets;
      document.getElementById("statApproved").textContent = ov.overview.approved_cadets;
      document.getElementById("statAudits").textContent = ov.overview.total_audit_logs;

      const tbody = document.getElementById("auditTableBody");
      tbody.textContent = "";
      if (audit.logs.length === 0) {
        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 5;
        td.className = "text-center text-muted py-4";
        td.textContent = "No audit logs yet.";
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
      }

      for (const log of audit.logs) {
        const tr = document.createElement("tr");
        const cells = [
          log.created_at,
          log.actor_email || log.actor_id,
          log.action,
          log.target_table || "—",
          log.reason || "—",
        ];
        for (const val of cells) {
          const td = document.createElement("td");
          td.textContent = val;
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    } catch (err) {
      showError(err.message);
    }
  }

  document.getElementById("refreshBtn").addEventListener("click", loadDashboard);
  loadDashboard();
})();
