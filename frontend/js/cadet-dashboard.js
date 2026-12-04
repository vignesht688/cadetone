(() => {
  const token = window.AuthSession.getToken();
  const user = window.AuthSession.getUser();
  if (!token || !user || user.role !== "cadet") {
    window.location.href = "./login.html";
    return;
  }

  const alertBox = document.getElementById("alertBox");
  const logoutBtn = document.getElementById("logoutBtn");

  logoutBtn.addEventListener("click", () => {
    window.AuthSession.clear();
    window.location.href = "./login.html";
  });

  function badgeClass(status) {
    if (status === "approved" || status === "active") return "badge text-bg-success";
    if (status === "rejected" || status === "deactivated") return "badge text-bg-danger";
    return "badge text-bg-warning";
  }

  async function loadProfile() {
    try {
      const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/cadets/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 401 || res.status === 403) {
        window.AuthSession.clear();
        window.location.href = "./login.html";
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        alertBox.className = "alert alert-danger";
        alertBox.textContent = data.error || "Failed to load profile.";
        return;
      }

      const c = data.cadet;
      document.getElementById("cadetName").textContent = c.full_name;
      document.getElementById("cadetRegNo").textContent = c.register_number;
      document.getElementById("cadetDept").textContent = c.department;
      document.getElementById("cadetShiftYear").textContent = `Shift ${c.shift} / Year ${c.year}`;
      document.getElementById("cadetEmail").textContent = c.email;
      document.getElementById("cadetAccountStatus").textContent = c.account_status;

      const approvalBadge = document.getElementById("approvalBadge");
      approvalBadge.textContent = c.approval_status.toUpperCase();
      approvalBadge.className = badgeClass(c.approval_status);

      const faceBadge = document.getElementById("faceBadge");
      const faceSummary = document.getElementById("faceSummary");
      const enrollBtn = document.getElementById("enrollFaceLink");

      if (c.face_enrollment.enrolled) {
        faceBadge.textContent = "ENROLLED";
        faceBadge.className = "badge text-bg-success";
        faceSummary.textContent = `Face template active (${c.face_enrollment.sample_count} sample(s)). You can recapture your face anytime if needed.`;
        if (c.approval_status === "approved") {
          enrollBtn.classList.remove("disabled");
          enrollBtn.textContent = "Recapture Face";
        }
      } else {
        faceBadge.textContent = c.face_enrollment.status.replaceAll("_", " ").toUpperCase();
        faceBadge.className = "badge text-bg-warning";
        if (c.approval_status === "approved") {
          faceSummary.textContent = "Your account is approved. You can proceed with consent-based face enrollment.";
          enrollBtn.classList.remove("disabled");
        } else {
          faceSummary.textContent = "Admin approval is required before face enrollment is enabled.";
        }
      }
    } catch {
      alertBox.className = "alert alert-danger";
      alertBox.textContent = "Unable to connect to the backend API.";
    }
  }

  loadProfile();
})();
