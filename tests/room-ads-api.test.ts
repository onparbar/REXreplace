import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { reservation } from "./support/reservation";
import { checkoutSyncStatus } from "@/lib/gotab/checkout-state";

const mocks = vi.hoisted(() => ({ load: vi.fn(), graph: vi.fn(), configured: true }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => mocks.configured }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.load }) }) }) }) }));
vi.mock("@/lib/reservations/map", () => ({ rowToReservation: (value: unknown) => value }));
vi.mock("@/lib/gotab/client", () => ({ gotabGraphQL: mocks.graph }));
vi.mock("@/lib/gotab/config", () => ({ getGoTabConfig: () => ({ locationUuid: "location-1" }) }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: () => ({ allowed: true }) }));
import { POST } from "@/app/api/ads/room-receipt/route";

function request(body: object = { id: "reservation-1", token: "modify-token" }) {
  return new NextRequest("https://onparbookings.com/api/ads/room-receipt", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured = true;
  mocks.load.mockResolvedValue({ data: reservation({ gotabTabUuid: "tab-1", gotabSyncStatus: checkoutSyncStatus("paid_matched", 7900) }), error: null });
  mocks.graph.mockResolvedValue({ location: { tabs: { nodes: [{ tabUuid: "tab-1", status: "CLOSED", total: 7900, paymentsList: [{ subtotal: 7900 }] }] } } });
});

it("returns an authenticated, no-store sanitized receipt using only SUCCESS payment records", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ receipt: { type: "party_room", status: "confirmed", paymentStatus: "paid", reservationId: "reservation-1", subtotalCents: 7900 }, retryable: false });
  expect(mocks.graph).toHaveBeenCalledWith(expect.any(String), { locationUuid: "location-1", tabsCondition: { tabUuid: "tab-1" }, paymentsListCondition: { status: "SUCCESS" } });
});
it("cannot be tricked by a payment=complete URL or browser-provided amount", async () => {
  mocks.load.mockResolvedValue({ data: reservation({ status: "pending_payment", paymentStatus: "pending" }), error: null });
  const response = await POST(request({ id: "reservation-1", token: "modify-token", payment: "complete", subtotalCents: 100000 }));
  expect((await response.json()).receipt).toBeNull();
  expect(mocks.graph).not.toHaveBeenCalled();
});
it("rejects an incorrect private token without contacting GoTab", async () => {
  expect((await POST(request({ id: "reservation-1", token: "wrong" }))).status).toBe(404);
  expect(mocks.graph).not.toHaveBeenCalled();
});
it("fails closed for demo storage and provider errors without changing a reservation", async () => {
  mocks.configured = false;
  expect((await (await POST(request())).json()).receipt).toBeNull();
  expect(mocks.load).not.toHaveBeenCalled();
  mocks.configured = true;
  mocks.graph.mockRejectedValue(new Error("Provider unavailable: private details"));
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ receipt: null, retryable: true });
});
