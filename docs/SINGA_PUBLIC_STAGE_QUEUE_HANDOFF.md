# Singa Public Stage Queue-Time Handoff

Last verified: August 18, 2026

## Goal

Read the estimated wait for On Par Entertainment's public karaoke stage from a
separate application without joining, starting, stopping, or modifying the Singa
queue.

This integration is independent of the private-room timer and code-generation
integration.

## Short Answer

Use Singa's public Business API zone-detail endpoint:

```text
GET https://business-api.singa.com/v1/public/zones/{zone_id}
```

No Singa username, password, access token, or API key is required for this
request.

For On Par's public stage:

```text
Venue ID:       ven_01he2x75nmeey8m93b5madk9et
Zone ID:        zone_01kagmx6mnf4ate09115a73cys
Legacy queue:   que_01he2x7e45esq8r2fve7vh3c88
Display name:   On Par Entertainment - Public Stage
```

The production request is therefore:

```text
GET https://business-api.singa.com/v1/public/zones/zone_01kagmx6mnf4ate09115a73cys
```

## Response Semantics

When the public-stage request session is active, the response includes a
`session` object:

```json
{
  "id": "zone_01kagmx6mnf4ate09115a73cys",
  "venue_id": "ven_01he2x75nmeey8m93b5madk9et",
  "name": "On Par Entertainment - Public Stage",
  "session": {
    "public_code": "ABCD",
    "queue_length": 20
  }
}
```

Despite its name, Singa documents `queue_length` as the **estimated queue wait
in minutes**, not the number of singers or songs.

Interpret the result as follows:

| API value | Meaning | Suggested UI |
| --- | --- | --- |
| `session: null` | The public-stage request session is not running | Public karaoke requests are not open |
| `session.queue_length: 0` | The session is active with no estimated wait | Join now - no current wait |
| `session.queue_length: N` | The session is active with an estimated wait of N minutes | Estimated wait: about N min |
| Request error | Singa could not be reached or returned invalid data | Wait time temporarily unavailable |

Never translate `session: null`, a timeout, or an API error into a zero-minute
wait.

At the time of this handoff, Singa returned `session: null` for the Public
Stage. That means the stage session was inactive at that moment; it does not
mean the wait was zero.

## Quick Manual Check

```bash
curl --fail --silent --show-error \
  https://business-api.singa.com/v1/public/zones/zone_01kagmx6mnf4ate09115a73cys
```

The list endpoint can be used to rediscover zones:

```text
GET https://business-api.singa.com/v1/public/zones?venue_id=ven_01he2x75nmeey8m93b5madk9et
```

Important: the zone list does not include live `session` data. Fetch the
individual zone detail after locating the zone.

## Recommended TypeScript Client

Put the Singa call behind the new application's server/API layer. This avoids
browser CORS differences, centralizes validation, and gives the application one
place to apply a timeout and short cache.

```ts
const SINGA_BUSINESS_API = "https://business-api.singa.com/v1";
const PUBLIC_STAGE_ZONE_ID =
  process.env.SINGA_PUBLIC_STAGE_ZONE_ID ??
  "zone_01kagmx6mnf4ate09115a73cys";

type SingaZoneSession = {
  public_code: string;
  queue_length: number;
};

type SingaZoneDetail = {
  id: string;
  venue_id: string;
  name: string;
  session: SingaZoneSession | null;
};

export type PublicStageWait =
  | {
      status: "active";
      waitMinutes: number;
      publicCode: string;
      checkedAt: string;
    }
  | {
      status: "inactive";
      checkedAt: string;
    }
  | {
      status: "unavailable";
      checkedAt: string;
    };

export async function getPublicStageWait(): Promise<PublicStageWait> {
  const checkedAt = new Date().toISOString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);

  try {
    const response = await fetch(
      `${SINGA_BUSINESS_API}/public/zones/${PUBLIC_STAGE_ZONE_ID}`,
      {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      return { status: "unavailable", checkedAt };
    }

    const zone = (await response.json()) as SingaZoneDetail;

    if (zone.id !== PUBLIC_STAGE_ZONE_ID) {
      return { status: "unavailable", checkedAt };
    }

    if (zone.session === null) {
      return { status: "inactive", checkedAt };
    }

    const waitMinutes = zone.session.queue_length;
    const publicCode = zone.session.public_code;

    if (
      !Number.isInteger(waitMinutes) ||
      waitMinutes < 0 ||
      typeof publicCode !== "string" ||
      publicCode.length === 0
    ) {
      return { status: "unavailable", checkedAt };
    }

    return {
      status: "active",
      waitMinutes,
      publicCode,
      checkedAt,
    };
  } catch {
    return { status: "unavailable", checkedAt };
  } finally {
    clearTimeout(timeout);
  }
}
```

If the public join code is not meant to appear in the new interface, omit
`publicCode` from the application's own API response. It is not needed to show
the wait time.

## Polling and Caching

- Poll every 10 to 15 seconds while the wait is visible.
- Pause browser polling when the tab is hidden.
- Do not poll once per component; use one server endpoint or shared client
  store.
- A 5 to 10 second server cache is reasonable if multiple screens consume the
  same value.
- Keep the most recent successful value internally, but label it stale rather
  than presenting it as current after an upstream failure.
- Include `checkedAt` in the application's response for troubleshooting.
- Do not alert merely because `session` is null; the stage may legitimately be
  closed.

## What This Endpoint Does Not Provide

The public zone endpoint does not expose:

- Singer names
- Song names
- Exact song order
- Number of requests
- Per-singer positions

Singa's Party Mode host receives the complete request list and ETA state through
this websocket:

```text
wss://api.singa.com/v1.5/ws/party
```

The normal guest connection only receives that guest's own requests and ETA.
Do not attempt to obtain the full queue by resuming the host session from a
second application. Host websocket commands can change session state, request
status, and playback workflow.

If the exact singer/song lineup is required, use one of these approaches:

1. Ask Singa for a supported read-only host/queue endpoint.
2. Add a read-only data publisher inside the actual stage-host application.
3. Run a supervised integration that receives host events from session start,
   with explicit safeguards preventing all websocket commands that mutate the
   queue.

The estimated wait integration above does not need the websocket.

## APIs to Avoid for This Feature

The legacy endpoint below returns queue configuration and opening-hour metadata,
not the live estimated wait:

```text
GET https://api.singa.com/v1.4/pro/queues/
```

It requires authenticated Singa credentials and should not be used for a simple
public-stage wait display.

Do not call either of these observer-side Business API operations:

```text
PUT    /v1/zones/{zone_id}/session
DELETE /v1/zones/{zone_id}/session
```

Those operations set or clear the live session data. The Singa host owns that
state.

## Production Checklist

- [ ] Store the zone ID as configuration, not a user-controlled URL parameter.
- [ ] Make the upstream request from the server.
- [ ] Apply a five-second timeout.
- [ ] Validate that `queue_length` is a non-negative integer.
- [ ] Treat `session: null` as inactive, not zero wait.
- [ ] Treat malformed responses, timeouts, 429s, and 5xx responses as
      unavailable.
- [ ] Poll no faster than every 10 seconds.
- [ ] Never log Singa passwords, access tokens, Party tokens, or public codes.
- [ ] Verify behavior once with the stage session off, once active with no
      requests, and once active with a supervised test request.
- [ ] Verify that ending the Singa stage session returns the UI to inactive.
- [ ] Confirm that upstream failures do not leave a misleading permanent wait
      value on screen.

## Verification Scenarios

1. **Stage offline:** API returns `session: null`; UI says requests are not open.
2. **Stage active, empty queue:** API returns `queue_length: 0`; UI says no
   current wait.
3. **Stage active, populated queue:** API returns a positive integer; UI displays
   an approximate minute wait.
4. **Singa timeout:** application returns `unavailable`; it does not show zero.
5. **Malformed payload:** application rejects negative, fractional, missing, or
   non-numeric wait values.
6. **Session ends between polls:** next poll changes from active to inactive.
7. **Multiple displays:** all displays consume the same cached server result
   rather than independently hammering Singa.

## Official References

- Singa Business API OpenAPI UI: https://business-api.singa.com/docs
- Singa Party Mode: https://help.singa.com/en/articles/14044990-how-to-use-singa-party-mode
- Requesting songs at a venue: https://help.singa.com/en/articles/2425217-how-to-request-songs-in-venues
