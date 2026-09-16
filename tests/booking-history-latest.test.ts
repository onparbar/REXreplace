import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReservationRow } from "@/lib/reservations/map";
import { fetchLatestPaidReservation } from "@/lib/supabase/reservation-queries";

const database = vi.hoisted(() => {
  const range = vi.fn();
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range,
  };
  return { query, from: vi.fn(() => query) };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: database.from }),
}));

function row(patch: Partial<ReservationRow> = {}): ReservationRow {
  return {
    id: "paid-booking",
    confirmation_code: "DI-1234567",
    resource_code: "DI",
    booking_type: "karaoke",
    guest_name: "Test Guest",
    guest_email: null,
    guest_phone: null,
    party_size: 4,
    starts_at: "2026-09-18T22:00:00.000Z",
    ends_at: "2026-09-18T23:00:00.000Z",
    duration_minutes: 60,
    price_cents: 3900,
    payment_status: "paid",
    status: "confirmed",
    notes: null,
    gotab_reference: null,
    reservation_token: "modify-token",
    gotab_tab_uuid: "paid-tab",
    gotab_deposit_tab_uuid: null,
    gotab_last_sync_at: null,
    gotab_sync_status: "paid_matched",
    created_at: "2026-09-16T12:00:00.000Z",
    updated_at: "2026-09-16T12:00:00.000Z",
    ...patch,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  database.query.range.mockReset();
});

describe("latest sales history booking", () => {
  it("searches beyond a full page of excluded event records", async () => {
    database.query.range
      .mockResolvedValueOnce({
        data: Array.from({ length: 100 }, (_, index) =>
          row({ id: `event-${index}`, gotab_sync_status: "staff_event_booking" }),
        ),
        error: null,
      })
      .mockResolvedValueOnce({ data: [row()], error: null });

    expect((await fetchLatestPaidReservation())?.id).toBe("paid-booking");
    expect(database.query.range.mock.calls).toEqual([[0, 99], [100, 199]]);
    expect(database.query.eq).toHaveBeenCalledWith("payment_status", "paid");
    expect(database.query.neq).toHaveBeenCalledWith("status", "cancelled");
  });

  it("includes staff-entered paid bookings", async () => {
    database.query.range.mockResolvedValueOnce({
      data: [row({ gotab_tab_uuid: null, gotab_sync_status: "staff_payment_confirmed" })],
      error: null,
    });

    expect((await fetchLatestPaidReservation())?.id).toBe("paid-booking");
  });

  it("returns no summary when every record is an excluded source", async () => {
    database.query.range.mockResolvedValueOnce({
      data: [row({ gotab_tab_uuid: null, gotab_sync_status: null })],
      error: null,
    });

    expect(await fetchLatestPaidReservation()).toBeNull();
    expect(database.query.range).toHaveBeenCalledTimes(1);
  });

  it("surfaces database failures instead of presenting a misleading summary", async () => {
    database.query.range.mockResolvedValueOnce({
      data: null,
      error: { message: "Database unavailable" },
    });

    await expect(fetchLatestPaidReservation()).rejects.toThrow("Database unavailable");
  });
});
