"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { CheckCircle2, LoaderCircle } from "lucide-react";
import {
  VENUE_HOME_URL,
  VENUE_LOGO_URL,
  VENUE_NAME,
} from "@/lib/constants";
import type { PaymentConfirmationKind } from "@/lib/gotab/payment-confirmation";
import { RoomBookingConversion } from "@/components/ads/RoomBookingConversion";

type Props = {
  reservationId: string;
  token: string;
  initialConfirmed: boolean;
  kind: PaymentConfirmationKind;
};

function confirmationCopy(kind: PaymentConfirmationKind) {
  if (kind === "prepaid-extension") {
    return {
      title: "Your extra time is confirmed",
      intro: "Your reservation has been extended. An updated confirmation text is on the way.",
      steps: [
        "If your room is already running, the extra time is added to its timer.",
        "If you have not arrived yet, your room will not start until you check in.",
        "Check in up to 5 minutes early at the kiosk in the public karaoke space (not your room), using your booking phone number.",
      ],
    };
  }
  if (kind === "extension") {
    return {
      title: "Your extra time is confirmed",
      intro:
        "We are adding the paid time directly to your current karaoke room. No new check-in is needed.",
      steps: [
        "Keep singing while the room timer updates.",
        "A confirmation text is being sent to the booking phone number.",
        "Ask a staff member if the added time is not visible within a minute.",
      ],
    };
  }
  if (kind === "vip-addons") {
    return {
      title: "Your VIP additions are confirmed",
      intro:
        "Your updated selections are on the reservation and available to the kitchen prep feed.",
      steps: [
        "A confirmation text is being sent to the booking phone number.",
        "Your food will be ready at the VIP reservation start time.",
        "VIP package selections cannot be reduced after purchase.",
      ],
    };
  }
  if (kind === "vip") {
    return {
      title: "Your VIP section is confirmed",
      intro:
        "Your two-hour VIP seating and package are reserved. A confirmation text is on the way.",
      steps: [
        "Your food will be ready at the VIP reservation start time.",
        "Please keep the booking phone number available with your reservation details.",
        "VIP reservations do not use the karaoke check-in kiosk.",
      ],
    };
  }

  return {
    title:
      kind === "reservation-change"
        ? "Your updated reservation is confirmed"
        : "Your karaoke room is confirmed",
    intro:
      "A confirmation text with your reservation time and details is being sent to the booking phone number.",
    steps: [
      "When you arrive, walk back to karaoke up to 5 minutes before your reservation.",
      "Enter the same phone number used for this booking on the check-in tablet.",
      "Tap Start my room. Your room will end at the scheduled reservation end time.",
    ],
  };
}

export function PaymentConfirmedClient({
  reservationId,
  token,
  initialConfirmed,
  kind,
}: Props) {
  const [confirmed, setConfirmed] = useState(initialConfirmed);
  const [stillChecking, setStillChecking] = useState(!initialConfirmed);

  useEffect(() => {
    if (confirmed || !reservationId || !token) return;
    let cancelled = false;
    let timer: number | undefined;
    let attempts = 0;

    async function checkPayment() {
      attempts += 1;
      const params = new URLSearchParams({
        id: reservationId,
        token,
        kind,
      });
      try {
        const response = await fetch(`/api/gotab/payment-status?${params}`, {
          cache: "no-store",
        });
        const body = (await response.json()) as { confirmed?: boolean };
        if (!cancelled && body.confirmed) {
          setConfirmed(true);
          setStillChecking(false);
          return;
        }
      } catch {
        // The next short poll retries transient provider or network failures.
      }

      if (!cancelled && attempts < 15) {
        timer = window.setTimeout(checkPayment, 1_000);
      } else if (!cancelled) {
        setStillChecking(false);
      }
    }

    void checkPayment();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [confirmed, kind, reservationId, token]);

  const copy = confirmationCopy(kind);

  return (
    <main className="payment-confirmed-page">
      {confirmed && kind === "karaoke" && <RoomBookingConversion reservationId={reservationId} token={token} />}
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

      <section className="payment-confirmed-content" aria-live="polite">
        <div
          className={`payment-confirmed-status${confirmed ? " is-confirmed" : ""}`}
        >
          {confirmed ? (
            <CheckCircle2 size={34} aria-hidden />
          ) : (
            <LoaderCircle size={34} className="payment-confirmed-spinner" aria-hidden />
          )}
          <span>{confirmed ? "Payment confirmed" : "Confirming payment"}</span>
        </div>

        <h1>{confirmed ? copy.title : "Your payment is processing"}</h1>
        <p className="payment-confirmed-intro">
          {confirmed
            ? copy.intro
            : stillChecking
              ? "Stay on this page for a moment while GoTab finishes the reservation."
              : "GoTab is taking longer than usual. Your payment reference is saved and staff can verify it without charging you again."}
        </p>

        {confirmed && (
          <ol className="payment-confirmed-steps">
            {copy.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}

        <p className="payment-confirmed-note">
          Keep the phone number used for booking. It identifies your reservation.
        </p>

        <div className="payment-confirmed-actions">
          <Link href="/">Make another reservation</Link>
          <a href={VENUE_HOME_URL}>Visit On Par</a>
        </div>
      </section>
    </main>
  );
}
