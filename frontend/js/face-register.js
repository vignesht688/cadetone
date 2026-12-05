(() => {
  const user = window.AuthSession.getUser();
  if (!user || user.role !== "cadet") {
    window.location.href = "./login.html";
    return;
  }

  document.getElementById("logoutBtn").addEventListener("click", () => {
    window.AuthSession.logout("./login.html");
  });

  const alertBox = document.getElementById("alertBox");
  const consentCheck = document.getElementById("consentCheck");
  const startCameraBtn = document.getElementById("startCameraBtn");
  const captureEnrollBtn = document.getElementById("captureEnrollBtn");
  const gateBadge = document.getElementById("cadetGateBadge");
  const qualityFeedback = document.getElementById("qualityFeedback");
  const sampleProgress = document.getElementById("sampleProgress");
  const videoEl = document.getElementById("enrollVideo");

  let eligibleToEnroll = false;
  let mediaStream = null;
  let cameraReady = false;

  function showAlert(msg, type = "danger") {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = msg;
  }

  function updateProgress(count, total = 3) {
    const pct = Math.round((count / total) * 100);
    sampleProgress.style.width = `${pct}%`;
    sampleProgress.textContent = `${count} / ${total} samples`;
  }

  function refreshButtons() {
    startCameraBtn.disabled = !(eligibleToEnroll && consentCheck.checked);
    captureEnrollBtn.disabled = !(eligibleToEnroll && consentCheck.checked && cameraReady);
  }

  consentCheck.addEventListener("change", refreshButtons);

  async function checkEligibility() {
    try {
      const res = await window.AuthSession.apiFetch(`${window.APP_CONFIG.API_BASE_URL}/cadets/me`);
      if (res.status === 401 || res.status === 403) {
        window.AuthSession.clear();
        window.location.href = "./login.html";
        return;
      }
      const data = await res.json();
      const c = data.cadet;

      if (c.approval_status !== "approved") {
        gateBadge.className = "badge text-bg-warning";
        gateBadge.textContent = `Approval: ${c.approval_status.toUpperCase()} — Admin approval required`;
        showAlert("Your account must be approved by an admin before face enrollment.", "warning");
        return;
      }

      if (c.face_enrollment.enrolled) {
        eligibleToEnroll = true;
        gateBadge.className = "badge text-bg-info";
        gateBadge.textContent = `ENROLLED (${c.register_number}) — Recapture Ready`;
        showAlert(
          "Your face is already enrolled. Check consent below and capture 3 new samples to replace your face template.",
          "info"
        );
        refreshButtons();
        return;
      }

      eligibleToEnroll = true;
      gateBadge.className = "badge text-bg-success";
      gateBadge.textContent = `APPROVED (${c.register_number}) — Ready for enrollment`;
      refreshButtons();
    } catch {
      showAlert("Unable to verify your cadet status.");
    }
  }

  startCameraBtn.addEventListener("click", async () => {
    alertBox.className = "alert d-none";
    startCameraBtn.disabled = true;
    try {
      qualityFeedback.textContent = "Requesting camera access...";
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      });
      videoEl.srcObject = mediaStream;
      await new Promise((resolve) => {
        videoEl.onloadedmetadata = () => resolve();
      });

      await window.FaceHelper.ensureModelsLoaded((msg) => {
        qualityFeedback.textContent = msg;
      });

      cameraReady = true;
      qualityFeedback.textContent =
        "Camera & models ready. Keep your face centered in good lighting and click 'Capture 3 Samples & Enroll'.";
      refreshButtons();
    } catch (err) {
      showAlert(err.message || "Camera or model loading failed.");
    } finally {
      refreshButtons();
    }
  });

  captureEnrollBtn.addEventListener("click", async () => {
    alertBox.className = "alert d-none";
    captureEnrollBtn.disabled = true;
    const capturedSamples = [];
    updateProgress(0);

    try {
      let attempts = 0;
      while (capturedSamples.length < 3 && attempts < 18) {
        attempts += 1;
        const result = await window.FaceHelper.captureValidatedSample(videoEl);
        if (result.ok) {
          capturedSamples.push(result);
          updateProgress(capturedSamples.length);
          qualityFeedback.textContent = `Captured sample ${capturedSamples.length}/3 (score ${result.score}, lighting ${result.brightness}). Blink or slightly turn your head...`;
        } else {
          qualityFeedback.textContent = result.reason;
        }
        await new Promise((r) => setTimeout(r, 550));
      }

      if (capturedSamples.length < 3) {
        showAlert("Could not capture 3 clear face samples. Improve lighting, center your face, and try again.", "warning");
        captureEnrollBtn.disabled = false;
        return;
      }

      const livenessCheck = window.FaceHelper.checkLivenessVariation(capturedSamples);
      if (!livenessCheck.ok) {
        showAlert(livenessCheck.reason, "warning");
        captureEnrollBtn.disabled = false;
        return;
      }

      const embeddings = capturedSamples.map((s) => s.embedding);

      qualityFeedback.textContent = "Encrypting and saving your face template...";
      const res = await window.AuthSession.apiFetch(`${window.APP_CONFIG.API_BASE_URL}/face/enroll`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          consent_given: true,
          model_version: "face-api-128d-v1",
          embeddings,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.error || "Face enrollment failed.");
        captureEnrollBtn.disabled = false;
        return;
      }

      if (mediaStream) {
        mediaStream.getTracks().forEach((t) => t.stop());
      }
      showAlert(data.message, "success");
      qualityFeedback.textContent = "Enrollment complete! Redirecting to Cadet Dashboard...";
      setTimeout(() => {
        window.location.href = "./cadet-dashboard.html";
      }, 1500);
    } catch (err) {
      showAlert(err.message || "Enrollment error occurred.");
      captureEnrollBtn.disabled = false;
    }
  });

  checkEligibility();
})();
