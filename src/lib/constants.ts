export const VENUE_NAME = "On Par Entertainment";
export const VENUE_ADDRESS = "4464 Indian Ripple Rd, Beavercreek, OH 45440";
export const VENUE_PHONE = "(937) 705-6024";
export const VENUE_HOME_URL = "https://onparbar.com";
export const VENUE_LOGO_URL = "/images/on-par-logo.png";
export const VENUE_HERO_URL = "/images/customer-karaoke-hero.jpg";
export const KARAOKE_MAX_BOOKING_HOURS = 3;
export const KARAOKE_DEFAULT_BOOKING_HOURS = 2;
export const STAFF_VIP_MAX_BOOKING_HOURS = 6;

export type ResourceDef = {
  code: string;
  name: string;
  /** Label on public booking (e.g. VIP 1 / VIP 2 on REX). */
  publicName?: string;
  bookingType: "karaoke" | "vip";
  capacityMax: number;
  capacityMin: number;
  minHours: number;
  maxHours: number;
  hourlyRateCents: number;
  sortOrder: number;
  /** Package card image. */
  imageUrl?: string;
  /** CSS gradient fallback when imageUrl is absent */
  imageGradient?: string;
};

export function staffBookingDurationRange(resource: ResourceDef): {
  minHours: number;
  maxHours: number;
} {
  return {
    minHours: resource.minHours,
    maxHours:
      resource.bookingType === "vip"
        ? STAFF_VIP_MAX_BOOKING_HOURS
        : resource.maxHours,
  };
}

export function staffBookingDurationRangeForResources(
  resources: ResourceDef[],
): { minHours: number; maxHours: number } | null {
  if (resources.length === 0) return null;

  const ranges = resources.map(staffBookingDurationRange);
  return {
    minHours: Math.max(...ranges.map((range) => range.minHours)),
    maxHours: Math.min(...ranges.map((range) => range.maxHours)),
  };
}
/** In-app catalog when Supabase is not configured (demo mode). */
export const RESOURCES: ResourceDef[] = [
  {
    code: "DI",
    name: "Disco Inferno",
    bookingType: "karaoke",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 1,
    maxHours: KARAOKE_MAX_BOOKING_HOURS,
    hourlyRateCents: 3900,
    sortOrder: 10,
    imageUrl: "/images/disco-inferno.jpg",
    imageGradient: "linear-gradient(135deg, #1a0a2e 0%, #ff6b9d 50%, #feca57 100%)",
  },
  {
    code: "GR",
    name: "The Gem Room",
    bookingType: "karaoke",
    capacityMax: 18,
    capacityMin: 1,
    minHours: 1,
    maxHours: KARAOKE_MAX_BOOKING_HOURS,
    hourlyRateCents: 3900,
    sortOrder: 20,
    imageUrl: "/images/gem-room.jpg",
    imageGradient: "linear-gradient(135deg, #0f2027 0%, #2c5364 50%, #7dd3fc 100%)",
  },
  {
    code: "OR",
    name: "The Ocean Room",
    bookingType: "karaoke",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 1,
    maxHours: KARAOKE_MAX_BOOKING_HOURS,
    hourlyRateCents: 3500,
    sortOrder: 30,
    imageUrl: "/images/ocean-room.jpg",
    imageGradient: "linear-gradient(135deg, #0c1445 0%, #1e6f9f 60%, #7fdbff 100%)",
  },
  {
    code: "P",
    name: "The Prime",
    bookingType: "karaoke",
    capacityMax: 14,
    capacityMin: 1,
    minHours: 1,
    maxHours: KARAOKE_MAX_BOOKING_HOURS,
    hourlyRateCents: 3500,
    sortOrder: 40,
    imageUrl: "/images/prime-room.jpg",
    imageGradient: "linear-gradient(135deg, #1a1a2e 0%, #4a1942 50%, #c9184a 100%)",
  },
  {
    code: "RR",
    name: "Royal Room",
    bookingType: "karaoke",
    capacityMax: 10,
    capacityMin: 1,
    minHours: 1,
    maxHours: KARAOKE_MAX_BOOKING_HOURS,
    hourlyRateCents: 3500,
    sortOrder: 50,
    imageUrl: "/images/royal-room.jpg",
    imageGradient: "linear-gradient(135deg, #2d1b69 0%, #6b2d5c 50%, #d4a574 100%)",
  },
  {
    code: "VIPL",
    name: "VIP 2",
    publicName: "VIP 1",
    bookingType: "vip",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 2,
    maxHours: 2,
    hourlyRateCents: 0,
    sortOrder: 60,
    imageUrl: "/images/vip-2.jpg",
    imageGradient: "linear-gradient(135deg, #0d0d0d 0%, #2d2d2d 50%, #c9a227 100%)",
  },
  {
    code: "VIPS",
    name: "VIP 1",
    publicName: "VIP 2",
    bookingType: "vip",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 2,
    maxHours: 2,
    hourlyRateCents: 0,
    sortOrder: 70,
    imageUrl: "/images/vip-1.jpg",
    imageGradient: "linear-gradient(135deg, #1c1c1c 0%, #3d3d3d 50%, #8b7355 100%)",
  },
];

export const VENUE_ABOUT =
  "On Par Entertainment is Greater Dayton's premier entertainment venue — featuring 102 self-pour taps, dining, karaoke, duckpin bowling, automatic scoring shuffleboard, mini golf, steel-tip darts, and more.";

export const VENUE_ABOUT_NOTE =
  "On Par Entertainment is family-friendly for all ages Sunday-Thursday from 11:00am to 11:00pm. Fridays and Saturdays are open 11:00am to 1:00am and 21+ after 10:00pm.";

export function resourcePublicName(resource: ResourceDef): string {
  return resource.publicName ?? resource.name;
}

export function resourceByCode(code: string): ResourceDef | undefined {
  return RESOURCES.find((r) => r.code === code);
}
