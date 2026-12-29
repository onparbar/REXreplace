import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { royalRebookingOptions, validRebookingDay } from "@/lib/booking/royal-rebooking";
import { cloneVenuePricingConfig, PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { venueDateTimeToUtc } from "@/lib/venue-time";
import type { Reservation } from "@/lib/types/reservation";

describe("one-hour Royal replacement", () => {
  const pricing = cloneVenuePricingConfig(PARTY_ROOM_PREVIEW_PRICING);
  it("allows Royal on any day, but another room must be strictly below $69", () => {
    const codes = (day: string) => royalRebookingOptions(day, pricing, []).map(r => r.code);
    expect(codes("2030-08-15")).toEqual(["RR", "DI", "GR", "OR", "P"]);
    for (const day of ["2030-08-16", "2030-08-17", "2030-08-18"]) expect(codes(day)).toEqual(["RR"]);
    pricing.karaoke.P.weekdayTotalsCents = [6900, 7000, 10200];
    expect(codes("2030-08-15")).not.toContain("P");
    pricing.karaoke.P.weekdayTotalsCents[0] = 6899;
    expect(codes("2030-08-15")).toContain("P");
  });
  it("keeps 20 minutes on both sides of an event and respects closing", () => {
    const day = "2030-08-15";
    const at = (hour: number, minute = 0) => venueDateTimeToUtc(day, hour, minute).toISOString();
    const event = { id: "tripleseat-event", resourceCode: "RR", status: "confirmed",
      startsAt: at(18), endsAt: at(20) } as Reservation;
    const slots = royalRebookingOptions(day, pricing, [event])[0].slots.map(s => s.startsAt);
    expect(slots).toContain(at(16, 40));
    expect(slots).not.toContain(at(16, 50));
    expect(slots).not.toContain(at(20, 10));
    expect(slots).toContain(at(20, 20));
    expect(slots.at(-1)).toBe(at(21, 30));
    expect(validRebookingDay("2030-02-30")).toBe(false);
    expect(validRebookingDay("2026-05-02")).toBe(false);
  });
});

describe("single-use claim in isolated PostgreSQL", () => {
  let db: PGlite;
  const sql = (name: string) => readFileSync("supabase/" + name + ".sql", "utf8");
  beforeAll(async () => {
    db = new PGlite();
    await db.exec("create role anon; create role authenticated; create role service_role;");
    await db.exec(sql("migrations/001_reservations").replace("alter publication supabase_realtime add table public.reservations;", ""));
    for (const file of ["002_gotab", "002_vip_addons", "005_atomic_reservations", "007_staff_booking_attribution",
      "008_rex_reservation_history", "013_staff_booking_notes"]) await db.exec(sql("migrations/" + file));
    await db.exec(sql("one-off/royal-rebooking"));
    await db.exec(`
      insert into rex_reservation_history (reservation_number,resource_code,booking_type,guest_name,
        guest_phone,phone_digits,party_size,reservation_day,created_day,starts_at,booked_at,source_status,
        total_paid_cents,refunds_cents,balance_due_cents,history_eligible,source_records,source_sha256)
      values ('R-TEST','RR','karaoke','Synthetic Guest','+12025550111','2025550111',1,
        '2026-05-02','2026-05-01','2026-05-03 02:00Z','2026-05-01 12:00Z','ok',7142,0,0,true,'[{}]','test');
      insert into gotab_webhook_events (event_type,target_id,payload)
        values ('venue_pricing_config_v1','onpar-pricing','{}');
    `);
  });
  beforeEach(async () => {
    await db.exec(`delete from reservations; delete from royal_rebooking;
      insert into royal_rebooking (source_number,token_hash,expires_at)
      values ('R-TEST',repeat('a',64),now()+interval '1 day');`);
  });
  afterAll(async () => { await db?.close(); });
  const redeem = (room = "RR", hash = "a".repeat(64)) =>
    db.query("select * from redeem_royal_rebooking($1,$2,'2030-08-15 22:00Z','TEST',(select id from gotab_webhook_events))", [hash, room]);

  it("saves one prepaid calendar block even if two rooms are requested, never a new charge", async () => {
    const attempts = await Promise.allSettled([redeem(), redeem("GR")]);
    expect(attempts.filter(a => a.status === "fulfilled")).toHaveLength(1);
    expect((await db.query("select * from reservations")).rows).toEqual([expect.objectContaining({
      duration_minutes: 60, price_cents: 0, payment_status: "paid", status: "confirmed",
      guest_phone: "+12025550111", gotab_tab_uuid: null, gotab_reference: null,
    })]);
    await db.exec("delete from reservations");
    await expect(redeem()).rejects.toThrow("invitation_unavailable");
  });
  it("keeps the invite usable when a booking takes the slot before confirmation", async () => {
    await db.exec(`insert into reservations (confirmation_code,resource_code,booking_type,guest_name,
      party_size,starts_at,ends_at,duration_minutes,status)
      values ('HOLD','RR','karaoke','Test',1,'2030-08-15 23:10Z','2030-08-16 00:10Z',60,'confirmed')`);
    await expect(redeem()).rejects.toThrow("reservation_conflict");
    expect((await redeem("DI")).rows).toHaveLength(1);
  });
  it("denies wrong or expired invites, VIPs and direct public execution", async () => {
    await expect(redeem("RR", "b".repeat(64))).rejects.toThrow("invitation_unavailable");
    await expect(redeem("VIPL")).rejects.toThrow("selection_unavailable");
    await db.exec("update royal_rebooking set expires_at=now()");
    await expect(redeem()).rejects.toThrow("invitation_unavailable");
    const roles = await db.query(`select has_function_privilege('anon',
      'redeem_royal_rebooking(text,text,timestamptz,text,uuid)','execute') as can_redeem,
      has_table_privilege('authenticated','royal_rebooking','select') as can_read`);
    expect(roles.rows).toEqual([{ can_redeem: false, can_read: false }]);
  });
});
