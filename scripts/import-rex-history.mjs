import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import { build } from "esbuild";

nextEnv.loadEnvConfig(process.cwd());
const args = process.argv.slice(2);
const filename = args.find((arg) => !arg.startsWith("--"));
const apply = args.includes("--apply");
if (!filename) throw new Error("Usage: node scripts/import-rex-history.mjs /path/to/reservation-data.json [--apply]");
const source = await readFile(resolve(filename), "utf8");
const data = JSON.parse(source);
if (!Array.isArray(data.reservations)) throw new Error("Archive reservations array is missing");
if (data.reservations.some((record) => !record || Array.isArray(record) || typeof record !== "object" ||
  Object.entries(record).some(([key, value]) => typeof value !== "string" &&
    !(key === "Source Reservation Row" && Number.isSafeInteger(value) && value > 0)))) {
  throw new Error("Archive records must contain the original string export fields");
}
const records = data.reservations.map((record) => Object.fromEntries(
  Object.entries(record).map(([key, value]) => [key, String(value)]),
));
const { outputFiles } = await build({
  stdin: { contents: 'export { prepareRexHistoryImport } from "./src/lib/reservations/rex-history";', resolveDir: process.cwd() },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { prepareRexHistoryImport } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
const beforeDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const rows = prepareRexHistoryImport(records, {
  beforeDay, importedAt: new Date().toISOString(), sourceSha256: createHash("sha256").update(source).digest("hex"),
});
console.log(JSON.stringify({
  mode: apply ? "import" : "dry-run", sourceRows: data.reservations.length,
  uniqueReservations: rows.length, historicalPaidBookings: rows.filter((row) => row.history_eligible).length,
  excludedFromSales: rows.filter((row) => !row.history_eligible).length,
  unsupportedResources: rows.filter((row) => !row.resource_code).length,
  duplicateNumbersPreserved: rows.filter((row) => row.source_records.length > 1).length,
  matchedEmails: rows.filter((row) => row.guest_email).length,
}, null, 2));
if (apply) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase URL and service role key are required");
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  for (let offset = 0; offset < rows.length; offset += 100) {
    const { error } = await supabase.from("rex_reservation_history").upsert(rows.slice(offset, offset + 100), { onConflict: "reservation_number" });
    if (error) throw new Error(`Import stopped at batch ${offset / 100 + 1}: ${error.message}`);
  }
  const { count, error } = await supabase.from("rex_reservation_history").select("reservation_number", { count: "exact" }).limit(1);
  if (error) throw new Error(error.message);
  if (count === null || count < rows.length) throw new Error("Archive count verification failed");
  console.log(`Archive saved. Database contains ${count} unique REX history records. No live bookings or guest notifications were created.`);
}
