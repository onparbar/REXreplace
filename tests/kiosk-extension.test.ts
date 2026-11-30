import { afterEach, describe, expect, it, vi } from "vitest";
import { finalizePaidKioskExtension } from "@/lib/booking/kiosk-extension-fulfillment";
import {
  assertKioskExtensionDuration,
  kioskExtensionInterval,
} from "@/lib/booking/kiosk-extension";
import {
  demoActivateSinga,
  demoCreateReservation,
  demoDeleteReservation,
  demoGetReservation,
  demoListSinga,
  demoUpdateReservation,
} from "@/lib/reservations/demo-store";
import {
  encodePendingKioskExtension,
  isCompletedKioskExtension,
  parsePendingKioskExtension,
} from "@/lib/reservations/kiosk-extension-metadata";
import {
  buildCheckoutBookingSms,
  buildKioskExtensionPaidSms,
} from "@/lib/sms/messages";
import { overlapsExisting } from "@/lib/reservations/availability";
import { reservation } from "./support/reservation";

const createdIds: string[] = [];

function useDemoStore() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("SUPABASE_PROJECT_ID", "");
}

afterEach(() => {
  for (const id of createdIds.splice(0)) demoDeleteReservation(id);
  vi.unstubAllEnvs();
});

describe("kiosk paid extensions", () => {
  it("accepts only one through three full hours before the combined-duration check", () => {
    for (const minutes of [60, 120, 180]) {
      expect(() => assertKioskExtensionDuration(minutes)).not.toThrow();
    }
    for (const minutes of [30, 90, 240, 300, 360, 420]) {
      expect(() => assertKioskExtensionDuration(minutes)).toThrow(
        "full-hour increments",
      );
    }
  });

  it("round-trips validated extension metadata", () => {
    const encoded = encodePendingKioskExtension({
      sourceReservationId: "source-1",
      sourceSessionId: "session-1",
      durationMinutes: 360,
    });
    expect(parsePendingKioskExtension(encoded)).toEqual({
      sourceReservationId: "source-1",
      sourceSessionId: "session-1",
      durationMinutes: 360,
    });
    expect(
      parsePendingKioskExtension(
        encodePendingKioskExtension({
          sourceReservationId: "source-1",
          sourceSessionId: "session-1",
          durationMinutes: 420,
        }),
      ),
    ).toBeNull();
  });

  it("adds paid hours after the later reservation or live-room end", () => {
    const interval = kioskExtensionInterval(
      "2026-08-15T23:00:00.000Z",
      "2026-08-15T23:07:00.000Z",
      120,
    );
    expect(interval).toEqual({
      startsAt: "2026-08-15T23:07:00.000Z",
      endsAt: "2026-08-16T01:07:00.000Z",
    });
  });

  it("adds a full hour after a 5:40 PM reservation end", () => {
    const interval = kioskExtensionInterval(
      "2026-08-14T21:40:00.000Z",
      "2026-08-14T21:40:00.000Z",
      60,
    );
    expect(interval).toEqual({
      startsAt: "2026-08-14T21:40:00.000Z",
      endsAt: "2026-08-14T22:40:00.000Z",
    });
  });

  it("preserves the 20-minute reset after the actual extended timer", () => {
    const interval = kioskExtensionInterval(
      "2026-08-15T22:00:00.000Z",
      "2026-08-15T22:07:00.000Z",
      60,
    );
    const atBoundary = reservation({
      id: "next-at-boundary",
      resourceCode: "P",
      startsAt: "2026-08-15T23:27:00.000Z",
      endsAt: "2026-08-16T00:27:00.000Z",
    });
    const oneMinuteTooSoon = reservation({
      ...atBoundary,
      id: "next-too-soon",
      startsAt: "2026-08-15T23:26:00.000Z",
      endsAt: "2026-08-16T00:26:00.000Z",
    });

    expect(
      overlapsExisting(
        [atBoundary],
        "P",
        interval.startsAt,
        interval.endsAt,
      ),
    ).toBe(false);
    expect(
      overlapsExisting(
        [oneMinuteTooSoon],
        "P",
        interval.startsAt,
        interval.endsAt,
      ),
    ).toBe(true);
  });

  it("moves paid time onto the active reservation and is retry-safe", async () => {
    useDemoStore();
    const now = new Date();
    const startsAt = new Date(now.getTime() - 30 * 60_000).toISOString();
    const source = demoCreateReservation({
      resourceCode: "P",
      guestName: "Kiosk Extension Guest",
      guestEmail: "extension@example.com",
      guestPhone: "3305550142",
      partySize: 10,
      startsAt,
      durationMinutes: 90,
      markPaid: true,
      status: "checked_in",
    });
    createdIds.push(source.id);
    const session = demoActivateSinga(source.id, 61, "STAFF");
    const interval = kioskExtensionInterval(
      source.endsAt,
      session.expiresAt,
      60,
    );
    const targetSingaExpiresAt = interval.endsAt;
    const metadata = {
      sourceReservationId: source.id,
      sourceSessionId: session.id,
      durationMinutes: 60,
      targetSingaExpiresAt,
    };
    const extension = demoCreateReservation({
      resourceCode: "P",
      guestName: source.guestName,
      guestEmail: source.guestEmail ?? undefined,
      guestPhone: source.guestPhone ?? undefined,
      partySize: source.partySize,
      startsAt: interval.startsAt,
      durationMinutes: 60,
      markPaid: true,
      notes: encodePendingKioskExtension(metadata),
    });
    createdIds.push(extension.id);

    const first = await finalizePaidKioskExtension(extension, metadata);
    const firstSessionExpiry = demoListSinga(source.id)[0].expiresAt;
    expect(first.source.endsAt).toBe(targetSingaExpiresAt);
    expect(first.source.endsAt).toBe(firstSessionExpiry);
    expect(new Date(first.source.endsAt).getTime()).toBeGreaterThanOrEqual(
      new Date(extension.endsAt).getTime(),
    );
    expect(isCompletedKioskExtension(demoGetReservation(extension.id)?.notes)).toBe(
      true,
    );

    const retried = await finalizePaidKioskExtension(extension, {
      ...metadata,
      targetSingaExpiresAt: firstSessionExpiry,
    });
    expect(retried.applied).toBe(false);
    expect(demoListSinga(source.id)[0].expiresAt).toBe(firstSessionExpiry);
    expect(demoGetReservation(source.id)?.endsAt).toBe(firstSessionExpiry);
  });

  it("rejects an extension target that shortens the purchased hour", async () => {
    useDemoStore();
    const now = new Date();
    const source = demoCreateReservation({
      resourceCode: "P",
      guestName: "Kiosk Duration Guard",
      guestEmail: "duration-guard@example.com",
      guestPhone: "3305550199",
      partySize: 8,
      startsAt: new Date(now.getTime() - 30 * 60_000).toISOString(),
      durationMinutes: 90,
      markPaid: true,
      status: "checked_in",
    });
    createdIds.push(source.id);
    const session = demoActivateSinga(source.id, 61, "STAFF");
    const interval = kioskExtensionInterval(
      source.endsAt,
      session.expiresAt,
      60,
    );
    const shortenedTarget = new Date(
      new Date(interval.startsAt).getTime() + 3 * 60_000,
    ).toISOString();
    const metadata = {
      sourceReservationId: source.id,
      sourceSessionId: session.id,
      durationMinutes: 60,
      targetSingaExpiresAt: shortenedTarget,
    };
    const extension = demoCreateReservation({
      resourceCode: "P",
      guestName: source.guestName,
      guestEmail: source.guestEmail ?? undefined,
      guestPhone: source.guestPhone ?? undefined,
      partySize: source.partySize,
      startsAt: interval.startsAt,
      durationMinutes: 60,
      markPaid: true,
      notes: encodePendingKioskExtension(metadata),
    });
    createdIds.push(extension.id);

    await expect(
      finalizePaidKioskExtension(extension, metadata),
    ).rejects.toThrow("full purchased time");
    expect(demoGetReservation(source.id)?.endsAt).toBe(source.endsAt);
    expect(demoListSinga(source.id)[0].expiresAt).toBe(session.expiresAt);
  });

  it("uses extension-specific payment and completion instructions", () => {
    useDemoStore();
    const extension = demoCreateReservation({
      resourceCode: "P",
      guestName: "Kiosk Extension Guest",
      guestEmail: "extension@example.com",
      guestPhone: "3305550142",
      partySize: 10,
      startsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      durationMinutes: 120,
      markPaid: false,
      notes: encodePendingKioskExtension({
        sourceReservationId: "source-2",
        sourceSessionId: "session-2",
        durationMinutes: 120,
      }),
    });
    createdIds.push(extension.id);
    demoUpdateReservation(extension.id, { priceCents: 12_345 });

    const checkout = buildCheckoutBookingSms(
      demoGetReservation(extension.id)!,
      "https://pay.example",
    );
    expect(checkout).toContain("payment link for added karaoke time");
    expect(checkout).toContain("2 additional hours");
    expect(checkout).toContain("$123.45");
    expect(checkout).toContain("directly to your current room");

    const paid = buildKioskExtensionPaidSms(
      reservation({
        ...demoGetReservation(extension.id)!,
        endsAt: "2026-08-14T22:40:00.000Z",
      }),
      120,
    );
    expect(paid).toContain("karaoke time added");
    expect(paid).toContain("Your room now runs until 6:40 PM");
    expect(paid).not.toContain("9:00 PM");
    expect(paid).toContain("No new check-in is needed");
  });
});
