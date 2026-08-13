import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    {
      error:
        "Singa PIN generation is disabled because PINs can be used in any karaoke room.",
    },
    { status: 410 },
  );
}
