# Staff Live Karaoke Transfers

Drag a paid, checked-in karaoke block onto another karaoke row and confirm.
Live moves preserve the original start/end, duration, amount collected, guest
contact, and reservation ID. Horizontal dragging does not extend or reschedule a
running booking. Upcoming karaoke time edits and VIP moves retain their existing
rules. Imported EventHost and standalone Singa blocks cannot be transferred here.

## Checks and Order

1. Authenticate staff; verify the optimistic booking version and party capacity.
2. Refresh EventHost and local conflicts for the remaining window, including the
   20-minute reset. Reject unclean destinations and pending payment adjustments.
3. Atomically claim both rooms in `live_room_transfers`; block competing booking
   and session writes. Claims do not automatically expire during uncertain outcomes.
4. Verify the original remote session ID and that the destination device is empty.
5. Start only the destination for remaining time and set its exact original end.
   Persist its remote ID before stopping the source.
6. Recheck the original remote session, stop it, and atomically update the booking
   and existing session linkage. Create a source-room cleaning alert and retain a
   20-minute source reset. Refresh the calendar and room deck immediately.

No guest charge/refund or new booking is created. A guest looking up the same
phone number after the transfer sees the new assigned room.

## Failure Recovery

Before the source is stopped, known destination sessions are removed on failure,
and the claim becomes `failed`. Unknown create/delete outcomes or failed database
finalization become `recovery_required`, blocking further room mutations.

Inspect `live_room_transfers` by the reference shown in the staff error. Compare
both mapped Singa devices with `source_session_code`, `target_session_code`, and
`ends_at`. Never blindly retry or unlock a claim without checking the devices.

- Source still running, destination safely stopped: mark the claim `failed`.
- Source stopped, destination running at the correct end: restore `state='claimed'`
  and invoke `finish_live_room_transfer(id)` through the service role/SQL editor.
- Unknown destination ID: reconcile the actual device before completing or aborting.

Finalization is idempotent. Its single retry handles a lost successful response.
If both devices are uncertain, staff must resolve the actual Singa timers first.

## Deployment and Tests

Apply `supabase/migrations/010_live_room_transfers.sql` once to the existing
database before deploying the Worker. Do not rerun `setup-all.sql` on production.
The table is service-role-only and the two RPCs are not publicly executable.

Run `npm test -- --no-file-parallelism --maxWorkers=1`. Tests cover real SQL claims,
concurrent booking/session writes, stale versions, capacity, exact end preservation,
provider failures, occupied devices, mismatched source IDs, and recovery locks.
