import { describe, expect, it } from "vitest";
import {
  filterFutureStaffReservations,
  filterPastStaffReservations,
  reservationMatchesStaffSearch,
} from "@/lib/reservations/staff-search";
import { completedKioskExtensionNote } from "@/lib/reservations/kiosk-extension-metadata";
import { reservation } from "./support/reservation";

describe("staff reservation search", () => {
  it("matches names, emails, confirmation codes, and formatted phone numbers", () => {
    const booking = reservation({
      guestName: "Derek Pethel",
      guestEmail: "derek@onparbar.com",
      guestPhone: "+13309906663",
      confirmationCode: "P-7654321",
    });

    expect(reservationMatchesStaffSearch(booking, "pethel")).toBe(true);
    expect(reservationMatchesStaffSearch(booking, "DEREK@ONPARBAR.COM")).toBe(
      true,
    );
    expect(reservationMatchesStaffSearch(booking, "P-7654")).toBe(true);
    expect(reservationMatchesStaffSearch(booking, "(330) 990-6663")).toBe(true);
    expect(reservationMatchesStaffSearch(booking, "330990")).toBe(true);
    expect(reservationMatchesStaffSearch(booking, "unrelated")).toBe(false);
  });

  it("returns every future paid match in chronological order", () => {
    const bookings = [
      reservation({
        id: "later",
        guestPhone: "+13309906663",
        startsAt: "2026-08-17T22:00:00.000Z",
        endsAt: "2026-08-17T23:00:00.000Z",
      }),
      reservation({
        id: "earlier",
        guestPhone: "330-990-6663",
        startsAt: "2026-08-16T22:00:00.000Z",
        endsAt: "2026-08-16T23:00:00.000Z",
      }),
      reservation({
        id: "different-guest",
        guestPhone: "+19375550123",
      }),
    ];

    expect(
      filterFutureStaffReservations(
        bookings,
        "3309906663",
        new Date("2026-08-14T12:00:00.000Z"),
      ).map((booking) => booking.id),
    ).toEqual(["earlier", "later"]);
  });

  it("excludes expired, unpaid, and completed extension records", () => {
    const bookings = [
      reservation({
        id: "expired",
        startsAt: "2026-08-13T22:00:00.000Z",
        endsAt: "2026-08-13T23:00:00.000Z",
      }),
      reservation({ id: "unpaid", paymentStatus: "pending" }),
      reservation({
        id: "extension",
        notes: completedKioskExtensionNote("source-reservation"),
      }),
    ];

    expect(
      filterFutureStaffReservations(
        bookings,
        "guest@example.com",
        new Date("2026-08-14T12:00:00.000Z"),
      ),
    ).toEqual([]);
  });

  it("returns every past paid match with the newest reservation first", () => {
    const bookings = [
      reservation({
        id: "oldest",
        guestEmail: "repeat@example.com",
        startsAt: "2026-08-10T22:00:00.000Z",
        endsAt: "2026-08-10T23:00:00.000Z",
      }),
      reservation({
        id: "newest",
        guestEmail: "repeat@example.com",
        startsAt: "2026-08-13T22:00:00.000Z",
        endsAt: "2026-08-13T23:00:00.000Z",
      }),
      reservation({
        id: "future",
        guestEmail: "repeat@example.com",
        startsAt: "2026-08-16T22:00:00.000Z",
        endsAt: "2026-08-16T23:00:00.000Z",
      }),
      reservation({
        id: "active",
        guestEmail: "repeat@example.com",
        startsAt: "2026-08-14T11:30:00.000Z",
        endsAt: "2026-08-14T12:30:00.000Z",
      }),
      reservation({
        id: "unpaid-past",
        guestEmail: "repeat@example.com",
        paymentStatus: "pending",
        startsAt: "2026-08-12T22:00:00.000Z",
        endsAt: "2026-08-12T23:00:00.000Z",
      }),
    ];

    expect(
      filterPastStaffReservations(
        bookings,
        "REPEAT@example.com",
        new Date("2026-08-14T12:00:00.000Z"),
      ).map((booking) => booking.id),
    ).toEqual(["newest", "oldest"]);
  });
});
