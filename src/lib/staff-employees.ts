import "server-only";

import { timingSafeEqual } from "node:crypto";

export type StaffEmployeeIdentity = {
  name: string;
};

type StaffEmployeeRosterEntry = StaffEmployeeIdentity & {
  pin: string;
};

export class StaffEmployeeRosterConfigurationError extends Error {
  constructor() {
    super("The employee PIN roster is not configured correctly");
  }
}

let cachedRosterSource: string | null = null;
let cachedRoster: StaffEmployeeRosterEntry[] = [];

function normalizedEmployeeName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function employeeRoster(): StaffEmployeeRosterEntry[] {
  const source = process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON?.trim() ?? "";
  if (!source) throw new StaffEmployeeRosterConfigurationError();
  if (source === cachedRosterSource) return cachedRoster;

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new StaffEmployeeRosterConfigurationError();
  }

  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 250) {
    throw new StaffEmployeeRosterConfigurationError();
  }

  const names = new Set<string>();
  const pins = new Set<string>();
  const roster: StaffEmployeeRosterEntry[] = [];

  for (const value of parsed) {
    if (!value || typeof value !== "object") {
      throw new StaffEmployeeRosterConfigurationError();
    }

    const record = value as Record<string, unknown>;
    const name =
      typeof record.name === "string" ? normalizedEmployeeName(record.name) : "";
    const pin = typeof record.pin === "string" ? record.pin.trim() : "";
    const nameKey = name.toLocaleLowerCase("en-US");

    if (
      name.length < 2 ||
      name.length > 100 ||
      !/^\d{4}$/.test(pin) ||
      names.has(nameKey) ||
      pins.has(pin)
    ) {
      throw new StaffEmployeeRosterConfigurationError();
    }

    names.add(nameKey);
    pins.add(pin);
    roster.push({ name, pin });
  }

  cachedRosterSource = source;
  cachedRoster = roster;
  return roster;
}

function pinsMatch(candidate: string, expected: string): boolean {
  const candidateBytes = Buffer.from(candidate, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return (
    candidateBytes.length === expectedBytes.length &&
    timingSafeEqual(candidateBytes, expectedBytes)
  );
}

export function verifyStaffEmployeePin(
  value: string | null | undefined,
): StaffEmployeeIdentity | null {
  const candidate = value?.trim() ?? "";
  if (!/^\d{4}$/.test(candidate)) return null;

  let employee: StaffEmployeeIdentity | null = null;
  for (const entry of employeeRoster()) {
    if (pinsMatch(candidate, entry.pin)) employee = { name: entry.name };
  }
  return employee;
}

export function findStaffEmployee(name: string): StaffEmployeeIdentity | null {
  const entry = employeeRoster().find((employee) => employee.name === name);
  return entry ? { name: entry.name } : null;
}
