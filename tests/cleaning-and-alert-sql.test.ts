import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, afterAll, it, expect } from "vitest";
let db: PGlite;
const alertId = "00000000-0000-4000-8000-000000000001";
beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  await db.exec(readFileSync("supabase/migrations/001_reservations.sql","utf8").replace("alter publication supabase_realtime add table public.reservations;", ""));
  await db.exec(readFileSync("supabase/migrations/002_gotab.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/011_cleaning_and_provider_alerts.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/014_room_cleaning_retry.sql","utf8"));
});
beforeEach(async () => {
  await db.exec("delete from room_cleaning_log; delete from gotab_webhook_events; delete from provider_incident_alerts;");
  await db.query(`insert into gotab_webhook_events(id,event_type,target_id,payload) values($1,'karaoke_room_cleaning_required','P',jsonb_build_object('endedAt',now()-interval '10 minutes','guestReadyAt',now()-interval '3 minutes'))`,[alertId]);
});
afterAll(async () => { await db?.close(); });
it("atomically records the signed-in employee and clears the room; simultaneous clicks only log once",async()=>{
  const results = await Promise.all([db.query<{changed:boolean}>("select complete_room_cleaning($1,'First Employee') as changed",[alertId]),db.query<{changed:boolean}>("select complete_room_cleaning($1,'Second Employee') as changed",[alertId])]);
  expect(results.flatMap((result)=>result.rows).filter((row)=>row.changed)).toHaveLength(1);
  const rows = await db.query<{employee_name:string;elapsed:number;response:number}>("select employee_name,extract(epoch from(cleaned_at-ended_at))::float as elapsed,extract(epoch from(cleaned_at-guest_ready_at))::float as response from room_cleaning_log");
  expect(rows.rows).toHaveLength(1); expect(rows.rows[0].employee_name).toBe("First Employee");
  expect(rows.rows[0].elapsed).toBeGreaterThanOrEqual(600); expect(rows.rows[0].response).toBeGreaterThanOrEqual(180);
  expect((await db.query<{processed_at:unknown}>("select processed_at from gotab_webhook_events")).rows[0].processed_at).not.toBeNull();
});
it("does not clear alerts or make a log when identity is missing or an unseen newer turnover exists",async()=>{
  await expect(db.query("select complete_room_cleaning($1,'')",[alertId])).rejects.toThrow("employee_identity_required");
  await db.exec("insert into gotab_webhook_events(event_type,target_id,payload) values('karaoke_room_cleaning_required','P',jsonb_build_object('endedAt',now()-interval '2 minutes'))");
  await expect(db.query("select complete_room_cleaning($1,'First Employee')",[alertId])).rejects.toThrow("room_cleaning_alert_changed");
  expect((await db.query("select * from room_cleaning_log")).rows).toHaveLength(0);
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(2);
});
it("claims at most one SMS across concurrent workers and allows the next alert after the cooldown",async()=>{
  const results = await Promise.all(Array.from({length:12},()=>db.query<{id:string|null}>("select claim_singa_incident_alert('HTTP 403') as id")));
  expect(results.filter((result)=>result.rows[0].id)).toHaveLength(1);
  await db.exec("update provider_incident_alerts set next_alert_at=now()-interval '1 second'");
  expect((await db.query<{id:string|null}>("select claim_singa_incident_alert('HTTP 404') as id")).rows[0].id).not.toBeNull();
});
it("keeps logs and incident claims private to the service role",async()=>{
  const permissions=await db.query<{read:boolean;claim:boolean;service:boolean}>("select has_table_privilege('anon','room_cleaning_log','select') as read,has_function_privilege('anon','complete_room_cleaning(uuid,text)','execute') as claim,has_function_privilege('service_role','claim_singa_incident_alert(text)','execute') as service");
  expect(permissions.rows[0]).toEqual({read:false,claim:false,service:true});
});

async function reopenLegacyAlert() {
  // Reproduce rows already reopened before migration 014 installed its trigger.
  await db.exec(`
    alter table gotab_webhook_events disable trigger keep_completed_room_cleaning_resolved;
    update gotab_webhook_events set processed_at=null;
    alter table gotab_webhook_events enable trigger keep_completed_room_cleaning_resolved;
  `);
}

it("clears a previously logged but reopened turnover without changing its original employee or time", async () => {
  await db.query("select complete_room_cleaning($1,'Original Employee')", [alertId]);
  const original = (await db.query("select * from room_cleaning_log")).rows[0];
  await reopenLegacyAlert();
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(1);

  const retry = await db.query<{ changed: boolean }>("select complete_room_cleaning($1,'Retry Employee') as changed", [alertId]);
  expect(retry.rows[0].changed).toBe(true);
  expect((await db.query("select * from room_cleaning_log")).rows).toEqual([original]);
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(0);
  const repeated = await db.query<{ changed: boolean }>("select complete_room_cleaning($1,'Third Employee') as changed", [alertId]);
  expect(repeated.rows[0].changed).toBe(false);
});

it("keeps a cleaned turnover resolved when an upsert replays an equivalent timestamp", async () => {
  await db.query("select complete_room_cleaning($1,'Original Employee')", [alertId]);
  const original = (await db.query<{ cleaned_at: Date }>("select cleaned_at from room_cleaning_log")).rows[0];
  await db.query(`insert into gotab_webhook_events(id,event_type,target_id,payload,processed_at,processing_error)
    select id,event_type,target_id,
      jsonb_set(payload,'{endedAt}',to_jsonb(to_char((payload->>'endedAt')::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))),
      null,'stale_writer' from gotab_webhook_events where id=$1
    on conflict(id) do update set payload=excluded.payload,processed_at=null,processing_error=excluded.processing_error`, [alertId]);
  const replay = (await db.query<{ processed_at: Date; processing_error: string | null }>("select processed_at,processing_error from gotab_webhook_events where id=$1", [alertId])).rows[0];
  expect(replay).toEqual({ processed_at: original.cleaned_at, processing_error: null });
  expect((await db.query("select * from room_cleaning_log")).rows).toHaveLength(1);
});

it("also resolves insertion of a previously cleaned event while leaving other event types alone", async () => {
  await db.query("select complete_room_cleaning($1,'Original Employee')", [alertId]);
  const original = (await db.query<{ cleaned_at: Date; ended_at: Date }>("select cleaned_at,ended_at from room_cleaning_log")).rows[0];
  await db.query("delete from gotab_webhook_events where id=$1", [alertId]);
  await db.query(`insert into gotab_webhook_events(id,event_type,target_id,payload)
    values($1,'karaoke_room_cleaning_required','P',jsonb_build_object('endedAt',$2::text))`, [alertId, original.ended_at.toISOString()]);
  expect((await db.query<{ processed_at: Date }>("select processed_at from gotab_webhook_events where id=$1", [alertId])).rows[0].processed_at).toEqual(original.cleaned_at);
  await db.query("update gotab_webhook_events set event_type='unrelated_webhook',payload='{}',processed_at=null where id=$1", [alertId]);
  expect((await db.query<{ processed_at: Date | null }>("select processed_at from gotab_webhook_events where id=$1", [alertId])).rows[0].processed_at).toBeNull();
});

it("permits and records a genuinely later turnover for the same source alert", async () => {
  await db.query("select complete_room_cleaning($1,'First Employee')", [alertId]);
  await db.query(`update gotab_webhook_events
    set payload=jsonb_build_object('endedAt',now()-interval '1 minute'),processed_at=null where id=$1`, [alertId]);
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(1);
  await db.query("select complete_room_cleaning($1,'Later Employee')", [alertId]);
  const rows = await db.query<{ employee_name: string }>("select employee_name from room_cleaning_log order by ended_at");
  expect(rows.rows.map(row => row.employee_name)).toEqual(["First Employee", "Later Employee"]);
});

it("still rejects an unseen newer turnover when the selected alert already has a cleaning log", async () => {
  await db.query("select complete_room_cleaning($1,'Original Employee')", [alertId]);
  await reopenLegacyAlert();
  await db.exec("insert into gotab_webhook_events(event_type,target_id,payload) values('karaoke_room_cleaning_required','P',jsonb_build_object('endedAt',now()-interval '1 minute'))");
  await expect(db.query("select complete_room_cleaning($1,'Retry Employee')", [alertId])).rejects.toThrow("room_cleaning_alert_changed");
  expect((await db.query("select * from room_cleaning_log")).rows).toHaveLength(1);
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(2);
});

it("continues to reject unknown alerts and rooms that have not finished", async () => {
  await expect(db.query("select complete_room_cleaning($1,'Employee')", ["00000000-0000-4000-8000-000000000099"])).rejects.toThrow("cleaning_alert_not_found");
  await db.query("update gotab_webhook_events set payload=jsonb_build_object('endedAt',now()+interval '1 minute') where id=$1", [alertId]);
  await expect(db.query("select complete_room_cleaning($1,'Employee')", [alertId])).rejects.toThrow("room_not_finished");
  expect((await db.query("select * from room_cleaning_log")).rows).toHaveLength(0);
});

it("does not treat cleaning in a different room as an idempotent retry", async () => {
  await db.query("select complete_room_cleaning($1,'Original Employee')", [alertId]);
  const original = (await db.query("select * from room_cleaning_log")).rows[0];
  await db.query("update gotab_webhook_events set target_id='GR',processed_at=null where id=$1", [alertId]);
  await expect(db.query("select complete_room_cleaning($1,'Retry Employee')", [alertId])).rejects.toThrow("room_cleaning_alert_changed");
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(1);
  expect((await db.query("select * from room_cleaning_log")).rows).toEqual([original]);
});

it("reconciles preexisting exact replays when the migration runs without closing newer or different-room turnovers", async () => {
  await db.query("select complete_room_cleaning($1,'Original Employee')", [alertId]);
  const original = (await db.query<{ cleaned_at: Date; ended_at: Date }>("select * from room_cleaning_log")).rows[0];
  await reopenLegacyAlert();
  await db.exec(readFileSync("supabase/migrations/014_room_cleaning_retry.sql", "utf8"));
  expect((await db.query("select * from room_cleaning_log")).rows).toEqual([original]);
  expect((await db.query<{ processed_at: Date }>("select processed_at from gotab_webhook_events where id=$1", [alertId])).rows[0].processed_at).toEqual(original.cleaned_at);

  await db.query("update gotab_webhook_events set payload=jsonb_build_object('endedAt',now()-interval '1 minute'),processed_at=null where id=$1", [alertId]);
  await db.exec(readFileSync("supabase/migrations/014_room_cleaning_retry.sql", "utf8"));
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(1);

  await db.query("update gotab_webhook_events set target_id='GR',payload=jsonb_build_object('endedAt',$2::text) where id=$1", [alertId, original.ended_at.toISOString()]);
  await db.exec(readFileSync("supabase/migrations/014_room_cleaning_retry.sql", "utf8"));
  expect((await db.query("select * from gotab_webhook_events where processed_at is null")).rows).toHaveLength(1);
  expect((await db.query("select * from room_cleaning_log")).rows).toEqual([original]);
});
