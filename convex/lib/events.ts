import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Recipient } from "./validators";

type Status = "sending" | "sent" | "retrying" | "failed" | "skipped";

/**
 * Idempotent upsert keyed by `dedupeKey`.
 * - first write inserts the row;
 * - later writes update status / attempts;
 * - once a row is "sent" it is final: repeats are reported as duplicates and
 *   change nothing (n8n retries, a re-run workflow or a replayed request can't
 *   double-count or flip a success back to failure).
 */
export async function recordEvent(
  ctx: MutationCtx,
  args: {
    requestId: Id<"requests">;
    kind: "notification" | "reminder";
    event: string;
    recipient: Recipient;
    dedupeKey: string;
    status: Status;
    detail?: string;
  },
): Promise<{ duplicate: boolean }> {
  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_dedupeKey", (q) => q.eq("dedupeKey", args.dedupeKey))
    .unique();
  const now = Date.now();
  if (!existing) {
    await ctx.db.insert("automationEvents", { ...args, attempts: 1, updatedAt: now });
    return { duplicate: false };
  }
  if (existing.status === "sent") return { duplicate: true };
  await ctx.db.patch(existing._id, {
    status: args.status,
    detail: args.detail,
    // The outcome of a claimed ("sending") attempt is the same attempt, not a new one.
    attempts: existing.status === "sending" ? existing.attempts : existing.attempts + 1,
    updatedAt: now,
  });
  return { duplicate: false };
}
