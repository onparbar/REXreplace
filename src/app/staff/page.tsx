import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import StaffSchedulePage from "@/components/dashboard/StaffSchedulePage";
import {
  readStaffSession,
  STAFF_AUTH_COOKIE,
} from "@/lib/staff-auth";

export default async function StaffPage() {
  const cookieStore = await cookies();
  const employee = await readStaffSession(
    cookieStore.get(STAFF_AUTH_COOKIE)?.value,
  );

  if (!employee) {
    redirect("/staff/login?next=/staff");
  }

  return <StaffSchedulePage employeeName={employee.name} />;
}
