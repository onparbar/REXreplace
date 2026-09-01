import { describe, expect, it } from "vitest";
import { overlapsExisting } from "@/lib/reservations/availability";
import {
  buildStaffReschedulePlan,
  canStaffDragReservation,
  canStaffDropReservationInResource,
} from "@/lib/reservations/staff-reschedule";
import { reservation } from "./support/reservation";

const NOW = new Date("2026-08-15T16:00:00.000Z");

describe("staff calendar rescheduling", () => {
  it("moves an upcoming karaoke booking in 10-minute increments without changing its length", () => {
    const booking = reservation();
    const plan = buildStaffReschedulePlan(
      booking,
      {
        resourceCode: "DI",
        startsAt: "2026-08-15T23:10:00.000Z",
      },
      NOW,
    );

    expect(plan).toMatchObject({
      resourceCode: "DI",
      startsAt: "2026-08-15T23:10:00.000Z",
      endsAt: "2026-08-16T00:10:00.000Z",
      durationMinutes: 60,
      operatingDay: "2026-08-15",
    });
  });

  it("keeps karaoke in its mapped room", () => {
    const booking = reservation();
    expect(canStaffDropReservationInResource(booking, "GR")).toBe(false);
    expect(() =>
      buildStaffReschedulePlan(
        booking,
        {
          resourceCode: "GR",
          startsAt: "2026-08-15T23:00:00.000Z",
        },
        NOW,
      ),
    ).toThrow("originally assigned room");
  });

  it("allows a VIP booking to move between VIP 1 and VIP 2", () => {
    const booking = reservation({
      resourceCode: "VIPS",
      resourceName: "VIP 1",
      bookingType: "vip",
      confirmationCode: "VIPS-1234567",
      startsAt: "2026-08-15T22:00:00.000Z",
      endsAt: "2026-08-16T00:00:00.000Z",
      durationMinutes: 120,
      vipBookingKind: "online",
      vipAddon: "vip-package:test",
    });

    expect(canStaffDropReservationInResource(booking, "VIPL")).toBe(true);
    expect(
      buildStaffReschedulePlan(
        booking,
        {
          resourceCode: "VIPL",
          startsAt: "2026-08-15T22:30:00.000Z",
        },
        NOW,
      ),
    ).toMatchObject({
      resourceCode: "VIPL",
      startsAt: "2026-08-15T22:30:00.000Z",
      endsAt: "2026-08-16T00:30:00.000Z",
      durationMinutes: 120,
    });
  });

  it("locks imported, active, ended, unpaid, and already-started blocks", () => {
    const upcoming = reservation();
    expect(canStaffDragReservation(upcoming, NOW)).toBe(true);
    expect(
      canStaffDragReservation(
        reservation({ id: "tripleseat-42" }),
        NOW,
      ),
    ).toBe(false);
    expect(
      canStaffDragReservation(
        reservation({ status: "checked_in" }),
        NOW,
      ),
    ).toBe(false);
    expect(
      canStaffDragReservation(
        reservation({ paymentStatus: "pending" }),
        NOW,
      ),
    ).toBe(false);
    expect(
      canStaffDragReservation(
        reservation({ startsAt: "2026-08-15T15:00:00.000Z" }),
        NOW,
      ),
    ).toBe(false);
  });

  it("rejects off-grid, cross-day, after-hours, and late-kitchen moves", () => {
    const karaoke = reservation();
    expect(() =>
      buildStaffReschedulePlan(
        karaoke,
        {
          resourceCode: "DI",
          startsAt: "2026-08-15T23:05:00.000Z",
        },
        NOW,
      ),
    ).toThrow("10-minute increments");
    expect(() =>
      buildStaffReschedulePlan(
        karaoke,
        {
          resourceCode: "DI",
          startsAt: "2026-08-16T18:00:00.000Z",
        },
        NOW,
      ),
    ).toThrow("within this calendar day");
    expect(() =>
      buildStaffReschedulePlan(
        karaoke,
        {
          resourceCode: "DI",
          startsAt: "2026-08-16T04:30:00.000Z",
        },
        NOW,
      ),
    ).toThrow("venue hours");

    const vip = reservation({
      resourceCode: "VIPS",
      resourceName: "VIP 1",
      bookingType: "vip",
      startsAt: "2026-08-15T22:00:00.000Z",
      endsAt: "2026-08-16T00:00:00.000Z",
      durationMinutes: 120,
    });
    expect(() =>
      buildStaffReschedulePlan(
        vip,
        {
          resourceCode: "VIPL",
          startsAt: "2026-08-16T01:00:00.000Z",
        },
        NOW,
      ),
    ).toThrow("before the kitchen closes");
  });

  it("detects the 20-minute reset conflict for a proposed move", () => {
    const booking = reservation();
    const plan = buildStaffReschedulePlan(
      booking,
      {
        resourceCode: "DI",
        startsAt: "2026-08-15T23:00:00.000Z",
      },
      NOW,
    );
    const following = reservation({
      id: "reservation-2",
      startsAt: "2026-08-16T00:10:00.000Z",
      endsAt: "2026-08-16T01:10:00.000Z",
    });

    expect(
      overlapsExisting(
        [booking, following],
        plan.resourceCode,
        plan.startsAt,
        plan.endsAt,
        booking.id,
      ),
    ).toBe(true);
  });
});
