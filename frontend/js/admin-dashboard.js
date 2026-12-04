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
  document.getElementById("signedInEmail").textContent = `Signed in as ${user.email} (${user.role})`;
  document.getElementById("logoutBtn").addEventListener("click", () => {
    window.AuthSession.clear();
    window.location.href = "../login.html";
  });

  async function loadOverview() {
    const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/admin/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      window.AuthSession.clear();
      window.location.href = "../login.html";
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      const alertBox = document.getElementById("alertBox");
      alertBox.className = "alert alert-danger";
      alertBox.textContent = data.error || "Failed to load overview.";
      return;
    }
    document.getElementById("statPending").textContent = data.overview.pending_cadets;
    document.getElementById("statApproved").textContent = data.overview.approved_cadets;
    document.getElementById("statFaces").textContent = data.overview.enrolled_faces;
    document.getElementById("statEvents").textContent = data.overview.total_events;
  }

  loadOverview();
})();
