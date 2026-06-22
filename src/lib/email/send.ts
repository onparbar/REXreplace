import { Resend } from "resend";
import {
  buildBookingConfirmationEmail,
  type BookingEmailInput,
} from "./booking-confirmation";
import { saveEmailToOutbox } from "./outbox";

function resendConfigured(): boolean {
  const key = process.env.RESEND_API_KEY?.trim();
  return Boolean(key && key.startsWith("re_") && key.length > 12 && !key.endsWith("..."));
}

export async function sendBookingConfirmationEmail(
  input: BookingEmailInput,
): Promise<{ sent: boolean; reason?: string; outboxId?: string }> {
  const to = input.reservation.guestEmail?.trim();
  if (!to) {
    return { sent: false, reason: "no_guest_email" };
  }

  const from =
    process.env.BOOKING_EMAIL_FROM?.trim() ||
    "On Par Entertainment <bookings@onparbar.com>";
  const { subject, text, html } = buildBookingConfirmationEmail(input);

  // Dev fallback: save email locally (view at /dev/emails)
  if (!resendConfigured() || process.env.EMAIL_DEV_OUTBOX === "true") {
    const saved = saveEmailToOutbox(to, subject, text, html);
    return { sent: true, reason: "dev_outbox", outboxId: saved.id };
  }

  const resend = new Resend(process.env.RESEND_API_KEY!.trim());
  const { error } = await resend.emails.send({
    from,
    to,
    subject,
    text,
    html,
  });

  if (error) {
    console.error("[email] Resend error:", error);
    const saved = saveEmailToOutbox(to, subject, text, html);
    return { sent: true, reason: "resend_failed_outbox", outboxId: saved.id };
  }

  return { sent: true };
}
