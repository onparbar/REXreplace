import { NextRequest, NextResponse } from "next/server";
import { createSingaCodes } from "@/lib/singa/client";
import { isSingaConfigured } from "@/lib/singa/config";
import { requireStaffApi } from "@/lib/staff-request";

/** Dev: generate a real Singa Karaoke Box code. GET ?minutes=60 */
export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not available" }, { status: 404 });
  }
  const unauthorized = await requireStaffApi(req);
  if (unauthorized) return unauthorized;
  if (!isSingaConfigured()) {
    return NextResponse.json(
      { error: "Set SINGA_USERNAME and SINGA_PASSWORD in .env.local" },
      { status: 503 },
    );
  }

  const minutes = Number(
    new URL(req.url).searchParams.get("minutes") ?? "60",
  );

  try {
    const codes = await createSingaCodes(minutes, 1);
    return NextResponse.json({
      ok: true,
      durationMinutes: minutes,
      code: codes[0].code,
      raw: codes[0],
      note: "Enter this 4-character code on the room iPad PIN screen.",
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed" },
      { status: 500 },
    );
  }
}
