(() => {
  const form = document.getElementById("loginForm");
  const alertBox = document.getElementById("alertBox");
  const loginBtn = document.getElementById("loginBtn");

  function showAlert(message, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = message;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    alertBox.className = "alert d-none";
    loginBtn.disabled = true;

    try {
      const res = await window.AuthSession.apiFetch(`${window.APP_CONFIG.API_BASE_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: document.getElementById("email").value.trim().toLowerCase(),
          password: document.getElementById("password").value,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        showAlert(data.error || "Login failed.");
        return;
      }

      window.AuthSession.save(null, data.user);
      window.AuthSession.redirectForRole(data.user.role, "./");
    } catch {
      showAlert("Could not connect to backend server.");
    } finally {
      loginBtn.disabled = false;
    }
  });
})();
