import { venueDateTimeToUtc } from "@/lib/venue-time";

export const VIP_BOOKING_LEAD_MINUTES = 12 * 60;
export const VIP_RESCHEDULE_LEAD_MINUTES = 24 * 60;

type VipServiceHours = {
  kitchenClosesAt: Date;
  latestStartAt: Date;
};

function dayOfWeek(dayIso: string): number {
  return new Date(`${dayIso}T12:00:00.000Z`).getUTCDay();
}

export function vipServiceHoursForDay(dayIso: string): VipServiceHours {
  const weekday = dayOfWeek(dayIso);
  const isFridayOrSaturday = weekday === 5 || weekday === 6;
  const kitchenClosesAt = isFridayOrSaturday
    ? venueDateTimeToUtc(dayIso, 22, 30)
    : venueDateTimeToUtc(dayIso, 20, 30);

  return {
    kitchenClosesAt,
    latestStartAt: new Date(kitchenClosesAt.getTime() - 2 * 60 * 60_000),
  };
}

export function vipStartPolicyError(
  startsAt: Date,
  dayIso: string,
  options?: {
    now?: Date;
    minimumLeadMinutes?: number;
  },
): string | null {
  const now = options?.now ?? new Date();
  const minimumLeadMinutes =
    options?.minimumLeadMinutes ?? VIP_BOOKING_LEAD_MINUTES;
  const earliestStartAt = new Date(
    now.getTime() + minimumLeadMinutes * 60_000,
  );

  if (startsAt < earliestStartAt) {
    const hours = minimumLeadMinutes / 60;
    return `VIP reservations require at least ${hours} hours of advance notice`;
  }

  if (startsAt > vipServiceHoursForDay(dayIso).latestStartAt) {
    return "Choose a VIP start time that allows the full two-hour seating before the kitchen closes";
  }

  return null;
}

