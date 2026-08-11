import "server-only";

import { resourceByCode } from "@/lib/constants";
import {
  demoListReservationsInRange,
} from "@/lib/reservations/demo-store";
import { fetchReservationsForVenueRange } from "@/lib/supabase/reservation-queries";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { Reservation } from "@/lib/types/reservation";
import { operatingDayInVenue, VENUE_TIMEZONE } from "@/lib/venue-time";
import { parseVipPackage, type VipPackageLineItem } from "@/lib/vip-package";

type PrepItem = {
  code: string;
  label: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
};

type KitchenPrepTotal = {
  code: string;
  label: string;
  quantity: number;
  reservationCount: number;
};

function itemForFeed(item: VipPackageLineItem): PrepItem {
  return {
    code: item.code,
    label: item.label,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    totalCents: item.totalCents,
  };
}

function aggregatePrepItems(items: VipPackageLineItem[]): PrepItem[] {
  const byCode = new Map<string, PrepItem>();
  for (const item of items) {
    const current = byCode.get(item.code);
    byCode.set(item.code, {
      code: item.code,
      label: item.label,
      quantity: (current?.quantity ?? 0) + item.quantity,
      unitPriceCents: item.unitPriceCents,
      totalCents: (current?.totalCents ?? 0) + item.totalCents,
    });
  }
  return [...byCode.values()].sort((a, b) => a.label.localeCompare(b.label));
}

function activePaidVip(reservation: Reservation): boolean {
  return (
    reservation.bookingType === "vip" &&
    reservation.paymentStatus === "paid" &&
    ["confirmed", "checked_in"].includes(reservation.status)
  );
}

export async function buildVipPrepFeed(from: string, to: string) {
  const afterToDate = new Date(`${to}T12:00:00Z`);
  afterToDate.setUTCDate(afterToDate.getUTCDate() + 1);
  const afterTo = afterToDate.toISOString().slice(0, 10);
  const reservations = (
    isSupabaseConfigured()
      ? await fetchReservationsForVenueRange(from, afterTo)
      : demoListReservationsInRange(from, afterTo)
  ).filter(
    (reservation) =>
      activePaidVip(reservation) &&
      operatingDayInVenue(reservation.startsAt) >= from &&
      operatingDayInVenue(reservation.startsAt) <= to,
  );

  const rows = reservations.map((reservation) => {
    const vipPackage = parseVipPackage(reservation.vipAddon);
    const items = vipPackage?.items ?? [];
    const foodPrep = aggregatePrepItems(
      items.filter(
        (item) => item.category === "platter" || item.category === "dessert",
      ),
    );
    const extras = items
      .filter(
        (item) => item.category !== "platter" && item.category !== "dessert",
      )
      .map(itemForFeed);
    const resource = resourceByCode(reservation.resourceCode);

    return {
      id: reservation.id,
      confirmationCode: reservation.confirmationCode,
      operatingDate: operatingDayInVenue(reservation.startsAt),
      resource: {
        code: reservation.resourceCode,
        name: resource?.name ?? reservation.resourceName,
      },
      eventName: `${reservation.guestName} VIP`,
      guestName: reservation.guestName,
      partySize: reservation.partySize,
      startAt: reservation.startsAt,
      endAt: reservation.endsAt,
      status: reservation.status,
      package: vipPackage
        ? {
            minimumSpendCents: vipPackage.minimumSpendCents,
            spendSubtotalCents:
              vipPackage.spendSubtotalCents ?? vipPackage.totalCents,
            taxableSubtotalCents:
              vipPackage.taxableSubtotalCents ?? vipPackage.totalCents,
            salesTaxCents: vipPackage.salesTaxCents ?? 0,
            gratuityCents: vipPackage.gratuityCents ?? 0,
            totalCents: vipPackage.totalCents,
          }
        : null,
      foodPrep,
      extras,
      updatedAt: reservation.updatedAt,
    };
  });

  const totalsByDay = new Map<string, Map<string, KitchenPrepTotal>>();
  for (const row of rows) {
    const dayTotals = totalsByDay.get(row.operatingDate) ?? new Map();
    for (const item of row.foodPrep) {
      const current = dayTotals.get(item.code);
      dayTotals.set(item.code, {
        code: item.code,
        label: item.label,
        quantity: (current?.quantity ?? 0) + item.quantity,
        reservationCount: (current?.reservationCount ?? 0) + 1,
      });
    }
    totalsByDay.set(row.operatingDate, dayTotals);
  }

  return {
    from,
    to,
    timeZone: VENUE_TIMEZONE,
    generatedAt: new Date().toISOString(),
    reservationCount: rows.length,
    reservations: rows,
    kitchenPrep: [...totalsByDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([operatingDate, totals]) => ({
        operatingDate,
        items: [...totals.values()].sort((a, b) =>
          a.label.localeCompare(b.label),
        ),
      })),
  };
}
