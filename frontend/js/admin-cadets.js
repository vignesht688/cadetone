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
  const cadetsBody = document.getElementById("cadetsBody");
  const editModalEl = document.getElementById("editModal");
  const editModal = new bootstrap.Modal(editModalEl);

  const paramsInit = new URLSearchParams(window.location.search);
  if (paramsInit.get("approval_status")) {
    document.getElementById("filterStatus").value = paramsInit.get("approval_status");
  }

  function showAlert(msg, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = msg;
  }

  function badge(text, cls) {
    const span = document.createElement("span");
    span.className = `badge ${cls}`;
    span.textContent = text;
    return span;
  }

  async function patchCadet(id, body) {
    const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/admin/cadets/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      showAlert(data.error || "Update failed.");
      return false;
    }
    showAlert(data.message, "success");
    await loadCadets();
    return true;
  }

  async function loadCadets() {
    const qs = new URLSearchParams();
    const q = document.getElementById("filterQ").value.trim();
    const department = document.getElementById("filterDept").value.trim();
    const shift = document.getElementById("filterShift").value;
    const year = document.getElementById("filterYear").value;
    const approval_status = document.getElementById("filterStatus").value;

    if (q) qs.set("q", q);
    if (department) qs.set("department", department);
    if (shift) qs.set("shift", shift);
    if (year) qs.set("year", year);
    if (approval_status) qs.set("approval_status", approval_status);

    const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/admin/cadets?${qs.toString()}`, {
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
      td.textContent = "No matching cadets found.";
      tr.appendChild(td);
      cadetsBody.appendChild(tr);
      return;
    }

    for (const c of data.cadets) {
      const tr = document.createElement("tr");

      const tdReg = document.createElement("td");
      tdReg.className = "fw-semibold";
      tdReg.textContent = c.register_number;
      tr.appendChild(tdReg);

      const tdName = document.createElement("td");
      tdName.textContent = c.full_name;
      tr.appendChild(tdName);

      const tdDept = document.createElement("td");
      tdDept.textContent = c.department;
      tr.appendChild(tdDept);

      const tdSY = document.createElement("td");
      tdSY.textContent = `${c.shift} / ${c.year}`;
      tr.appendChild(tdSY);

      const tdEmail = document.createElement("td");
      tdEmail.textContent = `${c.email} `;
      tdEmail.appendChild(
        badge(
          c.email_verified ? "Verified" : "Unverified",
          c.email_verified ? "text-bg-info" : "text-bg-secondary"
        )
      );
      tr.appendChild(tdEmail);

      const tdApproval = document.createElement("td");
      const appCls =
        c.approval_status === "approved"
          ? "text-bg-success"
          : c.approval_status === "rejected"
          ? "text-bg-danger"
          : "text-bg-warning";
      tdApproval.appendChild(badge(c.approval_status.toUpperCase(), appCls));
      tr.appendChild(tdApproval);

      const tdFace = document.createElement("td");
      tdFace.appendChild(
        window.AuthSession.createFaceBadge(c.face_status, c.face_sample_count)
      );
      tr.appendChild(tdFace);

      const tdAct = document.createElement("td");
      tdAct.className = "text-nowrap";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn btn-outline-primary btn-sm";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => {
        document.getElementById("editId").value = c.id;
        document.getElementById("editName").value = c.full_name;
        document.getElementById("editRegNo").value = c.register_number;
        document.getElementById("editDept").value = c.department;
        document.getElementById("editShift").value = c.shift;
        document.getElementById("editYear").value = c.year;
        document.getElementById("editReason").value = "";
        editModal.show();
      });
      tdAct.appendChild(editBtn);

      tr.appendChild(tdAct);
      cadetsBody.appendChild(tr);
    }
  }

  document.getElementById("editForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("editId").value;
    const ok = await patchCadet(id, {
      full_name: document.getElementById("editName").value.trim(),
      register_number: document.getElementById("editRegNo").value.trim().toUpperCase(),
      department: document.getElementById("editDept").value.trim(),
      shift: document.getElementById("editShift").value,
      year: document.getElementById("editYear").value,
      reason: document.getElementById("editReason").value.trim(),
    });
    if (ok) editModal.hide();
  });

  for (const elId of ["filterQ", "filterDept", "filterShift", "filterYear", "filterStatus"]) {
    document.getElementById(elId).addEventListener("input", loadCadets);
    document.getElementById(elId).addEventListener("change", loadCadets);
  }
  document.getElementById("refreshBtn").addEventListener("click", loadCadets);

  loadCadets();
})();
