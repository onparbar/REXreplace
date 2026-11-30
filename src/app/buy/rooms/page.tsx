"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";
import { buildKioskReservationHref, buildKioskRoomHref } from "@/lib/booking/kiosk-links";
import { sortKioskRoomChoices, type KioskRoomChoice } from "@/lib/booking/kiosk-room-choices";
import { RESOURCES, VENUE_LOGO_URL, VENUE_NAME } from "@/lib/constants";
import { customerImageLoader } from "@/lib/customer-image-loader";
import { formatMoney } from "@/lib/format";
import { todayInVenue, VENUE_TIMEZONE } from "@/lib/venue-time";

export default function KioskRoomsPage() {
  const router = useRouter();
  const [rooms, setRooms] = useState<KioskRoomChoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch("/api/buy/rooms", { cache: "no-store", signal: controller.signal });
        const body = await response.json() as { rooms?: KioskRoomChoice[]; error?: string };
        if (!response.ok || !Array.isArray(body.rooms)) throw new Error(body.error ?? "Could not load rooms");
        if (!cancelled) setRooms(body.rooms ?? []);
      } catch {
        if (!cancelled) {
          setRooms([]);
          setError("We could not verify room availability. Please refresh or ask a staff member.");
        }
      } finally {
        window.clearTimeout(timeout);
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; controller.abort(); window.clearTimeout(timeout); };
  }, [refresh]);

  useEffect(() => {
    const update = () => { if (document.visibilityState === "visible") setRefresh(value => value + 1); };
    const interval = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    window.addEventListener("online", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", update);
      window.removeEventListener("online", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return (
    <main className="kiosk-rooms-page">
      <Link href="/buy" className="checkin-back"><ArrowLeft size={24} aria-hidden /> Go back</Link>
      <button type="button" className="checkin-refresh" title="Refresh rooms" aria-label="Refresh rooms"
        disabled={loading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={22} aria-hidden /></button>
      <header className="kiosk-rooms-header">
        <Link href="/buy" aria-label="Back to buy karaoke"><Image src={VENUE_LOGO_URL} alt={VENUE_NAME} width={220} height={56} priority /></Link>
        <h1>Next available rooms</h1>
        <p>2-hour party rooms with karaoke · Soonest first</p>
      </header>
      <div className="kiosk-rooms-content">
        {loading && <p className="kiosk-rooms-status" role="status">Checking room availability...</p>}
        {error && <p className="kiosk-rooms-error" role="alert">{error}</p>}
        <ol className="kiosk-room-list" aria-label="Karaoke rooms, soonest first" aria-busy={loading}>
          {sortKioskRoomChoices(rooms).map(choice => {
            const room = RESOURCES.find(item => item.code === choice.resourceCode);
            if (!room || room.bookingType !== "karaoke") return null;
            const slot = choice.nextAvailable;
            const dateLabel = slot?.date === todayInVenue() ? "Today" : slot ? new Intl.DateTimeFormat("en-US", {
              timeZone: VENUE_TIMEZONE, weekday: "short", month: "short", day: "numeric",
            }).format(new Date(`${slot.date}T12:00:00Z`)) : "";
            const content = <>
              <span className="kiosk-room-photo"><Image src={room.imageUrl!} alt={room.name} loader={customerImageLoader} fill sizes="(max-width: 600px) 84px, 160px" /></span>
              <span className="kiosk-room-summary">
                <strong>{room.name}</strong>
                <span className="kiosk-room-capacity">Up to {room.capacityMax} guests</span>
                <span className="kiosk-room-next">{slot ? `Next available: ${dateLabel}, ${slot.label}` : "No times in the next 7 days"}</span>
              </span>
              <span className="kiosk-room-price"><strong>{formatMoney(choice.totalCents ?? choice.hourlyRateCents * 2)}</strong><span>2 hours</span>{Boolean(choice.savingsCents) && <span>Save {formatMoney(choice.savingsCents!)}</span>}{slot && <ArrowRight size={24} aria-hidden />}</span>
            </>;
            return <li key={room.code}>{slot && !loading
              ? <Link className="kiosk-room-choice" href={buildKioskRoomHref(room.code, slot.date, slot.startsAt)}>{content}</Link>
              : <div className="kiosk-room-choice unavailable" aria-disabled="true">{content}</div>}</li>;
          })}
        </ol>
        <button type="button" className="kiosk-more-rooms" onClick={() => router.push(buildKioskReservationHref("", todayInVenue(), "buy"))}>
          More times and rooms <ArrowRight size={26} aria-hidden />
        </button>
      </div>
    </main>
  );
}
