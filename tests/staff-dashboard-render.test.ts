import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostTimeline } from "@/components/dashboard/HostTimeline";
import { StaffReservationSearch } from "@/components/dashboard/StaffReservationSearch";
import { quotePartyRoomAddons, withPartyRoomPackage } from "@/lib/party-room-package";
import { PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { reservation } from "./support/reservation";
import type { RoomCleaningAlert } from "@/lib/room-cleaning-shared";

beforeEach(() => {
  // The node-only test transformer uses classic JSX for browser components.
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T18:00:00Z"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("staff responsive surfaces", () => {
  it.each(["timeline", "agenda"] as const)("marks only purchased karaoke pins in the %s", (view) => {
    const notes = withPartyRoomPackage(null, quotePartyRoomAddons({ bowlingPin: true }, PARTY_ROOM_PREVIEW_PRICING));
    const render = (booking: ReturnType<typeof reservation>) => renderToStaticMarkup(
      React.createElement(HostTimeline, {
        view, day: new Date("2026-08-15T12:00:00"), reservations: [booking], selectedId: null, onSelect: vi.fn(),
      }),
    );
    const icon = 'aria-label="Signable bowling pin purchased"';
    expect(render(reservation({ notes }))).toContain(icon);
    expect(render(reservation({ notes: "CUSTOMER_MODIFICATION:" + JSON.stringify({ previousNotes: notes }) }))).toContain(icon);
    expect(render(reservation({ notes: "Guest asked about a bowling-pin" }))).not.toContain(icon);
    expect(render(reservation({ notes, paymentStatus: "pending" }))).not.toContain(icon);
    expect(render(reservation({ notes, bookingType: "vip", resourceCode: "VIPL" }))).not.toContain(icon);
  });

  it("includes both booking creation and reservation dates in historical search", () => {
    const html = renderToStaticMarkup(React.createElement(StaffReservationSearch, {
      query: "Test", onQueryChange: vi.fn(), results: [reservation({ createdAt: "2025-12-31T23:30:00Z" })],
      loading: false, error: null, heading: "Past reservations", emptyMessage: "None", placeholder: "Search", resultsId: "past-results", onSelect: vi.fn(),
    }));
    expect(html).toContain("Booked on");
    expect(html).toContain("Dec 31, 2025 at 6:30 PM");
    expect(html).toContain("Reservation for");
    expect(html).toContain("Aug 15, 2026");
  });

  it("shows agenda cleaning alerts, the countdown, and locks creation in that room", () => {
    const cleaning: RoomCleaningAlert = {
      id: "clean-1", resourceCode: "P", resourceName: "The Prime", sourceReservationId: "old-1", endedAt: "2026-10-12T17:50:00Z", deadlineAt: "2026-10-12T18:10:00Z", guestReadyAt: "2026-10-12T17:59:00Z", guestReservationId: "guest-1",
    };
    const props = {
      day: new Date("2026-10-12T12:00:00"), reservations: [reservation({resourceCode:"P",guestName:"Upcoming Prime Guest",startsAt:"2026-10-12T19:00:00Z",endsAt:"2026-10-12T20:00:00Z"})], selectedId: null, onSelect: vi.fn(), onCreateSlot: vi.fn(), cleaningAlerts: [cleaning], onRoomCleaned: vi.fn(),
    };
    const html = renderToStaticMarkup(React.createElement(HostTimeline, { ...props, view: "agenda" }));
    expect(html).toContain('class="staff-agenda-room needs-cleaning"');
    expect(html).toMatch(/aria-label="Create block for The Prime"[^>]*disabled=""/);
    expect(html).toContain("Guest waiting - needs cleaning");
    expect(html).toContain("10:00");
    expect(html).toContain("Room cleaned");
    expect(html).toContain('class="staff-agenda-booking room-p"');
    expect(html).toContain("Upcoming Prime Guest");
    const timeline = renderToStaticMarkup(React.createElement(HostTimeline, { ...props, view: "timeline", onMoveReservation: vi.fn() }));
    expect(timeline).toContain('class="timeline-wrap"');
    expect(timeline).toContain('class="booking-block room-p');
    expect(timeline).not.toMatch(/class="booking-block room-p[^"]*movable/);
    expect(timeline).toContain("Guest waiting");
    expect(timeline).toContain("Room cleaned");
    expect(timeline).toContain("Upcoming Prime Guest");
    expect(timeline).toContain("shift-buffer");
    expect(timeline).not.toContain("timeline-cleaning-lock");
  });

  it("retains external event bookings in the mobile agenda as read-only", () => {
    const html = renderToStaticMarkup(React.createElement(HostTimeline, {
      view: "agenda",
      day: new Date("2026-10-12T12:00:00"), reservations: [reservation({id:"tripleseat-event-1", guestName:"Event Example", startsAt:"2026-10-12T19:00:00Z", endsAt:"2026-10-12T21:00:00Z"})], selectedId: null, onSelect: vi.fn(),
    }));
    expect(html).toMatch(/class="staff-agenda-booking room-di" disabled=""/);
    expect(html).toContain("Event Example");
    expect(html).toContain("EventHost");
  });
});
