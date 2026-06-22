export const VENUE_NAME = "On Par Entertainment";
export const VENUE_ADDRESS = "4464 Indian Ripple Rd, Beavercreek, OH 45440";
export const VENUE_PHONE = "(937) 705-6024";

export type ResourceDef = {
  code: string;
  name: string;
  bookingType: "karaoke" | "vip";
  capacityMax: number;
  capacityMin: number;
  minHours: number;
  maxHours: number;
  hourlyRateCents: number;
  sortOrder: number;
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
  },
  {
    code: "VIPL",
    name: "VIP Large",
    bookingType: "vip",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 2,
    maxHours: 4,
    hourlyRateCents: 11250,
    sortOrder: 60,
  },
  {
    code: "VIPS",
    name: "VIP Small",
    bookingType: "vip",
    capacityMax: 16,
    capacityMin: 1,
    minHours: 2,
    maxHours: 4,
    hourlyRateCents: 11250,
    sortOrder: 70,
  },
];

export function resourceByCode(code: string): ResourceDef | undefined {
  return RESOURCES.find((r) => r.code === code);
}
