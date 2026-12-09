# Rate limits

Defined in `convex/lib/rateLimits.ts`. The daily and listing caps (see the README's [security section](../README.md#security-and-data-minimisation)) limit *how much* one account can do. The rate limits limit *how fast*,
so a script with a stolen session can't burn through a day's budget in a second, and a lender's inbox
fills at most at a human pace. They are token buckets per account
([`@convex-dev/rate-limiter`](https://www.convex.dev/components/rate-limiter)), checked inside the same
mutation as the write: a call that fails validation rolls its token back, so typos cost nothing.

| Limit | Applies to | Burst | Refill | How the numbers were chosen |
| --- | --- | --- | --- | --- |
| `notifyingAction` | request, cancel, approve, decline, mark returned, delete own listing (each emails someone) | 10 | 30 / hour (one every 2 min) | The busiest honest user is a lender with a backlog: clearing 10 pending requests is a burst of 10 clicks. After that, one action every 2 minutes is still faster than anyone reads and answers requests. Worst case for abuse: 10 + 30 = 40 emails in the first hour, then 30 an hour, from one account, instead of thousands a minute |
| `listingWrite` | create and edit a listing | 10 | 20 / hour | Filling the form takes about 30 s, so 10 in a row is someone listing a whole shed. The 20-listing cap stops accumulation; this stops create/delete churn and edit spam |
| `photoUpload` | upload URL for a listing photo | 10 | 30 / hour | One photo per listing plus a retry or a changed mind. Each file is at most 5 MB (photos are re-encoded to well under 1 MB in the browser), so one account can park at most ~150 MB an hour, and unattached uploads are deleted within the hour |
| `adminAction` | remove a listing, change trusted-lender status | 30 | 120 / hour | Moderation comes in sweeps (a spammer's 20 listings at once), so the burst is generous. It still bounds what a hijacked admin session can wipe before someone notices |
| `profileSync` | `users.store` (runs once per app load) | 5 | 20 / minute | 5 open tabs is the burst; reloading more often than every 3 s is not a person. Past it the name and email simply aren't refreshed from Clerk that time, so the app never breaks on this limit |
| `badSignature` | HTTP endpoints, only calls with a bad signature | — | 30 / minute, global | n8n never sends a bad signature, and a misconfigured secret produces a handful per run. Past 30 a minute the endpoint answers 429 without logging, so a flood can't fill the logs. Correctly signed calls are never limited, so a forger can't use this to block the real reminders |
