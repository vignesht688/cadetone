/**
 * Wraps an async Express route/middleware so rejected promises forward to Express error handling.
 * @param {Function} fn
 */
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = { asyncHandler };
