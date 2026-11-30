import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, MessageSquareText } from "lucide-react";
import { VENUE_LOGO_URL, VENUE_NAME } from "@/lib/constants";

export const metadata: Metadata = {
  title: "Payment Link Sent | On Par Entertainment",
  description: "Complete your On Par reservation payment from your phone.",
};

export default async function KioskPaymentLinkSentPage({ searchParams }: {
  searchParams?: Promise<{ source?: string }>;
}) {
  const buyOnly = (await searchParams)?.source === "buy";
  const homeHref = buyOnly ? "/buy" : "/checkin";
  return (
    <main className="checkin-payment-sent-page">
      <Link className="checkin-back" href={homeHref}>
        <ArrowLeft size={24} aria-hidden />
        Go back
      </Link>

      <section className="checkin-payment-sent-content" aria-live="polite">
        <Link
          href={homeHref}
          className="checkin-payment-sent-logo"
          aria-label={buyOnly ? "Back to buy a karaoke room" : "Back to karaoke check-in"}
        >
          <Image
            src={VENUE_LOGO_URL}
            alt={VENUE_NAME}
            width={240}
            height={62}
            priority
          />
        </Link>

        <div className="checkin-payment-sent-icon" aria-hidden>
          <MessageSquareText size={44} strokeWidth={1.8} />
        </div>
        <p className="checkin-payment-sent-eyebrow">Payment link sent</p>
        <h1>Check your phone</h1>
        <p className="checkin-payment-sent-lead">
          We texted a secure GoTab payment link to the phone number you entered.
        </p>

        <ol className="checkin-payment-sent-steps">
          <li>Open the newest text from On Par.</li>
          <li>Tap the GoTab link and complete payment within 10 minutes.</li>
          <li>
            {buyOnly
              ? "After paying, use the prepaid karaoke check-in kiosk and enter the same phone number when your booking is ready."
              : "After paying, return here and use the same phone number to find your booking when it is ready."}
          </li>
        </ol>

        <p className="checkin-payment-sent-warning">
          Your reservation or added time is not confirmed until GoTab shows
          that payment is complete.
        </p>

        <Link className="customer-cta checkin-payment-sent-cta" href={homeHref}>
          {buyOnly ? "Buy another room" : "Return to check-in"}
        </Link>
        <p className="checkin-payment-sent-note">
          For a future reservation, check in {buyOnly ? "at the prepaid karaoke kiosk" : "here"} up to 5 minutes before its
          scheduled start time.
        </p>
      </section>
    </main>
  );
}
