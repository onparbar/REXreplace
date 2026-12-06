import { normalizePhone } from "@/lib/phone";

const TWILIO_API_BASE = "https://api.twilio.com/2010-04-01";
const SMS_SEND_ATTEMPTS = 2;
const SMS_RETRY_DELAY_MS = 250;

type TwilioConfig = {
  accountSid: string;
  authToken: string;
  from: string;
};

export type TwilioHealth = {
  configured: boolean;
  healthy: boolean;
  reason?: string;
};

function getTwilioConfig(): TwilioConfig | null {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = process.env.TWILIO_PHONE_NUMBER?.trim();
  if (!accountSid || !authToken || !from) return null;
  return { accountSid, authToken, from };
}

function authorization(config: TwilioConfig): string {
  return `Basic ${btoa(`${config.accountSid}:${config.authToken}`)}`;
}

function accountUrl(config: TwilioConfig): string {
  return `${TWILIO_API_BASE}/Accounts/${encodeURIComponent(config.accountSid)}.json`;
}

function messagesUrl(config: TwilioConfig): string {
  return `${TWILIO_API_BASE}/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`;
}

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function providerReason(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { code?: unknown };
    const code =
      typeof body.code === "number" || typeof body.code === "string"
        ? String(body.code)
        : null;
    return code
      ? `provider_http_${response.status}_code_${code}`
      : `provider_http_${response.status}`;
  } catch {
    return `provider_http_${response.status}`;
  }
}

export function isTwilioConfigured(): boolean {
  return getTwilioConfig() !== null;
}

/** Read-only provider check used by the staff health endpoint. */
export async function checkTwilioConnection(): Promise<TwilioHealth> {
  const config = getTwilioConfig();
  if (!config) return { configured: false, healthy: false };

  try {
    const response = await fetch(accountUrl(config), {
      headers: {
        Accept: "application/json",
        Authorization: authorization(config),
      },
      cache: "no-store",
    });
    if (response.ok) return { configured: true, healthy: true };
    return {
      configured: true,
      healthy: false,
      reason: await providerReason(response),
    };
  } catch {
    return {
      configured: true,
      healthy: false,
      reason: "provider_request_failed",
    };
  }
}

export async function sendSms(to: string, body: string, options?: { singleAttempt?: boolean }): Promise<boolean> {
  const config = getTwilioConfig();
  if (!config) {
    console.warn("[sms] Twilio is not configured; message not sent");
    return false;
  }

  const form = new URLSearchParams({
    To: normalizePhone(to),
    From: config.from,
    Body: body,
  });

  const attempts = options?.singleAttempt ? 1 : SMS_SEND_ATTEMPTS;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(messagesUrl(config), {
        method: "POST",
        ...(options?.singleAttempt ? { signal: AbortSignal.timeout(10_000) } : {}),
        headers: {
          Accept: "application/json",
          Authorization: authorization(config),
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: form.toString(),
        cache: "no-store",
      });
      if (response.ok) return true;

      const reason = await providerReason(response);
      if (attempt < attempts && retryableStatus(response.status)) {
        await wait(SMS_RETRY_DELAY_MS);
        continue;
      }
      console.error("[sms] Twilio send failed", { reason });
      return false;
    } catch {
      if (attempt < attempts) {
        await wait(SMS_RETRY_DELAY_MS);
        continue;
      }
      console.error("[sms] Twilio send failed", {
        reason: "provider_request_failed",
      });
      return false;
    }
  }

  return false;
}
