export function buildKioskReservationHref(
  contact: string,
  date: string,
): string {
  const params = new URLSearchParams({
    venue: "On Par Bar",
    date,
    guests: "1",
    source: "checkin",
  });
  const phone = contact.trim();
  if (phone) params.set("phone", phone);
  return `/?${params.toString()}#Karaoke%20Rooms`;
}
