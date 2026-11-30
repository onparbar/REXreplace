export function buildKioskReservationHref(
  contact: string,
  date: string,
  source: "checkin" | "buy" = "checkin",
): string {
  const params = new URLSearchParams({
    venue: "On Par Bar",
    date,
    guests: "1",
    source,
  });
  const phone = contact.trim();
  if (phone) params.set("phone", phone);
  return `/?${params.toString()}#Karaoke%20Rooms`;
}

export function buildKioskRoomHref(resourceCode: string, date: string, startsAt: string): string {
  const url = new URL(buildKioskReservationHref("", date, "buy"), "https://onparbookings.com");
  url.searchParams.set("room", resourceCode);
  url.searchParams.set("startsAt", startsAt);
  url.searchParams.set("quick", "1");
  url.hash = "";
  return `${url.pathname}${url.search}`;
}
