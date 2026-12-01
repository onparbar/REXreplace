import { RESOURCES, type ResourceDef } from "@/lib/constants";

// Keep VIP configuration and existing bookings intact while pausing new public sales.
export const PUBLIC_VIP_BOOKING_ENABLED: boolean = false;

export function isPubliclyBookable(resource: ResourceDef): boolean {
  return resource.bookingType !== "vip" || PUBLIC_VIP_BOOKING_ENABLED;
}

export const PUBLIC_BOOKING_RESOURCES = RESOURCES.filter(isPubliclyBookable);
