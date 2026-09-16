export function rexExportRecord(patch: Record<string, string> = {}): Record<string, string> {
  return {
    "Reservation Number": "DI -1234567 ",
    "Reservation Date": "07/04/2024",
    "Start Time": "7:30 PM",
    "Venue": "On Par Bar",
    "First Name": "Example",
    "Last Name": "Guest",
    "Guest Name": "Example Guest",
    "Phone Number": "(330) 555-1234",
    "Normalized Phone Digits": "3305551234",
    "Email": "example@test.invalid",
    "Email Match Basis": "Same normalized phone and name; one email",
    "Number of Guests": "8",
    "Package Name": "Disco Inferno",
    "Status": "ok",
    "Payment method": "GoTab",
    "Total Paid": "78.00",
    "Refunds": "-",
    "Balance Due": "0.00",
    "Grand Total": "78.00",
    "Net Revenue": "78.00",
    "Created Date": "06/30/2024 15:25",
    "Notes": "",
    "Add-On Items": "",
    "Additional Activities": "",
    ...patch,
  };
}

export const rexImportOptions = {
  importedAt: "2026-09-16T16:00:00.000Z",
  beforeDay: "2026-09-16",
  sourceSha256: "test-source-sha256",
};
