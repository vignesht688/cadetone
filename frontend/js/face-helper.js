/**
 * Shared Browser Face Detection, Quality Checks, and Embedding Helper.
 * Loads local @vladmandic/face-api models from /vendor/face-api/model.
 */
window.FaceHelper = (() => {
  let modelsLoaded = false;
  let loadPromise = null;

  function getModelBaseUrl() {
    const apiBase = window.APP_CONFIG?.API_BASE_URL || "http://localhost:5000/api";
    return apiBase.replace(/\/api\/?$/, "") + "/vendor/face-api/model";
  }

  async function ensureModelsLoaded(onStatus) {
    if (modelsLoaded) return;
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
      if (!window.faceapi) {
        throw new Error("Face recognition library failed to load.");
      }
      const modelUrl = getModelBaseUrl();
      if (onStatus) onStatus("Loading face detection & recognition models...");
      await Promise.all([
        window.faceapi.nets.tinyFaceDetector.loadFromUri(modelUrl),
        window.faceapi.nets.faceLandmark68Net.loadFromUri(modelUrl),
        window.faceapi.nets.faceRecognitionNet.loadFromUri(modelUrl),
      ]);
      modelsLoaded = true;
    })();

    try {
      await loadPromise;
    } catch (err) {
      loadPromise = null;
      throw err;
    }
  }

  function measureBoxBrightness(videoEl, box) {
    const canvas = document.createElement("canvas");
    const w = videoEl.videoWidth;
    const h = videoEl.videoHeight;
    if (!w || !h) return 128;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(videoEl, 0, 0, w, h);

    const sx = Math.max(0, Math.floor(box.x));
    const sy = Math.max(0, Math.floor(box.y));
    const sw = Math.max(1, Math.min(w - sx, Math.floor(box.width)));
    const sh = Math.max(1, Math.min(h - sy, Math.floor(box.height)));

    const imgData = ctx.getImageData(sx, sy, sw, sh).data;
    let totalLum = 0;
    let samples = 0;
    // Sample every 16th pixel for speed
    for (let i = 0; i < imgData.length; i += 64) {
      totalLum += 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
      samples += 1;
    }
    return samples > 0 ? totalLum / samples : 128;
  }

  /**
   * Captures and validates a single face sample from an active video element.
   * Returns { ok, reason, embedding, score, brightness }
   */
  async function captureValidatedSample(videoEl) {
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) {
      return { ok: false, reason: "Camera is not ready yet." };
    }

    await ensureModelsLoaded();

    const options = new window.faceapi.TinyFaceDetectorOptions({
      inputSize: 320,
      scoreThreshold: 0.55,
    });

    const detections = await window.faceapi
      .detectAllFaces(videoEl, options)
      .withFaceLandmarks()
      .withFaceDescriptors();

    if (!detections || detections.length === 0) {
      return { ok: false, reason: "No face detected. Look directly at the camera." };
    }
    if (detections.length > 1) {
      return { ok: false, reason: "Multiple faces detected. Ensure only one person is in view." };
    }

    const det = detections[0];
    const box = det.detection.box;
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;

    if (det.detection.score < 0.65) {
      return { ok: false, reason: "Low detection confidence. Improve lighting and hold still." };
    }
    if (box.width / vw < 0.18) {
      return { ok: false, reason: "Move closer to the camera so your face fills more of the frame." };
    }
    if (box.x < 8 || box.y < 8 || box.x + box.width > vw - 8 || box.y + box.height > vh - 8) {
      return { ok: false, reason: "Center your face inside the camera frame." };
    }

    const brightness = measureBoxBrightness(videoEl, box);
    if (brightness < 45) {
      return { ok: false, reason: "Lighting is too dark. Move to a well-lit area." };
    }
    if (brightness > 235) {
      return { ok: false, reason: "Too much glare/backlight. Adjust lighting." };
    }

    const ptDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const eyeAspectRatio = (eye) => {
      if (!eye || eye.length < 6) return 0.3;
      const v1 = ptDist(eye[1], eye[5]);
      const v2 = ptDist(eye[2], eye[4]);
      const h = ptDist(eye[0], eye[3]) || 1;
      return (v1 + v2) / (2 * h);
    };
    const leftEye = det.landmarks.getLeftEye();
    const rightEye = det.landmarks.getRightEye();
    const nose = det.landmarks.getNose();
    const noseTip = nose[3] || nose[0];
    const ear = (eyeAspectRatio(leftEye) + eyeAspectRatio(rightEye)) / 2;
    const noseNormX = (noseTip.x - box.x) / (box.width || 1);
    const noseNormY = (noseTip.y - box.y) / (box.height || 1);

    return {
      ok: true,
      score: Number(det.detection.score.toFixed(3)),
      brightness: Math.round(brightness),
      embedding: Array.from(det.descriptor),
      liveness: {
        ear: Number(ear.toFixed(4)),
        noseX: Number(noseNormX.toFixed(4)),
        noseY: Number(noseNormY.toFixed(4)),
      },
    };
  }

  function checkLivenessVariation(samples) {
    if (!Array.isArray(samples) || samples.length < 2) {
      return { ok: false, reason: "Capture at least 2 live frames." };
    }
    let minEar = Infinity;
    let maxEar = -Infinity;
    let minNoseX = Infinity;
    let maxNoseX = -Infinity;
    let minNoseY = Infinity;
    let maxNoseY = -Infinity;

    for (const s of samples) {
      const m = s?.liveness;
      if (!m) continue;
      if (m.ear < minEar) minEar = m.ear;
      if (m.ear > maxEar) maxEar = m.ear;
      if (m.noseX < minNoseX) minNoseX = m.noseX;
      if (m.noseX > maxNoseX) maxNoseX = m.noseX;
      if (m.noseY < minNoseY) minNoseY = m.noseY;
      if (m.noseY > maxNoseY) maxNoseY = m.noseY;
    }

    const earDelta = maxEar - minEar;
    const poseDelta = Math.hypot(maxNoseX - minNoseX, maxNoseY - minNoseY);
    if (earDelta >= 0.015 || poseDelta >= 0.012) {
      return { ok: true, earDelta, poseDelta };
    }
    return {
      ok: false,
      reason: "Liveness check failed: please blink or slightly turn your head during capture.",
    };
  }

  return {
    ensureModelsLoaded,
    captureValidatedSample,
    checkLivenessVariation,
  };
})();
