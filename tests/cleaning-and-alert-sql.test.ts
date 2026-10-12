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
