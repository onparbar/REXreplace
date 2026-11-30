import { KARAOKE_DEFAULT_BOOKING_HOURS, RESOURCES } from "@/lib/constants";
import { bookingSavingsCents, displayBookingTotalCents, displayHourlyRateCents } from "@/lib/pricing";
import type { VenuePricingConfig } from "@/lib/pricing-config";
import { availableSlotsForResource, nextAvailableSlotForResource } from "@/lib/reservations/availability";
import type { Reservation } from "@/lib/types/reservation";

export const KIOSK_ROOM_SEARCH_DAYS = 7;

export type KioskRoomChoice = {
  resourceCode: string;
  hourlyRateCents: number;
  durationMinutes?: number;
  totalCents?: number;
  savingsCents?: number;
  nextAvailable: { date: string; startsAt: string; label: string } | null;
};

export function sortKioskRoomChoices(rooms: KioskRoomChoice[]): KioskRoomChoice[] {
  return [...rooms].sort((a, b) => {
    if (!a.nextAvailable || !b.nextAvailable) return Number(!a.nextAvailable) - Number(!b.nextAvailable);
    const timeOrder = a.nextAvailable.startsAt.localeCompare(b.nextAvailable.startsAt);
    const priceOrder = b.hourlyRateCents - a.hourlyRateCents;
    return timeOrder || priceOrder;
  });
}

export function nextKioskRoomChoices(day: string, existing: Reservation[], pricing: VenuePricingConfig): KioskRoomChoice[] {
  return sortKioskRoomChoices(RESOURCES.filter(room => room.bookingType === "karaoke").map(room => {
    const durationMinutes = KARAOKE_DEFAULT_BOOKING_HOURS * 60;
    const todaySlot = availableSlotsForResource(day, room.code, durationMinutes, existing)[0];
    const nextAvailable = todaySlot
      ? { ...todaySlot, date: day }
      : nextAvailableSlotForResource(day, KIOSK_ROOM_SEARCH_DAYS - 1, room.code, durationMinutes, existing);
    return {
      resourceCode: room.code,
      hourlyRateCents: displayHourlyRateCents(room, nextAvailable?.date ?? day, pricing),
      durationMinutes,
      totalCents: displayBookingTotalCents(room, nextAvailable?.date ?? day, KARAOKE_DEFAULT_BOOKING_HOURS, pricing),
      savingsCents: bookingSavingsCents(room, nextAvailable?.date ?? day, KARAOKE_DEFAULT_BOOKING_HOURS, pricing),
      nextAvailable,
    };
  }));
}
