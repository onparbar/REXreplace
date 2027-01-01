import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ROOM_CLEANING_MINUTES } from "@/lib/room-cleaning-shared";

it("upgrades the booking locks together and enforces the exact turnover at checkout", async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role;");
    const migrate = (file: string) => db.exec(readFileSync(`supabase/migrations/${file}.sql`, "utf8")
      .replace("alter publication supabase_realtime add table public.reservations;", ""));
    for (const file of [
      "001_reservations", "002_gotab", "002_vip_addons", "005_atomic_reservations",
      "007_staff_booking_attribution", "009_versioned_schedule_edits", "010_live_room_transfers",
      "015_staff_early_starts", "017_reservation_day_texts", "018_staff_reviewed_room_start",
      "019_reviewed_staff_early_starts", "020_early_start_conflict_responses", "022_staff_reviewed_blocks",
    ]) await migrate(file);
    await migrate("023_room_cleaning_buffer");
    await migrate("023_room_cleaning_buffer");
    const result = await db.query(`select extract(epoch from room_cleaning_buffer())::int as seconds,
      count(*) filter (where prosrc like '%public.room_cleaning_buffer()%')::int as updated,
      count(*) filter (where prosrc like '%20 minutes%')::int as stale
      from pg_proc where pronamespace = 'public'::regnamespace`);
    expect(result.rows[0]).toEqual({ seconds: ROOM_CLEANING_MINUTES * 60, updated: 12, stale: 0 });

    const insert = (code: string, start: string, end: string) => db.query(
      "select create_reservation_if_available($1::jsonb)", [JSON.stringify({
        confirmation_code: code, resource_code: "P", booking_type: "karaoke", guest_name: "QA",
        party_size: 2, duration_minutes: 60, status: "confirmed", payment_status: "paid",
        starts_at: `2030-01-04T${start}Z`, ends_at: `2030-01-04T${end}Z`,
      })]);
    await insert("BOOKED", "18:00:00", "19:00:00");
    await expect(insert("EARLY", "19:14:59", "20:14:59")).rejects.toThrow("reservation_conflict");
    await expect(insert("LATE", "16:45:01", "17:45:01")).rejects.toThrow("reservation_conflict");
    await insert("BEFORE", "16:45:00", "17:45:00");
    await insert("AFTER", "19:15:00", "20:15:00");
  } finally {
    await db.close();
  }
});
