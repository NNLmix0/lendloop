import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import { advanceClock, firstPage, freezeClock, hammer, isoDate, newTest, signUp, type T } from "./setup";

// Lists are read a page at a time; the catalogue can also be searched by name.

freezeClock();

async function listTools(t: T, names: string[]) {
  const alice = await signUp(t, "Alice");
  const ids = [];
  for (const name of names) {
    ids.push(await alice.as.mutation(api.tools.create, { ...hammer, name }));
    advanceClock(5 * 60_000);
  }
  return { alice, ids };
}

describe("catalogue paging and search", () => {
  it("pages through the catalogue newest first without repeats", async () => {
    const t = newTest();
    await listTools(t, ["Drill", "Saw", "Ladder", "Sander", "Clamp"]);
    const bob = await signUp(t, "Bob");
    const first = await bob.as.query(api.tools.list, {
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page.map((tool) => tool.name)).toEqual(["Clamp", "Sander"]);
    expect(first.isDone).toBe(false);
    const rest = await bob.as.query(api.tools.list, {
      paginationOpts: { numItems: 10, cursor: first.continueCursor },
    });
    expect(rest.page.map((tool) => tool.name)).toEqual(["Ladder", "Saw", "Drill"]);
    expect(rest.isDone).toBe(true);
  });

  it("caps the page size a client can ask for", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("tools", {
          ...hammer,
          ownerId: alice.id,
          name: `Tool ${i}`,
        });
      }
    });
    const huge = await alice.as.query(api.tools.list, {
      paginationOpts: { numItems: 1_000_000, cursor: null },
    });
    expect(huge.page).toHaveLength(50);
  });

  it("finds tools by a word or the start of one, within a category, and never deleted ones", async () => {
    const t = newTest();
    const { alice, ids } = await listTools(t, ["Cordless drill", "Hammer drill", "Garden shears", "Drill bits"]);
    await alice.as.mutation(api.tools.update, {
      ...hammer,
      toolId: ids[3],
      name: "Drill bits",
      category: "Hand tools",
    });
    await alice.as.mutation(api.tools.remove, { toolId: ids[1] });
    const bob = await signUp(t, "Bob");
    const search = async (search: string, category?: "Hand tools") =>
      (await bob.as.query(api.tools.list, { ...firstPage, search, category })).page.map((tool) => tool.name).sort();

    expect(await search("drill")).toEqual(["Cordless drill", "Drill bits"]);
    expect(await search("dri")).toEqual(["Cordless drill", "Drill bits"]); // prefix of the last word
    expect(await search("drill", "Hand tools")).toEqual(["Drill bits"]);
    expect(await search("  ")).toHaveLength(3); // blank search is no search
    expect(await search("ladder")).toEqual([]);
  });
});

describe("request lists", () => {
  it("keeps open requests complete on Incoming and My requests, and pages the history", async () => {
    const t = newTest();
    const { alice, ids } = await listTools(t, ["Drill", "Saw", "Ladder"]);
    const bob = await signUp(t, "Bob");
    const ask = (toolId: (typeof ids)[number]) =>
      bob.as.mutation(api.requests.create, {
        toolId,
        startDate: isoDate(1),
        endDate: isoDate(2),
      });
    const pending = await ask(ids[0]);
    const approved = await ask(ids[1]);
    await alice.as.mutation(api.requests.approve, { requestId: approved });
    const declined = await ask(ids[2]);
    await alice.as.mutation(api.requests.reject, { requestId: declined });

    const open = await alice.as.query(api.requests.incoming, {});
    expect(open.map((r) => r._id).sort()).toEqual([pending, approved].sort());
    const history = await alice.as.query(api.requests.incomingHistory, firstPage);
    expect(history.page.map((r) => r._id)).toEqual([declined]);
    expect(history.isDone).toBe(true);

    const mine = await bob.as.query(api.requests.mine, {});
    expect(mine.map((r) => r._id).sort()).toEqual([pending, approved].sort());
    const myHistory = await bob.as.query(api.requests.mineHistory, firstPage);
    expect(myHistory.page.map((r) => r._id)).toEqual([declined]);
  });

  it("shows admins loans on loan and returned loans separately", async () => {
    const t = newTest();
    const { alice, ids } = await listTools(t, ["Drill", "Saw"]);
    const bob = await signUp(t, "Bob");
    const admin = await signUp(t, "Root", { admin: true });
    for (const toolId of ids) {
      const requestId = await bob.as.mutation(api.requests.create, {
        toolId,
        startDate: isoDate(0),
        endDate: isoDate(1),
      });
      await alice.as.mutation(api.requests.approve, { requestId });
    }
    const [loan] = await bob.as.query(api.requests.mine, {});
    await alice.as.mutation(api.requests.markReturned, { requestId: loan._id });

    const loans = (status: "approved" | "returned") =>
      admin.as.query(api.requests.allLoans, { ...firstPage, status }).then((r) => r.page.map((l) => l.status));
    expect(await loans("approved")).toEqual(["approved"]);
    expect(await loans("returned")).toEqual(["returned"]);
  });
});
