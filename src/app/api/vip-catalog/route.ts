import { NextResponse } from "next/server";
import { getVipCatalog } from "@/lib/event-host/vip-catalog";

export async function GET() {
  return NextResponse.json({ catalog: await getVipCatalog() });
}
