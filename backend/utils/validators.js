/**
 * Request validation and normalization helpers.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REGISTER_NO_RE = /^[A-Z0-9-]{4,30}$/;

const ALLOWED_SHIFTS = new Set(["I", "II", "Shift I", "Shift II"]);
const ALLOWED_YEARS = new Set(["I", "II", "III", "1", "2", "3"]);

/**
 * Validates and normalizes cadet registration input.
 * Never accepts or propagates client-supplied role or approval status.
 * @param {Record<string, unknown>} body
 * @returns {{ valid: boolean, errors: string[], data?: object }}
 */
function validateRegistrationInput(body) {
  const errors = [];
  const src = body && typeof body === "object" ? body : {};

  const fullName = typeof src.full_name === "string" ? src.full_name.trim() : "";
  const registerNumber =
    typeof src.register_number === "string" ? src.register_number.trim().toUpperCase() : "";
  const department = typeof src.department === "string" ? src.department.trim() : "";
  const shift = typeof src.shift === "string" ? src.shift.trim() : "";
  const year = typeof src.year === "string" ? src.year.trim() : "";
  const email = typeof src.email === "string" ? src.email.trim().toLowerCase() : "";
  const password = typeof src.password === "string" ? src.password : "";

  if (fullName.length < 2 || fullName.length > 120) {
    errors.push("Full name must be between 2 and 120 characters.");
  }
  if (!REGISTER_NO_RE.test(registerNumber)) {
    errors.push("Register number must be 4–30 alphanumeric/hyphen characters.");
  }
  if (department.length < 2 || department.length > 100) {
    errors.push("Department is required (2–100 characters).");
  }
  if (!ALLOWED_SHIFTS.has(shift)) {
    errors.push("Shift must be I, II, Shift I, or Shift II.");
  }
  if (!ALLOWED_YEARS.has(year)) {
    errors.push("Year must be I, II, or III.");
  }
  if (!EMAIL_RE.test(email) || email.length > 160) {
    errors.push("A valid email address is required.");
  }
  if (password.length < 8 || password.length > 128) {
    errors.push("Password must be between 8 and 128 characters.");
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    data: {
      full_name: fullName,
      register_number: registerNumber,
      department,
      shift,
      year,
      email,
      password,
    },
  };
}

module.exports = {
  validateRegistrationInput,
};
