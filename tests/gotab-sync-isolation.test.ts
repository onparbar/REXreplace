import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Reservation } from "@/lib/types/reservation";
import type { GoTabTabNode } from "@/lib/gotab/tabs";
import { reservation } from "./support/reservation";

const mocks = vi.hoisted(() => ({ rows: [] as Reservation[], tabs: [] as GoTabTabNode[], notify: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => false }));
vi.mock("@/lib/reservations/demo-store", () => ({
  demoListAllReservations: () => mocks.rows,
  demoListReservations: () => mocks.rows,
  demoUpdateReservation: (id: string, patch: Partial<Reservation>) => {
    mocks.rows = mocks.rows.map(row => row.id === id ? { ...row, ...patch } : row);
    return mocks.rows.find(row => row.id === id);
  },
}));
vi.mock("@/lib/booking/fulfill-paid", () => ({ notifyBookingPaid: mocks.notify }));
vi.mock("@/lib/gotab/map-resolver", () => ({ resolveGoTabMap: async () => ({ productMap: {} }) }));
vi.mock("@/lib/gotab/tabs", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/gotab/tabs")>(),
  fetchTabsForFiscalDay: async () => mocks.tabs,
}));
import { syncGoTabForDay, syncGoTabPendingPayments } from "@/lib/gotab/sync";

afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LOCATION_UUID", "test-location");
  vi.stubEnv("API_ACCESS_ID", "test-id");
  vi.stubEnv("API_ACCESS_SECRET", "test-secret");
  mocks.rows = [1, 2, 3].map(n => reservation({ id: `booking-${n}`, confirmationCode: `VIPL-123456${n}`,
    bookingType: "vip", resourceCode: "VIPL", guestName: "Same VIP Guest", status: "pending_payment", paymentStatus: "pending",
    gotabTabUuid: `checkout-${n}`, gotabDepositTabUuid: `checkout-${n}`, priceCents: 106_470,
    gotabSyncStatus: "checkout_created|checkout_amount_cents=106470", startsAt: `2026-12-15T${10 + n * 3}:00:00Z`,
  }));
  mocks.tabs = [{ tabUuid: "checkout-3", name: "Same VIP Guest · VIP 2", status: "CLOSED", total: 106_470,
    paymentsList: [{ totalAmount: 106_470 }] }];
});

it("does not cascade one payment across three same-name VIP checkouts on repeated reconciliation", async () => {
  for (let cycle = 0; cycle < 5; cycle++) await syncGoTabPendingPayments();
  expect(mocks.rows.map(row => [row.paymentStatus, row.gotabTabUuid])).toEqual([
    ["pending", "checkout-1"], ["pending", "checkout-2"], ["paid", "checkout-3"],
  ]);
  expect(mocks.notify).toHaveBeenCalledTimes(1);
  expect(mocks.notify).toHaveBeenCalledWith("booking-3", undefined);
});

it("keeps exact ownership when paid and unpaid tabs arrive in either order during calendar sync", async () => {
  mocks.tabs.push({ tabUuid: "checkout-1", name: "Same VIP Guest · VIP 2", status: "OPEN", total: 106_470, paymentsList: [] });
  await syncGoTabForDay("2026-12-15");
  mocks.tabs.reverse();
  await syncGoTabForDay("2026-12-15");
  expect(mocks.rows.map(row => [row.paymentStatus, row.gotabTabUuid])).toEqual([
    ["pending", "checkout-1"], ["pending", "checkout-2"], ["paid", "checkout-3"],
  ]);
  expect(mocks.notify).toHaveBeenCalledTimes(1);
});

it("does not trust previously corrupted tab links when their original checkouts differ", async () => {
  mocks.rows = mocks.rows.map(row => ({ ...row, gotabTabUuid: "checkout-3" }));
  await syncGoTabPendingPayments();
  expect(mocks.rows.map(row => row.paymentStatus)).toEqual(["pending", "pending", "paid"]);
  expect(mocks.notify).toHaveBeenCalledTimes(1);
});

it("allows two separately paid same-name bookings without suppressing a legitimate second payment", async () => {
  mocks.tabs.push({ ...mocks.tabs[0], tabUuid: "checkout-2" });
  await syncGoTabPendingPayments();
  expect(mocks.rows.map(row => row.paymentStatus)).toEqual(["pending", "paid", "paid"]);
  expect(mocks.notify).toHaveBeenCalledTimes(2);
});
