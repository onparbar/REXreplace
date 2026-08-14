import { describe, expect, it } from "vitest";
import {
  canStartSingaAt,
  normalizeSingaCode,
  singaDurationFromReservation,
} from "@/lib/reservations/codes";
import {
  operatingDayInVenue,
  venueDateTimeToUtc,
} from "@/lib/venue-time";

describe("venue time and Singa duration", () => {
  it("handles daylight-saving offsets and hour 25", () => {
    expect(venueDateTimeToUtc("2026-03-08", 11).toISOString()).toBe(
      "2026-03-08T15:00:00.000Z",
    );
    expect(venueDateTimeToUtc("2026-11-01", 11).toISOString()).toBe(
      "2026-11-01T16:00:00.000Z",
    );
    expect(venueDateTimeToUtc("2026-08-14", 25).toISOString()).toBe(
      "2026-08-15T05:00:00.000Z",
    );
  });

  it("assigns 1:30 AM to the prior operating day", () => {
    expect(operatingDayInVenue("2026-08-15T05:30:00.000Z")).toBe("2026-08-14");
    expect(operatingDayInVenue("2026-08-15T06:00:00.000Z")).toBe("2026-08-15");
  });

  it("runs from guest check-in to the scheduled end without a fixed buffer", () => {
    const starts = "2026-08-15T22:00:00.000Z";
    const ends = "2026-08-15T23:00:00.000Z";
    expect(
      singaDurationFromReservation(starts, ends, new Date("2026-08-15T21:55:00Z")),
    ).toBe(65);
    expect(
      singaDurationFromReservation(starts, ends, new Date("2026-08-15T21:57:00Z")),
    ).toBe(63);
    expect(
      singaDurationFromReservation(starts, ends, new Date("2026-08-15T22:20:00Z")),
    ).toBe(40);
    expect(
      singaDurationFromReservation(starts, ends, new Date("2026-08-15T22:59:00.001Z")),
    ).toBe(1);
    expect(
      singaDurationFromReservation(starts, ends, new Date("2026-08-15T23:00:00Z")),
    ).toBe(0);
    expect(
      singaDurationFromReservation(starts, ends, new Date("2026-08-15T23:00:01Z")),
    ).toBe(0);
  });

  it("does not permit check-in more than five minutes early", () => {
    const starts = "2026-08-15T22:00:00.000Z";
    expect(canStartSingaAt(starts, new Date("2026-08-15T21:54:59Z"))).toBe(false);
    expect(canStartSingaAt(starts, new Date("2026-08-15T21:55:00Z"))).toBe(true);
  });

  it("accepts exactly four alphanumeric Singa characters", () => {
    expect(normalizeSingaCode(" a-1 b_2 ")).toBe("A1B2");
    expect(normalizeSingaCode("123")).toBeNull();
    expect(normalizeSingaCode("12345")).toBeNull();
  });
});
