// Frontend configuration (never store secrets or service-role keys here)
window.APP_CONFIG = {
  API_BASE_URL:
    window.location.port === "5000"
      ? `${window.location.origin}/api`
      : "http://localhost:5000/api",
};
