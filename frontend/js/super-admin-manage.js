(() => {
  const token = window.AuthSession.getToken();
  const user = window.AuthSession.getUser();
  if (!token || !user || user.role !== "super_admin") {
    window.location.href = "../login.html";
    return;
  }

  document.getElementById("logoutBtn").addEventListener("click", () => {
    window.AuthSession.clear();
    window.location.href = "../login.html";
  });

  const alertBox = document.getElementById("alertBox");
  const form = document.getElementById("createAdminForm");
  const createBtn = document.getElementById("createBtn");
  const adminsBody = document.getElementById("adminsBody");

  function showAlert(msg, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = msg;
  }

  async function loadAdmins() {
    const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/super-admin/admins`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      window.AuthSession.clear();
      window.location.href = "../login.html";
      return;
    }
    const data = await res.json();
    adminsBody.textContent = "";

    for (const a of data.admins) {
      const tr = document.createElement("tr");

      const tdEmail = document.createElement("td");
      tdEmail.textContent = a.email;
      tr.appendChild(tdEmail);

      const tdRole = document.createElement("td");
      tdRole.textContent = a.role;
      tr.appendChild(tdRole);

      const tdStatus = document.createElement("td");
      const badge = document.createElement("span");
      badge.className =
        a.account_status === "active" ? "badge text-bg-success" : "badge text-bg-secondary";
      badge.textContent = a.account_status;
      tdStatus.appendChild(badge);
      tr.appendChild(tdStatus);

      const tdActions = document.createElement("td");
      if (a.role === "admin") {
        const nextStatus = a.account_status === "active" ? "deactivated" : "active";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className =
          nextStatus === "deactivated"
            ? "btn btn-outline-danger btn-sm"
            : "btn btn-outline-success btn-sm";
        btn.textContent = nextStatus === "deactivated" ? "Deactivate" : "Activate";
        btn.addEventListener("click", async () => {
          const reason = window.prompt(`Reason to set ${a.email} to ${nextStatus}:`) || "";
          const patchRes = await fetch(
            `${window.APP_CONFIG.API_BASE_URL}/super-admin/admins/${a.id}`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ account_status: nextStatus, reason }),
            }
          );
          const patchData = await patchRes.json();
          if (!patchRes.ok) {
            showAlert(patchData.error || "Update failed.");
            return;
          }
          showAlert(patchData.message, "success");
          loadAdmins();
        });
        tdActions.appendChild(btn);
      } else {
        tdActions.textContent = "Protected";
      }
      tr.appendChild(tdActions);
      adminsBody.appendChild(tr);
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    createBtn.disabled = true;
    try {
      const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/super-admin/admins`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          email: document.getElementById("adminEmail").value.trim().toLowerCase(),
          password: document.getElementById("adminPassword").value,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.error || "Failed to create admin.");
        return;
      }
      showAlert(data.message, "success");
      form.reset();
      loadAdmins();
    } finally {
      createBtn.disabled = false;
    }
  });

  loadAdmins();
})();
