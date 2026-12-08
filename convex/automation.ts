import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { publicName } from "./lib/auth";
import { daysBetween, formatDay, isIsoDate } from "./lib/dates";
import { recordEvent } from "./lib/events";
import { LIMITS, REMINDER_EVENT } from "./lib/validators";

// Backing functions for the overdue-reminder workflow (n8n -> Convex). They are
// internal: reachable only through the HMAC-checked HTTP routes in http.ts.

export function reminderKey(loanId: string, runDate: string) {
  return `reminder:${loanId}:${runDate}`;
}

/** A claim with no write-back after this long (the run crashed mid-way) is marked failed and can be claimed again. */
export const CLAIM_TTL_MS = 15 * 60_000;
/** Most loans one run claims; the rest stay unclaimed for the next run. */
const CLAIM_BATCH = 500;
/** Stale claims closed per call; any left over are closed by the next call. */
const EXPIRE_BATCH = 200;

/**
 * Claims the overdue reminders for `runDate` before any email is sent.
 *
 * Approved loans due before `runDate` get a reminder row in state "sending",
 * keyed by (loan, runDate), in this one transaction. An overlapping run (the
 * schedule plus a manual run) sees the claim and skips the loan, and a re-run
 * after a successful day skips "sent" rows, so nobody is emailed twice for the
 * same day. Only the loans claimed here are returned to n8n.
 *
 * `runId` identifies the n8n execution. If the response to a claim is lost and
 * n8n retries the call, the same run gets its claimed loans back instead of
 * an empty list.
 */
export const claimReminders = internalMutation({
  args: { runDate: v.string(), runId: v.string() },
  handler: async (ctx, { runDate, runId }) => {
    const now = Date.now();

    // Close claims whose run never reported back (crash, restart, lost write-back),
    // so they show as failed instead of "sending" forever. Today's are re-claimed below.
    const stale = await ctx.db
      .query("automationEvents")
      .withIndex("by_status_updatedAt", (q) => q.eq("status", "sending").lt("updatedAt", now - CLAIM_TTL_MS))
      .take(EXPIRE_BATCH);
    for (const row of stale) {
      await ctx.db.patch(row._id, {
        status: "failed",
        detail: "No outcome reported by the reminder run (interrupted).",
        updatedAt: now,
      });
    }

    const claimed = [];
    // Streamed rather than take(N): loans already handled today don't count
    // towards the batch, so they can't starve the ones behind them.
    const overdue = ctx.db
      .query("requests")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", runDate));
    for await (const loan of overdue) {
      if (claimed.length >= CLAIM_BATCH) break;
      const dedupeKey = reminderKey(loan._id, runDate);
      const existing = await ctx.db
        .query("automationEvents")
        .withIndex("by_dedupeKey", (q) => q.eq("dedupeKey", dedupeKey))
        .unique();
      if (existing?.status === "sent") continue;
      const sameRun = existing?.status === "sending" && existing.claimId === runId;
      if (existing?.status === "sending" && !sameRun) continue; // another run holds it

      const [tool, borrower, owner] = await Promise.all([
        ctx.db.get(loan.toolId),
        ctx.db.get(loan.borrowerId),
        ctx.db.get(loan.ownerId),
      ]);
      if (!borrower?.email) continue;

      if (!existing) {
        await ctx.db.insert("automationEvents", {
          requestId: loan._id,
          kind: "reminder",
          event: REMINDER_EVENT,
          recipient: "borrower",
          status: "sending",
          attempts: 1,
          dedupeKey,
          claimId: runId,
          updatedAt: now,
        });
      } else if (!sameRun) {
        await ctx.db.patch(existing._id, {
          status: "sending",
          attempts: existing.attempts + 1,
          detail: undefined,
          claimId: runId,
          updatedAt: now,
        });
      }
      claimed.push({
        loanId: loan._id,
        borrower: { name: publicName(borrower), email: borrower.email },
        lender: { name: publicName(owner) },
        tool: { name: tool?.name ?? "the tool" },
        dueDate: loan.endDate,
        dueDateText: formatDay(loan.endDate),
        daysOverdue: daysBetween(loan.endDate, runDate),
      });
    }
    return claimed;
  },
});

export type RecordReminderResult =
  | { ok: true; duplicate: boolean }
  | { ok: false; error: "invalid_loan_id" | "loan_not_found" | "invalid_run_date" | "not_claimed" };

/**
 * Idempotent write-back from n8n: one reminder row per (loan, runDate).
 * Only a claimed reminder can get an outcome, so a stray or forged-date call
 * can't create reminder history the claim step never handed out.
 */
export const recordReminder = internalMutation({
  args: {
    loanId: v.string(),
    runDate: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<RecordReminderResult> => {
    if (!isIsoDate(args.runDate)) return { ok: false, error: "invalid_run_date" };
    const loanId = ctx.db.normalizeId("requests", args.loanId);
    if (!loanId) return { ok: false, error: "invalid_loan_id" };
    const loan = await ctx.db.get(loanId);
    if (!loan) return { ok: false, error: "loan_not_found" };
    const dedupeKey = reminderKey(loanId, args.runDate);
    const claim = await ctx.db
      .query("automationEvents")
      .withIndex("by_dedupeKey", (q) => q.eq("dedupeKey", dedupeKey))
      .unique();
    if (!claim) return { ok: false, error: "not_claimed" };

    const { duplicate } = await recordEvent(ctx, {
      requestId: loanId,
      kind: "reminder",
      event: REMINDER_EVENT,
      recipient: "borrower",
      dedupeKey,
      status: args.status,
      detail: args.detail?.slice(0, LIMITS.automationDetailMax),
    });
    return { ok: true, duplicate };
  },
});
