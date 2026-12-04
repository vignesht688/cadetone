/**
 * CLI script to securely provision the first Super Admin (local or Supabase DB).
 * Usage:
 *   node scripts/seed-super-admin.js --email superadmin@srcas.ac.in --password "YourStrongPassword!"
 */

const path = require("node:path");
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

(async () => {
  const args = parseArgs(process.argv.slice(2));
  const email = args.email || process.env.SUPER_ADMIN_EMAIL || "";
  const password = args.password || process.env.SUPER_ADMIN_PASSWORD || "";

  if (!email || !password) {
    console.error(
      "Provide --email and --password (or SUPER_ADMIN_EMAIL & SUPER_ADMIN_PASSWORD env vars)."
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
