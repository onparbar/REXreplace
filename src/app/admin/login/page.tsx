import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminLoginForm } from "@/components/admin/AdminLoginForm";
import {
  isValidPricingAdminToken,
  PRICING_ADMIN_AUTH_COOKIE,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  const cookieStore = await cookies();
  let authenticated = false;
  try {
    authenticated = await isValidPricingAdminToken(
      cookieStore.get(PRICING_ADMIN_AUTH_COOKIE)?.value,
    );
  } catch {
    // The form reports a configuration error without exposing secret details.
  }
  if (authenticated) redirect("/admin");
  return <AdminLoginForm />;
}
