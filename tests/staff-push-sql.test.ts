import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

let db: PGlite;
const deviceId = "00000000-0000-4000-8000-000000000001";
const alertId = "00000000-0000-4000-8000-000000000002";
const newerAlertId = "00000000-0000-4000-8000-000000000003";
const sessionHash = "a".repeat(64);
const nextSessionHash = "b".repeat(64);
const eventKey = "c".repeat(64);
const endedAt = "2026-10-30T20:00:00.000Z";
const guestReadyAt = "2026-10-30T20:03:00.000Z";

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.gotab_webhook_events (
      id uuid primary key, event_type text, target_id text, payload jsonb, processed_at timestamptz
    );
  `);
  await db.exec(readFileSync("supabase/migrations/012_staff_push.sql", "utf8"));
});
beforeEach(async () => {
  await db.exec("delete from staff_push_devices; delete from staff_push_revoked_sessions; delete from gotab_webhook_events;");
  await db.query(`insert into staff_push_devices(id,token,environment,employee_name,session_hash,expires_at,session_proof)
    values($1,$2,'sandbox','First Employee',$3,now()+interval '1 hour',repeat('d',64))`, [deviceId, "a1".repeat(32), sessionHash]);
  await db.query(`insert into gotab_webhook_events(id,event_type,target_id,payload)
    values($1,'karaoke_room_cleaning_required','P',jsonb_build_object('endedAt',$2::text,'guestReadyAt',null))`, [alertId, endedAt]);
});
afterAll(async () => { await db?.close(); });

async function claim(session = sessionHash, ended = endedAt, ready: string | null = null) {
  return (await db.query<{ id: string | null }>(
    "select claim_staff_push_delivery($1,$2,$3,$4,$5,$6) as id",
    [deviceId, eventKey, session, alertId, ended, ready],
  )).rows[0].id;
}
async function finish(claimId: string, sent: boolean) {
  await db.query("select finish_staff_push_delivery($1,$2,$3,$4,$5)", [deviceId, eventKey, sessionHash, claimId, sent]);
}
async function register(session = sessionHash) {
  return (await db.query<{ id: string | null }>(
    "select register_staff_push_device($1,'sandbox','First Employee',$2,now()+interval '1 hour',repeat('d',64)) as id", ["a1".repeat(32), session],
  )).rows[0].id;
}
async function revoke(session = sessionHash) {
  await db.query("select revoke_staff_push_session($1,now()+interval '1 hour')", [session]);
}

it("atomically elects one worker per device/event/session and never reclaims a sent receipt", async () => {
  const winners = (await Promise.all(Array.from({ length: 12 }, () => claim()))).filter((id) => id !== null);
  expect(winners).toHaveLength(1);
  const receipt = await db.query<{ attempts: number }>("select attempts from staff_push_deliveries");
  expect(receipt.rows).toEqual([{ attempts: 1 }]);
  await finish(winners[0]!, true);
  await db.exec("update staff_push_deliveries set lease_until=now()-interval '1 hour',next_attempt_at=now()-interval '1 hour'");
  expect(await claim()).toBeNull();
  expect((await db.query<{ sent_at: unknown }>("select sent_at from staff_push_deliveries")).rows[0].sent_at).not.toBeNull();
});

it("backs off a failed send, retries with a fresh claim, and rejects a stale worker acknowledgement", async () => {
  const first = (await claim())!;
  await finish(first, false);
  expect(await claim()).toBeNull();
  const backoff = await db.query<{ waiting: boolean }>("select next_attempt_at>now() as waiting from staff_push_deliveries");
  expect(backoff.rows[0].waiting).toBe(true);
  await db.exec("update staff_push_deliveries set lease_until=now()-interval '1 second',next_attempt_at=now()-interval '1 second'");
  const retry = (await claim())!;
  expect(retry).not.toBe(first);
  expect(retry).not.toBeNull();
  await finish(first, true);
  expect((await db.query<{ sent_at: unknown }>("select sent_at from staff_push_deliveries")).rows[0].sent_at).toBeNull();
  await finish(retry, true);
  expect((await db.query<{ attempts: number; sent_at: unknown }>("select attempts,sent_at from staff_push_deliveries")).rows[0]).toMatchObject({ attempts: 2, sent_at: expect.anything() });
});

it("does not steal an active lease and recovers a crashed worker only after lease and retry times pass", async () => {
  const first = await claim();
  await db.exec("update staff_push_deliveries set next_attempt_at=now()-interval '1 second'");
  expect(await claim()).toBeNull();
  await db.exec("update staff_push_deliveries set lease_until=now()-interval '1 second',next_attempt_at=now()+interval '1 minute'");
  expect(await claim()).toBeNull();
  await db.exec("update staff_push_deliveries set next_attempt_at=now()-interval '1 second'");
  expect(await claim()).not.toBe(first);
});

it("denies expired and rebound device sessions while allowing the newly bound session", async () => {
  await db.exec("update staff_push_devices set expires_at=now()-interval '1 second'");
  expect(await claim()).toBeNull();
  await db.query("update staff_push_devices set expires_at=now()+interval '1 hour',session_hash=$1", [nextSessionHash]);
  expect(await claim()).toBeNull();
  expect(await claim(nextSessionHash)).not.toBeNull();
});

it("denies cleaned alerts and alerts whose room end or guest-waiting state changed", async () => {
  await db.exec("update gotab_webhook_events set processed_at=now()");
  expect(await claim()).toBeNull();
  await db.query("update gotab_webhook_events set processed_at=null,payload=jsonb_build_object('endedAt',$1::text)", ["2026-10-30T20:10:00.000Z"]);
  expect(await claim()).toBeNull();
  await db.query("update gotab_webhook_events set payload=jsonb_build_object('endedAt',$1::text,'guestReadyAt',$2::text)", [endedAt, guestReadyAt]);
  expect(await claim()).toBeNull();
  expect(await claim(sessionHash, endedAt, guestReadyAt)).not.toBeNull();
});

it("rejects an old room turnover superseded by a newer unresolved event", async () => {
  await db.query(`insert into gotab_webhook_events(id,event_type,target_id,payload)
    values($1,'karaoke_room_cleaning_required','P',jsonb_build_object('endedAt','2026-10-30T20:30:00.000Z'))`, [newerAlertId]);
  expect(await claim()).toBeNull();
  // An unrelated room does not supersede this room's event.
  await db.exec("update gotab_webhook_events set target_id='RR' where target_id='P' and payload->>'endedAt'>'2026-10-30T20:00:00.000Z'");
  expect(await claim()).not.toBeNull();
});

it("keeps device tokens and receipt mutation private, with service-only claim/finish access", async () => {
  for (const table of ["staff_push_devices", "staff_push_deliveries", "staff_push_revoked_sessions"]) {
    const privacy = await db.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where relname=$1", [table]);
    expect(privacy.rows[0].relrowsecurity).toBe(true);
    for (const privilege of ["select", "insert", "update", "delete"]) {
      const grants = await db.query<{ anon: boolean; authenticated: boolean; service: boolean }>(
        "select has_table_privilege('anon',$1,$2) as anon,has_table_privilege('authenticated',$1,$2) as authenticated,has_table_privilege('service_role',$1,$2) as service",
        [table, privilege],
      );
      expect(grants.rows[0]).toEqual({ anon: false, authenticated: false, service: true });
    }
  }
  for (const fn of ["claim_staff_push_delivery(uuid,text,text,uuid,text,text)", "finish_staff_push_delivery(uuid,text,text,uuid,boolean)",
    "register_staff_push_device(text,text,text,text,timestamptz,text)", "revoke_staff_push_session(text,timestamptz)"]) {
    const grants = await db.query<{ anon: boolean; authenticated: boolean; service: boolean }>(
      "select has_function_privilege('anon',$1,'execute') as anon,has_function_privilege('authenticated',$1,'execute') as authenticated,has_function_privilege('service_role',$1,'execute') as service", [fn],
    );
    expect(grants.rows[0]).toEqual({ anon: false, authenticated: false, service: true });
  }
});

it("deduplicates device registrations and removes delivery receipts when a device is revoked", async () => {
  await expect(db.query(`insert into staff_push_devices(token,environment,employee_name,session_hash,expires_at,session_proof)
    values($1,'sandbox','Second Employee',$2,now()+interval '1 hour',repeat('d',64))`, ["a1".repeat(32), nextSessionHash])).rejects.toThrow(/unique/i);
  expect(await claim()).not.toBeNull();
  await db.query("delete from staff_push_devices where id=$1", [deviceId]);
  expect((await db.query("select * from staff_push_deliveries")).rows).toHaveLength(0);
});

it("serializes registration and sign-out in either ordering without restoring the logged-out session", async () => {
  for (const registerFirst of [true, false]) {
    await db.exec("delete from staff_push_revoked_sessions");
    const operations = registerFirst ? [register(), revoke()] : [revoke(), register()];
    await Promise.all(operations);
    expect((await db.query("select * from staff_push_devices where session_hash=$1", [sessionHash])).rows).toHaveLength(0);
    expect((await db.query("select * from staff_push_revoked_sessions where session_hash=$1", [sessionHash])).rows).toHaveLength(1);
    expect(await register()).toBeNull();
  }
});

it("denies claims on a stale manually restored device and permits a fresh signed-in session", async () => {
  await revoke();
  await db.query(`insert into staff_push_devices(id,token,environment,employee_name,session_hash,expires_at,session_proof)
    values($1,$2,'sandbox','First Employee',$3,now()+interval '1 hour',repeat('d',64))`, [deviceId, "a1".repeat(32), sessionHash]);
  expect(await claim()).toBeNull();
  expect(await register()).toBeNull();
  expect(await register(nextSessionHash)).toBe(deviceId);
  expect(await claim(nextSessionHash)).not.toBeNull();
});
