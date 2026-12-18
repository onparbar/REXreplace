import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureRoomAds, denyRoomAds, type AdsWindow } from "@/lib/ads/google-tag";
import { isRoomAdsPage, reportRoomBooking, roomAdsEnabled, ROOM_ADS_DESTINATION, ROOM_ADS_ID } from "@/lib/ads/room-booking";
import { roomPurchaseCandidate, verifiedRoomReceipt, type RoomPaymentProof } from "@/lib/ads/paid-room-receipt";
import { checkoutSyncStatus } from "@/lib/gotab/checkout-state";
import { quotePartyRoomAddons, withPartyRoomPackage } from "@/lib/party-room-package";
import { cloneVenuePricingConfig, PARTY_ROOM_PREVIEW_PRICING } from "@/lib/pricing-config";
import { encodePendingKioskExtension, completedKioskExtensionNote } from "@/lib/reservations/kiosk-extension-metadata";
import { completedModificationNote, encodePendingModification } from "@/lib/reservations/modification-metadata";
import { reservation } from "./support/reservation";

let sequence = 0;
const paid = (patch: Parameters<typeof reservation>[0] = {}) => reservation({
  gotabTabUuid: "tab-1", gotabDepositTabUuid: "tab-1", gotabSyncStatus: checkoutSyncStatus("paid_matched", 7900), ...patch,
});
const proof = (patch: Partial<RoomPaymentProof> = {}): RoomPaymentProof => ({
  tabUuid: "tab-1", status: "CLOSED", total: 7900, paymentsList: [{ subtotal: 7900, totalAmount: 7900 }], ...patch,
});
const receipt = () => ({ type: "party_room", status: "confirmed", paymentStatus: "paid", reservationId: `opaque-${++sequence}`, subtotalCents: 7900 });

describe("browser purchase reporting (mock Google tag only)", () => {
  it("reports only the room subtotal and an opaque transaction ID once", () => {
    const tag = vi.fn();
    const value = { ...receipt(), subtotalCents: 13800, guestName: "Must not be sent", phone: "Must not be sent" };
    expect(reportRoomBooking(value, true, tag)).toBe(true);
    expect(reportRoomBooking(value, true, tag)).toBe(false);
    expect(tag).toHaveBeenCalledExactlyOnceWith("event", "conversion", {
      send_to: ROOM_ADS_DESTINATION, value: 138, currency: "USD", transaction_id: value.reservationId,
      page_location: "https://onparbookings.com/payment-confirmed", page_referrer: "",
    });
  });
  it.each([false, undefined, null, "true"])("records nothing without explicit consent: %s", choice => {
    const tag = vi.fn();
    expect(reportRoomBooking(receipt(), choice as boolean, tag)).toBe(false);
    expect(tag).not.toHaveBeenCalled();
  });
  it.each([
    { type: "vip" }, { status: "cancelled" }, { status: "pending_payment" }, { paymentStatus: "pending" },
    { subtotalCents: 0 }, { subtotalCents: -1 }, { subtotalCents: 12.5 }, { subtotalCents: NaN },
    { subtotalCents: Number.MAX_SAFE_INTEGER + 1 }, { reservationId: "" }, { reservationId: "a".repeat(65) },
    { reservationId: "name@email.com" }, { reservationId: "x?token=private" },
  ])("ignores invalid or unpaid receipts: %j", patch => {
    const tag = vi.fn();
    expect(reportRoomBooking({ ...receipt(), ...patch }, true, tag)).toBe(false);
    expect(tag).not.toHaveBeenCalled();
  });
  it("fails harmlessly if the tag is missing or throws, allowing a later retry", () => {
    const value = receipt();
    expect(reportRoomBooking(value, true, undefined)).toBe(false);
    expect(reportRoomBooking(value, true, () => { throw new Error("blocked"); })).toBe(false);
    expect(reportRoomBooking(value, true, vi.fn())).toBe(true);
  });
  it("uses the same transaction ID after a simulated reload so Google can deduplicate", async () => {
    const value = receipt();
    const first = vi.fn();
    reportRoomBooking(value, true, first);
    vi.resetModules();
    const reloaded = await import("@/lib/ads/room-booking");
    const second = vi.fn();
    reloaded.reportRoomBooking(value, true, second);
    expect(second.mock.calls[0][2].transaction_id).toBe(first.mock.calls[0][2].transaction_id);
  });
});

describe("server-verified party room receipts", () => {
  it.each(["DI", "GR", "OR", "P", "RR"])("supports paid %s reservations", resourceCode => {
    expect(verifiedRoomReceipt(paid({ resourceCode }), proof())).toEqual({
      type: "party_room", status: "confirmed", paymentStatus: "paid", reservationId: "reservation-1", subtotalCents: 7900,
    });
  });
  it.each([
    { paymentStatus: "pending" as const }, { status: "cancelled" as const }, { status: "pending_payment" as const },
    { bookingType: "vip" as const }, { resourceCode: "VIPL" }, { resourceCode: "VIPS" },
    { gotabTabUuid: null }, { gotabSyncStatus: "staff_payment_confirmed" }, { enteredByEmployeeName: "Employee" },
    { gotabReference: "rex:old" }, { notes: "PARTY_ROOM_PACKAGE:broken" },
    { notes: encodePendingKioskExtension({ sourceReservationId: "parent", sourceSessionId: "session", durationMinutes: 60 }) },
    { notes: completedKioskExtensionNote("parent") },
    { notes: encodePendingModification({ replacesReservationId: "parent", previousConfirmationCode: "parent", additionalAmountCents: 2000 }) },
    { notes: completedModificationNote("parent", null) },
  ])("excludes non-purchases and changes: %j", patch => {
    expect(verifiedRoomReceipt(paid(patch), proof())).toBeNull();
  });
  it("excludes extras and their tax, preserving the discounted price at checkout, not today's price", () => {
    const config = cloneVenuePricingConfig(PARTY_ROOM_PREVIEW_PRICING);
    config.partyRoomExtras = { bowlingPinCents: 2900, salesTaxBasisPoints: 675 };
    const extras = quotePartyRoomAddons({ bowlingPin: true }, config);
    const total = 13800 + extras.totalCents;
    const booking = paid({ priceCents: total, notes: withPartyRoomPackage(null, extras), gotabSyncStatus: checkoutSyncStatus("paid_matched", total) });
    expect(verifiedRoomReceipt(booking, proof({ total, paymentsList: [{ subtotal: total }] }))?.subtotalCents).toBe(13800);
  });
  it.each([
    null, { status: "OPEN" }, { tabUuid: "different-tab" }, { paymentsList: [] },
    { total: 0 }, { paymentsList: [{ subtotal: 7899 }] },
    { paymentsList: [{ totalAmount: 8000, tipAmount: 200 }] },
    { paymentsList: [{ subtotal: NaN }] },
  ])("requires an actual complete successful payment, not just a closed tab: %j", patch => {
    expect(verifiedRoomReceipt(paid(), patch === null ? null : proof(patch))).toBeNull();
  });
  it("supports split captured payments and keeps receipts free of guest and payment data", () => {
    const value = verifiedRoomReceipt(paid(), proof({ paymentsList: [{ subtotal: 4000 }, { subtotal: 3900 }] }));
    expect(Object.keys(value!).sort()).toEqual(["type", "status", "paymentStatus", "reservationId", "subtotalCents"].sort());
  });
  it("does not treat a paid flag alone as payment verification", () => {
    expect(roomPurchaseCandidate(paid({ gotabSyncStatus: null }))).toBeNull();
    expect(verifiedRoomReceipt(paid(), proof({ paymentsList: [] }))).toBeNull();
  });
});

describe("Google tag setup and scope", () => {
  let target: AdsWindow;
  beforeEach(() => { target = { location: { pathname: "/", search: "?_gl=opaque.linker.value" } } as AdsWindow; });
  it("sets consent and linker before the first config, initializes only once, and preserves _gl verbatim", () => {
    configureRoomAds(target);
    configureRoomAds(target);
    const calls = target.dataLayer!.map(entry => Array.from(entry as ArrayLike<unknown>));
    const linker = calls.findIndex(call => call[0] === "set" && call[1] === "linker");
    const config = calls.findIndex(call => call[0] === "config");
    expect(linker).toBeLessThan(config);
    expect(calls[linker][2]).toEqual({ domains: ["onparbar.com"], accept_incoming: true });
    expect(calls.filter(call => call[0] === "config")).toHaveLength(1);
    expect(calls[0][0]).toBe("consent");
    expect(target.location.search).toBe("?_gl=opaque.linker.value");
  });
  it("reuses the existing gtag function and an already queued destination", () => {
    const tag = vi.fn();
    target.gtag = tag;
    target.dataLayer = [["config", ROOM_ADS_ID]];
    configureRoomAds(target);
    expect(target.gtag).toBe(tag);
    expect(tag.mock.calls.some(call => call[0] === "config")).toBe(false);
  });
  it("does not initialize a tag on decline and withdraws permission if it was previously granted", () => {
    denyRoomAds(target);
    expect(target.dataLayer).toBeUndefined();
    const tag = vi.fn();
    target.gtag = tag;
    configureRoomAds(target);
    denyRoomAds(target);
    expect(tag).toHaveBeenLastCalledWith("consent", "update", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  });
  it.each(["https://preview.example.com", "http://localhost:3000", "https://onpar-bookings.derek-668.workers.dev"])("disables live Google reporting on %s", origin => {
    expect(roomAdsEnabled(origin)).toBe(false);
  });
  it("excludes staff, modification links and shared kiosks", () => {
    expect(isRoomAdsPage("/staff", null)).toBe(false);
    expect(isRoomAdsPage("/modify", null)).toBe(false);
    expect(isRoomAdsPage("/checkin", null)).toBe(false);
    expect(isRoomAdsPage("/buy", null)).toBe(false);
    expect(isRoomAdsPage("/", "buy")).toBe(false);
    expect(isRoomAdsPage("/", "checkin")).toBe(false);
    expect(isRoomAdsPage("/", null)).toBe(true);
    expect(roomAdsEnabled("https://onparbookings.com")).toBe(true);
  });
});
