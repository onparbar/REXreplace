# Staff Room Deck Buffer Override

Deployment requires migration 016 before publishing the application. The migration also adds the employee-attribution column if an older installation is missing it; existing bookings are not rewritten.

## Flow

1. Staff choose a start duration in the Room Deck.
2. A buffer-only conflict opens a review dialog showing the adjacent reservation times.
3. A manager enters their existing override PIN, supplies a reason, and confirms the room is empty, cleaned, and ready.
4. Server rechecks employee identity, manager authorization, fresh EventHost availability, local reservations, cleaning status, and venue closing rules. The database takes the existing per-room lock and rejects actual overlaps.
5. The new staff calendar block and employee/reason audit are saved. Singa starts only if its room is not already running. An uncertain/failed Singa start follows the existing saved-block/timer-failed staff response; staff must verify before trying again.

This option bypasses only the scheduling reset gap. Outstanding cleaning alerts must still be marked cleaned. It does not enable guest overrides, waive payment, change existing bookings, override venue closing times, or replace active Singa sessions. Existing reservation detail/early-start and timer-extension workflows are unchanged.

`supabase/migrations/016_staff_buffer_override.sql` is required before the connected-database override can be used. It is service-role-only and has no fallback to an unprotected insert. Apply it only as part of an approved release.

## Safe Preview

Run a development server and open `/dev/buffer-override`. This route is unavailable in production. It uses the same dialog component with synthetic details; it makes no booking, payment, notification or Singa calls. Use `9999` to demonstrate approval. The normal local `/staff` dashboard still uses the configured live integrations, so do not test real room controls there unintentionally.
