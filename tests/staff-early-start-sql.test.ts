import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

let db: PGlite;
const id = "00000000-0000-4000-8000-000000000001";
let version: string;
async function claim() {
  return (await db.query<{ claim: { id: string } }>("select to_jsonb(c) as claim from claim_staff_early_start($1,$2,'Signed Employee') c", [id, version])).rows[0].claim;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec("set time zone 'UTC';");
  await db.exec("create role anon; create role authenticated; create role service_role;");
  // Freeze the isolated test database's clock, not the application's production SQL.
  await db.exec("create or replace function pg_catalog.now() returns timestamptz language sql stable as $$select '2026-11-16T20:00:00Z'::timestamptz$$;");
  for (const file of ["001_reservations.sql", "002_gotab.sql", "002_vip_addons.sql", "005_atomic_reservations.sql", "010_live_room_transfers.sql", "015_staff_early_starts.sql", "017_reservation_day_texts.sql", "019_reviewed_staff_early_starts.sql", "020_early_start_conflict_responses.sql", "023_room_cleaning_buffer.sql"]) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8").replace("alter publication supabase_realtime add table public.reservations;", ""));
  }
});

async function claimReviewed(conflicts: unknown[] = []) {
  return (await db.query<{ claim: { id: string; reviewed_conflicts: unknown[] } }>(
    "select to_jsonb(c) as claim from claim_staff_early_start_reviewed($1,$2,'Signed Employee',$3::jsonb) c",
    [id, version, JSON.stringify(conflicts)])).rows[0].claim;
}
async function previousForReview() {
  return (await db.query<{ conflict: { id: string; startsAt: string; endsAt: string } }>(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,status,payment_status)
    values('PREVIOUS-REVIEW','P','karaoke','Previous guest',4,now()-interval '68 minutes',now()-interval '8 minutes',60,'confirmed','paid')
    returning jsonb_build_object('id',id,'startsAt',starts_at,'endsAt',ends_at) as conflict`)).rows[0].conflict;
}

it("returns business conflicts without PostgREST serialization retries", async () => {
  const definition = (await db.query<{ definition: string }>("select pg_get_functiondef('claim_staff_early_start_reviewed(uuid,timestamptz,text,jsonb)'::regprocedure) as definition")).rows[0].definition;
  expect(definition).not.toContain("'40001'");
  await expect(db.query("select claim_staff_early_start_reviewed($1,now()-interval '1 day','Signed Employee','[]'::jsonb)", [id])).rejects.toMatchObject({ code: "PT409", message: "reservation_changed" });
  await expect(db.query("select claim_staff_early_start_reviewed('00000000-0000-4000-8000-000000000000',now(),'Signed Employee','[]'::jsonb)")).rejects.toMatchObject({ code: "PT409", message: "reservation_changed" });
});

it("reproduces Tara's buffer case: accepts the reviewed gap, moves the same booking for its full hour and preserves payment", async () => {
  await db.exec("update reservations set starts_at=now()+interval '12 minutes',ends_at=now()+interval '72 minutes'");
  version=(await db.query<{ v: string }>("select updated_at::text v from reservations where id=$1",[id])).rows[0].v;
  const previous = await previousForReview();
  await expect(claimReviewed()).rejects.toThrow("schedule changed");
  const c = await claimReviewed([previous]);
  expect(c.reviewed_conflicts).toEqual([previous]);
  await db.query("update staff_early_starts set remote_session_id='remote-tara-qa' where id=$1", [c.id]);
  const finish = () => db.query<{ r: Record<string, unknown> }>("select to_jsonb(r) as r from finish_staff_early_start($1,'remote-tara-qa','2026-11-16T21:00:02Z') r", [c.id]);
  expect((await finish()).rows[0].r).toMatchObject({ id, starts_at: "2026-11-16T20:00:02+00:00", ends_at: "2026-11-16T21:00:02+00:00",
    duration_minutes: 60, price_cents: 6900, gotab_tab_uuid: "paid-tab", guest_phone: "+19375550123", notes: "Keep booking metadata", status: "checked_in" });
  await finish();
  expect((await db.query("select id from reservations")).rows).toHaveLength(2);
  expect((await db.query("select * from singa_sessions where reservation_id=$1", [id])).rows).toHaveLength(1);
});

it("rechecks reviewed conflicts under the room lock and refuses unknown or changed overlaps", async () => {
  const previous=await previousForReview();
  await db.exec("update reservations set ends_at=ends_at+interval '1 minute' where confirmation_code='PREVIOUS-REVIEW'");
  await expect(claimReviewed([previous])).rejects.toThrow("schedule changed");
  expect((await db.query("select * from staff_early_starts")).rows).toHaveLength(0);
});

it("never overrides a cleaning alert or another guest's live timer when a gap was reviewed", async () => {
  const previous=await previousForReview();
  await db.exec("insert into gotab_webhook_events(event_type,target_id,payload) values('karaoke_room_cleaning_required','P','{}')");
  await expect(claimReviewed([previous])).rejects.toThrow("room_needs_cleaning");
  await db.exec("delete from gotab_webhook_events");
  await db.query("insert into singa_sessions(reservation_id,session_code,duration_minutes,expires_at) values($1,'STAFF:previous',60,now()+interval '1 minute')",[previous.id]);
  await expect(claimReviewed([previous])).rejects.toThrow("room_start_in_progress");
});

it("keeps paid-extension checkout and Room Deck start races blocked", async () => {
  await db.exec("insert into gotab_webhook_events(event_type,target_id,payload) values('staff_room_start_reviewed','P','{}')");
  await expect(claimReviewed()).rejects.toThrow("room_start_in_progress");
  await db.exec("delete from gotab_webhook_events");
  const child = (await db.query<{ id: string }>(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes)
    values('DAY-EXTENSION','P','karaoke','Extension',4,now()+interval '3 hours',now()+interval '4 hours',60) returning id`)).rows[0].id;
  await db.query(`insert into reservation_day_extensions(extension_id,source_id,source_ends_at,source_starts_at,source_price_cents,source_duration_minutes)
    select $1,id,ends_at,starts_at,price_cents,duration_minutes from reservations where id=$2`,[child,id]);
  await expect(claimReviewed()).rejects.toThrow("payment_adjustment_in_progress");
});

it("keeps the reviewed early-start command restricted and concurrent claims idempotent", async () => {
  const privilege=(await db.query(`select has_function_privilege('anon','claim_staff_early_start_reviewed(uuid,timestamptz,text,jsonb)','execute') as anon,
    has_function_privilege('authenticated','claim_staff_early_start_reviewed(uuid,timestamptz,text,jsonb)','execute') as authenticated`)).rows[0];
  expect(privilege).toEqual({ anon:false, authenticated:false });
  const claims=await Promise.allSettled([claimReviewed(),claimReviewed()]);
  expect(claims.filter(c=>c.status==='fulfilled')).toHaveLength(1);
});
beforeEach(async () => {
  await db.exec("delete from staff_early_starts; delete from live_room_transfers; delete from gotab_webhook_events; delete from singa_sessions; delete from reservations;");
  await db.query(`insert into reservations(id,confirmation_code,resource_code,booking_type,guest_name,guest_phone,party_size,
    starts_at,ends_at,duration_minutes,price_cents,payment_status,status,gotab_tab_uuid,notes)
    values($1,'P-1234567','P','karaoke','Early Guest','+19375550123',4,now()+interval '2 hours',now()+interval '3 hours',60,6900,'paid','confirmed','paid-tab','Keep booking metadata')`, [id]);
  version = (await db.query<{ v: string }>("select updated_at::text v from reservations where id=$1", [id])).rows[0].v;
});
afterAll(async () => { await db?.close(); });

it("claims once, records the employee, preserves the original block until confirmed, and blocks all competing edits", async () => {
  const c = await claim();
  expect((await db.query<{ status: string; duration_minutes: number }>("select status,duration_minutes from reservations where id=$1", [id])).rows[0]).toEqual({ status: "confirmed", duration_minutes: 60 });
  await expect(claim()).rejects.toThrow("room_start_in_progress");
  await expect(db.query("update reservations set status='checked_in' where id=$1", [id])).rejects.toThrow("staff_early_start_in_progress");
  await expect(db.query("insert into singa_sessions(reservation_id,session_code,duration_minutes,expires_at) values($1,'STAFF:duplicate',60,now()+interval '1 hour')", [id])).rejects.toThrow("staff_early_start_in_progress");
  expect((await db.query<{ employee_name: string }>("select employee_name from staff_early_starts where id=$1", [c.id])).rows[0].employee_name).toBe("Signed Employee");
});

it("commits the full duration using Singa's confirmed end, keeps payment/contact/notes, frees the old window, and finishes only once", async () => {
  const c = await claim();
  await db.query("update staff_early_starts set remote_session_id='remote-1' where id=$1", [c.id]);
  const finish = () => db.query<{ r: Record<string, unknown> }>("select to_jsonb(r) as r from finish_staff_early_start($1,'remote-1','2026-11-16T21:00:02Z') r", [c.id]);
  expect((await finish()).rows[0].r).toMatchObject({ starts_at: "2026-11-16T20:00:02+00:00", ends_at: "2026-11-16T21:00:02+00:00", duration_minutes: 60,
    status: "checked_in", price_cents: 6900, gotab_tab_uuid: "paid-tab", guest_phone: "+19375550123", notes: "Keep booking metadata" });
  await finish();
  const sessions = await db.query<{ session_code: string; duration_minutes: number }>("select session_code,duration_minutes from singa_sessions");
  expect(sessions.rows).toEqual([{ session_code: "STAFF:remote-1", duration_minutes: 60 }]);
  await expect(db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes)
    values('NEW','P','karaoke','Freed slot',4,'2026-11-16T21:30Z','2026-11-16T22:30Z',60)`)).resolves.toBeDefined();
});

it("keeps the new window blocked after an uncertain provider response, rather than automatically retrying or freeing it", async () => {
  const c = await claim();
  await db.query("update staff_early_starts set state='recovery_required' where id=$1", [c.id]);
  await expect(db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes)
    values('CONFLICT','P','karaoke','Another guest',4,now(),now()+interval '1 hour',60)`)).rejects.toThrow("staff_early_start_in_progress");
  await expect(db.query("delete from reservations where id=$1", [id])).rejects.toThrow("staff_early_start_in_progress");
  await db.query("update staff_early_starts set state='failed' where id=$1", [c.id]);
  await expect(claim()).resolves.toBeDefined();
});

it("enforces the prior booking's cleaning buffer and accepts the exact 15-minute boundary", async () => {
  await db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,status,payment_status)
    values('PREVIOUS','P','karaoke','Previous guest',4,now()-interval '74 minutes',now()-interval '14 minutes',60,'confirmed','paid')`);
  await expect(claim()).rejects.toThrow("reservation_conflict");
  await db.exec("update reservations set ends_at=now()-interval '15 minutes' where confirmation_code='PREVIOUS'");
  await expect(claim()).resolves.toBeDefined();
});

it("rejects dirty rooms, stale booking versions, unpaid bookings, VIPs, and cross-day or already-started bookings", async () => {
  await expect(db.query("select claim_staff_early_start($1,now()-interval '1 hour','Signed Employee')", [id])).rejects.toThrow("reservation_changed");
  await db.exec("insert into gotab_webhook_events(event_type,target_id,payload) values('karaoke_room_cleaning_required','P','{}')");
  await expect(claim()).rejects.toThrow("room_needs_cleaning");
  await db.exec("delete from gotab_webhook_events");
  for (const patch of ["payment_status='pending'", "booking_type='vip'", "status='checked_in'", "starts_at=now()-interval '1 minute'", "starts_at=now()+interval '1 day',ends_at=now()+interval '25 hours'"]) {
    await db.exec(`update reservations set ${patch} where id='${id}'`);
    version = (await db.query<{ v: string }>("select updated_at::text v from reservations where id=$1", [id])).rows[0].v;
    await expect(claim()).rejects.toThrow();
    await db.exec("update reservations set booking_type='karaoke',payment_status='paid',status='confirmed',starts_at=now()+interval '2 hours',ends_at=now()+interval '3 hours'");
    version = (await db.query<{ v: string }>("select updated_at::text v from reservations where id=$1", [id])).rows[0].v;
  }
});

it("does not let a bad provider result move the calendar or fabricate a session", async () => {
  const c = await claim();
  await db.query("update staff_early_starts set remote_session_id='remote-1' where id=$1", [c.id]);
  for (const end of ["2026-11-16T23:30Z", "2026-11-16T20:10Z"]) {
    await expect(db.query("select finish_staff_early_start($1,'remote-1',$2)", [c.id, end])).rejects.toThrow("early_start_not_confirmed");
  }
  expect((await db.query("select * from singa_sessions")).rows).toEqual([]);
  expect((await db.query<{ status: string }>("select status from reservations where id=$1", [id])).rows[0].status).toBe("confirmed");
});

it("keeps early-start data and commands inaccessible to guest Supabase roles", async () => {
  expect((await db.query<{ read: boolean; claim: boolean; finish: boolean }>(`select has_table_privilege('anon','staff_early_starts','select') as read,
    has_function_privilege('authenticated','claim_staff_early_start(uuid,timestamptz,text)','execute') as claim,
    has_function_privilege('anon','finish_staff_early_start(uuid,text,timestamptz)','execute') as finish`)).rows[0]).toEqual({ read: false, claim: false, finish: false });
});

it("allows only one concurrent claim and rejects a pending customer payment adjustment", async () => {
  const concurrent = await Promise.allSettled([claim(), claim()]);
  expect(concurrent.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(concurrent.filter(result => result.status === "rejected")).toHaveLength(1);
  await db.exec("delete from staff_early_starts");
  await db.query(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,notes)
    values('ADJUSTMENT','DI','karaoke','Adjustment',4,now()+interval '2 hours',now()+interval '3 hours',60,$1)`,
  [`CUSTOMER_MODIFICATION:${JSON.stringify({ replacesReservationId: id })}`]);
  await expect(claim()).rejects.toThrow("payment_adjustment_in_progress");
  await db.exec("update reservations set created_at=now()-interval '11 minutes' where confirmation_code='ADJUSTMENT'");
  await expect(claim()).resolves.toBeDefined();
});

it("expires stale checkout holds but keeps a live unpaid checkout protected", async () => {
  await db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes)
    values('HOLD','P','karaoke','Checkout',4,now(),now()+interval '1 hour',60)`);
  await expect(claim()).rejects.toThrow("reservation_conflict");
  await db.exec("update reservations set created_at=now()-interval '11 minutes' where confirmation_code='HOLD'");
  await expect(claim()).resolves.toBeDefined();
  expect((await db.query<{ status: string }>("select status from reservations where confirmation_code='HOLD'")).rows[0].status).toBe("cancelled");
});
