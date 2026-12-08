import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { publicName } from "./lib/auth";
import { daysBetween, isIsoDate } from "./lib/dates";
import { recordEvent } from "./lib/events";

// Backing functions for the overdue-reminder workflow (n8n -> Convex). They are
// internal: reachable only through the HMAC-checked HTTP routes in http.ts.

export const REMINDER_EVENT = "loan.overdue_reminder";

export function reminderKey(loanId: string, runDate: string) {
  return `reminder:${loanId}:${runDate}`;
}

/** A claim with no write-back after this long (the run crashed mid-way) can be claimed again. */
export const CLAIM_TTL_MS = 15 * 60_000;
/** Upper bound per run; anything beyond is picked up by the next run. */
const CLAIM_BATCH = 500;

/**
 * Claims the overdue reminders for `runDate` before any email is sent.
 *
 * Approved loans due before `runDate` get a reminder row in state "sending",
 * keyed by (loan, runDate), in this one transaction. An overlapping run (the
 * schedule plus a manual run) sees the claim and skips the loan, and a re-run
 * after a successful day skips "sent" rows, so nobody is emailed twice for the
 * same day. Only the loans claimed here are returned to n8n.
 */
export const claimReminders = internalMutation({
  args: { runDate: v.string() },
  handler: async (ctx, { runDate }) => {
    const now = Date.now();
    const loans = await ctx.db
      .query("requests")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", runDate))
      .take(CLAIM_BATCH);

    const claimed = [];
    for (const loan of loans) {
      const dedupeKey = reminderKey(loan._id, runDate);
      const existing = await ctx.db
        .query("automationEvents")
        .withIndex("by_dedupeKey", (q) => q.eq("dedupeKey", dedupeKey))
        .unique();
      if (existing?.status === "sent") continue;
      if (existing?.status === "sending" && now - existing.updatedAt < CLAIM_TTL_MS) continue;

      const [tool, borrower, owner] = await Promise.all([
        ctx.db.get(loan.toolId),
        ctx.db.get(loan.borrowerId),
        ctx.db.get(loan.ownerId),
      ]);
      if (!borrower?.email) continue;

      if (existing) {
        await ctx.db.patch(existing._id, { status: "sending", attempts: existing.attempts + 1, detail: undefined, updatedAt: now });
      } else {
        await ctx.db.insert("automationEvents", {
          requestId: loan._id,
          kind: "reminder",
          event: REMINDER_EVENT,
          recipient: "borrower",
          status: "sending",
          attempts: 1,
          dedupeKey,
          updatedAt: now,
        });
      }
      claimed.push({
        loanId: loan._id,
        borrower: { name: publicName(borrower), email: borrower.email },
        lender: { name: publicName(owner) },
        tool: { name: tool?.name ?? "the tool" },
        dueDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, runDate),
      });
    }
    return claimed;
  },
});

export type RecordReminderResult =
  | { ok: true; duplicate: boolean }
  | { ok: false; error: "invalid_loan_id" | "loan_not_found" | "invalid_run_date" };

/** Idempotent write-back from n8n: one reminder row per (loan, runDate). */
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

    const { duplicate } = await recordEvent(ctx, {
      requestId: loanId,
      kind: "reminder",
      event: REMINDER_EVENT,
      recipient: "borrower",
      dedupeKey: reminderKey(loanId, args.runDate),
      status: args.status,
      detail: args.detail?.slice(0, 300),
    });
    return { ok: true, duplicate };
  },
});
