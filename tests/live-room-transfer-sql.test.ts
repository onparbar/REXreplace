import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, afterAll, describe, it, expect } from "vitest";

let db: PGlite;
const id = "00000000-0000-4000-8000-000000000001";
let version: string;
async function claim() {
  return (await db.query<{ transfer: { id: string } }>("select to_jsonb(t) as transfer from claim_live_room_transfer($1,'GR',$2) t", [id, version])).rows[0].transfer;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  await db.exec(readFileSync("supabase/migrations/001_reservations.sql", "utf8").replace("alter publication supabase_realtime add table public.reservations;", ""));
  await db.exec(readFileSync("supabase/migrations/002_gotab.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/010_live_room_transfers.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261022171618_entertainment_seating_only_buffers.sql", "utf8"));
});
beforeEach(async () => {
  await db.exec("delete from live_room_transfers; delete from gotab_webhook_events; delete from singa_sessions; delete from reservations;");
  await db.query(`insert into reservations(id,confirmation_code,resource_code,booking_type,guest_name,party_size,
    starts_at,ends_at,duration_minutes,price_cents,payment_status,status)
    values($1,'TEST-1','P','karaoke','Transfer QA',4,now()-interval '15 minutes',now()+interval '45 minutes',60,7900,'paid','checked_in')`, [id]);
  await db.query("insert into singa_sessions(reservation_id,session_code,duration_minutes,expires_at) values($1,'STAFF:source',60,now()+interval '45 minutes')", [id]);
  version = (await db.query<{ version: string }>("select updated_at::text as version from reservations where id=$1", [id])).rows[0].version;
});
afterAll(async () => { await db?.close(); });

describe("durable live room transfer migration", () => {
  it("claims once, blocks concurrent edits, and preserves booking/payment/session on completion", async () => {
    const original = (await db.query<{ data: Record<string, unknown> }>("select to_jsonb(r) as data from reservations r where id=$1", [id])).rows[0].data;
    const t = await claim();
    await expect(claim()).rejects.toThrow("room_transfer_in_progress");
    await expect(db.query("update reservations set duration_minutes=61 where id=$1", [id])).rejects.toThrow("room_transfer_in_progress");
    await expect(db.query("update singa_sessions set expires_at=now()+interval '2 hours' where reservation_id=$1", [id])).rejects.toThrow("room_transfer_in_progress");
    await db.query("update live_room_transfers set target_session_code='STAFF:destination' where id=$1", [t.id]);
    const moved = (await db.query<{ data: Record<string, unknown> }>("select to_jsonb(r) as data from finish_live_room_transfer($1) r", [t.id])).rows[0].data;
    expect(moved).toMatchObject({ resource_code: "GR", starts_at: original.starts_at, ends_at: original.ends_at, duration_minutes: 60, price_cents: 7900, status: "checked_in" });
    expect((await db.query<{ session_code: string }>("select session_code from singa_sessions")).rows[0].session_code).toBe("STAFF:destination");
    const alert = (await db.query<{ payload: unknown }>("select target_id,processed_at,payload from gotab_webhook_events")).rows[0];
    expect(alert).toMatchObject({ target_id: "P", processed_at: null });
    expect(alert.payload).toMatchObject({ roomTransferId: t.id });
    await expect(db.query("select finish_live_room_transfer($1)", [t.id])).resolves.toBeDefined();
    await expect(db.query("delete from reservations where id=$1", [id])).resolves.toBeDefined();
  });

  it("blocks sales into a claimed destination and keeps recovery-required rooms locked", async () => {
    const t = await claim();
    const insert = () => db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes)
      values('TARGET-1','GR','karaoke','Concurrent QA',4,now(),now()+interval '1 hour',60)`);
    await expect(insert()).rejects.toThrow("room_transfer_in_progress");
    await db.query("update live_room_transfers set state='recovery_required' where id=$1", [t.id]);
    await expect(insert()).rejects.toThrow("room_transfer_in_progress");
    await db.query("update live_room_transfers set state='failed' where id=$1", [t.id]);
    await expect(insert()).resolves.toBeDefined();
  });

  it("rejects destination reservations with actual overlap and accepts exact boundaries", async () => {
    await db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,status,payment_status)
      values('NEXT','GR','karaoke','Next QA',4,now()+interval '44 minutes',now()+interval '104 minutes',60,'confirmed','paid')`);
    await expect(claim()).rejects.toThrow("reservation_conflict");
    await db.exec("update reservations set starts_at=now()+interval '46 minutes',ends_at=now()+interval '106 minutes' where confirmation_code='NEXT'");
    await expect(claim()).resolves.toBeDefined();
  });

  it("does not impose a fixed booking gap after a completed room transfer", async () => {
    const transfer = await claim();
    await db.query("update live_room_transfers set target_session_code='STAFF:destination' where id=$1", [transfer.id]);
    await db.query("select finish_live_room_transfer($1)", [transfer.id]);
    await expect(db.exec(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,
      starts_at,ends_at,duration_minutes,status,payment_status)
      values('AFTER-TRANSFER','P','karaoke','Adjacent QA',4,now(),now()+interval '1 hour',60,'confirmed','paid')`)).resolves.toBeDefined();
    // Booking adjacency does not acknowledge the physical cleaning task.
    expect((await db.query("select target_id from gotab_webhook_events where processed_at is null")).rows)
      .toEqual([{ target_id: "P" }]);
  });

  it("rejects stale versions, inactive timers, VIPs, and undersized destination rooms", async () => {
    await expect(db.query("select claim_live_room_transfer($1,'GR',now()-interval '1 hour')", [id])).rejects.toThrow("reservation_changed");
    await expect(db.query("select claim_live_room_transfer($1,'VIPL',$2)", [id, version])).rejects.toThrow("invalid_transfer_room");
    await db.exec("update resources set capacity_max=2 where code='GR'");
    await expect(claim()).rejects.toThrow("invalid_transfer_room");
    await db.exec("update resources set capacity_max=18 where code='GR'; update singa_sessions set expires_at=now()-interval '1 minute'");
    await expect(claim()).rejects.toThrow("live_singa_session_not_confirmed");
  });
});
