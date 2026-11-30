"use client";

import { useRouter } from "next/navigation";
import { KioskWelcome } from "@/components/checkin/KioskWelcome";

export default function KaraokeBuyPage() {
  const router = useRouter();
  return <KioskWelcome mode="buy" onContinue={() => router.push("/buy/rooms")} />;
}
