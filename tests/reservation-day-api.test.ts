import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { reservation } from "./support/reservation";
import { paymentConfirmationKind, paymentIsFulfilled } from "@/lib/gotab/payment-confirmation";
import { encodePendingKioskExtension, completedKioskExtensionNote } from "@/lib/reservations/kiosk-extension-metadata";

const calls = vi.hoisted(() => ({ authorize: vi.fn(), options: vi.fn(), checkout: vi.fn() }));
vi.mock("@/lib/booking/reservation-day-extension", () => ({ authorizeReservationDayLink: calls.authorize,
  getReservationDayExtensionOptions: calls.options, createReservationDayCheckout: calls.checkout }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: () => ({ allowed: true }) }));
import { GET, POST } from "@/app/api/add-time/route";

beforeEach(() => {
  vi.clearAllMocks();
  calls.authorize.mockResolvedValue(reservation());
  calls.options.mockResolvedValue({ choices: [], resumeUrl: null });
  calls.checkout.mockResolvedValue("https://onparbookings.com/api/gotab/checkout?id=receipt&token=secret");
});
describe("booking-specific day-of checkout API", () => {
  it("loads availability without creating a checkout or sending a payment-link SMS", async () => {
    const response = await GET(new NextRequest("https://onparbookings.com/api/add-time?id=booking&token=link-token"));
    expect(response.status).toBe(200);
    expect(calls.authorize).toHaveBeenCalledWith("booking", "link-token");
    expect(calls.checkout).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("returns the protected custom GoTab URL for direct navigation", async () => {
    const response = await POST(new NextRequest("https://onparbookings.com/api/add-time", { method: "POST", headers: { Origin: "https://onparbookings.com", "Content-Type": "application/json" }, body: JSON.stringify({ id: "booking", token: "link-token", hours: 1, priceCents: 1, resourceCode: "DI" }) }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ payUrl: "https://onparbookings.com/api/gotab/checkout?id=receipt&token=secret" });
    expect(calls.checkout).toHaveBeenCalledWith(expect.objectContaining({ id: "reservation-1" }), 1);
  });
  it("rejects cross-origin checkouts, fake tokens, and invalid increments", async () => {
    for (const hours of [0, 0.5, 4]) {
      const response = await POST(new NextRequest("https://onparbookings.com/api/add-time", { method: "POST", headers: { Origin: "https://onparbookings.com", "Content-Type": "application/json" }, body: JSON.stringify({ id: "booking", token: "token", hours }) }));
      expect(response.status).toBe(400);
    }
    expect((await POST(new NextRequest("https://onparbookings.com/api/add-time", { method: "POST", headers: { Origin: "https://other.example" } }))).status).toBe(403);
    calls.authorize.mockRejectedValueOnce(new Error("Invalid token"));
    expect((await GET(new NextRequest("https://onparbookings.com/api/add-time?id=fake&token=fake"))).status).toBe(409);
    expect(calls.checkout).not.toHaveBeenCalled();
  });
  it("does not report successful fulfillment before a paid extension is applied", () => {
    const child = reservation({ notes: encodePendingKioskExtension({ sourceReservationId: "source", sourceSessionId: "reservation-day", durationMinutes: 60 }) });
    expect(paymentConfirmationKind(child)).toBe("prepaid-extension");
    expect(paymentIsFulfilled(child)).toBe(false);
    const finished = { ...child, notes: completedKioskExtensionNote("source"), gotabSyncStatus: "reservation_day_extension_applied" };
    expect(paymentConfirmationKind(finished)).toBe("prepaid-extension");
    expect(paymentIsFulfilled(finished)).toBe(true);
  });
});
