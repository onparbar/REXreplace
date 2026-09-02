import { Resend } from "resend";
import {
  buildBookingConfirmationEmail,
  type BookingEmailInput,
} from "./booking-confirmation";
import {
  buildPaidBookingNotificationEmail,
  DEFAULT_PAID_BOOKING_NOTIFICATION_EMAIL,
  isPaidBookingNotificationEligible,
  type PaidBookingNotificationInput,
} from "./paid-booking-notification";
import { saveEmailToOutbox } from "./outbox";

export type EmailDeliveryResult = {
  sent: boolean;
  reason?: string;
  outboxId?: string;
};

function resendConfigured(): boolean {
  const key = process.env.RESEND_API_KEY?.trim();
  return Boolean(key && key.startsWith("re_") && key.length > 12 && !key.endsWith("..."));
}

function bookingEmailFrom(): string {
  return (
    process.env.BOOKING_EMAIL_FROM?.trim() ||
    "On Par Entertainment <bookings@onparbookings.com>"
  );
}

function bookingEmailReplyTo(): string {
  return process.env.BOOKING_EMAIL_REPLY_TO?.trim() || "info@onparbar.com";
}

export async function sendBookingConfirmationEmail(
  input: BookingEmailInput,
): Promise<EmailDeliveryResult> {
  const to = input.reservation.guestEmail?.trim();
  if (!to) {
    return { sent: false, reason: "no_guest_email" };
  }

  const from = bookingEmailFrom();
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
    replyTo: bookingEmailReplyTo(),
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

export async function sendPaidBookingNotificationEmail(
  input: PaidBookingNotificationInput,
): Promise<EmailDeliveryResult> {
  if (!isPaidBookingNotificationEligible(input.reservation)) {
    return { sent: false, reason: "booking_not_eligible" };
  }
  const to =
    process.env.BOOKING_NOTIFICATION_EMAIL?.trim() ||
    DEFAULT_PAID_BOOKING_NOTIFICATION_EMAIL;
  const from = bookingEmailFrom();
  const { subject, text, html } = buildPaidBookingNotificationEmail(input);

  if (process.env.EMAIL_DEV_OUTBOX === "true") {
    const saved = saveEmailToOutbox(to, subject, text, html);
    return { sent: true, reason: "dev_outbox", outboxId: saved.id };
  }
  if (!resendConfigured()) {
    console.error("[email] Resend is not configured for paid booking alerts");
    return { sent: false, reason: "resend_not_configured" };
  }

  const resend = new Resend(process.env.RESEND_API_KEY!.trim());
  try {
    const { error } = await resend.emails.send(
      { from, to, replyTo: bookingEmailReplyTo(), subject, text, html },
      { idempotencyKey: `paid-booking-owner-${input.reservation.id}` },
    );
    if (error) {
      console.error("[email] Resend paid booking alert failed", {
        reason: error.name,
      });
      return { sent: false, reason: "resend_failed" };
    }
    return { sent: true };
  } catch {
    console.error("[email] Resend paid booking alert request failed");
    return { sent: false, reason: "resend_request_failed" };
  }
}
