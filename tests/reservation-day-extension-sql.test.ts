import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let db: PGlite;
const sql = (file: string) => readFileSync(`supabase/migrations/${file}`, "utf8");
beforeAll(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  await db.exec(sql("001_reservations.sql").replace("alter publication supabase_realtime add table public.reservations;", ""));
  for (const file of ["002_gotab.sql", "002_vip_addons.sql", "005_atomic_reservations.sql", "017_reservation_day_texts.sql", "023_room_cleaning_buffer.sql"]) await db.exec(sql(file));
});
beforeEach(async () => { await db.exec("delete from reservation_day_extensions; delete from reservations;"); });
afterAll(async () => { await db?.close(); });

type Row = { id: string; ends_at: string; updated_at: string; price_cents: number; duration_minutes: number };
async function original() {
  return (await db.query<Row>(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,price_cents,payment_status,status)
    values('ORIGINAL','P','karaoke','QA',2,'2090-12-05T23:00Z','2090-12-06T01:00Z',120,13800,'paid','confirmed') returning *`)).rows[0];
}
async function hold(source: Row, patch = {}) {
  const item = { confirmation_code: crypto.randomUUID(), resource_code: "P", booking_type: "karaoke", guest_name: "QA", party_size: 2,
    starts_at: "2090-12-06T01:00Z", ends_at: "2090-12-06T02:00Z", duration_minutes: 60, price_cents: 4700,
    status: "pending_payment", payment_status: "pending", ...patch };
  return (await db.query<Row>("select * from create_reservation_day_extension($1,$2,$3)", [source.id, source.updated_at, JSON.stringify(item)])).rows[0];
}
async function paid(id: string) { await db.query("update reservations set payment_status='paid',status='confirmed' where id=$1", [id]); }
async function apply(id: string) { return (await db.query<Row>("select * from apply_reservation_day_extension($1)", [id])).rows[0]; }

describe("reservation-day extension transactions", () => {
  it("holds only added time, leaves original intact until verified, and applies once", async () => {
    const source = await original(); const extension = await hold(source);
    await expect(apply(extension.id)).rejects.toThrow("Verified extension payment");
    expect((await db.query<Row>("select * from reservations where id=$1", [source.id])).rows[0]).toMatchObject({ duration_minutes: 120, price_cents: 13800 });
    await paid(extension.id);
    expect(await apply(extension.id)).toMatchObject({ duration_minutes: 180, price_cents: 18500 });
    expect(await apply(extension.id)).toMatchObject({ duration_minutes: 180, price_cents: 18500 });
  });
  it("rejects repeat checkouts and never creates a second hold", async () => {
    const source = await original(); await hold(source);
    await expect(hold(source)).rejects.toThrow("already open");
    expect((await db.query("select * from reservation_day_extensions")).rows).toHaveLength(1);
  });
  it("allows replacement of an expired unpaid hold, never a paid one", async () => {
    const source = await original(); const expired = await hold(source);
    await db.query("update reservations set created_at=now()-interval '11 minutes',status='cancelled' where id=$1", [expired.id]);
    await hold(source);
    expect((await db.query("select state from reservation_day_extensions order by state")).rows).toEqual([{ state: "expired" }, { state: "pending" }]);
  });
  it("checks source changes and the combined maximum", async () => {
    const source = await original();
    await expect(hold(source, { duration_minutes: 120, ends_at: "2090-12-06T03:00Z" })).rejects.toThrow("reservation_changed");
    const extension = await hold(source); await paid(extension.id);
    await db.query("update reservations set starts_at=starts_at+interval '10 minutes' where id=$1", [source.id]);
    await expect(apply(extension.id)).rejects.toThrow("original booking changed");
  });
  it("requires the same room and protects the cleaning buffer at creation and fulfillment", async () => {
    const source = await original();
    await expect(hold(source, { resource_code: "DI" })).rejects.toThrow("reservation_changed");
    await db.query(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,payment_status,status)
      values('NEXT','P','karaoke','QA',2,'2090-12-06T02:10Z','2090-12-06T03:10Z',60,'paid','confirmed')`);
    await expect(hold(source)).rejects.toThrow("reservation_conflict");
    await db.exec("delete from reservations where confirmation_code='NEXT'");
    const extension = await hold(source); await paid(extension.id);
    await db.query(`insert into reservations(confirmation_code,resource_code,booking_type,guest_name,party_size,starts_at,ends_at,duration_minutes,payment_status,status)
      values('LATE','P','karaoke','QA',2,'2090-12-06T02:10Z','2090-12-06T03:10Z',60,'paid','confirmed')`);
    await expect(apply(extension.id)).rejects.toThrow("reservation_conflict");
  });
  it("claims a reminder once even under concurrent workers", async () => {
    const source = await original();
    await db.query("insert into reservation_day_messages(reservation_id) values($1)", [source.id]);
    const claims = await Promise.all(Array.from({ length: 12 }, () => db.query("update reservation_day_messages set claimed_at=now() where reservation_id=$1 and claimed_at is null returning token", [source.id])));
    expect(claims.reduce((count, claim) => count + claim.rows.length, 0)).toBe(1);
  });
  it("retains activation time across redeploys and restricts access", async () => {
    const before = (await db.query("select activated_at from reservation_day_rollout")).rows;
    await db.exec("insert into reservation_day_rollout(id) values(true) on conflict do nothing");
    expect((await db.query("select activated_at from reservation_day_rollout")).rows).toEqual(before);
    const privileges = await db.query(`select has_function_privilege('anon','create_reservation_day_extension(uuid,timestamptz,jsonb)','execute') as anon,
      has_function_privilege('authenticated','apply_reservation_day_extension(uuid)','execute') as authenticated,
      has_function_privilege('service_role','apply_reservation_day_extension(uuid)','execute') as service`);
    expect(privileges.rows[0]).toEqual({ anon: false, authenticated: false, service: true });
  });
});
