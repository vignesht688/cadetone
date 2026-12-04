// Frontend configuration (never store secrets or service-role keys here)
window.APP_CONFIG = {
  API_BASE_URL:
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? (window.location.port === "5000" ? `${window.location.origin}/api` : "http://localhost:5000/api")
      : (window.__CADETONE_API_URL__ || "/api"),
};
