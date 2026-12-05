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
  const cadetsBody = document.getElementById("cadetsBody");
  const searchInput = document.getElementById("searchInput");
  const statusFilter = document.getElementById("statusFilter");
  const showDeactivatedCheck = document.getElementById("showDeactivatedCheck");

  const initApproval = new URLSearchParams(window.location.search).get("approval_status");
  if (initApproval) {
    statusFilter.value = initApproval;
  }

  function showAlert(msg, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = msg;
  }

  async function updateApproval(cadetId, approvalStatus, reason) {
    const res = await fetch(
      `${window.APP_CONFIG.API_BASE_URL}/admin/cadets/${encodeURIComponent(cadetId)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ approval_status: approvalStatus, reason }),
      }
    );
    const data = await res.json();
    if (!res.ok) {
      showAlert(data.error || "Update failed.");
      return;
    }
    showAlert(data.message, "success");
    loadCadets();
  }

  async function removeCadet(cadet) {
    const reason = window.prompt(
      `Enter audit reason to remove cadet ${cadet.full_name} (${cadet.register_number}):`
    );
    if (!reason || !reason.trim()) return;

    const res = await fetch(
      `${window.APP_CONFIG.API_BASE_URL}/super-admin/cadets/${encodeURIComponent(cadet.id)}`,
      {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: reason.trim() }),
      }
    );
    const data = await res.json();

    if (res.status === 409 && data.has_attendance_logs) {
      const confirmDeactivate = window.confirm(
        `${data.error}\n\nClick OK to deactivate this cadet and remove them from active rosters.`
      );
      if (!confirmDeactivate) return;

      const retryRes = await fetch(
        `${window.APP_CONFIG.API_BASE_URL}/super-admin/cadets/${encodeURIComponent(cadet.id)}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            reason: reason.trim(),
            deactivate_if_has_logs: true,
          }),
        }
      );
      const retryData = await retryRes.json();
      if (!retryRes.ok) {
        showAlert(retryData.error || "Failed to deactivate cadet.");
        return;
      }
      showAlert(retryData.message, "success");
      loadCadets();
      return;
    }

    if (!res.ok) {
      showAlert(data.error || "Failed to remove cadet.");
      return;
    }

    showAlert(data.message, "success");
    loadCadets();
  }

  async function loadCadets() {
    const q = searchInput.value.trim();
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (statusFilter.value) params.set("approval_status", statusFilter.value);
    if (showDeactivatedCheck?.checked) params.set("include_deactivated", "true");
    const qs = params.toString() ? `?${params.toString()}` : "";

    const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/super-admin/cadets${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      window.AuthSession.clear();
      window.location.href = "../login.html";
      return;
    }
    const data = await res.json();
    const list = data.cadets || [];
    const totalBadge = document.getElementById("totalCadetsBadge");
    if (totalBadge) totalBadge.textContent = `Total: ${list.length}`;
    cadetsBody.textContent = "";

    if (list.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 8;
      td.className = "text-center text-muted py-4";
      td.textContent = "No cadets found.";
      tr.appendChild(td);
      cadetsBody.appendChild(tr);
      return;
    }

    for (const c of data.cadets) {
      const tr = document.createElement("tr");
      for (const val of [
        c.register_number,
        c.full_name,
        c.department,
        `${c.shift} / ${c.year}`,
      ]) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.appendChild(td);
      }

      const tdEmail = document.createElement("td");
      tdEmail.textContent = `${c.email} `;
      const verBadge = document.createElement("span");
      verBadge.className = c.email_verified ? "badge text-bg-info" : "badge text-bg-secondary";
      verBadge.textContent = c.email_verified ? "Verified" : "Unverified";
      tdEmail.appendChild(verBadge);
      tr.appendChild(tdEmail);

      const tdStatus = document.createElement("td");
      const stBadge = document.createElement("span");
      stBadge.className =
        c.approval_status === "approved"
          ? "badge text-bg-success"
          : c.approval_status === "rejected"
          ? "badge text-bg-danger"
          : "badge text-bg-warning";
      stBadge.textContent = `${c.approval_status.toUpperCase()} (${c.account_status})`;
      tdStatus.appendChild(stBadge);
      tr.appendChild(tdStatus);

      const tdFace = document.createElement("td");
      tdFace.appendChild(
        window.AuthSession.createFaceBadge(c.face_status, c.face_sample_count)
      );
      tr.appendChild(tdFace);

      const tdAct = document.createElement("td");
      tdAct.className = "text-nowrap";

      if (c.account_status === "deactivated" || c.account_status === "suspended") {
        const reactivateBtn = document.createElement("button");
        reactivateBtn.type = "button";
        reactivateBtn.className = "btn btn-success btn-sm";
        reactivateBtn.textContent = "Reactivate";
        reactivateBtn.addEventListener("click", async () => {
          const rRes = await fetch(
            `${window.APP_CONFIG.API_BASE_URL}/super-admin/cadets/${encodeURIComponent(c.id)}/reactivate`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ reason: "Reactivated via Super Admin" }),
            }
          );
          const rData = await rRes.json();
          if (!rRes.ok) {
            showAlert(rData.error || "Failed to reactivate.");
            return;
          }
          showAlert(rData.message, "success");
          loadCadets();
        });
        tdAct.appendChild(reactivateBtn);
      } else {
        if (!c.email_verified) {
          const verifyBtn = document.createElement("button");
          verifyBtn.type = "button";
          verifyBtn.className = "btn btn-info btn-sm me-1";
          verifyBtn.textContent = "Verify Email";
          verifyBtn.addEventListener("click", async () => {
            const vRes = await fetch(
              `${window.APP_CONFIG.API_BASE_URL}/super-admin/cadets/${encodeURIComponent(c.id)}/verify-email`,
              {
                method: "PATCH",
                headers: { Authorization: `Bearer ${token}` },
              }
            );
            const vData = await vRes.json();
            if (!vRes.ok) {
              showAlert(vData.error || "Failed to verify email.");
              return;
            }
            showAlert(vData.message, "success");
            loadCadets();
          });
          tdAct.appendChild(verifyBtn);
        }

        if (c.approval_status !== "approved") {
          const approveBtn = document.createElement("button");
          approveBtn.type = "button";
          approveBtn.className = "btn btn-success btn-sm me-1";
          approveBtn.textContent = c.email_verified ? "Approve" : "Approve (Verify First)";
          approveBtn.disabled = !c.email_verified;
          approveBtn.title = c.email_verified ? "Approve cadet" : "Click 'Verify Email' first";
          approveBtn.addEventListener("click", () =>
            updateApproval(c.id, "approved", "Super Admin approved registration")
          );
          tdAct.appendChild(approveBtn);
        }

        if (c.approval_status !== "rejected") {
          const rejectBtn = document.createElement("button");
          rejectBtn.type = "button";
          rejectBtn.className = "btn btn-outline-warning btn-sm me-1";
          rejectBtn.textContent = "Reject";
          rejectBtn.addEventListener("click", () => {
            const reason = window.prompt(`Reason for rejecting ${c.register_number}:`);
            if (reason && reason.trim()) {
              updateApproval(c.id, "rejected", reason.trim());
            }
          });
          tdAct.appendChild(rejectBtn);
        }

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-outline-danger btn-sm";
        btn.textContent = "Remove";
        btn.addEventListener("click", () => removeCadet(c));
        tdAct.appendChild(btn);
      }

      tr.appendChild(tdAct);
      cadetsBody.appendChild(tr);
    }
  }

  searchInput.addEventListener("input", loadCadets);
  statusFilter.addEventListener("change", loadCadets);
  showDeactivatedCheck?.addEventListener("change", loadCadets);
  document.getElementById("refreshBtn").addEventListener("click", loadCadets);
  loadCadets();
})();
