# Reservation-day Extra-time Text: Local Preview

Approved timing: **10 AM Eastern (America/New_York), on the reservation's venue operating day**. This stays at 10 AM local time across DST. Same-day bookings confirmed after 10 AM would get the extra-time message at least five minutes after their paid confirmation, if their booking is still eligible.

## Approved rollout

Exclude reservations on the day this feature is enabled, and all earlier operating days. Begin with reservations for the next Eastern calendar day, at 10 AM Eastern, and continue on subsequent reservation days. Do not send launch-day catch-up messages. This includes qualifying reservations purchased before deployment; the cutoff concerns the reservation date, not its purchase date.

The preview policy supports a `rolloutActivatedAt` guard. Production must persist and supply the original activation timestamp, not recalculate it on every deployment or job run. Enabling the feature on December 5, for example, means the first eligible reservation day is December 6. Nothing in this preview enables live sending.

## Preview

Development-only `/dev/reservation-day-text` shows a synthetic SMS, add-time page, direct GoTab checkout simulation, and paid/expired/unavailable outcomes. That page never creates a real reservation, GoTab tab, Singa timer, Twilio message, or database job.

The pure preview policy reuses package-difference pricing and the existing availability functions. It covers prepaid bookings before check-in as well as active rooms. The existing kiosk flow currently requires a running room; that behavior has NOT been changed.

## Proposed guest flow

1. Send once to verified, active GoTab-paid karaoke bookings after their original paid confirmation. Exclude cancelled, voided, unpaid, staff/event, missing-phone, and already-3-hour bookings. Skip when no extra hour fits; don't promise inventory in the text.
2. A booking-specific link opens an add-only page. The room, date, start time, and existing extras cannot be changed here. The existing 24-hour modification restriction remains in place for moving/rescheduling bookings; this is a separate day-of extension operation.
3. Select whole extra hours, subject to the combined three-hour maximum, room closing time, customer bookings, EventHost blocks, and the 20-minute cleaning buffer.
4. The guest clicks **Continue to payment** to open the custom, incremental GoTab checkout directly. Do not send a separate payment-link SMS in this phone-based flow; the existing kiosk flow is unchanged. Keep the original paid booking intact until payment is verified. Use the existing ten-minute hold, unpaid-tab voiding, payment amount reconciliation, and idempotent fulfillment processes.
5. On verified payment, extend the same staff-calendar block and send an updated confirmation. Before arrival, no Singa room is started. For a live room, use Singa's add-time feature and do not require another check-in.

## Production Implementation

- Migration `017_reservation_day_texts.sql` persists the original rollout timestamp, random booking-scoped link tokens, one-time message claims, and extension payment records. Tables are RLS-protected and the two write functions are service-role only. Re-running the migration does not reset the launch cutoff.
- `RESERVATION_DAY_TEXTS_ENABLED=true` enables reminder processing in the existing every-minute Cloudflare payment-maintenance job. There is no new Singa polling. Set it to `false` to stop future reminders without disabling already-paid extension recovery.
- The first reservation day is **December 6, 2026**, with first processing at **10 AM Eastern / 15:00 UTC**. December 5 reservations are excluded. Existing qualifying prepaid GoTab bookings are included; Rex imports, staff bookings and VIPs are excluded.
- New successful paid-confirmation sends record a receipt timestamp. Older paid bookings use their last paid-sync time or creation time as a compatibility fallback, not a claim of confirmed SMS delivery. Reminder sends honor Twilio's STOP blocking and use one provider attempt after a durable claim. Failed or uncertain sends are not automatically retried, avoiding duplicate messages after a lost response. Review `claimed_at`, `sent_at`, and `outcome` for support.
- `/add-time?id=...&token=...` is read-only until the guest submits whole-hour extra time. `/api/add-time` checks that exact booking's token, active paid state, venue day, current package prices, closing time, local reservations and fresh EventHost blocks. Tokens cease authorizing checkout after the booking ends or is cancelled/replaced. Links never authorize room/date/start changes.
- The POST creates an atomic extension hold using the source's current version. Only one extension checkout can remain open per source; refresh offers the protected existing checkout URL. It opens GoTab directly, without another payment-link SMS. Expiry and unpaid-tab voiding reuse the existing checkout process.
- Prearrival checkout creation closes 15 minutes before the original start, keeping the 10-minute payment window clear of the 5-minute-early check-in window. Guests can use the existing kiosk flow once their room is running. Unusually late prearrival payments that reach the check-in window are flagged for staff verification rather than racing an in-progress room start.
- Verified payments update the original block and total amount in an idempotent transaction. The child remains a completed payment receipt, excluded from duplicate calendar/history blocks. Running rooms use an exact Singa expiration target, not a repeatable additive request. Before arrival there is no Singa request. Active timer failures remain recoverable by the maintenance job; changed/conflicting bookings raise a staff help alert rather than overwriting another booking.
- The checkout return and payment-status routes distinguish paid-but-not-applied from completed fulfillment. The new confirmation screen does not tell a guest who has not arrived that their room has started.

## Operational Notes

- Use the booking's original confirmation link for ordinary 24-hour-ahead modifications. This day-of link is add-only and does not weaken that restriction.
- A `review` extension requires staff to verify its GoTab receipt, availability and room timer. Never ask the guest to pay again before checking the existing receipt. `applied` means the calendar update committed and the timer/completion step is retryable.
- The registered SMS campaign/consent must cover reservation-day extra-time messages. Twilio opt-out enforcement remains in place; a failed send is not bypassed with another number.
- A future EventHost change can independently create a conflict after checkout. This is flagged rather than silently fulfilled; staff may need to provide a resolution/refund through the existing process.

The sample date, customer, phone, GoTab link and booking-specific link in the preview remain synthetic. Production deployment was requested separately by the user.
