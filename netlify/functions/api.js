/**
 * Netlify Serverless Function entrypoint for the NCC OD Backend API.
 * Delegates to backend/serverless.js so all dependencies resolve inside backend/node_modules.
 */

module.exports = require("../../backend/serverless");
