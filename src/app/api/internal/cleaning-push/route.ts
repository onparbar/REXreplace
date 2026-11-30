import { NextRequest, NextResponse } from "next/server";
import { sendPendingCleaningPushes } from "@/lib/staff-push/cleaning";

export async function POST(request: NextRequest) {
  const expected = process.env.STAFF_AUTH_SECRET?.trim() ?? "";
  const actual = request.headers.get("x-onpar-internal-secret")?.trim() ?? "";
  let difference = expected.length ^ actual.length;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ (actual.charCodeAt(index) || 0);
  if (!expected || difference !== 0) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = await sendPendingCleaningPushes();
    return NextResponse.json({ ok: result.failed === 0, ...result }, {
      status: result.failed ? 502 : 200, headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Room alert delivery unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
