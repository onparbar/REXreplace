import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelUnpaidGoTabCheckout,
  classifyGoTabCheckoutForCancellation,
} from "@/lib/gotab/rest";

const mocks = vi.hoisted(() => ({
  gotabRest: vi.fn(),
  getGoTabConfig: vi.fn(),
}));

vi.mock("@/lib/gotab/client", () => ({ gotabRest: mocks.gotabRest }));
vi.mock("@/lib/gotab/config", () => ({
  getGoTabConfig: mocks.getGoTabConfig,
}));

describe("GoTab abandoned checkout cancellation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getGoTabConfig.mockReturnValue({ locationUuid: "location" });
  });

  it("classifies only an open unpaid balance as voidable", () => {
    expect(
      classifyGoTabCheckoutForCancellation(
        { status: "OPEN", total: 100, balanceDue: 100, payments: [] },
        100,
      ),
    ).toBe("voidable");
    expect(
      classifyGoTabCheckoutForCancellation(
        { status: "CLOSED", total: 0, balanceDue: 0, payments: [] },
        100,
      ),
    ).toBe("already_voided");
    expect(
      classifyGoTabCheckoutForCancellation(
        {
          status: "OPEN",
          total: 100,
          balanceDue: 100,
          payments: [{ status: "DECLINED", xCcDigits: "1234" }],
        },
        100,
      ),
    ).toBe("voidable");
  });

  it("refuses to cancel a tab with a payment or paid closed total", () => {
    expect(
      classifyGoTabCheckoutForCancellation(
        {
          status: "OPEN",
          total: 100,
          balanceDue: 100,
          payments: [{ status: "PENDING", totalAmount: 100 }],
        },
        100,
      ),
    ).toBe("payment_detected");
    expect(
      classifyGoTabCheckoutForCancellation(
        { status: "CLOSED", total: 100, balanceDue: 0, payments: [] },
        100,
      ),
    ).toBe("payment_detected");
    expect(
      classifyGoTabCheckoutForCancellation(
        {
          status: "CLOSED",
          xTotal: 100,
          balanceDue: 0,
          payments: [{ amount: 100, transactionType: "SALE" }],
        },
        100,
      ),
    ).toBe("payment_detected");
  });

  it("cancels an unpaid tab and verifies the resulting zero balance", async () => {
    mocks.gotabRest
      .mockResolvedValueOnce({
        data: {
          tabUuid: "tab-unpaid",
          status: "OPEN",
          total: 100,
          balanceDue: 100,
          payments: [],
        },
      })
      .mockResolvedValueOnce({
        data: {
          tabUuid: "tab-unpaid",
          status: "OPEN",
          total: 100,
          balanceDue: 100,
          payments: [],
        },
      })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        data: {
          tabUuid: "tab-unpaid",
          status: "CLOSED",
          total: 0,
          balanceDue: 0,
          payments: [],
        },
      });

    await expect(
      cancelUnpaidGoTabCheckout("tab-unpaid", 100),
    ).resolves.toMatchObject({ outcome: "voided" });
    expect(mocks.gotabRest).toHaveBeenNthCalledWith(
      3,
      "/loc/location/tabs/tab-unpaid/cancel",
      {
        method: "POST",
        body: JSON.stringify({ reason: "Abandoned reservation checkout" }),
      },
    );
  });

  it("does not call cancel when payment activity is present", async () => {
    mocks.gotabRest.mockResolvedValueOnce({
      data: {
        tabUuid: "tab-paying",
        status: "OPEN",
        total: 100,
        balanceDue: 100,
        payments: [{ status: "PENDING", totalAmount: 100 }],
      },
    });

    await expect(
      cancelUnpaidGoTabCheckout("tab-paying", 100),
    ).resolves.toMatchObject({ outcome: "payment_detected" });
    expect(mocks.gotabRest).toHaveBeenCalledTimes(1);
  });

  it("stops when payment activity appears on the pre-cancel recheck", async () => {
    mocks.gotabRest
      .mockResolvedValueOnce({
        data: {
          tabUuid: "tab-paying",
          status: "OPEN",
          total: 100,
          balanceDue: 100,
          payments: [],
        },
      })
      .mockResolvedValueOnce({
        data: {
          tabUuid: "tab-paying",
          status: "OPEN",
          total: 100,
          balanceDue: 100,
          payments: [{ status: "PENDING", totalAmount: 100 }],
        },
      });

    await expect(
      cancelUnpaidGoTabCheckout("tab-paying", 100),
    ).resolves.toMatchObject({ outcome: "payment_detected" });
    expect(mocks.gotabRest).toHaveBeenCalledTimes(2);
  });

  it("waits for GoTab to expose the completed cancellation", async () => {
    const openTab = {
      data: {
        tabUuid: "tab-eventual",
        status: "OPEN",
        total: 100,
        balanceDue: 100,
        payments: [],
      },
    };
    mocks.gotabRest
      .mockResolvedValueOnce(openTab)
      .mockResolvedValueOnce(openTab)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(openTab)
      .mockResolvedValueOnce({
        data: {
          tabUuid: "tab-eventual",
          status: "CLOSED",
          total: 0,
          balanceDue: 0,
          payments: [],
        },
      });

    await expect(
      cancelUnpaidGoTabCheckout("tab-eventual", 100),
    ).resolves.toMatchObject({ outcome: "voided" });
    expect(mocks.gotabRest).toHaveBeenCalledTimes(5);
  });
});
