import { beforeEach, describe, expect, it, vi } from "vitest";
import { reservation } from "./support/reservation";
import {
  buildVipPackage,
  buildVipPackageIncrease,
  encodeVipPackage,
  EVENT_HOST_VIP_CATALOG_SNAPSHOT,
  vipPackageToRequest,
} from "@/lib/vip-package";
import { encodePendingModification } from "@/lib/reservations/modification-metadata";

const mocks = vi.hoisted(() => ({
  current: null as ReturnType<typeof reservation> | null,
  sendSms: vi.fn(),
  sendEmail: vi.fn(),
  demoDeleteReservation: vi.fn(),
}));

vi.mock("@/lib/supabase/env", () => ({
  isSupabaseConfigured: () => false,
}));
vi.mock("@/lib/reservations/demo-store", () => ({
  demoGetReservation: (id: string) =>
    mocks.current?.id === id ? mocks.current : null,
  demoUpdateReservation: (
    id: string,
    patch: Partial<ReturnType<typeof reservation>>,
  ) => {
    if (mocks.current?.id !== id) return null;
    mocks.current = { ...mocks.current, ...patch };
    return mocks.current;
  },
  demoDeleteReservation: mocks.demoDeleteReservation,
}));
vi.mock("@/lib/sms/twilio", () => ({ sendSms: mocks.sendSms }));
vi.mock("@/lib/email/send", () => ({
  sendBookingConfirmationEmail: mocks.sendEmail,
}));
vi.mock("@/lib/booking/owner-booking-notification", () => ({
  notifyOwnerOfPaidBooking: vi.fn(),
}));

import { notifyBookingPaid } from "@/lib/booking/fulfill-paid";

describe("paid VIP add-on fulfillment", () => {
  beforeEach(() => {
    mocks.sendSms.mockReset().mockResolvedValue(true);
    mocks.sendEmail.mockReset().mockResolvedValue({ sent: true });
    mocks.demoDeleteReservation.mockReset();
  });

  it("updates the same reservation exactly once after payment", async () => {
    const currentPackage = buildVipPackage(
      {
        foodItems: [],
        dessertQuantity: 0,
        miniGolfQuantity: 0,
        drinkCardCents: 50_000,
      },
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    const nextRequest = vipPackageToRequest(currentPackage);
    nextRequest.foodItems = [{ code: "wings", quantity: 1 }];
    const increase = buildVipPackageIncrease(
      currentPackage,
      nextRequest,
      EVENT_HOST_VIP_CATALOG_SNAPSHOT,
    );
    const id = "original-vip";
    mocks.current = reservation({
      id,
      bookingType: "vip",
      resourceCode: "VIPL",
      resourceName: "VIP 2",
      durationMinutes: 120,
      vipAddon: encodeVipPackage(currentPackage),
      priceCents: currentPackage.totalCents,
      notes: encodePendingModification({
        replacesReservationId: id,
        previousConfirmationCode: "VIPL-1234567",
        previousReservationToken: "modify-token",
        additionalAmountCents: increase.additionalAmountCents,
        modificationKind: "vip_addons",
        nextVipAddon: encodeVipPackage(increase.package),
        nextTotalCents: increase.package.totalCents,
        addedItems: increase.addedItems,
      }),
    });

    await notifyBookingPaid(id, "https://booking.example");

    expect(mocks.current?.id).toBe(id);
    expect(mocks.current?.vipAddon).toBe(encodeVipPackage(increase.package));
    expect(mocks.current?.priceCents).toBe(increase.package.totalCents);
    expect(mocks.current?.notes).toBeNull();
    expect(mocks.demoDeleteReservation).not.toHaveBeenCalled();
    expect(mocks.sendSms).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    expect(mocks.sendSms).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });
});
