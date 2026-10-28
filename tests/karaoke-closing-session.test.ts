import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reservation } from "./support/reservation";
import { venueDateTimeToUtc } from "@/lib/venue-time";

vi.mock("@/lib/singa/config", () => ({ isSingaConfigured: () => true }));
vi.mock("@/lib/reservations/demo-store", () => ({
  demoActivateSinga: (id: string, durationMinutes: number, sessionCode: string) => ({
    id: "session-test",
    reservationId: id,
    durationMinutes,
    sessionCode,
    activatedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + durationMinutes * 60_000).toISOString(),
    createdAt: new Date().toISOString(),
  }),
  demoUpdateReservation: vi.fn(),
}));

import {
  adjustStaffSingaSession,
  checkInWithSinga,
  setStaffSingaSessionExpiration,
  startStaffSingaSession,
} from "@/lib/singa/session";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("room timer closing limit", () => {
  it.each([
    ["2026-10-24", 23, 30, 24, 30],
    ["2026-10-25", 21, 30, 22, 30],
  ])("does not let the staff one-minute buffer cross closing on %s", async (day, startHour, startMinute, endHour, endMinute) => {
    const startsAt = venueDateTimeToUtc(day, startHour, startMinute).toISOString();
    const endsAt = venueDateTimeToUtc(day, endHour, endMinute).toISOString();
    vi.setSystemTime(new Date(startsAt));
    const booking = reservation({ startsAt, endsAt });
    const result = await startStaffSingaSession(booking, true, 60);
    expect(result.session.expiresAt).toBe(endsAt);
    expect(result.remainingMinutes).toBe(60);
    const guest = await checkInWithSinga(booking, true);
    expect(guest.session.expiresAt).toBe(endsAt);
  });

  it("rejects an extra-time update beyond closing even without a remote API call", async () => {
    vi.setSystemTime(venueDateTimeToUtc("2026-10-24", 23, 30));
    const booking = reservation({
      startsAt: new Date().toISOString(),
      endsAt: venueDateTimeToUtc("2026-10-24", 24, 30).toISOString(),
    });
    const { session } = await startStaffSingaSession(booking, true, 60);
    await expect(adjustStaffSingaSession(booking, session, 1, true)).rejects.toThrow("12:30 AM");
    await expect(setStaffSingaSessionExpiration(
      booking, session, venueDateTimeToUtc("2026-10-24", 24, 31).toISOString(), true,
    )).rejects.toThrow("12:30 AM");
  });
});
