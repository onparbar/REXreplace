import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";

let db: PGlite;
beforeAll(async () => {
  db = new PGlite(); await db.exec("create role anon; create role authenticated; create role service_role;");
  for (const file of ["001_reservations.sql", "002_gotab.sql", "002_vip_addons.sql", "005_atomic_reservations.sql", "007_staff_booking_attribution.sql", "018_staff_reviewed_room_start.sql", "022_staff_reviewed_blocks.sql", "023_room_cleaning_buffer.sql"]) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8").replace("alter publication supabase_realtime add table public.reservations;", ""));
  }
});
beforeEach(async () => { await db.exec("delete from gotab_webhook_events; delete from singa_sessions; delete from reservations;"); });
afterAll(async () => { await db?.close(); });
async function input(code = "NEW") {
  const time = (await db.query<{ start: string; end: string }>("select now()::text start,(now()+interval '1 hour')::text as end")).rows[0];
  return { confirmation_code: code, resource_code: "OR", booking_type: "karaoke", guest_name: "QA", party_size: 2,
    starts_at: time.start, ends_at: time.end, duration_minutes: 60, price_cents: 4900, payment_status: "paid", status: "confirmed" };
}
async function previous() {
  return (await db.query<{ id: string; startsAt: string; endsAt: string }>(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,status,payment_status)
    values('EVENT','OR','karaoke','QA event',2,now()-interval '1 hour',now()+interval '30 minutes',90,'confirmed','paid') returning id,starts_at::text as "startsAt",ends_at::text as "endsAt"`)).rows[0];
}
async function create(data: object, reviews: object[], eventId: string | null = null) {
  return db.query<{ id: string; starts_at: string; ends_at: string; price_cents: number }>("select * from create_staff_reviewed_room_start($1::jsonb,'QA Employee','Staff accepted displayed warning',$2::jsonb,$3)", [JSON.stringify(data), JSON.stringify(reviews), eventId]);
}
it("allows staff-reviewed actual overlap but normal guest inserts remain blocked", async () => {
  const conflict = await previous(); const data = await input();
  await expect(db.query("select create_reservation_if_available($1::jsonb)", [JSON.stringify(data)])).rejects.toThrow("reservation_conflict");
  await expect(create(data, [])).rejects.toThrow("schedule changed");
  expect((await create(data, [conflict])).rows).toHaveLength(1);
  expect((await db.query<{ payload: { employeeName: string; conflicts: object[] } }>("select payload from gotab_webhook_events where event_type='staff_room_start_reviewed'")).rows[0].payload).toMatchObject({ employeeName: "QA Employee", conflicts: [{ id: conflict.id }] });
});
it("rejects changed or newly added conflicts and concurrent starts", async () => {
  const conflict = await previous(); const data = await input();
  await db.query("update reservations set ends_at=ends_at+interval '1 minute' where id=$1", [conflict.id]);
  await expect(create(data, [conflict])).rejects.toThrow("schedule changed");
  await db.exec("delete from reservations");
  const results = await Promise.allSettled([create(await input("FIRST"), []), create(await input("SECOND"), [])]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
});
it("still requires cleaning and refuses running rooms", async () => {
  const conflict = await previous();
  await db.exec("insert into gotab_webhook_events(event_type,target_id,payload) values('karaoke_room_cleaning_required','OR','{}')");
  await expect(create(await input(), [conflict])).rejects.toThrow("cleaned");
  await db.exec("delete from gotab_webhook_events");
  await db.query("insert into singa_sessions(reservation_id,session_code,duration_minutes,expires_at) values($1,'STAFF:qa',60,now()+interval '1 hour')", [conflict.id]);
  await expect(create(await input(), [conflict])).rejects.toThrow("already running");
});
it("stores an event's original booked window with zero sales and reuses it after a failed start", async () => {
  const eventId = "tripleseat-test-event";
  const times = (await db.query<{ start: string; end: string }>("select (now()-interval '1 hour')::text start,(now()+interval '2 hours')::text as end")).rows[0];
  const data = { ...await input(), starts_at: times.start, ends_at: times.end, duration_minutes: 180, price_cents: 0,
    gotab_sync_status: "staff_event_booking", notes: `EVENTHOST_ROOM_START:${eventId}` };
  const first = (await create(data, [{ id: eventId, startsAt: times.start, endsAt: times.end }], eventId)).rows[0];
  expect(first.price_cents).toBe(0);
  await db.exec("update gotab_webhook_events set processed_at=now()");
  const second = (await create({ ...data, confirmation_code: "RETRY" }, [{ id: first.id, startsAt: first.starts_at, endsAt: first.ends_at }], eventId)).rows[0];
  expect(second.id).toBe(first.id);
  expect((await db.query("select id from reservations")).rows).toHaveLength(1);
});
it("keeps the reviewed-start command private to the backend", async () => {
  const row = (await db.query("select has_function_privilege('anon','create_staff_reviewed_room_start(jsonb,text,text,jsonb,text)','execute') as anon,has_function_privilege('authenticated','create_staff_reviewed_room_start(jsonb,text,text,jsonb,text)','execute') as authenticated")).rows[0];
  expect(row).toEqual({ anon: false, authenticated: false });
});

it("saves one reviewed block under the room lock, preserves the original, and keeps checkout blocked", async () => {
  const conflict = await previous();
  const data = { ...await input(), gotab_sync_status: "staff_payment_confirmed", entered_by_employee_name: "Verified Staff" };
  const save = (code: string) => db.query("select * from create_staff_reviewed_block($1::jsonb,$2::jsonb)", [
    JSON.stringify({ ...data, confirmation_code: code }), JSON.stringify([conflict]),
  ]);
  const writes = await Promise.allSettled([save("ONE"),save("TWO")]);
  expect(writes.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect((await db.query("select id from reservations")).rows).toHaveLength(2);
  expect((await db.query("select payload->>'employeeName' as name from gotab_webhook_events where event_type='staff_block_reviewed'")).rows).toEqual([{name:"Verified Staff"}]);
  await expect(db.query("select create_reservation_if_available($1::jsonb)", [JSON.stringify(data)])).rejects.toThrow("reservation_conflict");
  const permissions = await db.query("select has_function_privilege('anon','create_staff_reviewed_block(jsonb,jsonb)','execute') as anon,has_function_privilege('authenticated','create_staff_reviewed_block(jsonb,jsonb)','execute') as authenticated");
  expect(permissions.rows[0]).toEqual({ anon:false, authenticated:false });
});

it("refuses stale conflicts, checkout holds, and a missing employee on reviewed block writes", async () => {
  const conflict = await previous();
  const data = { ...await input(), gotab_sync_status: "staff_event_booking", price_cents: 0 };
  const save = (employee?: string) => db.query("select * from create_staff_reviewed_block($1::jsonb,$2::jsonb)", [
    JSON.stringify({ ...data, entered_by_employee_name: employee }), JSON.stringify([conflict]),
  ]);
  await expect(save()).rejects.toThrow("Invalid staff block");
  await db.exec("update reservations set status='pending_payment',payment_status='pending'");
  await expect(save("Staff")).rejects.toThrow("schedule changed");
  await db.exec("update reservations set status='confirmed',payment_status='paid',ends_at=ends_at+interval '2 minutes'");
  await expect(save("Staff")).rejects.toThrow("schedule changed");
  expect((await db.query("select id from reservations")).rows).toHaveLength(1);
});
