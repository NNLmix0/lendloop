import { describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { signedHeaders } from "../convex/lib/hmac";
import { advanceClock, errorCode, freezeClock, hammer, isoDate, newTest, signUp } from "./setup";

// The per-account limits in convex/lib/rateLimits.ts: a burst is allowed, a
// script isn't, and the bucket refills at the documented pace.

freezeClock();

describe("rate limits", () => {
  it("allows a burst of 10 emailing actions, then one every 2 minutes", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const bob = await signUp(t, "Bob");
    const toolIds: Id<"tools">[] = [];
    for (let i = 0; i < 6; i++) {
      toolIds.push(await alice.as.mutation(api.tools.create, { ...hammer, name: `Drill ${i}` }));
    }
    // 5 requests + 5 cancellations = 10 emails to Alice in a row.
    for (const toolId of toolIds.slice(0, 5)) {
      const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(1), endDate: isoDate(2) });
      await bob.as.mutation(api.requests.cancel, { requestId });
    }
    const next = () => bob.as.mutation(api.requests.create, { toolId: toolIds[5], startDate: isoDate(1), endDate: isoDate(2) });
    expect(await errorCode(next())).toBe("RATE_LIMITED");
    advanceClock(2 * 60_000 + 1_000);
    expect(await errorCode(next())).toBe("NO_ERROR");
  });

  it("is per account: one user's limit doesn't block another", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const carol = await signUp(t, "Carol");
    for (let i = 0; i < 10; i++) await alice.as.mutation(api.tools.create, { ...hammer, name: `Drill ${i}` });
    expect(await errorCode(alice.as.mutation(api.tools.create, hammer))).toBe("RATE_LIMITED");
    expect(await errorCode(carol.as.mutation(api.tools.create, hammer))).toBe("NO_ERROR");
  });

  it("doesn't count an action that failed validation", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    for (let i = 0; i < 15; i++) {
      expect(await errorCode(alice.as.mutation(api.tools.create, { ...hammer, name: "x" }))).toBe("INVALID_INPUT");
    }
    expect(await errorCode(alice.as.mutation(api.tools.create, hammer))).toBe("NO_ERROR");
  });

  it("answers 429 to forged calls past the budget, but never blocks a signed one", async () => {
    const t = newTest();
    vi.stubEnv("LENDLOOP_N8N_TO_CONVEX_SECRET", "real-secret");
    const path = "/automation/reminders/claim";
    const body = JSON.stringify({ runId: "r1" });
    const call = async (secret: string) =>
      (
        await t.fetch(path, {
          method: "POST",
          headers: { ...(await signedHeaders(secret, { method: "POST", path, body })), "content-type": "application/json" },
          body,
        })
      ).status;
    for (let i = 0; i < 30; i++) expect(await call("wrong")).toBe(401);
    expect(await call("wrong")).toBe(429);
    expect(await call("real-secret")).toBe(200);
    vi.unstubAllEnvs();
  });
});
