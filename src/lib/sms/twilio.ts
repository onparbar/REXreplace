import twilio from "twilio";
import { normalizePhone } from "@/lib/phone";

function getClient() {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!sid || !token) return null;
  return twilio(sid, token);
}

export function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_PHONE_NUMBER?.trim(),
  );
}

export async function sendSms(to: string, body: string): Promise<boolean> {
  const client = getClient();
  const from = process.env.TWILIO_PHONE_NUMBER?.trim();
  if (!client || !from) {
    console.warn("[sms] Twilio not configured — message not sent:", body);
    return false;
  }

  try {
    const normalized = normalizePhone(to);
    await client.messages.create({ to: normalized, from, body });
    return true;
  } catch (err) {
    console.error("[sms] Twilio send failed:", err);
    return false;
  }
}
