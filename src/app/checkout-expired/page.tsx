import Image from "next/image";
import Link from "next/link";
import {
  VENUE_HOME_URL,
  VENUE_LOGO_URL,
  VENUE_NAME,
} from "@/lib/constants";

export default function CheckoutExpiredPage() {
  return (
    <main className="payment-confirmed-page checkout-expired-page">
      <a
        href={VENUE_HOME_URL}
        className="payment-confirmed-logo"
        aria-label="On Par home"
      >
        <Image
          src={VENUE_LOGO_URL}
          alt={VENUE_NAME}
          width={240}
          height={64}
          priority
        />
      </a>

      <section className="payment-confirmed-content">
        <div className="payment-confirmed-status">
          <span>Checkout expired</span>
        </div>
        <h1>Choose a fresh available time</h1>
        <p className="payment-confirmed-intro">
          The 10-minute checkout window ended, so that selection is no longer
          held. No payment or reservation change was completed.
        </p>
        <p className="payment-confirmed-note">
          Return to current availability before starting another payment.
        </p>
        <div className="payment-confirmed-actions">
          <Link href="/">View available times</Link>
          <a href={VENUE_HOME_URL}>Visit On Par</a>
        </div>
      </section>
    </main>
  );
}
