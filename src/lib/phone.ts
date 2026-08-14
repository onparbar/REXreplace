/** Normalize US phone numbers to E.164 for Twilio. */
export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (phone.startsWith("+")) return phone;
  if (digits.length >= 10) return `+${digits}`;
  throw new Error("Invalid phone number");
}

export const CUSTOMER_PHONE_ERROR = "Please enter a real number";

/** Reject structurally impossible NANP numbers and common placeholder input. */
export function isPlausibleUsPhoneNumber(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  const local =
    digits.length === 10
      ? digits
      : digits.length === 11 && digits.startsWith("1")
        ? digits.slice(1)
        : null;

  if (!local || !/^[2-9]\d{2}[2-9]\d{6}$/.test(local)) return false;
  if (/^(\d)\1{9}$/.test(local)) return false;
  if (local === "1234567890" || local === "9876543210") return false;

  const exchange = local.slice(3, 6);
  const lineNumber = Number(local.slice(6));
  return exchange !== "555" || lineNumber < 100 || lineNumber > 199;
}

export function phonesMatch(a: string, b: string): boolean {
  try {
    return normalizePhone(a) === normalizePhone(b);
  } catch {
    return false;
  }
}
