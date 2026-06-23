export const VENUE_NAME = "On Par Entertainment";
export const VENUE_ADDRESS = "4464 Indian Ripple Rd, Beavercreek, OH 45440";
export const VENUE_PHONE = "(937) 705-6024";
export const VENUE_LOGO_URL =
  "https://assets.reservewithrex.com/1693330065835.jpeg";
export const VENUE_HERO_URL =
  "https://assets.reservewithrex.com/1773778713857.jpeg";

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
  /** Package card image (REX CDN). */
  imageUrl?: string;
  /** CSS gradient fallback when imageUrl is absent */
  imageGradient?: string;
};

/** In-app catalog when Supabase is not configured (demo mode). */
export const RESOURCES: ResourceDef[] = [
  {
    code: "DI",
    name: "Disco Inferno",
    bookingType: "karaoke",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 1,
    maxHours: 6,
    hourlyRateCents: 3900,
    sortOrder: 10,
    imageUrl: "https://assets.reservewithrex.com/1717432416957.jpeg",
    imageGradient: "linear-gradient(135deg, #1a0a2e 0%, #ff6b9d 50%, #feca57 100%)",
  },
  {
    code: "GR",
    name: "The Gem Room",
    bookingType: "karaoke",
    capacityMax: 18,
    capacityMin: 1,
    minHours: 1,
    maxHours: 6,
    hourlyRateCents: 3900,
    sortOrder: 20,
    imageUrl: "https://assets.reservewithrex.com/1717432444573.jpeg",
    imageGradient: "linear-gradient(135deg, #0f2027 0%, #2c5364 50%, #7dd3fc 100%)",
  },
  {
    code: "OR",
    name: "The Ocean Room",
    bookingType: "karaoke",
    capacityMax: 14,
    capacityMin: 1,
    minHours: 1,
    maxHours: 6,
    hourlyRateCents: 3500,
    sortOrder: 30,
    imageUrl: "https://assets.reservewithrex.com/1717432399003.jpeg",
    imageGradient: "linear-gradient(135deg, #0c1445 0%, #1e6f9f 60%, #7fdbff 100%)",
  },
  {
    code: "P",
    name: "The Prime",
    bookingType: "karaoke",
    capacityMax: 14,
    capacityMin: 1,
    minHours: 1,
    maxHours: 6,
    hourlyRateCents: 3500,
    sortOrder: 40,
    imageUrl: "https://assets.reservewithrex.com/1717432459804.jpeg",
    imageGradient: "linear-gradient(135deg, #1a1a2e 0%, #4a1942 50%, #c9184a 100%)",
  },
  {
    code: "RR",
    name: "Royal Room",
    bookingType: "karaoke",
    capacityMax: 9,
    capacityMin: 1,
    minHours: 1,
    maxHours: 6,
    hourlyRateCents: 3500,
    sortOrder: 50,
    imageUrl: "https://assets.reservewithrex.com/1717432429706.jpeg",
    imageGradient: "linear-gradient(135deg, #2d1b69 0%, #6b2d5c 50%, #d4a574 100%)",
  },
  {
    code: "VIPL",
    name: "VIP Large",
    publicName: "VIP 2",
    bookingType: "vip",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 2,
    maxHours: 4,
    hourlyRateCents: 11250,
    sortOrder: 60,
    imageUrl: "https://assets.reservewithrex.com/1696351075825.jpeg",
    imageGradient: "linear-gradient(135deg, #0d0d0d 0%, #2d2d2d 50%, #c9a227 100%)",
  },
  {
    code: "VIPS",
    name: "VIP Small",
    publicName: "VIP 1",
    bookingType: "vip",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 2,
    maxHours: 4,
    hourlyRateCents: 11250,
    sortOrder: 70,
    imageUrl: "https://assets.reservewithrex.com/1696351066995.jpeg",
    imageGradient: "linear-gradient(135deg, #1c1c1c 0%, #3d3d3d 50%, #8b7355 100%)",
  },
];

export const VENUE_ABOUT =
  "On Par Entertainment is Greater Dayton's premier entertainment venue — featuring 102 self-pour taps, dining, karaoke, duckpin bowling, automatic scoring shuffleboard, mini golf, steel-tip darts, and more.";

export const VENUE_ABOUT_NOTE =
  "On Par Entertainment is family-friendly for all ages Sunday–Thursday from 11:00am to 11:00pm. Fridays and Saturdays are 21+ after 10:00pm.";

export function resourcePublicName(resource: ResourceDef): string {
  return resource.publicName ?? resource.name;
}

export function resourceByCode(code: string): ResourceDef | undefined {
  return RESOURCES.find((r) => r.code === code);
}
