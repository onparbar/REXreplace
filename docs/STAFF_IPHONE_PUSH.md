# Staff iPhone room alerts

The native On Par app opens the existing `/staff` dashboard and uses its employee PIN session. Room controls and employee attribution stay in the booking application. Cleaning alerts use Apple Push Notification service (APNs), rather than a foreground browser sound.

This source is prepared for deployment. No live database migration, Apple credential installation, or production deployment was performed as part of its preparation.

## Production status — October 30, 2026

After user approval, migration 012 was applied to the On Par production project and its table/RPC permissions were verified. Both app-specific Apple push keys were created and installed as server-only Worker secrets. Worker version `96c66e2e-2400-45ea-b959-3e28448c0187` is deployed at `onparbookings.com`. Live authenticated maintenance returned `configured:true` with no failures, and an actual scheduled minute cron completed with outcome `ok` and zero exceptions. Do not reapply migration 012 to this database.

Native development build 2 is installed on the test iPhone. Authenticated sandbox registration is verified. The user confirmed locked-screen receipt and that tapping the alert opens the staff dashboard and keeps the app open. The native notification delegate completes on the main actor to avoid a UIKit state-restoration crash. These targeted device tests did not change live room sessions. Private key backups are stored outside both repositories with owner-only permissions.

## Setup

1. Apply `supabase/migrations/012_staff_push.sql` after the existing migrations. Tokens, delivery receipts, and push-session revocations have RLS and service-role-only permissions. Browser Supabase clients cannot read them.
2. In Apple Developer, enable Push Notifications for the native app's registered identifier, **`com.onparbar.onpar`**, and refresh its signing profile. The current native signing team is **`Q3732K9A5F`**. Keep the app's actual bundle ID and APNs topic identical.
3. Create a topic-specific APNs key for each needed environment. Newly created Apple keys are single-environment: use a sandbox key for development and a separate production key for TestFlight/App Store. Install these **server-only Cloudflare Worker secrets** using `wrangler secret put`:

   ```text
   APNS_TEAM_ID=Q3732K9A5F
   APNS_BUNDLE_ID=com.onparbar.onpar
   APNS_SANDBOX_KEY_ID=<sandbox Apple key ID>
   APNS_SANDBOX_PRIVATE_KEY=<contents of the sandbox Apple .p8 key>
   APNS_PRODUCTION_KEY_ID=<production Apple key ID>
   APNS_PRODUCTION_PRIVATE_KEY=<contents of the production Apple .p8 key>
   ```

   Literal `\n` or real PEM newlines are accepted for each private key. Do not commit keys, include them in the iPhone app, or use a `NEXT_PUBLIC_` environment variable. You can configure only sandbox initially; production registrations then explicitly return `503` until their matching key is installed. The existing Supabase service-role settings, staff signing secret, and employee roster are also required.
4. Run `npm run check` and `npm run build:cloudflare`, review the changes, then deploy the booking Worker. Its existing one-minute cron now runs cleaning notification delivery independently of payment reconciliation.
5. Install the signed app on a physical iPhone. Sign in as staff, enable room alerts, and accept iOS notification permission. Debug builds register with `sandbox`; Release/TestFlight/App Store builds use `production`. Test the required environments using an authorized test room/session, including a locked phone, notification tap, and sign-out. APNs acceptance is not a guarantee that iOS displayed a notification; user settings, Focus, connectivity, and Apple delivery still apply.

An isolated **remote Cloudflare preview** was tested against Apple's sandbox endpoint using a fake device token and no authorization. Apple returned `403 MissingProviderToken`, confirming that hosted Worker `fetch` can reach the APNs transport. No production routes, real device token, or Apple key were used. Local Node/workerd `fetch` is not an equivalent HTTP/2 delivery test. Real key/topic/device acceptance must still be verified on the deployed Worker and physical iPhone.

## Native registration contract

Same-origin requests from the authenticated staff webview:

```http
POST /api/staff/push-devices
Content-Type: application/json
Cookie: onpar_staff_session=<HttpOnly staff session>

{"token":"<APNs device token as hex>","environment":"sandbox"}
```

Success: `200 {"ok":true,"expiresAt":"<ISO8601 staff-session expiry>"}`. Repeating the same registration updates its expiry/identity without duplicating the device. `DELETE` at the same URL with the same JSON unregisters the current session/device and returns `200 {"ok":true}`.

Errors are `400` invalid token/environment, `401` missing/expired/removed/revoked staff identity, `403` foreign origin, `429` rate limit, and `503` unavailable Apple configuration or storage/migration. No registration is reported successful when the configuration/storage checks fail. Syntactically valid Apple credentials still require a real APNs send to validate Apple's permissions.

Tokens expire with the signed seven-day staff session. The app must register again after signing in anew. Registration is bound to the server-derived employee and session hash; the client cannot extend it or choose another employee. A server-side HMAC proof also invalidates registrations when the staff signing secret rotates. Staff roster removal and expired registrations are pruned before delivery. Existing `/api/staff/logout` atomically revokes that push session before clearing the cookie, so a late registration cannot restore it. If revocation storage fails, logout returns `503` and keeps the cookie for a safe retry. Already accepted/in-flight Apple notifications cannot be recalled.

## Delivery behavior

- The cron calls protected `POST /api/internal/cleaning-push` using the existing internal secret. It generates due cleaning events even when nobody has the staff page open.
- For a completed reservation explicitly ended in Singa, cleaning uses the latest stored `ENDED` session's actual end time, including an early stop. This is a cleaning-only projection: the paid booking window/price is not modified. Live restarted/extended sessions, rescheduling, and a newer occupied room suppress stale turnover alerts. This reads our stored session state and makes no extra Singa provider request.
- Each latest unresolved room event is keyed by alert ID, effective room end, and guest-ready state. Database leases and receipts suppress repeated successful sends across polling, retries, and concurrent workers. A new guest-waiting state creates one new notification version.
- Each delivery claim rechecks the current session, durable sign-out revocation, and uncleaned/unmodified room event. Cleaned, extended, superseded, and rebound events are skipped.
- Failed sends retry on a later minute. Invalid/unregistered Apple tokens are removed conditionally so a stale response cannot remove a newer registration. A crash after Apple accepts a push but before its receipt is stored can still cause a retry; delivery is not exactly once.
- Each environment uses its own Apple key and JWT cache. Devices whose environment is currently unconfigured count as skipped; registration in that environment is refused, rather than claiming alerts are enabled.
- Notifications contain the room name, a cleaning message, and the fixed destination `/staff`. They contain no guest name, phone, email, payment information, or authentication token. Apple may retain them for up to five minutes while a phone reconnects.
- The internal response reports accepted `sent`, `failed`, `skipped`, `disabled`, and whether configuration is present. Missing configuration reports `configured:false`; the native registration API separately refuses enabling alerts until configured.

The website's existing foreground sounds/polling remain available alongside native notifications.
