import { describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { LIMITS } from "../convex/lib/validators";
import { advanceClock, errorCode, hammer, isoDate, newTest, signUp, freezeClock, firstPage } from "./setup";

freezeClock();

async function setup() {
  const t = newTest();
  const alice = await signUp(t, "Alice");
  const bob = await signUp(t, "Bob");
  const carol = await signUp(t, "Carol");
  const toolId = await alice.as.mutation(api.tools.create, hammer);
  return { t, alice, bob, carol, toolId };
}

describe("borrow request lifecycle", () => {
  it("caps new requests per borrower per day, so the lender's inbox can't be flooded", async () => {
    const { bob, toolId } = await setup();
    for (let i = 0; i < LIMITS.requestsPerDay; i++) {
      const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(2), endDate: isoDate(3) });
      await bob.as.mutation(api.requests.cancel, { requestId });
      advanceClock(5 * 60_000); // human pace, so only the daily cap applies
    }
    const again = () => bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(2), endDate: isoDate(3) });
    expect(await errorCode(again())).toBe("CONFLICT");
    advanceClock(24 * 60 * 60_000);
    expect(await errorCode(again())).toBe("NO_ERROR");
  });

  it("pending -> approved -> returned, with availability following along", async () => {
    const { alice, bob, toolId } = await setup();
    const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(0), endDate: isoDate(2) });
    await alice.as.mutation(api.requests.approve, { requestId });

    let [tool] = (await bob.as.query(api.tools.list, firstPage)).page;
    expect(tool.availability).toEqual({ status: "on_loan", until: isoDate(2), overdue: false });

    await alice.as.mutation(api.requests.markReturned, { requestId });
    [tool] = (await bob.as.query(api.tools.list, firstPage)).page;
    expect(tool.availability).toEqual({ status: "available" });
    expect((await bob.as.query(api.requests.mineHistory, firstPage)).page[0].status).toBe("returned");
  });

  it("refuses invalid transitions", async () => {
    const { alice, bob, toolId } = await setup();
    const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(0), endDate: isoDate(1) });
    expect(await errorCode(alice.as.mutation(api.requests.markReturned, { requestId }))).toBe("CONFLICT");
    await alice.as.mutation(api.requests.reject, { requestId });
    expect(await errorCode(alice.as.mutation(api.requests.approve, { requestId }))).toBe("CONFLICT");
    expect(await errorCode(bob.as.mutation(api.requests.cancel, { requestId }))).toBe("CONFLICT");
  });

  it("validates dates", async () => {
    const { bob, toolId } = await setup();
    const create = (startDate: string, endDate: string) =>
      errorCode(bob.as.mutation(api.requests.create, { toolId, startDate, endDate }));
    expect(await create(isoDate(-1), isoDate(1))).toBe("INVALID_INPUT"); // in the past
    expect(await create(isoDate(3), isoDate(2))).toBe("INVALID_INPUT"); // ends before it starts
    expect(await create(isoDate(1), isoDate(20))).toBe("INVALID_INPUT"); // longer than 14 days
    expect(await create("2026-02-30", "2026-03-01")).toBe("INVALID_INPUT"); // not a real date
    expect(await create(isoDate(120), isoDate(121))).toBe("INVALID_INPUT"); // too far ahead
  });

  it("blocks requests that overlap an approved loan", async () => {
    const { alice, bob, carol, toolId } = await setup();
    const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(2), endDate: isoDate(4) });
    await alice.as.mutation(api.requests.approve, { requestId });
    expect(
      await errorCode(carol.as.mutation(api.requests.create, { toolId, startDate: isoDate(4), endDate: isoDate(6) })),
    ).toBe("CONFLICT");
    expect(
      await errorCode(carol.as.mutation(api.requests.create, { toolId, startDate: isoDate(5), endDate: isoDate(6) })),
    ).toBe("NO_ERROR");
  });

  it("auto-rejects other pending requests for the same dates on approval", async () => {
    const { t, alice, bob, carol, toolId } = await setup();
    const bobs = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(1), endDate: isoDate(3) });
    const carols = await carol.as.mutation(api.requests.create, { toolId, startDate: isoDate(3), endDate: isoDate(5) });
    await alice.as.mutation(api.requests.approve, { requestId: bobs });
    expect((await t.run((ctx) => ctx.db.get(carols)))?.status).toBe("rejected");
  });

  it("allows only one pending request per borrower and tool", async () => {
    const { bob, toolId } = await setup();
    await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(1), endDate: isoDate(2) });
    expect(
      await errorCode(bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(5), endDate: isoDate(6) })),
    ).toBe("CONFLICT");
  });

  it("marks a loan overdue once the due date has passed", async () => {
    const { alice, bob, toolId } = await setup();
    const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(0), endDate: isoDate(1) });
    await alice.as.mutation(api.requests.approve, { requestId });
    vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
    const [loan] = await bob.as.query(api.requests.mine, {});
    expect(loan.overdue).toBe(true);
    const [tool] = (await bob.as.query(api.tools.list, firstPage)).page;
    expect(tool.availability).toMatchObject({ status: "on_loan", overdue: true });
  });

  it("won't approve a request whose start date has already passed", async () => {
    const { alice, bob, toolId } = await setup();
    const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(1), endDate: isoDate(2) });
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    expect(await errorCode(alice.as.mutation(api.requests.approve, { requestId }))).toBe("CONFLICT");
    await alice.as.mutation(api.requests.reject, { requestId });
  });

  it("lets the borrower cancel an approved loan until it starts", async () => {
    const { alice, bob, toolId } = await setup();
    const later = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(3), endDate: isoDate(4) });
    const now = await bob.as.mutation(api.requests.create, { toolId: await alice.as.mutation(api.tools.create, { ...hammer, name: "Saw" }), startDate: isoDate(0), endDate: isoDate(1) });
    await alice.as.mutation(api.requests.approve, { requestId: later });
    await alice.as.mutation(api.requests.approve, { requestId: now });

    await bob.as.mutation(api.requests.cancel, { requestId: later });
    expect(await errorCode(bob.as.mutation(api.requests.cancel, { requestId: now }))).toBe("CONFLICT");
    expect((await bob.as.query(api.requests.mine, {})).map((r) => r.status)).toEqual(["approved"]);
    expect((await bob.as.query(api.requests.mineHistory, firstPage)).page.map((r) => r.status)).toEqual(["cancelled"]);
  });

  it("treats an overdue, unreturned loan as still holding the tool", async () => {
    const { t, alice, bob, carol, toolId } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("requests", {
        toolId,
        ownerId: alice.id,
        borrowerId: bob.id,
        startDate: isoDate(-5),
        endDate: isoDate(-1),
        status: "approved",
      }),
    );
    // Today overlaps the overdue loan; next week doesn't.
    expect(
      await errorCode(carol.as.mutation(api.requests.create, { toolId, startDate: isoDate(0), endDate: isoDate(1) })),
    ).toBe("CONFLICT");
    await carol.as.mutation(api.requests.create, { toolId, startDate: isoDate(7), endDate: isoDate(8) });
    // The borrower who still has it can't queue another loan of it, and isn't offered to.
    expect(
      await errorCode(bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(7), endDate: isoDate(8) })),
    ).toBe("CONFLICT");
    const [forBob] = (await bob.as.query(api.tools.list, firstPage)).page;
    const [forCarol] = (await carol.as.query(api.tools.list, firstPage)).page;
    expect([forBob.mustReturnFirst, forCarol.mustReturnFirst]).toEqual([true, false]);
  });

  it("re-runs read queries with the client's date, within a day of the server's", async () => {
    const { alice, bob, toolId } = await setup();
    const requestId = await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(0), endDate: isoDate(1) });
    await alice.as.mutation(api.requests.approve, { requestId });
    const overdueOn = async (today: string) => (await bob.as.query(api.requests.mine, { today }))[0].overdue;
    expect(await overdueOn(isoDate(1))).toBe(false);
    // Just past UTC midnight on the client, a few ms before the server's clock catches up.
    vi.setSystemTime(new Date("2026-12-09T23:59:59Z"));
    expect(await overdueOn("2026-12-10")).toBe(true);
    // A client clock far in the future is ignored.
    vi.setSystemTime(new Date("2026-12-08T10:00:00Z"));
    expect(await overdueOn("2027-01-01")).toBe(false);
  });
});
