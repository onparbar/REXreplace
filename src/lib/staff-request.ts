import "server-only";

import { NextRequest, NextResponse } from "next/server";
import {
  isValidStaffToken,
  STAFF_AUTH_COOKIE,
} from "@/lib/staff-auth";

export async function requireStaffApi(
  request: NextRequest,
): Promise<NextResponse | null> {
  const valid = await isValidStaffToken(
    request.cookies.get(STAFF_AUTH_COOKIE)?.value,
  );
  return valid
    ? null
    : NextResponse.json({ error: "Staff sign-in required" }, { status: 401 });
}
