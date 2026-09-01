import { describe, expect, it } from "vitest";
import {
  cleaningAlertAppliesToReservation,
  latestCleaningAlertsByRoom,
} from "@/lib/room-cleaning";
import {
  cleaningCountdownSeconds,
  type RoomCleaningAlert,
} from "@/lib/room-cleaning-shared";
import { reservation } from "./support/reservation";

function alert(
  patch: Partial<RoomCleaningAlert> = {},
): RoomCleaningAlert {
  return {
    id: "alert-1",
    sourceReservationId: "previous-reservation",
    resourceCode: "DI",
    resourceName: "Disco Inferno",
    endedAt: "2026-08-15T21:40:00.000Z",
    deadlineAt: "2026-08-15T22:00:00.000Z",
    guestReadyAt: null,
    guestReservationId: null,
    ...patch,
  };
}

describe("room cleaning turnover", () => {
  it("counts down the complete 20-minute cleaning window", () => {
    const cleaning = alert();
    expect(
      cleaningCountdownSeconds(
        cleaning,
        Date.parse("2026-08-15T21:40:00.000Z"),
      ),
    ).toBe(20 * 60);
    expect(
      cleaningCountdownSeconds(
        cleaning,
        Date.parse("2026-08-15T22:00:01.000Z"),
      ),
    ).toBe(-1);
  });

  it("uses the newest outstanding reset for each room", () => {
    const newest = alert({
      id: "alert-2",
      sourceReservationId: "later-reservation",
      endedAt: "2026-08-15T23:40:00.000Z",
      deadlineAt: "2026-08-16T00:00:00.000Z",
    });
    expect(latestCleaningAlertsByRoom([newest, alert()]).get("DI")).toEqual(
      newest,
    );
  });

  it("blocks a paid guest in the five-minute check-in window", () => {
    const next = reservation({
      id: "next-reservation",
      startsAt: "2026-08-15T22:00:00.000Z",
      endsAt: "2026-08-15T23:00:00.000Z",
    });
    expect(
      cleaningAlertAppliesToReservation(
        alert(),
        next,
        new Date("2026-08-15T21:55:00.000Z"),
      ),
    ).toBe(true);
  });

  it("does not attach a reset to an early, expired, started, or different-room booking", () => {
    const next = reservation({
      id: "next-reservation",
      startsAt: "2026-08-15T22:00:00.000Z",
      endsAt: "2026-08-15T23:00:00.000Z",
    });
    expect(
      cleaningAlertAppliesToReservation(
        alert(),
        next,
        new Date("2026-08-15T21:54:59.000Z"),
      ),
    ).toBe(false);
    expect(
      cleaningAlertAppliesToReservation(
        alert(),
        next,
        new Date("2026-08-15T22:56:00.000Z"),
      ),
    ).toBe(false);
    expect(
      cleaningAlertAppliesToReservation(
        alert(),
        { ...next, status: "checked_in" },
        new Date("2026-08-15T21:55:00.000Z"),
      ),
    ).toBe(false);
    expect(
      cleaningAlertAppliesToReservation(
        alert(),
        { ...next, paymentStatus: "pending" },
        new Date("2026-08-15T21:55:00.000Z"),
      ),
    ).toBe(false);
    expect(
      cleaningAlertAppliesToReservation(
        alert(),
        { ...next, resourceCode: "GR", resourceName: "Gem Room" },
        new Date("2026-08-15T21:55:00.000Z"),
      ),
    ).toBe(false);
  });

  it("never blocks the reservation that created the cleaning alert", () => {
    const source = reservation({
      id: "previous-reservation",
      startsAt: "2026-08-15T20:40:00.000Z",
      endsAt: "2026-08-15T21:40:00.000Z",
    });
    expect(
      cleaningAlertAppliesToReservation(
        alert(),
        source,
        new Date("2026-08-15T21:39:00.000Z"),
      ),
    ).toBe(false);
  });
});
