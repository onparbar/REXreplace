import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  kioskWaitingLabel,
  readyKioskMatches,
  type KioskReservationMatch,
} from "@/lib/booking/checkin-shared";
import { reservation } from "./support/reservation";

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  checkIn: vi.fn(),
  notify: vi.fn(),
  syncPayments: vi.fn(),
}));

vi.mock("@/lib/booking/checkin", () => ({
  guestCheckIn: vi.fn(),
  guestCheckInByContact: mocks.checkIn,
  lookupGuestByContact: mocks.lookup,
}));
vi.mock("@/lib/booking/fulfill-paid", () => ({
  notifyRoomStarted: mocks.notify,
}));
vi.mock("@/lib/gotab/sync", () => ({
  syncGoTabPendingPayments: mocks.syncPayments,
}));
vi.mock("@/lib/rate-limit", () => ({
  consumeRateLimit: () => ({ allowed: true, retryAfterSeconds: 0 }),
}));

import { POST } from "@/app/api/checkin/route";

function match(
  id: string,
  resourceCode: string,
  patch: Partial<KioskReservationMatch> = {},
): KioskReservationMatch {
  return {
    id,
    resourceCode,
    resourceName: resourceCode === "DI" ? "Disco Inferno" : "The Gem Room",
    guestName: "Two Room Guest",
    startsAt: "2026-09-02T18:00:00.000Z",
    endsAt: "2026-09-02T19:00:00.000Z",
    status: "confirmed",
    paymentStatus: "paid",
    durationMinutes: 60,
    remainingMinutes: 60,
    canCheckIn: true,
    reason: "Ready for you to start",
    needsCleaning: false,
    cleaningDeadlineAt: null,
    ...patch,
  };
}

function request() {
  return new NextRequest("https://onparbookings.com/api/checkin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "checkin_all", contact: "3309906663" }),
  });
}

describe("kiosk multi-room check-in", () => {
  beforeEach(() => {
    mocks.lookup.mockReset();
    mocks.checkIn.mockReset();
    mocks.notify.mockReset().mockResolvedValue(undefined);
    mocks.syncPayments.mockReset().mockResolvedValue(undefined);
  });

  it("keeps only paid, clean, ready bookings and one booking per room", () => {
    const readyDisco = match("ready-di", "DI");
    const readyGem = match("ready-gr", "GR");
    expect(
      readyKioskMatches([
        readyDisco,
        match("duplicate-di", "DI"),
        match("dirty", "P", { needsCleaning: true }),
        match("early", "RR", { canCheckIn: false }),
        match("unpaid", "OR", { paymentStatus: "pending" }),
        readyGem,
      ]),
    ).toEqual([readyDisco, readyGem]);
  });

  it("starts all ready rooms from one verified phone lookup", async () => {
    const matches = [
      match("reservation-di", "DI"),
      match("reservation-gr", "GR"),
      match("reservation-early", "OR", { canCheckIn: false }),
    ];
    mocks.lookup.mockResolvedValue({
      contact: "3309906663",
      matches,
      demo: false,
    });
    mocks.checkIn.mockImplementation(
      async ({ reservationId }: { reservationId: string }) => {
        const current = matches.find((item) => item.id === reservationId)!;
        return {
          reservation: reservation({
            id: current.id,
            resourceCode: current.resourceCode,
            resourceName: current.resourceName,
            guestName: current.guestName,
            guestPhone: "+13309906663",
            startsAt: current.startsAt,
            endsAt: current.endsAt,
          }),
          sessionCode: `STAFF:${current.id}`,
          remainingMinutes: 60,
          demo: false,
          alreadyCheckedIn: false,
        };
      },
    );

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.results).toHaveLength(2);
    expect(body.failures).toEqual([]);
    expect(mocks.checkIn).toHaveBeenCalledTimes(2);
    expect(mocks.checkIn).toHaveBeenCalledWith({
      contact: "3309906663",
      reservationId: "reservation-di",
    });
    expect(mocks.checkIn).toHaveBeenCalledWith({
      contact: "3309906663",
      reservationId: "reservation-gr",
    });
    expect(mocks.notify).toHaveBeenCalledTimes(2);
  });

  it("reports a partial room failure while preserving successful starts", async () => {
    const matches = [
      match("reservation-di", "DI"),
      match("reservation-gr", "GR"),
    ];
    mocks.lookup.mockResolvedValue({
      contact: "3309906663",
      matches,
      demo: false,
    });
    mocks.checkIn.mockImplementation(
      async ({ reservationId }: { reservationId: string }) => {
        if (reservationId === "reservation-gr") {
          throw new Error("The Gem Room is already running in Singa");
        }
        return {
          reservation: reservation({
            id: "reservation-di",
            resourceCode: "DI",
            resourceName: "Disco Inferno",
            guestName: "Two Room Guest",
            guestPhone: "+13309906663",
          }),
          sessionCode: "STAFF:reservation-di",
          remainingMinutes: 60,
          demo: false,
          alreadyCheckedIn: false,
        };
      },
    );

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.results).toHaveLength(1);
    expect(body.failures).toEqual([
      {
        resourceName: "The Gem Room",
        error: "The Gem Room is already running in Singa",
      },
    ]);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("refuses the batch action when fewer than two rooms are ready", async () => {
    mocks.lookup.mockResolvedValue({
      contact: "3309906663",
      matches: [match("reservation-di", "DI")],
      demo: false,
    });

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe("At least two rooms must be ready to start together");
    expect(mocks.checkIn).not.toHaveBeenCalled();
  });
});

describe("kiosk early check-in messaging", () => {
  const earlyMatch = match("early", "DI", {
    startsAt: "2026-10-03T00:00:00.000Z",
    canCheckIn: false,
    reason: "Check in from 7:55 PM",
  });

  it("shows the opening time when check-in is more than five minutes away", () => {
    expect(
      kioskWaitingLabel(earlyMatch, Date.parse("2026-10-02T23:40:00.000Z")),
    ).toBe("You can check in at 7:55 PM");
  });

  it("counts down the final minutes before check-in", () => {
    expect(
      kioskWaitingLabel(earlyMatch, Date.parse("2026-10-02T23:51:30.000Z")),
    ).toBe("You have 4 more minutes until you can check in");
  });

  it("preserves non-time reasons such as payment status", () => {
    const unpaid = match("unpaid", "DI", {
      canCheckIn: false,
      reason: "Payment is not complete yet",
    });
    expect(kioskWaitingLabel(unpaid, Date.now())).toBe(
      "Payment is not complete yet",
    );
  });
});
