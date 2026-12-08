import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { verify } from "../convex/lib/hmac";
import { BACKOFF_MS } from "../convex/notifications";
import { hammer, isoDate, newTest, signUp } from "./setup";

// Convex -> n8n: request notifications are signed, minimal, retried and logged.

const SECRET = "convex-to-n8n-test-secret";
const WEBHOOK = "http://n8n:5678/webhook/lendloop-request-events";
const NOW = Date.parse("2026-12-08T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("LENDLOOP_CONVEX_TO_N8N_SECRET", SECRET);
  vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", WEBHOOK);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function pendingRequest() {
  const t = newTest();
  const alice = await signUp(t, "Alice Lender");
  const bob = await signUp(t, "Bob Borrower");
  const toolId = await alice.as.mutation(api.tools.create, hammer);
  // Inserted directly so no notification is queued yet: each test drives deliver() itself.
  const requestId = await t.run((ctx) =>
    ctx.db.insert("requests", {
      toolId,
      ownerId: alice.id,
      borrowerId: bob.id,
      startDate: isoDate(1),
      endDate: isoDate(2),
      message: "Need it for shelves, will return it clean",
      status: "pending",
    }),
  );
  return { t, alice, bob, toolId, requestId };
}

function captureFetch(status: number) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status });
    }),
  );
  return calls;
}

const deliverArgs = (requestId: string) => ({
  requestId: requestId as never,
  event: "request.created" as const,
  recipient: "owner" as const,
  occurredAt: NOW,
  attempt: 1,
});

describe("request notification webhook", () => {
  it("sends a signed payload that n8n can verify", async () => {
    const { t, requestId } = await pendingRequest();
    const calls = captureFetch(200);
    await t.action(internal.notifications.deliver, deliverArgs(requestId));

    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe(WEBHOOK);
    expect(
      await verify(SECRET, {
        timestamp: headers["x-lendloop-timestamp"],
        signature: headers["x-lendloop-signature"],
        method: "POST",
        path: "/webhook/lendloop-request-events",
        body: init.body as string,
      }),
    ).toEqual({ ok: true });
  });

  it("sends only the fields the email needs", async () => {
    const { t, requestId } = await pendingRequest();
    const calls = captureFetch(200);
    await t.action(internal.notifications.deliver, deliverArgs(requestId));
    const payload = JSON.parse(calls[0].init.body as string);

    expect(payload).toEqual({
      eventId: `notify:${requestId}:request.created:owner`,
      event: "request.created",
      occurredAt: "2026-12-08T10:00:00.000Z",
      recipient: { role: "owner", name: "Alice", email: "alice.lender@example.com" },
      counterpart: { name: "Bob" },
      tool: { name: "Cordless drill" },
      request: { startDate: isoDate(1), endDate: isoDate(2), dates: "9 Dec – 10 Dec", status: "pending" },
      link: "http://localhost:3000/my/incoming",
      delivery: { attempt: 1, maxAttempts: 5 },
    });
    // Not leaked: the borrower's email, user ids, the free-text message.
    const raw = calls[0].init.body as string;
    expect(raw).not.toContain("bob.borrower@example.com");
    expect(raw).not.toContain("shelves");
  });

  it("records success so the UI can show it", async () => {
    const { t, alice, requestId } = await pendingRequest();
    captureFetch(200);
    await t.action(internal.notifications.deliver, deliverArgs(requestId));
    const [incoming] = await alice.as.query(api.requests.incoming, {});
    expect(incoming.activity).toEqual([
      expect.objectContaining({ recipient: "owner", event: "request.created", status: "sent", attempts: 1 }),
    ]);
  });

  it("retries with backoff on failure, then gives up visibly", async () => {
    const { t, requestId } = await pendingRequest();
    const calls = captureFetch(503);
    await t.action(internal.notifications.deliver, deliverArgs(requestId));

    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const next = scheduled.filter((s) => s.state.kind === "pending");
    expect(next).toHaveLength(1);
    expect(next[0].scheduledTime - Date.now()).toBeCloseTo(BACKOFF_MS[0], -2);
    expect(next[0].args[0]).toMatchObject({ attempt: 2, occurredAt: NOW });

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls).toHaveLength(5);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "failed", attempts: 5 });
    expect(event.detail).toContain("HTTP 503");
  });

  it("does not retry a 4xx: the request itself is wrong, not the network", async () => {
    const { t, requestId } = await pendingRequest();
    const calls = captureFetch(401);
    await t.action(internal.notifications.deliver, deliverArgs(requestId));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls).toHaveLength(1);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "failed", detail: "n8n responded HTTP 401" });
  });

  it("keeps the original event time across retries", async () => {
    const { t, requestId } = await pendingRequest();
    const bodies: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(init.body as string);
        return new Response(null, { status: bodies.length < 2 ? 503 : 200 });
      }),
    );
    await t.action(internal.notifications.deliver, deliverArgs(requestId));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(bodies.map((b) => JSON.parse(b).occurredAt)).toEqual(["2026-12-08T10:00:00.000Z", "2026-12-08T10:00:00.000Z"]);
  });

  it("skips a 'new request' email once the request was already decided", async () => {
    const { t, requestId } = await pendingRequest();
    const calls = captureFetch(200);
    await t.run((ctx) => ctx.db.patch(requestId, { status: "cancelled" }));
    await t.action(internal.notifications.deliver, deliverArgs(requestId));
    expect(calls).toHaveLength(0);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "skipped", detail: "superseded by a later status change" });
  });

  it("reports the status the event describes, not the request's current one", async () => {
    const { t, requestId } = await pendingRequest();
    const calls = captureFetch(200);
    await t.run((ctx) => ctx.db.patch(requestId, { status: "returned" }));
    await t.action(internal.notifications.deliver, { ...deliverArgs(requestId), event: "request.approved", recipient: "borrower" });
    expect(JSON.parse(calls[0].init.body as string).request.status).toBe("approved");
  });

  it("recovers when a retry succeeds", async () => {
    const { t, requestId } = await pendingRequest();
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: ++n < 3 ? 500 : 200 })));
    await t.action(internal.notifications.deliver, deliverArgs(requestId));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "sent", attempts: 3, recipient: "owner" });
  });

  it("is skipped (not crashed) when n8n isn't configured", async () => {
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "");
    const { t, requestId } = await pendingRequest();
    const calls = captureFetch(200);
    await t.action(internal.notifications.deliver, deliverArgs(requestId));
    expect(calls).toHaveLength(0);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event.status).toBe("skipped");
  });

  it("is queued by every status change", async () => {
    const { t, alice, toolId } = await pendingRequest();
    const carol = await signUp(t, "Carol");
    const calls = captureFetch(200);
    const requestId = await carol.as.mutation(api.requests.create, { toolId, startDate: isoDate(5), endDate: isoDate(6) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await alice.as.mutation(api.requests.approve, { requestId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const events = calls.map((c) => JSON.parse(c.init.body as string).event).sort();
    expect(events).toEqual(["request.approved", "request.created"]);
  });
});
