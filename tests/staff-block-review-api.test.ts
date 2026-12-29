import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), pin: vi.fn(), create: vi.fn(), batch: vi.fn(), checkout: vi.fn() }));
vi.mock("@/lib/staff-request", () => ({ requireStaffApi: mocks.auth }));
vi.mock("@/lib/staff-employees", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/staff-employees")>(), verifyStaffEmployeePin: mocks.pin,
}));
vi.mock("@/lib/booking/staff-walkin", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/booking/staff-walkin")>(),
  createStaffWalkIn: mocks.create, createStaffWalkInBatch: mocks.batch,
}));
vi.mock("@/lib/booking/checkout", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/booking/checkout")>(), bookWithCheckout: mocks.checkout,
}));
import { POST } from "@/app/api/reservations/route";
import { StaffBlockConflictError } from "@/lib/booking/staff-walkin";

const data = { staffWalkIn: true, resourceCode: "P", markPaid: true, employeePin: "0000",
  guestName: "Example", startsAt: "2027-03-05T20:00:00Z", durationMinutes: 60 };
const key = "a".repeat(64);
function send(body: object) {
  return POST(new NextRequest("https://example.com/api/reservations", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
}

beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue(null); mocks.pin.mockReturnValue({name:"Test Employee"}); });

it("rejects staff fields on the public checkout, even with a review key", async () => {
  for (const fields of [{staffWalkIn:true}, {reviewedBlockKey:key}, {confirmConflictStart:true}]) {
    expect((await send({checkout:true, ...fields})).status).toBe(400);
  }
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.checkout).not.toHaveBeenCalled();
});
it("requires a staff session and a valid employee PIN again when approving", async () => {
  mocks.auth.mockResolvedValueOnce(NextResponse.json({}, {status:401}));
  expect((await send({...data, reviewedBlockKey:key})).status).toBe(401);
  mocks.pin.mockReturnValueOnce(null);
  expect((await send({...data, reviewedBlockKey:key})).status).toBe(403);
  expect(mocks.create).not.toHaveBeenCalled();
});
it("returns a conflict for review and attributes the approved request to the verified employee", async () => {
  mocks.create.mockRejectedValueOnce(new StaffBlockConflictError([],key)).mockResolvedValueOnce({reservation:{id:"new"}});
  const first = await send(data);
  expect(first.status).toBe(409);
  expect(await first.json()).toMatchObject({code:"staff_block_conflict",reviewKey:key});
  expect((await send({...data,reviewedBlockKey:key,enteredByEmployeeName:"Other"})).status).toBe(200);
  expect(mocks.create).toHaveBeenLastCalledWith(expect.objectContaining({reviewedBlockKey:key,enteredByEmployeeName:"Test Employee"}));
});
