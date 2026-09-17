import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  moveReservationAtomically,
  ReservationChangedError,
  ReservationWriteConflictError,
} from "@/lib/supabase/atomic-reservations";

const input = {
  reservationId: "booking-1",
  confirmationCode: "DI-1",
  resourceCode: "DI",
  bookingType: "karaoke",
  startsAt: "2026-09-18T18:00:00Z",
  endsAt: "2026-09-18T20:00:00Z",
  durationMinutes: 120,
  priceCents: 6000,
  gotabSyncStatus: "staff_event_booking",
  expectedUpdatedAt: "2026-09-17T14:00:00Z",
  staffEdit: true,
};

function database(error: { code: string; message: string } | null = null) {
  const release = {
    eq: vi.fn().mockReturnThis(),
    lt: vi.fn().mockResolvedValue({ error: null }),
  };
  const update = vi.fn(() => release);
  const from = vi.fn(() => ({ update }));
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: { id: input.reservationId }, error });
  return {
    supabase: { from, rpc } as unknown as SupabaseClient,
    from,
    rpc,
    update,
  };
}

describe("versioned atomic reservation edits", () => {
  it("passes the original version and staff protection into the locked database operation", async () => {
    const { supabase, rpc } = database();
    await moveReservationAtomically(supabase, input);
    expect(rpc).toHaveBeenCalledWith(
      "move_reservation_if_available_v2",
      expect.objectContaining({
        p_expected_updated_at: input.expectedUpdatedAt,
        p_staff_edit: true,
        p_duration_minutes: 120,
        p_gotab_sync_status: "staff_event_booking",
      }),
    );
  });

  it("does not fall back to an unsafe direct update if the migration is missing", async () => {
    const { supabase, from } = database({
      code: "PGRST202",
      message: "Could not find the function",
    });
    await expect(moveReservationAtomically(supabase, input)).rejects.toThrow(
      "migration is required",
    );
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("surfaces a stale version, started room or pending payment adjustment as a change conflict", async () => {
    const { supabase } = database({
      code: "40001",
      message: "reservation_changed",
    });
    await expect(
      moveReservationAtomically(supabase, input),
    ).rejects.toBeInstanceOf(ReservationChangedError);
  });

  it("surfaces a concurrent local reservation or cleaning buffer conflict", async () => {
    const { supabase } = database({
      code: "23P01",
      message: "reservation_conflict",
    });
    await expect(
      moveReservationAtomically(supabase, input),
    ).rejects.toBeInstanceOf(ReservationWriteConflictError);
  });

  it("also versions customer modifications without applying staff-only permissions", async () => {
    const { supabase, rpc } = database();
    await moveReservationAtomically(supabase, { ...input, staffEdit: false });
    expect(rpc).toHaveBeenCalledWith(
      "move_reservation_if_available_v2",
      expect.objectContaining({
        p_staff_edit: false,
        p_expected_updated_at: input.expectedUpdatedAt,
      }),
    );
  });
});
