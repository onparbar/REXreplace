import { describe, expect, it } from "vitest";
import {
  bookingHistorySource,
  bookingHistorySourceLabel,
  filterBookingHistoryView,
  filterReservationsByHistoryRange,
  historyDateForReservation,
  latestPaidBooking,
  sortReservationsForHistory,
} from "@/lib/reservations/history";
import { completedKioskExtensionNote } from "@/lib/reservations/kiosk-extension-metadata";
import { venueCreatedRangeQueryBounds } from "@/lib/supabase/reservation-queries";
import { reservation } from "./support/reservation";

describe("staff booking history", () => {
  it("uses a calendar day for date booked and an operating day for the visit", () => {
    const lateNightBooking = reservation({
      startsAt: "2026-08-15T05:00:00.000Z",
      endsAt: "2026-08-15T06:00:00.000Z",
      createdAt: "2026-08-15T05:00:00.000Z",
    });

    expect(historyDateForReservation(lateNightBooking, "reservation")).toBe(
      "2026-08-14",
    );
    expect(historyDateForReservation(lateNightBooking, "created")).toBe(
      "2026-08-15",
    );
  });

  it("filters and sorts booking activity newest first", () => {
    const bookings = [
      reservation({ id: "old", createdAt: "2026-08-11T14:00:00.000Z" }),
      reservation({ id: "new", createdAt: "2026-08-12T14:00:00.000Z" }),
      reservation({ id: "outside", createdAt: "2026-08-13T14:00:00.000Z" }),
    ];

    const inRange = filterReservationsByHistoryRange(
      bookings,
      "2026-08-11",
      "2026-08-12",
      "created",
    );
    expect(sortReservationsForHistory(inRange, "created").map((row) => row.id))
      .toEqual(["new", "old"]);
  });

  it("summarizes the latest real paid booking", () => {
    const bookings = [
      reservation({ id: "paid", createdAt: "2026-08-11T14:00:00.000Z" }),
      reservation({
        id: "cancelled",
        status: "cancelled",
        createdAt: "2026-08-14T14:00:00.000Z",
      }),
      reservation({
        id: "unpaid",
        paymentStatus: "pending",
        status: "pending_payment",
        createdAt: "2026-08-13T14:00:00.000Z",
      }),
      reservation({
        id: "extension",
        notes: completedKioskExtensionNote("paid"),
        createdAt: "2026-08-12T14:00:00.000Z",
      }),
    ];

    expect(latestPaidBooking(bookings)?.id).toBe("paid");
  });

  it("separates paid bookings from checkout attempts and labels their source", () => {
    const bookings = [
      reservation({
        id: "gotab",
        gotabTabUuid: "tab-paid",
        gotabSyncStatus: "paid_matched",
      }),
      reservation({
        id: "rex",
        gotabReference: "rex:123",
        gotabSyncStatus: "rex_imported",
      }),
      reservation({
        id: "staff",
        notes: "Walk-in (staff)",
        gotabSyncStatus: "staff_payment_confirmed",
      }),
      reservation({
        id: "event",
        notes: "Event booking (staff)",
        gotabSyncStatus: "staff_event_booking",
      }),
      reservation({
        id: "expired",
        paymentStatus: "pending",
        status: "cancelled",
        gotabTabUuid: "tab-expired",
        gotabSyncStatus: "checkout_expired_notified",
      }),
    ];

    expect(
      filterBookingHistoryView(bookings, "bookings").map((row) => row.id),
    ).toEqual(["gotab", "rex", "staff", "event"]);
    expect(
      filterBookingHistoryView(bookings, "attempts").map((row) => row.id),
    ).toEqual(["expired"]);
    expect(bookings.map(bookingHistorySource)).toEqual([
      "gotab",
      "rex",
      "staff",
      "event",
      "checkout",
    ]);
    expect(bookingHistorySourceLabel(bookings[3])).toBe("Event booking");
    expect(bookingHistorySourceLabel(bookings[4])).toBe("Expired checkout");
  });

  it("builds DST-safe venue boundaries for date-booked ranges", () => {
    expect(venueCreatedRangeQueryBounds("2026-08-31", "2026-08-31")).toEqual({
      start: "2026-08-31T04:00:00.000Z",
      endExclusive: "2026-09-01T04:00:00.000Z",
    });
    expect(venueCreatedRangeQueryBounds("2026-11-01", "2026-11-01")).toEqual({
      start: "2026-11-01T04:00:00.000Z",
      endExclusive: "2026-11-02T05:00:00.000Z",
    });
  });
});
