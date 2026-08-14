import { afterEach, describe, expect, it, vi } from "vitest";
import { finalizePaidKioskExtension } from "@/lib/booking/kiosk-extension-fulfillment";
import { assertKioskExtensionDuration } from "@/lib/booking/kiosk-extension";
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
  it("accepts only one through four full hours", () => {
    for (const minutes of [60, 120, 180, 240]) {
      expect(() => assertKioskExtensionDuration(minutes)).not.toThrow();
    }
    for (const minutes of [30, 90, 300]) {
      expect(() => assertKioskExtensionDuration(minutes)).toThrow(
        "full-hour increments",
      );
    }
  });

  it("round-trips validated extension metadata", () => {
    const encoded = encodePendingKioskExtension({
      sourceReservationId: "source-1",
      sourceSessionId: "session-1",
      durationMinutes: 240,
    });
    expect(parsePendingKioskExtension(encoded)).toEqual({
      sourceReservationId: "source-1",
      sourceSessionId: "session-1",
      durationMinutes: 240,
    });
    expect(
      parsePendingKioskExtension(
        encodePendingKioskExtension({
          sourceReservationId: "source-1",
          sourceSessionId: "session-1",
          durationMinutes: 300,
        }),
      ),
    ).toBeNull();
  });

  it("moves paid time onto the active reservation and is retry-safe", async () => {
    useDemoStore();
    const startsAt = new Date(Date.now() - 30 * 60_000).toISOString();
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
    const metadata = {
      sourceReservationId: source.id,
      sourceSessionId: session.id,
      durationMinutes: 60,
    };
    const extension = demoCreateReservation({
      resourceCode: "P",
      guestName: source.guestName,
      guestEmail: source.guestEmail ?? undefined,
      guestPhone: source.guestPhone ?? undefined,
      partySize: source.partySize,
      startsAt: source.endsAt,
      durationMinutes: 60,
      markPaid: true,
      notes: encodePendingKioskExtension(metadata),
    });
    createdIds.push(extension.id);

    const first = await finalizePaidKioskExtension(extension, metadata);
    const firstSessionExpiry = demoListSinga(source.id)[0].expiresAt;
    expect(first.source.endsAt).toBe(extension.endsAt);
    expect(first.source.durationMinutes).toBe(150);
    expect(isCompletedKioskExtension(demoGetReservation(extension.id)?.notes)).toBe(
      true,
    );

    await finalizePaidKioskExtension(extension, {
      ...metadata,
      targetSingaExpiresAt: firstSessionExpiry,
    });
    expect(demoListSinga(source.id)[0].expiresAt).toBe(firstSessionExpiry);
    expect(demoGetReservation(source.id)?.durationMinutes).toBe(150);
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
    expect(checkout).toContain("finish adding karaoke time");
    expect(checkout).toContain("2 additional hours");
    expect(checkout).toContain("$123.45");
    expect(checkout).toContain("directly to your current room");

    const paid = buildKioskExtensionPaidSms(
      demoGetReservation(extension.id)!,
      120,
    );
    expect(paid).toContain("karaoke time added");
    expect(paid).toContain("No new check-in is needed");
  });
});
