import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  for (const file of ["001_reservations.sql", "002_gotab.sql", "002_vip_addons.sql", "005_atomic_reservations.sql", "013_staff_booking_notes.sql", "016_staff_buffer_override.sql"]) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8").replace("alter publication supabase_realtime add table public.reservations;", ""));
  }
});
beforeEach(async () => { await db.exec("delete from gotab_webhook_events; delete from singa_sessions; delete from reservations;"); });
afterAll(async () => { await db?.close(); });
async function input(code: string, offset = 0) {
  const r = await db.query<{ start: string; end: string }>("select (now()+make_interval(mins=>$1))::text start,(now()+make_interval(mins=>$1+60))::text as end", [offset]);
  return { confirmation_code: code, resource_code: "P", booking_type: "karaoke", guest_name: "Synthetic QA", party_size: 2,
    starts_at: r.rows[0].start, ends_at: r.rows[0].end, duration_minutes: 60, price_cents: 4500, payment_status: "paid", status: "confirmed" };
}
async function previous(endOffset = -8) {
  await db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,status,payment_status)
    values('PREVIOUS','P','karaoke','Synthetic previous',2,now()-interval '1 hour',now()+make_interval(mins=>${endOffset}),60,'confirmed','paid')`);
}
const create = async (code = "OVERRIDE") => db.query<{ id: string }>("select id from create_staff_buffer_override($1::jsonb,'QA Employee','Room cleaned and empty')", [JSON.stringify(await input(code))]);
it("only the separate staff command bypasses the gap and records the employee and reason", async () => {
  await previous();
  await expect(db.query("select create_reservation_if_available($1::jsonb)", [JSON.stringify(await input("NORMAL"))])).rejects.toThrow("reservation_conflict");
  await create();
  expect((await db.query<{ payload: { employeeName: string; reason: string } }>("select payload from gotab_webhook_events")).rows[0].payload).toMatchObject({ employeeName: "QA Employee", reason: "Room cleaned and empty" });
});
it("rejects actual overlaps even for a manager", async () => {
  await previous(5);
  await expect(create()).rejects.toThrow("reservation_conflict");
});
it("requires a clean room and keeps the new slot locked against concurrent starts", async () => {
  await db.exec("insert into gotab_webhook_events(event_type,target_id,payload) values('karaoke_room_cleaning_required','P','{}')");
  await expect(create()).rejects.toThrow("room_needs_cleaning");
  await db.exec("delete from gotab_webhook_events");
  const results = await Promise.allSettled([create("FIRST"), create("SECOND")]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
});
it("does not grant override access to guest roles", async () => {
  expect((await db.query<{ allowed: boolean }>("select has_function_privilege('anon','create_staff_buffer_override(jsonb,text,text)','execute') allowed")).rows[0].allowed).toBe(false);
});
