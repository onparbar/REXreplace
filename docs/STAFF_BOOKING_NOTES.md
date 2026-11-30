# Staff booking notes

Apply `supabase/migrations/013_staff_booking_notes.sql` after migrations 001-011,
before deploying this feature. Migration 012 (staff push) is independent.
Do not rerun `setup-all.sql` against an existing production database.

Optional notes are available when creating staff blocks (including multi-room
blocks) and in the calendar booking detail panel. Save notes explicitly to edit
or clear them. Notes are limited to 2,000 characters. Concurrent edits are
rejected instead of overwriting another employee's changes.

The `staff_notes` column is separate from `notes`, which contains payment,
check-in and import metadata. Customer reservation serializers exclude internal
notes; only authenticated staff detail requests return them. EventHost-only
blocks and unlinked live Singa sessions are not local editable bookings.

Creation with notes is atomic. Creation without notes retains the existing
booking path. Paid customer replacements retain existing staff notes. Notes do
not change pricing, availability, room timers, or send customer notifications.
