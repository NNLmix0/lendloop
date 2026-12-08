import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { todayUtc } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/hmac";
import { rateLimiter } from "./lib/rateLimits";

// n8n -> Convex endpoints for the daily overdue-reminder workflow.
// Both require an HMAC signature made with LENDLOOP_N8N_TO_CONVEX_SECRET
// (a different secret from the Convex -> n8n direction).

const http = httpRouter();

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function authenticate(ctx: ActionCtx, request: Request, body: string): Promise<Response | null> {
  const result = await verify(process.env.LENDLOOP_N8N_TO_CONVEX_SECRET, {
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
    method: request.method,
    path: new URL(request.url).pathname,
    body,
  });
  if (result.ok) return null;
  // A valid call is never limited, so a flood of forged calls can't block n8n.
  // Past the budget, forged calls get 429 and are no longer logged one by one.
  const { ok } = await rateLimiter.limit(ctx, "badSignature");
  if (!ok) return json(429, { error: "too_many_failures" });
  // The reason goes to the server log only; the caller just gets 401.
  console.warn(`Rejected automation call to ${new URL(request.url).pathname}: ${result.reason}`);
  return json(401, { error: "invalid_signature" });
}

// Step 1 of a reminder run: claim today's overdue loans. POST because it
// writes (each returned loan is marked "sending"). The body names the n8n run,
// `{ "runId": "..." }`, so a retried call returns the same claim. The run
// date is the server's, so n8n's clock and timezone don't matter.
http.route({
  path: "/automation/reminders/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const raw = await request.text();
    const denied = await authenticate(ctx, request, raw);
    if (denied) return denied;

    let runId: unknown;
    try {
      ({ runId } = (JSON.parse(raw) ?? {}) as Record<string, unknown>);
    } catch {
      return json(400, { error: "invalid_json" });
    }
    if (typeof runId !== "string" || runId.length === 0 || runId.length > 100) {
      return json(400, { error: "expected { runId: string }" });
    }
    const runDate = todayUtc();
    const loans = await ctx.runMutation(internal.automation.claimReminders, { runDate, runId });
    return json(200, { runDate, count: loans.length, loans });
  }),
});

// Step 2, once per loan: the outcome of the email. Idempotent per (loan, runDate).
http.route({
  path: "/automation/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const raw = await request.text();
    const denied = await authenticate(ctx, request, raw);
    if (denied) return denied;

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: "invalid_json" });
    }
    const { loanId, runDate, status, detail } = (body ?? {}) as Record<string, unknown>;
    if (typeof loanId !== "string" || typeof runDate !== "string" || (status !== "sent" && status !== "failed")) {
      return json(400, { error: "expected { loanId, runDate, status: 'sent' | 'failed', detail? }" });
    }

    const result = await ctx.runMutation(internal.automation.recordReminder, {
      loanId,
      runDate,
      status,
      detail: typeof detail === "string" ? detail : undefined,
    });
    if (!result.ok) {
      const httpStatus = result.error === "loan_not_found" ? 404 : result.error === "not_claimed" ? 409 : 400;
      return json(httpStatus, { error: result.error });
    }
    // 200 for both first write and duplicate: the caller's retry is a success, not an error.
    return json(200, { ok: true, duplicate: result.duplicate });
  }),
});

export default http;
