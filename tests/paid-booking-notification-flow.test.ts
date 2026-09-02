import { beforeEach, describe, expect, it, vi } from "vitest";
import { reservation } from "./support/reservation";

const mocks = vi.hoisted(() => ({
  current: null as ReturnType<typeof reservation> | null,
  sendSms: vi.fn(),
  notifyOwner: vi.fn(),
}));

vi.mock("@/lib/supabase/env", () => ({
  isSupabaseConfigured: () => false,
}));
vi.mock("@/lib/reservations/demo-store", () => ({
  demoGetReservation: (id: string) =>
    mocks.current?.id === id ? mocks.current : null,
  demoUpdateReservation: vi.fn(),
  demoDeleteReservation: vi.fn(),
}));
vi.mock("@/lib/sms/twilio", () => ({ sendSms: mocks.sendSms }));
vi.mock("@/lib/email/send", () => ({
  sendBookingConfirmationEmail: vi.fn(),
}));
vi.mock("@/lib/booking/owner-booking-notification", () => ({
  notifyOwnerOfPaidBooking: mocks.notifyOwner,
}));

import { notifyBookingPaid } from "@/lib/booking/fulfill-paid";

describe("paid booking fulfillment owner alert", () => {
  beforeEach(() => {
    mocks.sendSms.mockReset().mockResolvedValue(true);
    mocks.notifyOwner.mockReset().mockResolvedValue({ status: "sent" });
    mocks.current = reservation({
      gotabTabUuid: "gotab-tab-123",
      gotabSyncStatus: "paid_matched;checkout_amount_cents=7900",
    });
  });

  it("alerts the owner when a standard customer booking is paid", async () => {
    await notifyBookingPaid(mocks.current!.id, "https://onparbookings.com");

    expect(mocks.sendSms).toHaveBeenCalledTimes(1);
    expect(mocks.notifyOwner).toHaveBeenCalledTimes(1);
    expect(mocks.notifyOwner).toHaveBeenCalledWith({
      reservation: expect.objectContaining({
        id: mocks.current!.id,
        paymentStatus: "paid",
        status: "confirmed",
        gotabTabUuid: "gotab-tab-123",
      }),
      appOrigin: "https://onparbookings.com",
    });
  });

  it("still alerts the owner when the guest has no SMS number", async () => {
    mocks.current = reservation({
      guestPhone: null,
      gotabTabUuid: "gotab-tab-456",
      gotabSyncStatus: "paid_matched;checkout_amount_cents=7900",
    });

    await notifyBookingPaid(mocks.current.id, "https://onparbookings.com");

    expect(mocks.sendSms).not.toHaveBeenCalled();
    expect(mocks.notifyOwner).toHaveBeenCalledTimes(1);
  });
});
