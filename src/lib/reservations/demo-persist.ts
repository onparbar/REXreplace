import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Reservation, SingaSession } from "@/lib/types/reservation";

const DATA_DIR = process.env.VERCEL
  ? join(tmpdir(), "rexreplace-demo")
  : join(process.cwd(), ".data");
const RESERVATIONS_FILE = join(DATA_DIR, "demo-reservations.json");
const SINGA_FILE = join(DATA_DIR, "demo-singa.json");

export type DemoSnapshot = {
  reservations: Reservation[];
  singa: Record<string, SingaSession[]>;
};

export function loadDemoSnapshot(): DemoSnapshot | null {
  try {
    if (!existsSync(RESERVATIONS_FILE)) return null;
    const reservations = JSON.parse(
      readFileSync(RESERVATIONS_FILE, "utf8"),
    ) as Reservation[];
    let singa: Record<string, SingaSession[]> = {};
    if (existsSync(SINGA_FILE)) {
      singa = JSON.parse(readFileSync(SINGA_FILE, "utf8")) as Record<
        string,
        SingaSession[]
      >;
    }
    return { reservations, singa };
  } catch {
    return null;
  }
}

export function saveDemoSnapshot(
  reservations: Map<string, Reservation>,
  singaByReservation: Map<string, SingaSession[]>,
): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(
      RESERVATIONS_FILE,
      JSON.stringify([...reservations.values()], null, 2),
    );
    writeFileSync(
      SINGA_FILE,
      JSON.stringify(Object.fromEntries(singaByReservation.entries()), null, 2),
    );
  } catch {
    // Edge runtimes have no writable disk; demo data remains in memory there.
  }
}
