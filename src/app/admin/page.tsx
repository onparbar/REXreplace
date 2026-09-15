import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PricingAdminDashboard } from "@/components/admin/PricingAdminDashboard";
import {
  isValidPricingAdminToken,
  PRICING_ADMIN_AUTH_COOKIE,
} from "@/lib/admin-auth";
import { getVenuePricingSnapshot } from "@/lib/pricing-config-store";

export const dynamic = "force-dynamic";

export default async function AdminPricingPage() {
  const cookieStore = await cookies();
  let authenticated = false;
  try {
    authenticated = await isValidPricingAdminToken(
      cookieStore.get(PRICING_ADMIN_AUTH_COOKIE)?.value,
    );
  } catch {
    authenticated = false;
  }
  if (!authenticated) redirect("/admin/login");

  return (
    <PricingAdminDashboard initialSnapshot={await getVenuePricingSnapshot()} />
  );
}
