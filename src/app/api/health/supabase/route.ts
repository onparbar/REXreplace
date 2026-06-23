import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/env";

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({
      configured: false,
      connected: false,
      message: "Supabase env vars missing — running in demo mode (.data/)",
    });
  }

  try {
    const supabase = createAdminClient();
    const { error } = await supabase.from("reservations").select("id").limit(1);

    if (error) {
      return NextResponse.json({
        configured: true,
        connected: false,
        url: getSupabaseUrl(),
        error: error.message,
        hint:
          error.message.includes("relation") ||
          error.message.includes("schema cache") ||
          error.message.includes("Could not find the table") ||
          ("code" in error && error.code === "42P01")
            ? "Run supabase/setup-all.sql in the Supabase SQL editor"
            : undefined,
      });
    }

    return NextResponse.json({
      configured: true,
      connected: true,
      url: getSupabaseUrl(),
      tablesReady: true,
    });
  } catch (e) {
    return NextResponse.json({
      configured: true,
      connected: false,
      url: getSupabaseUrl(),
      error: e instanceof Error ? e.message : "Connection failed",
    });
  }
}
