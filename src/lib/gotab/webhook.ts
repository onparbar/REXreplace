import { createHmac, timingSafeEqual } from "crypto";
import { getGoTabConfig } from "./config";

export function verifyGoTabWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
): boolean {
  const secret = getGoTabConfig().webhookSecret;
  if (!secret) return false;
  if (!signatureHeader) return false;

  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  try {
    return timingSafeEqual(
      Buffer.from(expected, "utf8"),
      Buffer.from(signatureHeader, "utf8"),
    );
  } catch {
    return false;
  }
}

export type GoTabWebhookPayload = {
  type: string;
  targetUuid?: string;
  targetId?: string;
  locationUuid?: string;
  locationName?: string;
  locationId?: string;
  createdAt: string;
  data?: Record<string, unknown>;
};
