import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { CLAIM_TTL_MS } from "../convex/automation";
import { signedHeaders } from "../convex/lib/hmac";
import { hammer, isoDate, newTest, signUp, type T } from "./setup";

// n8n -> Convex: the HTTP endpoints used by the daily overdue-reminder workflow.

const SECRET = "n8n-to-convex-test-secret";
const NOW = new Date("2026-12-08T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("LENDLOOP_N8N_TO_CONVEX_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** A loan that was due yesterday, inserted directly (the API won't create past loans). */
async function overdueLoan() {
  const t = newTest();
  const alice = await signUp(t, "Alice");
  const bob = await signUp(t, "Bob");
  const toolId = await alice.as.mutation(api.tools.create, hammer);
  const loanId = await t.run((ctx) =>
    ctx.db.insert("requests", {
      toolId,
      ownerId: alice.id,
      borrowerId: bob.id,
      startDate: isoDate(-5),
      endDate: isoDate(-1),
      status: "approved",
    }),
  );
  return { t, alice, bob, loanId };
}

async function signedFetch(t: T, method: "GET" | "POST", path: string, body = "", secret = SECRET) {
  const headers = await signedHeaders(secret, { method, path, body });
  return t.fetch(path, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    body: method === "POST" ? body : undefined,
  });
}

function reminderBody(loanId: Id<"requests"> | string, status: "sent" | "failed", runDate = isoDate(0)) {
  return JSON.stringify({ loanId, runDate, status });
}

async function reminderEvents(t: T, loanId: Id<"requests">) {
  return t.run((ctx) =>
    ctx.db.query("automationEvents").withIndex("by_request", (q) => q.eq("requestId", loanId)).collect(),
  );
}

const CLAIM = "/automation/reminders/claim";
const STATUS = "/automation/reminder-status";
let runSeq = 0;
/** One claim call; each call is a separate n8n run unless `runId` is given. */
const claim = (t: T, runId = `run-${++runSeq}`) => signedFetch(t, "POST", CLAIM, JSON.stringify({ runId }));
const DAY_MS = 24 * 60 * 60 * 1000;

describe("POST /automation/reminders/claim", () => {
  it("rejects unsigned and wrongly signed calls", async () => {
    const { t } = await overdueLoan();
    expect((await t.fetch(CLAIM, { method: "POST" })).status).toBe(401);
    expect((await signedFetch(t, "POST", CLAIM, "", "wrong-secret")).status).toBe(401);
  });

  it("fails closed when the secret isn't configured", async () => {
    const { t } = await overdueLoan();
    vi.stubEnv("LENDLOOP_N8N_TO_CONVEX_SECRET", "");
    expect((await claim(t)).status).toBe(401);
  });

  it("requires the id of the run that claims", async () => {
    const { t } = await overdueLoan();
    expect((await signedFetch(t, "POST", CLAIM, "")).status).toBe(400);
    expect((await signedFetch(t, "POST", CLAIM, JSON.stringify({ runId: "" }))).status).toBe(400);
  });

  it("returns overdue loans with only the fields the reminder needs", async () => {
    const { t, loanId } = await overdueLoan();
    const res = await claim(t);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      runDate: "2026-12-08",
      count: 1,
      loans: [
        {
          loanId,
          borrower: { name: "Bob", email: "bob@example.com" },
          lender: { name: "Alice" },
          tool: { name: "Cordless drill" },
          dueDate: "2026-12-07",
          daysOverdue: 1,
        },
      ],
    });
    expect(await reminderEvents(t, loanId)).toEqual([expect.objectContaining({ status: "sending", attempts: 1 })]);
  });

  it("skips loans that are due today, returned, or not yet started", async () => {
    const { t, alice, bob } = await overdueLoan();
    const toolId = await alice.as.mutation(api.tools.create, { ...hammer, name: "Ladder" });
    await t.run(async (ctx) => {
      const base = { toolId, ownerId: alice.id, borrowerId: bob.id };
      await ctx.db.insert("requests", { ...base, startDate: isoDate(-2), endDate: isoDate(0), status: "approved" });
      await ctx.db.insert("requests", { ...base, startDate: isoDate(-9), endDate: isoDate(-7), status: "returned" });
      await ctx.db.insert("requests", { ...base, startDate: isoDate(-9), endDate: isoDate(-7), status: "pending" });
    });
    expect((await (await claim(t)).json()).count).toBe(1); // only the loan from overdueLoan()
  });

  it("hands each loan to one run only: overlapping runs and re-runs send nothing twice", async () => {
    const { t, loanId } = await overdueLoan();
    const [first, second] = await Promise.all([claim(t), claim(t)]);
    const counts = [(await first.json()).count, (await second.json()).count].sort();
    expect(counts).toEqual([0, 1]);

    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "sent"));
    expect((await (await claim(t)).json()).count).toBe(0);
  });

  it("gives a run its loans again when it retries the claim (lost response)", async () => {
    const { t, loanId } = await overdueLoan();
    expect((await (await claim(t, "run-A")).json()).count).toBe(1);
    expect((await (await claim(t, "run-A")).json()).count).toBe(1);
    expect((await (await claim(t, "run-B")).json()).count).toBe(0);
    expect(await reminderEvents(t, loanId)).toEqual([expect.objectContaining({ status: "sending", attempts: 1 })]);
  });

  it("releases a claim that never got a write-back, after the claim TTL", async () => {
    const { t } = await overdueLoan();
    expect((await (await claim(t)).json()).count).toBe(1);
    vi.setSystemTime(NOW.getTime() + CLAIM_TTL_MS - 1000);
    expect((await (await claim(t)).json()).count).toBe(0);
    vi.setSystemTime(NOW.getTime() + CLAIM_TTL_MS + 1000);
    expect((await (await claim(t)).json()).count).toBe(1);
  });

  it("closes yesterday's unanswered claim as failed instead of leaving it 'sending'", async () => {
    const { t, loanId } = await overdueLoan();
    await claim(t);
    vi.setSystemTime(NOW.getTime() + DAY_MS);
    expect((await (await claim(t)).json()).count).toBe(1); // still overdue: today's reminder
    const events = (await reminderEvents(t, loanId)).sort((a, b) => a.dedupeKey.localeCompare(b.dedupeKey));
    expect(events).toEqual([
      expect.objectContaining({ dedupeKey: `reminder:${loanId}:2026-12-08`, status: "failed" }),
      expect.objectContaining({ dedupeKey: `reminder:${loanId}:2026-12-09`, status: "sending" }),
    ]);
  });

  it("retries a reminder that failed earlier the same day", async () => {
    const { t, loanId } = await overdueLoan();
    await claim(t);
    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "failed"));
    expect((await (await claim(t)).json()).count).toBe(1);
  });
});

describe("POST /automation/reminder-status", () => {
  it("records a reminder that the app then shows on the loan", async () => {
    const { t, bob, loanId } = await overdueLoan();
    await claim(t);
    const res = await signedFetch(t, "POST", STATUS, reminderBody(loanId, "sent"));
    expect(await res.json()).toEqual({ ok: true, duplicate: false });
    const [loan] = await bob.as.query(api.requests.mine, {});
    expect(loan.activity).toEqual([
      expect.objectContaining({ recipient: "borrower", status: "sent", event: "loan.overdue_reminder" }),
    ]);
  });

  it("is idempotent: the same write twice stores one row", async () => {
    const { t, loanId } = await overdueLoan();
    await claim(t);
    const body = reminderBody(loanId, "sent");
    await signedFetch(t, "POST", STATUS, body);
    const second = await signedFetch(t, "POST", STATUS, body);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true, duplicate: true });
    const events = await reminderEvents(t, loanId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ attempts: 1, recipient: "borrower" });
  });

  it("counts the claim and its outcome as one attempt", async () => {
    const { t, loanId } = await overdueLoan();
    await claim(t);
    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "sent"));
    expect(await reminderEvents(t, loanId)).toEqual([expect.objectContaining({ status: "sent", attempts: 1 })]);
  });

  it("upgrades failed -> sent, but never downgrades sent -> failed", async () => {
    const { t, loanId } = await overdueLoan();
    await claim(t);
    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "failed"));
    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "sent"));
    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "failed"));
    const events = await reminderEvents(t, loanId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("keeps one row per day, so tomorrow's reminder is a new event", async () => {
    const { t, loanId } = await overdueLoan();
    await claim(t);
    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "sent", "2026-12-08"));
    vi.setSystemTime(NOW.getTime() + DAY_MS);
    await claim(t);
    await signedFetch(t, "POST", STATUS, reminderBody(loanId, "sent", "2026-12-09"));
    expect((await reminderEvents(t, loanId)).map((e) => e.status)).toEqual(["sent", "sent"]);
  });

  it("refuses an outcome for a reminder that was never claimed", async () => {
    const { t, loanId } = await overdueLoan();
    const res = await signedFetch(t, "POST", STATUS, reminderBody(loanId, "sent"));
    expect(res.status).toBe(409);
    expect(await reminderEvents(t, loanId)).toHaveLength(0);
  });

  it("rejects a body that was changed after signing", async () => {
    const { t, loanId } = await overdueLoan();
    const headers = await signedHeaders(SECRET, {
      method: "POST",
      path: STATUS,
      body: reminderBody(loanId, "failed"),
    });
    const res = await t.fetch(STATUS, {
      method: "POST",
      headers,
      body: reminderBody(loanId, "sent"),
    });
    expect(res.status).toBe(401);
    expect(await reminderEvents(t, loanId)).toHaveLength(0);
  });

  it("validates the payload", async () => {
    const { t } = await overdueLoan();
    const post = (body: string) => signedFetch(t, "POST", STATUS, body);
    expect((await post("not json")).status).toBe(400);
    expect((await post(JSON.stringify({ loanId: "x", runDate: "2026-12-08", status: "maybe" }))).status).toBe(400);
    expect((await post(reminderBody("not-a-real-id", "sent"))).status).toBe(400);
    expect((await post(JSON.stringify({ loanId: "x", runDate: "yesterday", status: "sent" }))).status).toBe(400);
  });
});
