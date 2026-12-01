import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reservation } from "./support/reservation";
import { cloneVenuePricingConfig, PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { encodePendingKioskExtension } from "@/lib/reservations/kiosk-extension-metadata";
import { parsePartyRoomPackage } from "@/lib/party-room-package";

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), deposit: vi.fn(), pricing: vi.fn(), sms: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => false }));
vi.mock("@/lib/reservations/demo-store", () => ({ demoCreateReservation: mocks.create, demoUpdateReservation: mocks.update, demoListReservations: () => [] }));
vi.mock("@/lib/pricing-config-store", () => ({ getVenuePricingSnapshot: mocks.pricing }));
vi.mock("@/lib/gotab/config", () => ({ isGoTabConfigured: () => true }));
vi.mock("@/lib/gotab/rest", () => ({ createDepositTab: mocks.deposit }));
vi.mock("@/lib/sms/twilio", () => ({ sendSms: mocks.sms }));
vi.mock("@/lib/entertainment-schedule/client", () => ({ getImportedSchedule: async () => ({ reservations: [] }), mergeImportedReservations: (a: unknown[], b: unknown[]) => [...a, ...b] }));
import { bookWithCheckout } from "@/lib/booking/checkout";

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-27T15:00:00Z"));
  mocks.create.mockImplementation(input => reservation({ ...input, endsAt: new Date(Date.parse(input.startsAt) + input.durationMinutes * 60_000).toISOString() }));
  mocks.update.mockReturnValue(null);
  mocks.pricing.mockResolvedValue({ config: cloneVenuePricingConfig(PARTY_ROOM_PREVIEW_PRICING), updatedAt: null });
  mocks.deposit.mockResolvedValue({ tabUuid: "test-tab", href: "https://gotab.io/test-checkout" });
  mocks.sms.mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const input = { resourceCode: "P", guestName: "Test Guest", guestEmail: "test@example.com", guestPhone: "+19375550200", partySize: 2, startsAt: "2026-11-29T23:00:00Z", durationMinutes: 120, checkoutOrigin: "http://localhost:3002" };

it.each(["VIPL", "VIPS"])("blocks new public %s bookings before any reservation, payment or SMS", async (resourceCode) => {
  await expect(bookWithCheckout({ ...input, resourceCode })).rejects.toThrow("VIP online booking is currently unavailable");
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.deposit).not.toHaveBeenCalled();
  expect(mocks.sms).not.toHaveBeenCalled();
});

it("sends the exact Sunday two-hour total to the payment provider and stores it", async () => {
  const result = await bookWithCheckout(input);
  expect(result.reservation.priceCents).toBe(13800);
  expect(mocks.deposit).toHaveBeenCalledWith(expect.objectContaining({ priceCents: 13800, durationMinutes: 120 }), 13800, input.guestPhone);
  expect(result.payUrl).toBeTruthy();
  expect(mocks.sms).not.toHaveBeenCalled();
});

it("uses the same discounted package difference for kiosk options and checkout", async () => {
  const source = reservation({ id: "original", resourceCode: "P", startsAt: "2026-11-29T22:00:00Z", endsAt: "2026-11-29T23:00:00Z", durationMinutes: 60, priceCents: 8900 });
  const result = await bookWithCheckout({ ...input, durationMinutes: 60, extensionSource: source,
    excludeReservationId: source.id, allowUnalignedStart: true, sendPaymentLinkSms: true,
    notes: encodePendingKioskExtension({ sourceReservationId: source.id, sourceSessionId: "session-1", durationMinutes: 60 }) });
  expect(result.reservation.priceCents).toBe(4900);
  expect(mocks.deposit).toHaveBeenCalledWith(expect.objectContaining({ priceCents: 4900 }), 4900, input.guestPhone);
  expect(mocks.sms).toHaveBeenCalledTimes(1);
});

it("rejects unpriced add-ons before reserving inventory or opening a payment tab", async () => {
  const config = cloneVenuePricingConfig(PARTY_ROOM_PREVIEW_PRICING);
  delete config.partyRoomExtras;
  mocks.pricing.mockResolvedValue({ config, updatedAt: null });
  await expect(bookWithCheckout({ ...input, partyRoomAddons: { bowlingPin: true } })).rejects.toThrow("not available");
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.deposit).not.toHaveBeenCalled();
});

it("stores priced extras and charges their full subtotal and tax without VIP gratuity", async () => {
  const config = cloneVenuePricingConfig(PARTY_ROOM_PREVIEW_PRICING);
  config.partyRoomExtras = { bowlingPinCents: 2900, salesTaxBasisPoints: 675 };
  mocks.pricing.mockResolvedValue({ config, updatedAt: null });
  const result = await bookWithCheckout({ ...input, partyRoomAddons: { bowlingPin: true } });
  expect(result.reservation.priceCents).toBe(16896);
  expect(parsePartyRoomPackage(result.reservation.notes)?.totalCents).toBe(3096);
  expect(mocks.deposit).toHaveBeenCalledWith(expect.objectContaining({ priceCents: 16896 }), 16896, input.guestPhone);
});

it("rejects a removed dessert request before reserving inventory or opening a payment tab", async () => {
  await expect(bookWithCheckout({ ...input, partyRoomAddons: { dessert: true } as never })).rejects.toThrow("valid party room extras");
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.deposit).not.toHaveBeenCalled();
});
