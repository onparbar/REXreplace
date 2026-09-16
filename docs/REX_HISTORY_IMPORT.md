# REX Historical Bookings

Past REX exports are stored in `public.rex_reservation_history`, not the live
`reservations` table. Only authenticated staff routes expose them. Importing
history does not create availability blocks, payment tabs, Singa sessions, or
notifications. Never commit exports or guest data to GitHub.

## Import

1. Apply `supabase/migrations/008_rex_reservation_history.sql` to the existing
   Supabase project. The archive is RLS-protected and service-role-only.
2. With development dependencies installed and the Supabase URL/service-role
   environment configured, run:

```sh
node scripts/import-rex-history.mjs /absolute/path/to/reservation-data.json
node scripts/import-rex-history.mjs /absolute/path/to/reservation-data.json --apply
```

The first command validates everything without writing. The second upserts
100-record batches using normalized native reservation numbers. An interrupted
import can be rerun safely. Every exported duplicate variant is retained in
`source_records`; conflicting variants are excluded from sales.

## History Rules

- The default history includes current GoTab-paid/staff-entered bookings plus
  eligible REX imports. Use the Booking source filter to compare them separately.
- REX eligibility requires a recognized karaoke/VIP package, `ok` status,
  recorded positive Total Paid, zero Balance Due, and no Refunds. Unpaid,
  cancelled, deleted, refunded, partial-payment, ambiguous duplicate, and
  unsupported-package records remain archived but do not inflate sales totals.
- These are **REX-reported payments**, not independently reconciled GoTab
  payments. History totals use recorded Total Paid, including any recorded
  fees/tax. They are not a substitute for GoTab financial accounting.
- Date booked uses the original Created Date, never the archive import date.
  CSV timestamps without offsets are interpreted in America/New_York. Visit-day
  grouping preserves the native Reservation Date label.
- REX omits end time and duration. Unknowns remain null, display as Not recorded,
  and are excluded from hour totals. The prior detailed REX imports can supply
  durations only when their reservation number and exact start match.
- Previously imported live REX rows are deduplicated by confirmation number.
  No current/future REX reservation is created or overwritten by this archive.
- An email is assigned only for the archive's strict same-phone/same-name,
  single-email match. Unverified candidates stay in original read-only details.
- Original package/add-on/payment/contact fields are available in the REX
  details panel; date-basis/source filters also apply to CSV downloads.

The September 16, 2026 archive contains 4,993 exported past rows / 4,992 unique
reservations, including one duplicate number with conflicting refund figures.
The validated import includes 3,936 eligible historical sales and retains 1,056
excluded records. The native guest export was incomplete; uncertain contacts,
missing durations, and unrecorded VIP selections must not be guessed.
