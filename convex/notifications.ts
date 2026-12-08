import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { publicName } from "./lib/auth";
import { formatRange } from "./lib/dates";
import { recordEvent } from "./lib/events";
import { signedHeaders } from "./lib/hmac";
import {
  notificationEvent,
  recipient as recipientArg,
  type AutomationStatus,
  type NotificationEvent,
  type RequestStatus,
} from "./lib/validators";

// Convex -> n8n: "a request was created / changed status".
//
// deliver() builds a minimal payload, signs it with HMAC and POSTs it to the
// n8n webhook. Transient failures (network, timeouts, 5xx, 408/429) are retried
// with backoff; every outcome is stored in automationEvents so it shows up in
// the UI and in the admin view. Delivery is at-least-once: n8n dedupes on
// eventId so a retry after a lost response doesn't send a second email.
//
// Convex owns the retries. n8n sends once per call and answers 500 on failure,
// and it alerts ops only when `delivery.attempt` is the last one, so an SMTP
// outage produces one alert per event rather than one per attempt.

export const MAX_ATTEMPTS = 5;
export const BACKOFF_MS = [10_000, 30_000, 120_000, 600_000]; // before attempt 2, 3, 4, 5
// Longer than n8n's worst case for one call (verify, compose, one SMTP send), so
// a slow send isn't mistaken for a failure and retried while it is still running.
const REQUEST_TIMEOUT_MS = 30_000;

/** The status each event describes. The payload reports this, not whatever the request is by delivery time. */
const EVENT_STATUS: Record<NotificationEvent, RequestStatus> = {
  "request.created": "pending",
  "request.cancelled": "cancelled",
  "request.approved": "approved",
  "request.rejected": "rejected",
  "loan.returned": "returned",
};

/** Outcomes of one delivery attempt ("sending" belongs to reminder claims only). */
const deliveryStatus = v.union(v.literal("sent"), v.literal("retrying"), v.literal("failed"), v.literal("skipped"));
type DeliveryStatus = Extract<AutomationStatus, "sent" | "retrying" | "failed" | "skipped">;

const deliveryArgs = {
  requestId: v.id("requests"),
  event: notificationEvent,
  recipient: recipientArg,
  /** When the status change committed; stays the same across retries. */
  occurredAt: v.number(),
  attempt: v.number(),
};

function dedupeKey(requestId: string, event: string, recipient: string) {
  return `notify:${requestId}:${event}:${recipient}`;
}

/** Exactly the fields the email needs. No user ids, no counterpart email, no free-text message. */
export const payload = internalQuery({
  args: { requestId: v.id("requests"), event: notificationEvent, recipient: recipientArg, occurredAt: v.number() },
  handler: async (ctx, { requestId, event, recipient, occurredAt }) => {
    const request = await ctx.db.get(requestId);
    if (!request) return null;
    const [tool, owner, borrower] = await Promise.all([
      ctx.db.get(request.toolId),
      ctx.db.get(request.ownerId),
      ctx.db.get(request.borrowerId),
    ]);
    const to = recipient === "owner" ? owner : borrower;
    const counterpart = recipient === "owner" ? borrower : owner;
    const appUrl = process.env.APP_URL ?? "http://localhost:3000";
    return {
      // A "new request" email is pointless once the request was decided or withdrawn.
      superseded: event === "request.created" && request.status !== "pending",
      body: {
        eventId: dedupeKey(requestId, event, recipient),
        event,
        occurredAt: new Date(occurredAt).toISOString(),
        recipient: { role: recipient, name: publicName(to), email: to?.email ?? null },
        counterpart: { name: publicName(counterpart) },
        tool: { name: tool?.name ?? "a tool" },
        request: {
          startDate: request.startDate,
          endDate: request.endDate,
          // Formatted here so emails and the app show dates the same way.
          dates: formatRange(request.startDate, request.endDate),
          status: EVENT_STATUS[event],
        },
        link: `${appUrl}${recipient === "owner" ? "/my/incoming" : "/my/requests"}`,
      },
    };
  },
});

/**
 * Stores the outcome of one attempt and, for "retrying", schedules the next
 * attempt in the same transaction, so a crash can't leave a row stuck in
 * "retrying" with nothing scheduled.
 */
export const record = internalMutation({
  args: {
    ...deliveryArgs,
    status: deliveryStatus,
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { status, detail, ...delivery }) => {
    const result = await recordEvent(ctx, {
      requestId: delivery.requestId,
      kind: "notification",
      event: delivery.event,
      recipient: delivery.recipient,
      dedupeKey: dedupeKey(delivery.requestId, delivery.event, delivery.recipient),
      status,
      detail,
    });
    if (status === "retrying") {
      await ctx.scheduler.runAfter(BACKOFF_MS[delivery.attempt - 1], internal.notifications.deliver, {
        ...delivery,
        attempt: delivery.attempt + 1,
      });
    }
    return result;
  },
});

function isTransient(status: number) {
  return status >= 500 || status === 408 || status === 429;
}

export const deliver = internalAction({
  args: deliveryArgs,
  handler: async (ctx, delivery) => {
    const { requestId, event, recipient, occurredAt, attempt } = delivery;
    const record = (status: DeliveryStatus, detail?: string) =>
      ctx.runMutation(internal.notifications.record, { ...delivery, status, detail });

    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_CONVEX_TO_N8N_SECRET;
    if (!url || !secret) {
      await record("skipped", "n8n webhook is not configured");
      return;
    }
    const data = await ctx.runQuery(internal.notifications.payload, { requestId, event, recipient, occurredAt });
    if (!data) return;
    if (data.superseded) {
      await record("skipped", "superseded by a later status change");
      return;
    }
    if (!data.body.recipient.email) {
      await record("skipped", "recipient has no email address");
      return;
    }

    const body = JSON.stringify({ ...data.body, delivery: { attempt, maxAttempts: MAX_ATTEMPTS } });
    const headers = await signedHeaders(secret, { method: "POST", path: new URL(url).pathname, body });
    let failure: string;
    let retry = true;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json", "x-lendloop-event-id": data.body.eventId },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) {
        await record("sent", `delivered on attempt ${attempt}`);
        return;
      }
      failure = `n8n responded HTTP ${res.status}`;
      // 4xx (bad signature, unknown webhook) won't fix itself by retrying.
      retry = isTransient(res.status);
    } catch (error) {
      failure = `network error: ${error instanceof Error ? error.message : String(error)}`;
    }

    if (retry && attempt < MAX_ATTEMPTS) {
      await record("retrying", `${failure} (attempt ${attempt}/${MAX_ATTEMPTS})`);
    } else {
      console.error(`Notification ${event} for ${requestId} failed permanently: ${failure}`);
      await record("failed", retry ? `${failure} (gave up after ${MAX_ATTEMPTS} attempts)` : failure);
    }
  },
});
