import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Recipient } from "./validators";

export type NotificationEvent =
  | "request.created"
  | "request.cancelled"
  | "request.approved"
  | "request.rejected"
  | "loan.returned";

/**
 * Queue a webhook to n8n. Scheduling from inside the mutation is a transactional
 * outbox: the job only exists if the status change commits, and the HTTP call
 * happens afterwards in an action, never inside the transaction.
 */
export async function notify(
  ctx: MutationCtx,
  requestId: Id<"requests">,
  event: NotificationEvent,
  recipient: Recipient,
) {
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, {
    requestId,
    event,
    recipient,
    occurredAt: Date.now(),
    attempt: 1,
  });
}
