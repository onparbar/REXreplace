# Staff Room Deck Buffer Override

Deployment requires migrations 016, 018, 019, and 020 before publishing the application. Migration 018 adds the reviewed Room Deck command; 019 adds the reviewed existing-reservation early-start command. Migration 020 makes that command return HTTP 409 for business-rule rejections instead of the retryable SQLSTATE 40001. Public booking functions remain unchanged.

## Flow

1. Staff choose a start duration in the Room Deck.
2. Any reservation overlap or buffer conflict opens an **Are you sure?** dialog showing the affected booking, source, times, overlap minutes, and the consequences. Other bookings are not automatically moved or cancelled.
3. The signed-in employee clicks **Yes, start room anyway**. No separate manager PIN is required. Clicking confirms the room is empty, cleaned, and ready; the employee and reviewed conflicts are recorded.
4. Server rechecks fresh EventHost data, local reservations, cleaning status, and venue closing rules. A fingerprint binds confirmation to the displayed booking IDs and times. A changed schedule requires fresh review. The database serializes room starts and rejects newly appearing or changed local conflicts.
5. A staff calendar block and review audit are saved. Singa starts only if its room is not already running. An uncertain/failed Singa start follows the existing saved-block/timer-failed staff response; staff must verify before trying again.

This staff-only confirmation permits reviewed overlaps as well as reset-gap exceptions. Outstanding cleaning alerts must still be marked cleaned. It does not enable guest overrides, waive customer payment, change other bookings, override venue closing times, or replace active Singa sessions. Timer-extension workflows are unchanged.

## Starting an Existing Booking Early

The reservation detail action **Start early - full booked time** uses the same warning and signed-employee review. The dialog shows the original and proposed times. Approval is tied to the displayed conflicts and the booking version; changed times require a new review.

`claim_staff_early_start_reviewed` rechecks local conflicts under the room lock and records the reviewed conflicts on `staff_early_starts`. The original window remains held while Singa is contacted. Only a confirmed timer moves the same calendar block earlier, preserving its full purchased duration, price, and guest details. It does not create another paid reservation. Uncertain provider outcomes stay locked for staff verification rather than allowing a duplicate start.

Uncleaned rooms, active timers, in-flight starts/transfers, pending payment adjustments, and the recent live-transfer reset remain protected. Guest self-check-in still cannot use this override.

## Starting an EventHost Room Late

An ongoing imported karaoke event has a **Start event time remaining - until [end time]** button in its details and in the idle Room Deck. The server loads the event fresh and gives only the remaining time, capped at the original event end and venue closing time. The selected EventHost booking is part of the review, not treated as an unresolvable conflict.

The local runtime mirror preserves the event's original calendar window and guest/event name, uses `staff_event_booking` with zero new sales, and links to its EventHost ID in notes. Existing same-window event reconciliation prevents a duplicate imported calendar block. A failed start can reuse that mirror rather than insert another one. Live timer controls and cleaning use the existing local Singa-session wiring. An EventHost edit after room activation remains visible as a scheduling discrepancy rather than silently changing a running room's end time.

`create_staff_reviewed_room_start` is service-role-only. It records the signed employee, reviewed conflicts, and start outcome. A short in-flight guard prevents competing app starts. There is no fallback to an unprotected insert.

## Safe Preview

Run a development server and open `/dev/buffer-override`. This route is unavailable in production. It uses the same dialog component with synthetic details and makes no booking, payment, notification or Singa calls. The normal local `/staff` dashboard still uses the configured live integrations, so do not test real room controls there unintentionally.
