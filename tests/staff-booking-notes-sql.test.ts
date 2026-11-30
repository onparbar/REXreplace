import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let db: PGlite;
const sql = (file: string) => readFileSync(`supabase/migrations/${file}`, "utf8");
beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  await db.exec(sql("001_reservations.sql").replace("alter publication supabase_realtime add table public.reservations;", ""));
  for (const file of ["002_gotab.sql", "002_vip_addons.sql", "005_atomic_reservations.sql", "007_staff_booking_attribution.sql", "013_staff_booking_notes.sql"]) {
    await db.exec(sql(file));
  }
});
beforeEach(async () => { await db.exec("delete from reservations"); });
afterAll(async () => { await db?.close(); });

async function create(code: string, notes?: string, start = "2030-08-15T22:00:00Z") {
  const result = await db.query<{ booking: { id: string; staff_notes: string | null; notes: string; entered_by_employee_name: string } }>(
    "select to_jsonb(r) as booking from create_reservation_with_staff_notes($1::jsonb) r", [JSON.stringify({
      confirmation_code: code, resource_code: "DI", booking_type: "karaoke", guest_name: "Synthetic QA",
      party_size: 2, starts_at: start, ends_at: new Date(Date.parse(start) + 3600000).toISOString(),
      duration_minutes: 60, payment_status: "paid", status: "confirmed", price_cents: 7900,
      notes: "Walk-in (staff)", entered_by_employee_name: "QA Employee", staff_notes: notes,
    })]);
  return result.rows[0].booking;
}

describe("staff notes in isolated PostgreSQL", () => {
  it("saves optional notes separately without changing system metadata or attribution", async () => {
    const first = await create("QA-1", " Birthday\nCake ");
    expect(first).toMatchObject({ staff_notes: "Birthday\nCake", notes: "Walk-in (staff)", entered_by_employee_name: "QA Employee" });
    expect(await create("QA-2", undefined, "2030-08-16T22:00:00Z")).toMatchObject({ staff_notes: null });
  });
  it("rolls back the entire creation when notes exceed the database limit", async () => {
    await expect(create("QA-LONG", "x".repeat(2001))).rejects.toThrow();
    expect((await db.query("select id from reservations")).rows).toHaveLength(0);
  });
  it("retains local booking and cleaning-buffer conflict protection", async () => {
    await create("QA-1", "First guest");
    await expect(create("QA-2", "Conflicting guest", "2030-08-15T23:10:00Z")).rejects.toThrow("reservation_conflict");
    expect((await db.query("select id from reservations")).rows).toHaveLength(1);
  });
  it("keeps notes when a paid replacement deletes the old reservation", async () => {
    const original = await create("QA-OLD", "Bring cake");
    const replacement = await create("QA-NEW", undefined, "2030-08-16T22:00:00Z");
    const result = await db.query<{ staff_notes: string; notes: string }>(
      "select staff_notes,notes from finalize_paid_reservation_replacement($1,$2,$3)", [replacement.id, original.id, "Completed modification"]);
    expect(result.rows[0]).toEqual({ staff_notes: "Bring cake", notes: "Completed modification" });
    expect((await db.query("select id from reservations where id=$1", [original.id])).rows).toHaveLength(0);
  });
  it("does not grant public execution", async () => {
    const result = await db.query<{ anon: boolean; authenticated: boolean; service: boolean }>(`select
      has_function_privilege('anon','create_reservation_with_staff_notes(jsonb,uuid)','execute') as anon,
      has_function_privilege('authenticated','create_reservation_with_staff_notes(jsonb,uuid)','execute') as authenticated,
      has_function_privilege('service_role','create_reservation_with_staff_notes(jsonb,uuid)','execute') as service`);
    expect(result.rows[0]).toEqual({ anon: false, authenticated: false, service: true });
  });
});
