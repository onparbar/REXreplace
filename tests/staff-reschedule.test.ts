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

  it("locks imported, ended, unpaid, and unstarted past blocks but allows live karaoke transfers", () => {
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
    ).toBe(true);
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

  it("moves live karaoke across rooms without changing original times, duration, or allowing a VIP", () => {
    const now = new Date("2026-08-15T22:15:00Z");
    const booking = reservation({ resourceCode: "P", status: "checked_in" });
    expect(canStaffDragReservation(booking, now)).toBe(true);
    expect(canStaffDropReservationInResource(booking, "GR")).toBe(true);
    const plan = buildStaffReschedulePlan(booking, { resourceCode: "GR", startsAt: booking.startsAt }, now);
    expect(plan).toMatchObject({ resourceCode: "GR", startsAt: booking.startsAt, endsAt: booking.endsAt, durationMinutes: 60 });
    expect(() => buildStaffReschedulePlan(booking, { resourceCode: "GR", startsAt: "2026-08-15T22:30:00Z" }, now)).toThrow("original reservation times");
    expect(() => buildStaffReschedulePlan(booking, { resourceCode: "VIPS", startsAt: booking.startsAt }, now)).toThrow("another karaoke room");
    expect(() => buildStaffReschedulePlan({ ...booking, partySize: 14 }, { resourceCode: "RR", startsAt: booking.startsAt }, now)).toThrow("party size");
    expect(canStaffDragReservation({ ...booking, endsAt: now.toISOString() }, now)).toBe(false);
    expect(canStaffDragReservation({ ...booking, bookingType: "vip" }, now)).toBe(false);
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

  it("edits date and exact end time while keeping the original booking intact", () => {
    const booking = reservation();
    const plan = buildStaffReschedulePlan(booking, { resourceCode: "DI", startsAt: "2026-08-17T18:03:00Z", endsAt: "2026-08-17T21:13:00Z" }, NOW);
    expect(plan).toMatchObject({ operatingDay: "2026-08-17", durationMinutes: 190, endsAt: "2026-08-17T21:13:00.000Z" });
    expect(booking.startsAt).not.toBe(plan.startsAt);
  });

  it("supports six-hour VIP staff edits but keeps kitchen-start and venue-closing policies", () => {
    const booking = reservation({ bookingType: "vip", resourceCode: "VIPS", partySize: 16 });
    expect(buildStaffReschedulePlan(booking, { resourceCode: "VIPL", startsAt: "2026-08-15T19:00:00Z", endsAt: "2026-08-16T01:00:00Z" }, NOW).durationMinutes).toBe(360);
    expect(() => buildStaffReschedulePlan(booking, { resourceCode: "VIPL", startsAt: "2026-08-17T23:00:00Z", endsAt: "2026-08-18T01:00:00Z" }, NOW)).toThrow("kitchen closes");
  });

  it("supports post-midnight Friday end times without allowing overlong or inverted edits", () => {
    const booking = reservation();
    expect(buildStaffReschedulePlan(booking, { resourceCode: "DI", startsAt: "2026-08-15T23:00:00Z", endsAt: "2026-08-16T05:00:00Z" }, NOW).durationMinutes).toBe(360);
    for (const endsAt of ["invalid", "2026-08-15T22:00:00Z", "2026-08-15T23:04:00Z", "2026-08-16T05:01:00Z"]) {
      expect(() => buildStaffReschedulePlan(booking, { resourceCode: "DI", startsAt: "2026-08-15T23:00:00Z", endsAt }, NOW)).toThrow();
    }
  });

  it("locks both original and proposed karaoke times once the five-minute check-in window opens", () => {
    const booking = reservation({ startsAt: "2026-08-15T16:05:00Z" });
    expect(canStaffDragReservation(booking, NOW)).toBe(false);
    expect(() => buildStaffReschedulePlan(booking, { resourceCode: "DI", startsAt: "2026-08-15T23:00:00Z", endsAt: "2026-08-16T00:00:00Z" }, NOW)).toThrow("check-in window");
    expect(() => buildStaffReschedulePlan(reservation(), { resourceCode: "DI", startsAt: "2026-08-15T16:05:00Z", endsAt: "2026-08-15T17:05:00Z" }, NOW)).toThrow("5 minutes away");
  });
});
