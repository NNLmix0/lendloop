import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { appError } from "./errors";

// Per-account limits on what a signed-in user can do, on top of the business
// caps in LIMITS (10 new requests a day, 20 live listings). All are token
// buckets: `capacity` is the burst a real person can need in one sitting,
// `rate` is the sustained pace after it. Each number comes from the busiest
// legitimate use, then leaves headroom so nobody using the app normally ever
// sees the error. A limit only counts work that succeeded: a mutation that
// throws rolls back its token too.
//
// The limiter state lives in Convex (the rate-limiter component) and is
// updated in the same transaction as the action, so parallel calls can't
// overspend it.
export const rateLimiter = new RateLimiter(components.rateLimiter, {
  /**
   * Actions that email another person: request, cancel, approve, decline,
   * mark returned, delete a listing.
   * Busiest real case: a lender with the maximum 20 listings comes back to a
   * backlog and answers it in one go. Ten requests in a row is already more
   * than the demo neighbourhood sees in a week, so capacity 10. After that
   * one every 2 minutes (30/hour) still lets them keep going at a human pace.
   * Worst case for abuse: 30 emails an hour from one account instead of one
   * per click, with the 10-a-day request cap on top for new requests.
   */
  notifyingAction: { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  /**
   * Creating or editing a listing. Filling the form takes ~30 s, so ten in a
   * row is listing a whole shed in one sitting; then 20/hour (one every 3
   * minutes). It stops scripted catalogue churn (create, delete, repeat),
   * which the 20-live-listings cap alone doesn't.
   */
  listingWrite: { kind: "token bucket", rate: 20, period: HOUR, capacity: 10 },
  /**
   * Upload URLs for listing photos. One per listing, plus a retry or a
   * changed mind: capacity 10, then 30/hour. Each upload is at most 5 MB
   * (the client re-encodes to well under 1 MB), so one account can park at
   * most ~150 MB an hour, and unattached files are deleted within the hour.
   */
  photoUpload: { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  /**
   * Admin moderation (Trusted Lender switch, removing listings). Admins are
   * trusted, so the limit is generous: it only bounds the damage a stolen
   * admin session can do before someone notices.
   */
  adminAction: { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  /**
   * users.store runs once per app load. Five tabs opened at once is the
   * burst; 20/minute is far above anyone refreshing by hand. Past it the
   * profile just isn't refreshed: signing in never fails on this limit.
   */
  profileSync: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 5 },
  /**
   * Global, not per account: calls to the n8n endpoints with a bad signature.
   * n8n never sends one; a wrong secret produces a handful (3 tries per call,
   * two calls per run). Past 30 a minute forged calls get 429 and stop being
   * logged one by one, so a flood can't bury real warnings. Correctly signed
   * calls are never limited: a flood can't block the reminder run.
   */
  badSignature: { kind: "fixed window", rate: 30, period: MINUTE },
});

export type RateLimitName = "notifyingAction" | "listingWrite" | "photoUpload" | "adminAction";

/** Consumes one token for this user, or refuses with a message saying when to try again. */
export async function enforceRateLimit(ctx: MutationCtx, name: RateLimitName, userId: Id<"users">) {
  const { ok, retryAfter } = await rateLimiter.limit(ctx, name, { key: userId });
  if (!ok) {
    const minutes = Math.max(1, Math.ceil(retryAfter / MINUTE));
    throw appError("RATE_LIMITED", `You're doing that too often. Try again in ${minutes} min.`);
  }
}
