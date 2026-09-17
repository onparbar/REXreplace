import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue } from "@/lib/venue-time";
import { reservation } from "./support/reservation";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";

const state = vi.hoisted(() => ({
  rows: new Map<string, Reservation>(),
  external: [] as Reservation[],
  version: 0,
}));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => false }));
vi.mock("@/lib/reservations/demo-store", () => ({
  demoGetReservation: (id: string) => state.rows.get(id) ?? null,
  demoListAllReservations: () => [...state.rows.values()],
  demoListReservations: (day: string) =>
    [...state.rows.values()].filter(
      (row) => operatingDayInVenue(row.startsAt) === day,
    ),
  demoUpdateReservation: (id: string, patch: Partial<Reservation>) => {
    const old = state.rows.get(id);
    if (!old) return null;
    const updated = {
      ...old,
      ...patch,
      updatedAt: new Date(Date.now() + ++state.version).toISOString(),
    };
    state.rows.set(id, updated);
    return updated;
  },
}));
vi.mock("@/lib/entertainment-schedule/client", async () => {
  const { mergeScheduleReservations } =
    await import("@/lib/entertainment-schedule/reconcile");
  return {
    getImportedSchedule: vi.fn(async () => ({
      reservations: state.external,
      health: "fresh",
    })),
    mergeImportedReservations: mergeScheduleReservations,
  };
});
import { getImportedSchedule } from "@/lib/entertainment-schedule/client";
import { rescheduleStaffReservation } from "@/lib/reservations/staff-reschedule-server";

const request = {
  resourceCode: "DI",
  startsAt: "2026-08-15T23:00:00Z",
  endsAt: "2026-08-16T00:30:00Z",
  expectedUpdatedAt: "2026-08-14T12:00:00Z",
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-15T16:00:00Z"));
  state.rows.clear();
  state.external = [];
  state.version = 0;
  vi.clearAllMocks();
  state.rows.set(
    "reservation-1",
    reservation({ updatedAt: request.expectedUpdatedAt }),
  );
});
afterEach(() => vi.useRealTimers());

describe("staff detail time-edit interconnections", () => {
  it("updates the window without replacing the booking token, payment or guest contact", async () => {
    const original = state.rows.get("reservation-1")!;
    const updated = await rescheduleStaffReservation(original.id, request);
    expect(updated).toMatchObject({
      durationMinutes: 90,
      startsAt: "2026-08-15T23:00:00.000Z",
      reservationToken: original.reservationToken,
      guestPhone: original.guestPhone,
      priceCents: original.priceCents,
      paymentStatus: "paid",
    });
    expect(getImportedSchedule).toHaveBeenCalledWith(
      "2026-08-15",
      "2026-08-15",
      { requireFresh: true },
    );
  });

  it("checks customer bookings and accepts only the full 20-minute cleaning gap", async () => {
    state.rows.set(
      "following",
      reservation({
        id: "following",
        startsAt: "2026-08-16T00:49:00Z",
        endsAt: "2026-08-16T01:49:00Z",
      }),
    );
    await expect(
      rescheduleStaffReservation("reservation-1", request),
    ).rejects.toMatchObject({ status: 409 });
    state.rows.set(
      "following",
      reservation({
        id: "following",
        startsAt: "2026-08-16T00:50:00Z",
        endsAt: "2026-08-16T01:50:00Z",
      }),
    );
    await expect(
      rescheduleStaffReservation("reservation-1", request),
    ).resolves.toMatchObject({ durationMinutes: 90 });
  });

  it("checks fresh EventHost events as well as local bookings", async () => {
    state.external = [
      reservation({
        id: "tripleseat-event",
        guestName: "Private party",
        gotabSyncStatus: "external_schedule",
        startsAt: "2026-08-16T00:40:00Z",
        endsAt: "2026-08-16T02:00:00Z",
      }),
    ];
    await expect(
      rescheduleStaffReservation("reservation-1", request),
    ).rejects.toMatchObject({ status: 409 });
    expect(state.rows.get("reservation-1")!.updatedAt).toBe(
      request.expectedUpdatedAt,
    );
  });

  it("refuses to rewrite a booking while its guest is paying for a change on a different date", async () => {
    state.rows.set(
      "replacement",
      reservation({
        id: "replacement",
        paymentStatus: "pending",
        status: "pending_payment",
        createdAt: new Date().toISOString(),
        startsAt: "2026-08-20T22:00:00Z",
        notes: encodePendingModification({
          replacesReservationId: "reservation-1",
          previousConfirmationCode: "DI-1",
          additionalAmountCents: 1000,
        }),
      }),
    );
    await expect(
      rescheduleStaffReservation("reservation-1", request),
    ).rejects.toMatchObject({ status: 409 });
    expect(getImportedSchedule).not.toHaveBeenCalled();
  });

  it("allows editing after an unpaid adjustment expires, but not if that adjustment was paid", async () => {
    const replacement = reservation({
      id: "replacement",
      paymentStatus: "pending",
      status: "pending_payment",
      createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      startsAt: "2026-08-20T22:00:00Z",
      notes: encodePendingModification({
        replacesReservationId: "reservation-1",
        previousConfirmationCode: "DI-1",
        additionalAmountCents: 1000,
      }),
    });
    state.rows.set(replacement.id, replacement);
    await expect(
      rescheduleStaffReservation("reservation-1", request),
    ).resolves.toMatchObject({ durationMinutes: 90 });
    state.rows.set(replacement.id, { ...replacement, paymentStatus: "paid" });
    await expect(
      rescheduleStaffReservation("reservation-1", {
        ...request,
        expectedUpdatedAt: state.rows.get("reservation-1")!.updatedAt,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("rejects the second of two simultaneous edits based on the old version", async () => {
    const results = await Promise.allSettled([
      rescheduleStaffReservation("reservation-1", request),
      rescheduleStaffReservation("reservation-1", {
        ...request,
        endsAt: "2026-08-16T01:00:00Z",
      }),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
  });

  it("allows a staff event copy to align exactly with its source without hiding a different paid customer", async () => {
    state.rows.set(
      "reservation-1",
      reservation({
        guestName: "Company (Large Group Event)",
        gotabSyncStatus: "staff_event_booking",
        updatedAt: request.expectedUpdatedAt,
      }),
    );
    state.external = [
      reservation({
        id: "tripleseat-event",
        guestName: "Company",
        gotabSyncStatus: "external_schedule",
        startsAt: request.startsAt,
        endsAt: request.endsAt,
      }),
    ];
    expect(
      (await rescheduleStaffReservation("reservation-1", request))
        .gotabSyncStatus,
    ).toBe("staff_event_booking");
    state.rows.set(
      "customer",
      reservation({
        id: "customer",
        startsAt: "2026-08-16T00:00:00Z",
        endsAt: "2026-08-16T01:00:00Z",
      }),
    );
    await expect(
      rescheduleStaffReservation("reservation-1", {
        ...request,
        expectedUpdatedAt: state.rows.get("reservation-1")!.updatedAt,
        endsAt: "2026-08-16T01:00:00Z",
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("does not let a stale EventHost echo of our VIP booking block that booking's own edit", async () => {
    const vip = reservation({
      bookingType: "vip",
      resourceCode: "VIPS",
      partySize: 16,
      updatedAt: request.expectedUpdatedAt,
    });
    state.rows.set(vip.id, vip);
    state.external = [
      {
        ...vip,
        id: "tripleseat-echo",
        confirmationCode: `EVENT-vip-${vip.id}`,
        gotabSyncStatus: "external_schedule",
      },
    ];
    await expect(
      rescheduleStaffReservation(vip.id, {
        ...request,
        resourceCode: "VIPS",
        startsAt: "2026-08-15T23:00:00Z",
        endsAt: "2026-08-16T01:00:00Z",
      }),
    ).resolves.toMatchObject({ durationMinutes: 120 });
  });
});
