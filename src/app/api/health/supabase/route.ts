import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      {
        service: "supabase",
        status: "unhealthy",
        configured: false,
        connected: false,
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const supabase = createAdminClient();
    const { error } = await supabase.from("reservations").select("id").limit(1);

    if (error) {
      return NextResponse.json(
        {
          service: "supabase",
          status: "unhealthy",
          configured: true,
          connected: false,
          reason: "database_query_failed",
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        service: "supabase",
        status: "healthy",
        configured: true,
        connected: true,
        tablesReady: true,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      {
        service: "supabase",
        status: "unhealthy",
        configured: true,
        connected: false,
        reason: "connection_failed",
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}
