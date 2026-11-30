# Staff schedule edits and EventHost consistency

## Staff workflow

Select a local upcoming paid reservation, then **Edit reservation times**. Choose
the reservation date, start and end. VIP bookings can also select the other VIP
section. Review the old and proposed windows, then confirm. Drag-and-drop remains
available and preserves the existing duration; the detail editor can change it.
Staff may schedule up to six hours. Venue hours, VIP kitchen cutoff, capacity and
the 20-minute cleaning gap still apply.

This is a staff schedule adjustment, not a new checkout or refund. Booking ID,
guest contact, modification token, amount already paid, GoTab linkage, employee
attribution and package selections are preserved. Guest check-in and subsequent
modification/extension checks load the updated booking window. Active rooms use
the existing live timer controls instead: a future karaoke booking locks for
schedule editing when its five-minute check-in window opens.

## Staff-only early starts

For today's upcoming paid karaoke booking, select **Start early - full booked
time**, review the proposed window, and confirm. The same booking moves to the
actual Singa start through the full purchased duration, without an extra time
buffer or price change. Self-check-in still cannot start more than five minutes
early and retains its scheduled end time.

Apply `015_staff_early_starts.sql` after migrations 001-014 before deploying this
control. It records the signed-in employee and claims the room before contacting
Singa. Cleaning, venue hours, existing timers, local bookings, pending customer
adjustments, fresh EventHost blocks and the 20-minute cleaning gap still apply.
The original booking remains reserved until the confirmed timer is committed.

An ambiguous Singa response or failed finalization keeps a durable
`recovery_required` claim. Do not repeatedly press Start: verify the actual Singa
timer and use the reference shown to investigate. After verifying the remote
timer, a service-role operator can set its `remote_session_id` and retry
`finish_staff_early_start`; if no timer was created, explicitly mark the claim
`failed`. Never clear an uncertain claim without checking Singa first. No guest
message or new payment is sent by this staff operation.

## Conflict sources and freshness

Actual booking writes force a fresh authenticated EventHost schedule request,
including customer checkout, kiosk checkout/extension, customer modifications,
staff blocks, staff edits and ordinary staff timer extensions. They refuse to
proceed against a stale schedule or missing production schedule configuration.
Passive displays may still use the short cache with explicit freshness warnings.
The existing manager timer-extension override remains intentional.

Local booking conflicts are also checked under database room locks. Versioned
edits reject a stale staff/customer snapshot. Staff edits refuse an active Singa
session or a live pending customer payment adjustment, including adjustments for
another room/date. Expired unpaid adjustments do not indefinitely lock the editor.

Independent EventHost/Tripleseat bookings are authoritative external blocks and
remain read-only here. Exact staff event copies reconcile by matching room, time
instants and event name. Only an explicit `EVENT-vip-<local-booking-id>` feed echo
can be treated as our own VIP booking when its returned window is out of date.
Different names/times or independent IDs must not be silently hidden.

An independent operator can still change Tripleseat after a guest pays here.
There is no shared cross-platform database transaction. Such new upstream
conflicts must remain visible and be resolved by staff, never by silently moving
or cancelling a paid guest. Fresh validation reduces stale-source booking races;
it cannot lock an unrelated upstream service.

## Deployment order

1. Apply `supabase/migrations/009_versioned_schedule_edits.sql` to the existing
   project after migrations 001-008. Do not rerun `setup-all.sql` on production.
2. Run `supabase/checks/009_schedule_edits.sql`. Its synthetic records are inside
   a rolled-back transaction, so no real reservation or Singa room is changed.
3. Deploy the application. Versioned edits deliberately fail closed if the new
   function is absent; they never fall back to an unprotected database update.
4. Verify staff detail editing and drag review screens, source freshness and
   guest availability. Do not confirm a real booking move just for testing.

Only the existing service role can execute the new function. No new public
database access, credentials or customer communications are introduced.

## Automated verification

`npm run check` runs application tests, lint, TypeScript and the production build.
The isolated PostgreSQL tests execute the actual migration using PGlite without
live credentials. They cover stale/concurrent versions, cleaning boundaries,
pending adjustments, check-in/session locks, VIP section changes, six-hour bounds,
interval consistency, payment/source preservation and function permissions.
