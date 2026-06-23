/**
 * Run once: creates reservations schema on Supabase.
 *
 * Set DATABASE_URL in .env (Supabase → Settings → Database → Connection string → URI)
 * Example:
 *   postgresql://postgres.[ref]:[YOUR-DB-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres
 *
 * Then: npm run db:setup
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

function loadEnvFile(name) {
  try {
    const text = readFileSync(join(root, name), "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // optional file
  }
}

loadEnvFile(".env");
loadEnvFile(".env.local");

const databaseUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;

if (!databaseUrl) {
  console.error(
    [
      "Missing DATABASE_URL.",
      "",
      "1. Open Supabase → Project Settings → Database",
      "2. Copy the Connection string (URI) — use Session mode",
      "3. Add to .env:",
      "   DATABASE_URL=postgresql://postgres.[ref]:[password]@...",
      "4. Run: npm run db:setup",
      "",
      "Or paste supabase/setup-all.sql into Supabase → SQL Editor → Run.",
    ].join("\n"),
  );
  process.exit(1);
}

const sql = readFileSync(join(root, "supabase/setup-all.sql"), "utf8");
const client = new pg.Client({
  connectionString: databaseUrl,
  ssl: { rejectUnauthorized: false },
});

try {
  await client.connect();
  console.log("Connected. Running setup-all.sql …");
  await client.query(sql);
  const { rows } = await client.query(
    "select count(*)::int as n from public.reservations",
  );
  console.log(`Done. reservations table exists (${rows[0].n} rows).`);
} catch (error) {
  console.error("Setup failed:", error.message);
  process.exit(1);
} finally {
  await client.end();
}
