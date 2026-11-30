# Cleaning Log and Singa Incident Texts

Apply `supabase/migrations/011_cleaning_and_provider_alerts.sql` to the existing
database before deploying the application. Both new tables use RLS; only the
service role can read the cleaning log or claim incident notifications.
Apply `supabase/migrations/014_room_cleaning_retry.sql` to existing installations
as well. It repairs alerts that became active again after their exact turnover
was already logged as cleaned, and prevents later alert writes from reopening
that same completed turnover. Existing cleaning timestamps and employee
attribution are preserved.

## Cleaning

The staff Cleaning tab filters completed cleaning actions by completion date in
America/New_York and optionally by employee or karaoke room. Weekday averages
combine matching local completion weekdays across the selected range, include
all seven days, and expand to show each responsible employee's count and average.
The room and weekday calculations reuse the existing response without another
network request. The completion log displays 50 rows per page; all loaded records
remain included in the averages. Each action records the signed-in
employee, room, reservation-end time, optional first guest-ready alert, and the
time staff clicked Room cleaned. Identity cannot be supplied by the browser.

- End-to-cleaned measures elapsed time from the reservation ending to the click.
- Guest-alert response measures the first guest-ready alert to the click. Actions
  without a guest alert are excluded from response averages, not counted as zero.
- Neither metric measures hands-on cleaning work; there is no cleaning-start button.
- One click clears the existing room alerts atomically with one audit entry.
  Repeated/concurrent clicks do not inflate averages. A newer unseen turnover
  must be refreshed before it can be dismissed.
- Retrying an already logged turnover resolves its alert without adding another
  cleaning record. Successful saves clear the calendar immediately; a delayed
  earlier poll cannot restore the cleared banner. Failed saves retain the alert
  and display the server's error so staff can retry.
- Attribution starts with this deployment. Older cleared alerts do not reveal who
  clicked them, so no employee identity is invented or backfilled.

## Singa

Existing Singa requests are observed for access errors, missing collection routes,
method changes, server/network failures, and unexpected response formats. No new
Singa polling, diagnostic request, or retry is added. Normal missing individual
sessions and ordinary input-validation errors do not trigger texts. The existing
legacy token-renewal retry remains unchanged; a recovered 401 does not notify.

Next.js `after` runs notification work after the response. A durable Supabase
claim suppresses duplicate alerts across Workers and restricts texts to one per
hour globally. If Twilio cannot accept a message, the next failed request may
retry notification after five minutes. Texts go to +13309906737 and contain only
the error category/status and a staff-dashboard link, never provider response
bodies, tokens, organization IDs, or guest information.

An error cannot establish that Singa changed its routes. Texts explicitly say
"Possible access or API route change". Detection happens on the next existing
Singa request, not while the application is idle. A provider or database outage
can prevent notification delivery; sanitized server logs remain the fallback.
