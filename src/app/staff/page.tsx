import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import StaffSchedulePage from "@/components/dashboard/StaffSchedulePage";
import {
  isValidStaffToken,
  STAFF_AUTH_COOKIE,
} from "@/lib/staff-auth";

export default async function StaffPage() {
  const cookieStore = await cookies();
  const authenticated = await isValidStaffToken(
    cookieStore.get(STAFF_AUTH_COOKIE)?.value,
  );

  if (!authenticated) {
    redirect("/staff/login?next=/staff");
  }

  return <StaffSchedulePage />;
}
