import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";
import { createDepositTab } from "@/lib/gotab/rest";
import { reservation } from "./support/reservation";
import { tabSatisfiesReservationPayment } from "@/lib/gotab/sync";
import {
  buildVipPackage,
  encodeVipPackage,
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
} from "@/lib/vip-package";

const mocks = vi.hoisted(() => ({
  gotabRest: vi.fn(),
  resolveGoTabMap: vi.fn(),
  getGoTabConfig: vi.fn(),
}));

vi.mock("@/lib/gotab/client", () => ({ gotabRest: mocks.gotabRest }));
vi.mock("@/lib/gotab/map-resolver", () => ({
  resolveGoTabMap: mocks.resolveGoTabMap,
}));
vi.mock("@/lib/gotab/config", () => ({
  getGoTabConfig: mocks.getGoTabConfig,
}));

describe("GoTab VIP add-on checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getGoTabConfig.mockReturnValue({
      locationUuid: "location",
      notesPlatformKey: "onpar_reservations",
    });
    mocks.resolveGoTabMap.mockResolvedValue({
      productMap: {
        VIPL: { productUuid: "vip-product", depositProductUuid: "vip-deposit" },
        P: { productUuid: "prime-product", depositProductUuid: "prime-deposit" },
      },
      depositSpotUuid: "deposit-spot",
    });
    mocks.gotabRest.mockResolvedValue({
      data: { tabUuid: "tab-vip-addons", href: "https://gotab.io/pay" },
    });
  });

  it("labels the exact additions and charges only the incremental total", async () => {
    const vip = reservation({
      bookingType: "vip",
      resourceCode: "VIPL",
      resourceName: "VIP 2",
      notes: encodePendingModification({
        replacesReservationId: "original-vip",
        previousConfirmationCode: "VIPL-7654321",
        additionalAmountCents: 15_210,
        modificationKind: "vip_addons",
        nextVipAddon: "vip-package:{}",
        nextTotalCents: 78_585,
        addedItems: [
          {
            code: "wings",
            label: "Wings",
            quantity: 1,
            totalCents: 12_000,
          },
        ],
      }),
    });

    await createDepositTab(vip, 15_210, vip.guestPhone ?? undefined);

    const [, init] = mocks.gotabRest.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      name: string;
      items: Array<{
        name: string;
        unitPrice: number;
        notes: Record<string, Record<string, unknown>>;
      }>;
    };
    expect(body.name).toContain("VIP add-ons");
    expect(body.items[0].name).toContain("1x Wings");
    expect(body.items[0].unitPrice).toBe(15_210);
    expect(body.items[0].notes.onpar_reservations).toMatchObject({
      change_type: "vip_addons",
      vip_additions: "1x Wings",
      additional_amount_cents: 15_210,
    });
  });

  it("sends the full VIP package, sales tax, and gratuity total to GoTab", async () => {
    const vipPackage = buildVipPackage(
      {
        foodItems: [],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 50_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    const vip = reservation({
      bookingType: "vip",
      resourceCode: "VIPL",
      resourceName: "VIP 2",
      priceCents: vipPackage.totalCents,
      vipAddon: encodeVipPackage(vipPackage),
    });

    await createDepositTab(
      vip,
      vipPackage.totalCents,
      vip.guestPhone ?? undefined,
    );

    const [, init] = mocks.gotabRest.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      items: Array<{
        name: string;
        unitPrice: number;
        notes: Record<string, Record<string, unknown>>;
      }>;
    };
    expect(body.items[0].unitPrice).toBe(63_375);
    expect(body.items[0].name).toContain("$500.00 package");
    expect(body.items[0].name).toContain("$33.75 tax");
    expect(body.items[0].name).toContain("$100.00 gratuity");
    expect(body.items[0].notes.onpar_reservations.vip_pricing).toContain(
      "Total: $633.75",
    );
  });

  it("does not fulfill a closed VIP add-on tab with an insufficient payment", () => {
    const vip = reservation({
      bookingType: "vip",
      gotabTabUuid: "tab-vip-addons",
      notes: encodePendingModification({
        replacesReservationId: "original-vip",
        previousConfirmationCode: "VIPL-7654321",
        additionalAmountCents: 15_210,
        modificationKind: "vip_addons",
        nextVipAddon: "vip-package:{}",
        nextTotalCents: 78_585,
      }),
    });

    expect(
      tabSatisfiesReservationPayment(vip, {
        tabUuid: "tab-vip-addons",
        status: "CLOSED",
        paymentsList: [{ totalAmount: 15_209, last4: "1234" }],
      }),
    ).toBe(false);
    expect(
      tabSatisfiesReservationPayment(vip, {
        tabUuid: "tab-vip-addons",
        status: "CLOSED",
        paymentsList: [{ totalAmount: 15_210, last4: "1234" }],
      }),
    ).toBe(true);
    expect(
      tabSatisfiesReservationPayment(vip, {
        tabUuid: "prior-vip-payment",
        status: "CLOSED",
        paymentsList: [{ totalAmount: 99_999, last4: "1234" }],
      }),
    ).toBe(false);
  });

  it("passes an exact custom karaoke charge through to GoTab", async () => {
    const karaoke = reservation({
      resourceCode: "P",
      resourceName: "Prime",
      priceCents: 7_900,
    });

    await createDepositTab(karaoke, 4_321, karaoke.guestPhone ?? undefined);

    const [, init] = mocks.gotabRest.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      items: Array<{ unitPrice: number }>;
    };
    expect(body.items[0].unitPrice).toBe(4_321);
  });
});
