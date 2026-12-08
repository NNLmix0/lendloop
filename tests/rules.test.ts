import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import {
  canApprove,
  canCancel,
  canDecline,
  canMarkReturned,
  cleanDisplayName,
  validateMessage,
  validateToolInput,
} from "../convex/lib/rules";
import { LIMITS } from "../convex/lib/validators";
import { advanceClock, errorCode, hammer, isoDate, newTest, signUp, freezeClock, firstPage } from "./setup";

freezeClock();

const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return "NO_ERROR";
  } catch (error) {
    return (error as { data?: { code?: string } }).data?.code ?? String(error);
  }
};

describe("user text", () => {
  it("trims tool fields and enforces their lengths", () => {
    expect(validateToolInput({ name: "  Drill ", description: " Two batteries " })).toEqual({
      name: "Drill",
      description: "Two batteries",
    });
    expect(codeOf(() => validateToolInput({ name: "x", description: "" }))).toBe("INVALID_INPUT");
    expect(codeOf(() => validateToolInput({ name: "x".repeat(LIMITS.nameMax + 1), description: "" }))).toBe("INVALID_INPUT");
    expect(codeOf(() => validateToolInput({ name: "Drill", description: "x".repeat(LIMITS.descriptionMax + 1) }))).toBe(
      "INVALID_INPUT",
    );
  });

  it("refuses control characters, and line breaks in single-line fields", () => {
    expect(codeOf(() => validateToolInput({ name: "Drill\nBcc: x", description: "" }))).toBe("INVALID_INPUT");
    expect(codeOf(() => validateToolInput({ name: "Drill\u0007", description: "" }))).toBe("INVALID_INPUT");
    expect(codeOf(() => validateToolInput({ name: "Drill", description: "Line one\nLine two" }))).toBe("NO_ERROR");
    expect(codeOf(() => validateToolInput({ name: "Drill", description: "Bad\u001b[31m" }))).toBe("INVALID_INPUT");
  });

  it("treats a blank message as none and bounds the rest", () => {
    expect(validateMessage(undefined)).toBeUndefined();
    expect(validateMessage("   ")).toBeUndefined();
    expect(validateMessage(" See you Sat\n- Bob ")).toBe("See you Sat\n- Bob");
    expect(codeOf(() => validateMessage("x".repeat(LIMITS.messageMax + 1)))).toBe("INVALID_INPUT");
    expect(codeOf(() => validateMessage("hi\u0000"))).toBe("INVALID_INPUT");
  });

  it("cleans display names from the identity provider instead of refusing them", () => {
    expect(cleanDisplayName("  Ann\r\nBcc: evil@example.com ")).toBe("Ann Bcc: evil@example.com");
    expect(cleanDisplayName("Bo\u0007b")).toBe("Bob");
    expect(cleanDisplayName("x".repeat(100))).toHaveLength(LIMITS.nameMax);
    expect(cleanDisplayName(" \u0000 ")).toBe("Neighbour");
  });
});

describe("what each party can do", () => {
  const today = "2026-12-08";
  const r = (status: "pending" | "approved" | "rejected", startDate: string) => ({ status, startDate });

  it("borrower cancels pending requests and loans that haven't started", () => {
    expect(canCancel(r("pending", "2026-12-01"), today)).toBe(true);
    expect(canCancel(r("approved", "2026-12-09"), today)).toBe(true);
    expect(canCancel(r("approved", today), today)).toBe(false);
    expect(canCancel(r("rejected", "2026-12-09"), today)).toBe(false);
  });

  it("lender approves only while the start date is ahead, declines any pending request", () => {
    expect(canApprove(r("pending", today), today)).toBe(true);
    expect(canApprove(r("pending", "2026-12-07"), today)).toBe(false);
    expect(canDecline(r("pending", "2026-12-07"))).toBe(true);
    expect(canDecline(r("approved", today))).toBe(false);
  });

  it("lender marks a loan returned once it has started", () => {
    expect(canMarkReturned(r("approved", today), today)).toBe(true);
    expect(canMarkReturned(r("approved", "2026-12-09"), today)).toBe(false);
    expect(canMarkReturned(r("pending", today), today)).toBe(false);
  });

  it("queries hand the same answers to the UI, per viewer", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const bob = await signUp(t, "Bob");
    const toolId = await alice.as.mutation(api.tools.create, hammer);
    await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(1), endDate: isoDate(2) });

    const [mine] = (await bob.as.query(api.requests.mine, firstPage)).page;
    expect(mine.can).toEqual({ cancel: true, approve: false, decline: false, markReturned: false });
    const [incoming] = await alice.as.query(api.requests.incoming, {});
    expect(incoming.can).toEqual({ cancel: false, approve: true, decline: true, markReturned: false });
  });
});

describe("listings", () => {
  it("caps live listings per owner; deleted ones free a slot", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const ids = [];
    for (let i = 0; i < LIMITS.listingsPerOwner; i++) {
      ids.push(await alice.as.mutation(api.tools.create, { ...hammer, name: `Drill ${i}` }));
      advanceClock(5 * 60_000); // human pace, so only the listing cap applies
    }
    expect(await errorCode(alice.as.mutation(api.tools.create, hammer))).toBe("CONFLICT");
    await alice.as.mutation(api.tools.remove, { toolId: ids[0] });
    expect(await errorCode(alice.as.mutation(api.tools.create, hammer))).toBe("NO_ERROR");
  });
});
