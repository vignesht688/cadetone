/**
 * CLI script to securely provision the first Super Admin (local or Supabase DB).
 * Preferred usage (avoids exposing secrets in shell history):
 *   set SUPER_ADMIN_EMAIL & SUPER_ADMIN_PASSWORD env vars, or enter interactively when prompted:
 *   node scripts/seed-super-admin.js --email superadmin@srcas.ac.in
 */

const path = require("node:path");
const readline = require("node:readline");
require("dotenv").config({ path: path.resolve(__dirname, "..", ".env") });

const { getDb } = require("../config/db");
const { provisionSuperAdmin } = require("../services/superAdminService");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--email" && argv[i + 1]) out.email = argv[++i];
    if (argv[i] === "--password" && argv[i + 1]) out.password = argv[++i];
  }
  return out;
}

function promptLine(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans);
    });
  });
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.password) {
    console.warn("Warning: passing --password on the command line may expose it in shell history. Prefer SUPER_ADMIN_PASSWORD env var.");
  }

  let email = args.email || process.env.SUPER_ADMIN_EMAIL || "";
  let password = args.password || process.env.SUPER_ADMIN_PASSWORD || "";

  if (!email && process.stdin.isTTY) {
    email = (await promptLine("Super Admin email: ")).trim();
  }
  if (!password && process.stdin.isTTY) {
    password = await promptLine("Super Admin password (min 10 chars): ");
  }

  if (!email || !password) {
    console.error(
      "Provide SUPER_ADMIN_EMAIL & SUPER_ADMIN_PASSWORD env vars (or run interactively)."
    );
    process.exit(1);
  }

  const db = getDb();
  try {
    const created = await provisionSuperAdmin(db, { email, password });
    console.log("Super Admin provisioned:", created);
  } catch (err) {
    console.error("Provisioning failed:", err.message);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
})();
