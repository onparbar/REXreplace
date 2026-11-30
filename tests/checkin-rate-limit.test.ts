import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ lookup: vi.fn().mockResolvedValue({ contact: "3305550100", matches: [], demo: false }), start: vi.fn() }));
vi.mock("@/lib/booking/checkin", () => ({ lookupGuestByContact: mocks.lookup, guestCheckIn: mocks.start, guestCheckInByContact: mocks.start }));
vi.mock("@/lib/booking/fulfill-paid", () => ({ notifyRoomStarted: vi.fn() }));
vi.mock("@/lib/gotab/sync", () => ({ syncGoTabPendingPayments: vi.fn() }));
import { POST } from "@/app/api/checkin/route";

it("allows waiting-room polls without consuming room-start attempts and still limits excess lookups", async () => {
  const request = (action: string) => new NextRequest("https://onparbookings.com/api/checkin", {
    method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": "192.0.2.201" },
    body: JSON.stringify({ action, contact: "3305550100", reservationId: action === "checkin" ? "booking" : undefined }),
  });
  for (let n = 0; n < 60; n++) expect((await POST(request("lookup"))).status).toBe(200);
  expect((await POST(request("lookup"))).status).toBe(429);
  mocks.start.mockRejectedValue(new Error("Test stopped before any Singa request"));
  const response = await POST(request("checkin"));
  expect(response.status).toBe(400);
  expect(mocks.start).toHaveBeenCalledWith({ contact: "3305550100", reservationId: "booking" });
});
