import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const id = "00000000-0000-4000-8000-000000000001";
const oldVersion = "2026-09-01T12:00:00Z";
let db: PGlite;

type Booking = {
  updated_at: string;
  duration_minutes: number;
  price_cents: number;
  gotab_sync_status: string;
  resource_code: string;
};

async function move(
  version = oldVersion,
  overrides: {
    room?: string;
    type?: string;
    end?: string;
    minutes?: number;
    staff?: boolean;
  } = {},
) {
  // JSON retains PostgreSQL timestamp precision for the optimistic version check.
  const result = await db.query<{ booking: Booking }>(
    "select to_jsonb(m) as booking from move_reservation_if_available_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) m",
    [
      id,
      "TEST-1",
      overrides.room ?? "DI",
      overrides.type ?? "karaoke",
      "2030-08-15T23:00:00Z",
      overrides.end ?? "2030-08-16T00:30:00Z",
      overrides.minutes ?? 90,
      1,
      "changed",
      version,
      overrides.staff ?? true,
    ],
  );
  return result.rows[0].booking;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    "create role anon; create role authenticated; create role service_role;",
  );
  const schema = readFileSync(
    "supabase/migrations/001_reservations.sql",
    "utf8",
  ).replace(
    "alter publication supabase_realtime add table public.reservations;",
    "",
  );
  await db.exec(schema);
  await db.exec(
    "alter table public.reservations add column gotab_sync_status text;",
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/009_versioned_schedule_edits.sql",
      "utf8",
    ),
  );
  for (const file of ["002_gotab.sql", "002_vip_addons.sql", "007_staff_booking_attribution.sql", "010_live_room_transfers.sql"]) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8"));
  }
  await db.exec(readFileSync("supabase/migrations/20261022171618_entertainment_seating_only_buffers.sql", "utf8"));
});

beforeEach(async () => {
  await db.exec("delete from singa_sessions; delete from reservations;");
  await db.query(
    `insert into reservations (id,confirmation_code,resource_code,booking_type,guest_name,party_size,
    starts_at,ends_at,duration_minutes,price_cents,payment_status,status,gotab_sync_status,updated_at)
    values ($1,'TEST-1','DI','karaoke','Synthetic QA',2,'2030-08-15T22:00:00Z','2030-08-15T23:00:00Z',
      60,3900,'paid','confirmed','staff_event_booking',$2)`,
    [id, oldVersion],
  );
});

afterAll(async () => {
  await db?.close();
});

describe("versioned schedule migration in isolated PostgreSQL", () => {
  it("executes the SQL and preserves paid amount and booking attribution", async () => {
    expect(await move()).toMatchObject({
      duration_minutes: 90,
      price_cents: 3900,
      gotab_sync_status: "staff_event_booking",
    });
  });

  it("atomic creation permits the next booking but rejects actual overlaps", async () => {
    const data = { confirmation_code: "ADJACENT", resource_code: "DI", booking_type: "karaoke",
      guest_name: "Synthetic adjacent", party_size: 2, starts_at: "2030-08-15T23:00:00Z",
      ends_at: "2030-08-16T00:00:00Z", duration_minutes: 60, status: "confirmed", payment_status: "paid" };
    await expect(db.query("select create_reservation_if_available($1::jsonb)", [JSON.stringify(data)])).resolves.toBeDefined();
    await expect(db.query("select create_reservation_if_available($1::jsonb)", [JSON.stringify({ ...data,
      confirmation_code: "OVERLAPPING", starts_at: "2030-08-15T22:59:00Z" })])).rejects.toThrow("reservation_conflict");
  });

  it("rejects stale and concurrent updates without overwriting the winner", async () => {
    const results = await Promise.allSettled([
      move(),
      move(oldVersion, { end: "2030-08-16T01:00:00Z", minutes: 120 }),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    await expect(move()).rejects.toThrow("reservation_changed");
  });

  it("rejects actual overlaps at write time and permits touching boundaries", async () => {
    await db.exec(`insert into reservations (confirmation_code,resource_code,booking_type,guest_name,party_size,
      starts_at,ends_at,duration_minutes,payment_status,status) values ('TEST-2','DI','karaoke','Following QA',2,
        '2030-08-16T00:29:00Z','2030-08-16T01:29:00Z',60,'paid','confirmed')`);
    await expect(move()).rejects.toThrow("reservation_conflict");
    await db.exec(
      "update reservations set starts_at='2030-08-16T00:30:00Z',ends_at='2030-08-16T01:30:00Z' where confirmation_code='TEST-2'",
    );
    await expect(move()).resolves.toMatchObject({ duration_minutes: 90 });
  });

  it("blocks edits while a guest is paying for an adjustment on another day", async () => {
    await db.query(
      `insert into reservations (confirmation_code,resource_code,booking_type,guest_name,party_size,
      starts_at,ends_at,duration_minutes,payment_status,status,notes) values ('TEST-3','GR','karaoke','Pending QA',2,
        '2030-08-20T22:00:00Z','2030-08-20T23:00:00Z',60,'pending','pending_payment',$1)`,
      [
        "CUSTOMER_MODIFICATION:" +
          JSON.stringify({ replacesReservationId: id }),
      ],
    );
    await expect(move()).rejects.toThrow("reservation_changed");
    await db.exec(
      "update reservations set status='cancelled' where confirmation_code='TEST-3'",
    );
    await expect(move()).resolves.toMatchObject({ duration_minutes: 90 });
  });

  it("locks editing when check-in opens or a Singa session is already active", async () => {
    await db.exec(
      "update reservations set starts_at=now()+interval '3 minutes',ends_at=now()+interval '63 minutes' where confirmation_code='TEST-1'",
    );
    let version = (
      await db.query<{ version: string }>(
        "select updated_at::text as version from reservations where confirmation_code='TEST-1'",
      )
    ).rows[0].version;
    await expect(move(version)).rejects.toThrow("reservation_changed");
    await db.exec(
      "update reservations set starts_at='2030-08-15T22:00:00Z',ends_at='2030-08-15T23:00:00Z' where confirmation_code='TEST-1'",
    );
    version = (
      await db.query<{ version: string }>(
        "select updated_at::text as version from reservations where confirmation_code='TEST-1'",
      )
    ).rows[0].version;
    await db.query(
      "insert into singa_sessions (reservation_id,session_code,duration_minutes,expires_at) values ($1,'SYNTHETIC',60,now()+interval '1 hour')",
      [id],
    );
    await expect(move(version)).rejects.toThrow("reservation_changed");
  });

  it("moves VIP sections for up to six hours but rejects invalid lengths", async () => {
    await db.query(
      "update reservations set booking_type='vip',resource_code='VIPS',updated_at=$1 where id=$2",
      [oldVersion, id],
    );
    const version = (
      await db.query<{ version: string }>(
        "select updated_at::text as version from reservations where id=$1",
        [id],
      )
    ).rows[0].version;
    const updated = await move(version, {
      type: "vip",
      room: "VIPL",
      end: "2030-08-16T05:00:00Z",
      minutes: 360,
    });
    expect(updated).toMatchObject({
      resource_code: "VIPL",
      duration_minutes: 360,
      price_cents: 3900,
    });
    await expect(
      move(updated.updated_at, {
        type: "vip",
        room: "VIPS",
        end: "2030-08-16T05:01:00Z",
        minutes: 361,
      }),
    ).rejects.toThrow("reservation_changed");
    await expect(
      move(updated.updated_at, { type: "vip", room: "VIPS", minutes: 89 }),
    ).rejects.toThrow("invalid_reservation_interval");
  });

  it("requires optimistic versions for customer moves too and grants no public execution", async () => {
    const updated = await move(oldVersion, { staff: false });
    expect(updated.price_cents).toBe(1);
    await expect(move(oldVersion, { staff: false })).rejects.toThrow(
      "reservation_changed",
    );
    const permissions = await db.query<{
      anon: boolean;
      authenticated: boolean;
      service: boolean;
    }>(`select
      has_function_privilege('anon','public.move_reservation_if_available_v2(uuid,text,text,text,timestamptz,timestamptz,int,int,text,timestamptz,boolean)','execute') as anon,
      has_function_privilege('authenticated','public.move_reservation_if_available_v2(uuid,text,text,text,timestamptz,timestamptz,int,int,text,timestamptz,boolean)','execute') as authenticated,
      has_function_privilege('service_role','public.move_reservation_if_available_v2(uuid,text,text,text,timestamptz,timestamptz,int,int,text,timestamptz,boolean)','execute') as service`);
    expect(permissions.rows[0]).toEqual({
      anon: false,
      authenticated: false,
      service: true,
    });
  });
});
