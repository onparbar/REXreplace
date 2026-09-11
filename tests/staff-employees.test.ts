import { afterEach, describe, expect, it } from "vitest";
import {
  StaffEmployeeRosterConfigurationError,
  verifyStaffEmployeePin,
} from "@/lib/staff-employees";

const originalRoster = process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON;

function setRoster(entries: Array<{ name: string; pin: string }>) {
  process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON = JSON.stringify(entries);
}

afterEach(() => {
  if (originalRoster === undefined) {
    delete process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON;
  } else {
    process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON = originalRoster;
  }
});

describe("staff employee PIN verification", () => {
  it("returns only the employee identity for a valid PIN", () => {
    setRoster([
      { name: "  Test   Employee  ", pin: "1234" },
      { name: "Second Employee", pin: "5678" },
    ]);

    const employee = verifyStaffEmployeePin(" 1234 ");

    expect(employee).toEqual({ name: "Test Employee" });
    expect(employee).not.toHaveProperty("pin");
  });

  it("rejects incorrect or malformed PINs", () => {
    setRoster([{ name: "Test Employee", pin: "1234" }]);

    expect(verifyStaffEmployeePin("9999")).toBeNull();
    expect(verifyStaffEmployeePin("123")).toBeNull();
    expect(verifyStaffEmployeePin("12a4")).toBeNull();
  });

  it("fails closed when the roster is missing or malformed", () => {
    delete process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON;
    expect(() => verifyStaffEmployeePin("1234")).toThrow(
      StaffEmployeeRosterConfigurationError,
    );

    process.env.STAFF_EMPLOYEE_PIN_ROSTER_JSON = "not-json";
    expect(() => verifyStaffEmployeePin("1234")).toThrow(
      StaffEmployeeRosterConfigurationError,
    );
  });

  it("rejects ambiguous duplicate names or PINs", () => {
    setRoster([
      { name: "First Employee", pin: "1234" },
      { name: "Second Employee", pin: "1234" },
    ]);
    expect(() => verifyStaffEmployeePin("1234")).toThrow(
      StaffEmployeeRosterConfigurationError,
    );

    setRoster([
      { name: "First Employee", pin: "1234" },
      { name: " first  employee ", pin: "5678" },
    ]);
    expect(() => verifyStaffEmployeePin("1234")).toThrow(
      StaffEmployeeRosterConfigurationError,
    );
  });
});
