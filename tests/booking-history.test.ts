import { describe, expect, it } from "vitest";
import {
  bookingHistorySource,
  bookingHistorySourceLabel,
  buildHistoryPerformanceMetrics,
  filterBookingHistoryView,
  filterHistoricalRollupReservations,
  filterSalesHistoryReservations,
  filterReservationsByHistoryRange,
  groupReservationsByHistoryDay,
  groupReservationsByHistoryWeekday,
  historyDateForReservation,
  isLegacyRexVipBooking,
  legacyRexVipSelectionLabel,
  latestPaidBooking,
  sortReservationsForHistory,
} from "@/lib/reservations/history";
import {
  bookingHistoryOriginNotes,
  checkoutReservationNotes,
  KIOSK_BOOKING_ORIGIN_MARKER,
} from "@/lib/reservations/booking-origin";
import { completedKioskExtensionNote } from "@/lib/reservations/kiosk-extension-metadata";
import { completedModificationNote } from "@/lib/reservations/modification-metadata";
import { venueCreatedRangeQueryBounds } from "@/lib/supabase/reservation-queries";
import { reservation } from "./support/reservation";

describe("staff booking history", () => {
  it("labels kiosk bookings and kiosk time extensions independently", () => {
    expect(checkoutReservationNotes(undefined, true)).toBe(
      KIOSK_BOOKING_ORIGIN_MARKER,
    );
    expect(checkoutReservationNotes(undefined, false)).toBeNull();
    expect(checkoutReservationNotes("existing metadata", true)).toBe(
      "existing metadata",
    );

    expect(
      bookingHistoryOriginNotes(
        reservation({ notes: KIOSK_BOOKING_ORIGIN_MARKER }),
      ),
    ).toEqual(["Booked at kiosk"]);
    expect(
      bookingHistoryOriginNotes(
        reservation({ gotabSyncStatus: "kiosk_extension:extension-id" }),
      ),
    ).toEqual(["Time added at kiosk"]);
    expect(
      bookingHistoryOriginNotes(
        reservation({
          notes: "KIOSK_EXTENSION_COMPLETED:source-reservation-id",
        }),
      ),
    ).toEqual(["Kiosk add-time checkout"]);
    expect(
      bookingHistoryOriginNotes(
        reservation({
          notes: completedModificationNote(
            "previous-reservation-id",
            KIOSK_BOOKING_ORIGIN_MARKER,
          ),
        }),
      ),
    ).toEqual(["Booked at kiosk"]);
  });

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

  it("groups a selected range into chronological days including empty days", () => {
    const bookings = [
      reservation({
        id: "monday-late",
        createdAt: "2026-09-14T22:00:00.000Z",
      }),
      reservation({
        id: "monday-early",
        createdAt: "2026-09-14T14:00:00.000Z",
      }),
      reservation({
        id: "wednesday",
        createdAt: "2026-09-16T14:00:00.000Z",
      }),
    ];

    const groups = groupReservationsByHistoryDay(
      bookings,
      "2026-09-14",
      "2026-09-16",
      "created",
    );

    expect(groups.map((group) => group.date)).toEqual([
      "2026-09-14",
      "2026-09-15",
      "2026-09-16",
    ]);
    expect(groups[0].reservations.map((row) => row.id)).toEqual([
      "monday-late",
      "monday-early",
    ]);
    expect(groups[1].reservations).toEqual([]);
    expect(groups[2].reservations.map((row) => row.id)).toEqual([
      "wednesday",
    ]);
  });

  it("groups reservation dates by operating day and orders their start times", () => {
    const bookings = [
      reservation({
        id: "late-night",
        startsAt: "2026-09-16T05:00:00.000Z",
        endsAt: "2026-09-16T06:00:00.000Z",
      }),
      reservation({
        id: "afternoon",
        startsAt: "2026-09-15T20:00:00.000Z",
        endsAt: "2026-09-15T21:00:00.000Z",
      }),
    ];

    const [group] = groupReservationsByHistoryDay(
      bookings,
      "2026-09-15",
      "2026-09-15",
      "reservation",
    );

    expect(group.reservations.map((row) => row.id)).toEqual([
      "afternoon",
      "late-night",
    ]);
  });

  it("rolls multiple weeks into seven weekday buckets", () => {
    const bookings = [
      reservation({ id: "monday-one", createdAt: "2026-09-14T14:00:00.000Z" }),
      reservation({ id: "monday-two", createdAt: "2026-09-21T14:00:00.000Z" }),
      reservation({ id: "friday", createdAt: "2026-09-18T14:00:00.000Z" }),
    ];

    const groups = groupReservationsByHistoryWeekday(
      bookings,
      "2026-09-14",
      "2026-09-27",
      "created",
    );

    expect(groups).toHaveLength(7);
    expect(groups.map((group) => group.label)).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
    expect(groups[0].dates).toEqual(["2026-09-14", "2026-09-21"]);
    expect(groups[0].reservations.map((row) => row.id)).toEqual([
      "monday-two",
      "monday-one",
    ]);
    expect(groups[4].reservations.map((row) => row.id)).toEqual(["friday"]);
  });

  it("compares performance using occurrence-normalized rates", () => {
    const metrics = buildHistoryPerformanceMetrics([
      {
        key: "monday",
        label: "Monday",
        count: 8,
        opportunities: 4,
        hours: 8,
        revenueCents: 8000,
      },
      {
        key: "tuesday",
        label: "Tuesday",
        count: 2,
        opportunities: 2,
        hours: 2,
        revenueCents: 2000,
      },
    ]);

    expect(metrics[0].rate).toBe(2);
    expect(metrics[0].sharePercent).toBe(80);
    expect(metrics[0].comparisonPercent).toBe(100);
    expect(metrics[1].comparisonPercent).toBe(-50);
  });

  it("summarizes the latest real paid booking", () => {
    const bookings = [
      reservation({
        id: "paid",
        gotabTabUuid: "tab-paid",
        createdAt: "2026-08-11T14:00:00.000Z",
      }),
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

  it("identifies only legacy VIP reservations imported from REX", () => {
    const legacyVip = reservation({
      bookingType: "vip",
      resourceCode: "VIPS",
      resourceName: "VIP 1",
      gotabReference: "rex:123",
      gotabSyncStatus: "rex_imported",
    });

    expect(isLegacyRexVipBooking(legacyVip)).toBe(true);
    expect(
      isLegacyRexVipBooking({ ...legacyVip, bookingType: "karaoke" }),
    ).toBe(false);
    expect(
      isLegacyRexVipBooking({
        ...legacyVip,
        gotabReference: "gotab:123",
        gotabSyncStatus: "paid_matched",
      }),
    ).toBe(false);

    expect(
      legacyRexVipSelectionLabel({
        ...legacyVip,
        vipAddon: "drink_card",
      }),
    ).toBe("$150 prepaid drink card");
    expect(
      legacyRexVipSelectionLabel({
        ...legacyVip,
        vipAddon: "mini_golf_tokens",
      }),
    ).toBe("16 mini golf tokens");
    expect(legacyRexVipSelectionLabel(legacyVip)).toBeNull();
  });

  it("limits sales history to real GoTab-paid and staff-entered bookings", () => {
    const rows = [
      reservation({ id: "gotab", gotabTabUuid: "paid-tab" }),
      reservation({
        id: "staff",
        gotabSyncStatus: "staff_payment_confirmed",
      }),
      reservation({
        id: "cancelled-gotab",
        gotabTabUuid: "cancelled-tab",
        status: "cancelled",
      }),
      reservation({
        id: "pending",
        gotabTabUuid: "open-tab",
        paymentStatus: "pending",
        status: "pending_payment",
      }),
      reservation({
        id: "event",
        gotabSyncStatus: "staff_event_booking",
      }),
      reservation({ id: "external-event", gotabSyncStatus: "external_schedule" }),
      reservation({ id: "unlinked" }),
      reservation({ id: "rex", gotabReference: "rex:123" }),
      reservation({
        id: "completed-extension",
        gotabTabUuid: "extension-tab",
        notes: completedKioskExtensionNote("gotab"),
      }),
      reservation({
        id: "staff-vip",
        bookingType: "vip",
        gotabSyncStatus: "staff_payment_confirmed",
      }),
    ];

    const visible = filterSalesHistoryReservations(rows);
    expect(visible.map((row) => row.id)).toEqual(["gotab", "staff", "staff-vip"]);
    expect(filterHistoricalRollupReservations(visible).map((row) => row.id)).toEqual([
      "gotab",
      "staff",
    ]);
    expect(rows).toHaveLength(10);
  });

  it("skips newer excluded records in the latest booking summary", () => {
    const rows = [
      reservation({
        id: "event",
        gotabSyncStatus: "staff_event_booking",
        createdAt: "2026-09-16T18:00:00.000Z",
      }),
      reservation({ id: "unlinked", createdAt: "2026-09-16T17:00:00.000Z" }),
      reservation({
        id: "staff",
        gotabSyncStatus: "staff_payment_confirmed",
        createdAt: "2026-09-16T16:00:00.000Z",
      }),
      reservation({
        id: "gotab",
        gotabTabUuid: "paid-tab",
        createdAt: "2026-09-16T15:00:00.000Z",
      }),
    ];

    expect(latestPaidBooking(rows)?.id).toBe("staff");
    expect(latestPaidBooking(rows.slice(0, 2))).toBeNull();
  });

  it("excludes only staff-added VIP blocks from historical rollups", () => {
    const rows = [
      reservation({
        id: "staff-vip",
        bookingType: "vip",
        resourceCode: "VIPS",
        resourceName: "VIP 1",
        gotabSyncStatus: "staff_payment_confirmed",
        enteredByEmployeeName: "Derek Pethel",
      }),
      reservation({
        id: "event-vip",
        bookingType: "vip",
        resourceCode: "VIPL",
        resourceName: "VIP 2",
        gotabSyncStatus: "staff_event_booking",
        notes: "Event booking (staff)",
      }),
      reservation({
        id: "cancelled-staff-vip",
        bookingType: "vip",
        resourceCode: "VIPS",
        resourceName: "VIP 1",
        paymentStatus: "pending",
        status: "cancelled",
        gotabSyncStatus: "staff_payment_confirmed",
      }),
      reservation({
        id: "gotab-vip",
        bookingType: "vip",
        resourceCode: "VIPS",
        resourceName: "VIP 1",
        gotabTabUuid: "paid-tab",
        gotabSyncStatus: "paid_matched",
      }),
      reservation({
        id: "rex-vip",
        bookingType: "vip",
        resourceCode: "VIPL",
        resourceName: "VIP 2",
        gotabReference: "rex:123",
        gotabSyncStatus: "rex_imported",
      }),
      reservation({
        id: "staff-karaoke",
        gotabSyncStatus: "staff_payment_confirmed",
        enteredByEmployeeName: "Derek Pethel",
      }),
    ];

    expect(
      filterHistoricalRollupReservations(rows).map((row) => row.id),
    ).toEqual(["gotab-vip", "rex-vip", "staff-karaoke"]);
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
