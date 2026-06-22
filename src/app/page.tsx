import Link from "next/link";
import { VENUE_ADDRESS, VENUE_NAME, VENUE_PHONE } from "@/lib/constants";

export default function HomePage() {
  return (
    <main className="home-page">
      <h1>{VENUE_NAME}</h1>
      <p className="home-lead">
        Replacement for REX — karaoke &amp; VIP reservations, staff calendar, and
        Singa room activation.
      </p>
      <p className="home-address">
        {VENUE_ADDRESS} · {VENUE_PHONE}
      </p>

      <div className="home-cards">
        <Link href="/book" className="home-card">
          <h2>Book a room</h2>
          <p>Guests choose karaoke or VIP, time, and pay online or at the venue.</p>
        </Link>
        <Link href="/dashboard" className="home-card primary">
          <h2>Staff calendar</h2>
          <p>
            Timeline by room, filters, check-in, and Singa codes. Updates live when
            Supabase is connected.
          </p>
        </Link>
      </div>

      <p className="home-note">
        Demo mode works without Supabase (sample Cassie Johnson booking on Disco
        Inferno). Add <code>.env.local</code> for real-time sync across devices.
      </p>
    </main>
  );
}
