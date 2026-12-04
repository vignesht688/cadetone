(() => {
  const form = document.getElementById("registerForm");
  const alertBox = document.getElementById("alertBox");
  const submitBtn = document.getElementById("submitBtn");
  const verificationPanel = document.getElementById("verificationPanel");
  const verificationText = document.getElementById("verificationText");
  const devVerifyWrap = document.getElementById("devVerifyWrap");
  const devVerifyBtn = document.getElementById("devVerifyBtn");
  const resendBtn = document.getElementById("resendBtn");

  let currentToken = "";
  let registeredEmail = "";

  function showAlert(message, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = message;
  }

  function clearAlert() {
    alertBox.className = "alert d-none";
    alertBox.textContent = "";
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();

    const password = document.getElementById("password").value;
    const confirmPassword = document.getElementById("confirmPassword").value;
    if (password !== confirmPassword) {
      showAlert("Passwords do not match.");
      return;
    }

    const payload = {
      full_name: document.getElementById("fullName").value.trim(),
      register_number: document.getElementById("registerNumber").value.trim().toUpperCase(),
      department: document.getElementById("department").value.trim(),
      shift: document.getElementById("shift").value,
      year: document.getElementById("year").value,
      email: document.getElementById("email").value.trim().toLowerCase(),
      password,
    };

    submitBtn.disabled = true;
    try {
      const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        const msg = Array.isArray(data.details)
          ? data.details.join(" ")
          : data.error || "Registration failed.";
        showAlert(msg, "danger");
        return;
      }

      registeredEmail = data.cadet.email;
      showAlert(data.message, "success");
      form.reset();
      verificationPanel.classList.remove("d-none");

      if (data.dev_verification && data.dev_verification.token) {
        currentToken = data.dev_verification.token;
        devVerifyWrap.classList.remove("d-none");
      }
    } catch (_err) {
      showAlert("Could not reach the backend server. Ensure the backend is running on localhost.");
    } finally {
      submitBtn.disabled = false;
    }
  });

  devVerifyBtn.addEventListener("click", async () => {
    if (!currentToken) return;
    clearAlert();
    devVerifyBtn.disabled = true;
    try {
      const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/auth/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: currentToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.error || "Verification failed.");
        return;
      }
      showAlert(data.message, "success");
      verificationText.textContent = "Email verified! Status: pending_approval (awaiting admin approval).";
      devVerifyWrap.classList.add("d-none");
    } catch (_err) {
      showAlert("Verification request failed.");
    } finally {
      devVerifyBtn.disabled = false;
    }
  });

  resendBtn.addEventListener("click", async () => {
    if (!registeredEmail) return;
    clearAlert();
    try {
      const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/auth/resend-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: registeredEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.error || "Could not resend verification.");
        return;
      }
      if (data.dev_verification && data.dev_verification.token) {
        currentToken = data.dev_verification.token;
      }
      showAlert(data.message, "info");
    } catch (_err) {
      showAlert("Resend request failed.");
    }
  });
})();
