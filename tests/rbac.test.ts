import { describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { errorCode, hammer, isoDate, newTest, signUp, freezeClock, firstPage } from "./setup";

// RBAC is enforced inside Convex functions. These tests call the functions
// directly, as a hostile client could, bypassing the UI entirely.

freezeClock();

async function world() {
  const t = newTest();
  const alice = await signUp(t, "Alice"); // lender
  const bob = await signUp(t, "Bob"); // borrower
  const mallory = await signUp(t, "Mallory"); // unrelated user
  const admin = await signUp(t, "Ada", { admin: true });
  const toolId = await alice.as.mutation(api.tools.create, hammer);
  const requestId = await bob.as.mutation(api.requests.create, {
    toolId,
    startDate: isoDate(1),
    endDate: isoDate(3),
  });
  return { t, alice, bob, mallory, admin, toolId, requestId };
}

describe("anonymous visitors", () => {
  it("see only name and category on the public list", async () => {
    const { t } = await world();
    const tools = await t.query(api.tools.listPublic, {});
    expect(tools).toHaveLength(1);
    expect(Object.keys(tools[0]).sort()).toEqual(["_id", "category", "name"]);
  });

  it("cannot read the full catalogue or write anything", async () => {
    const { t, toolId, requestId } = await world();
    expect(await errorCode(t.query(api.tools.list, firstPage))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.query(api.requests.mine, {}))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.query(api.requests.mineHistory, firstPage))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.mutation(api.tools.create, hammer))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.mutation(api.tools.remove, { toolId }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.mutation(api.requests.approve, { requestId }))).toBe("UNAUTHENTICATED");
  });
});

describe("listings: users manage only their own", () => {
  it("lets the owner update and delete", async () => {
    const { alice, toolId } = await world();
    await alice.as.mutation(api.tools.update, { toolId, ...hammer, name: "Impact drill" });
    expect((await alice.as.query(api.tools.myListings, {}))[0].name).toBe("Impact drill");
    await alice.as.mutation(api.tools.remove, { toolId });
    expect(await alice.as.query(api.tools.myListings, {})).toHaveLength(0);
  });

  it("forbids other users from updating or deleting", async () => {
    const { mallory, toolId } = await world();
    expect(await errorCode(mallory.as.mutation(api.tools.update, { toolId, ...hammer, name: "Mine now" }))).toBe("FORBIDDEN");
    expect(await errorCode(mallory.as.mutation(api.tools.remove, { toolId }))).toBe("FORBIDDEN");
  });

  it("always sets the owner to the caller", async () => {
    const { t, mallory } = await world();
    const id = await mallory.as.mutation(api.tools.create, { ...hammer, name: "Saw" });
    const tool = await t.run((ctx) => ctx.db.get(id));
    expect(tool?.ownerId).toBe(mallory.id);
  });

  it("lets an admin delete any listing but not edit it", async () => {
    const { admin, toolId, t } = await world();
    expect(await errorCode(admin.as.mutation(api.tools.update, { toolId, ...hammer, name: "Edited" }))).toBe("FORBIDDEN");
    await admin.as.mutation(api.tools.remove, { toolId });
    const tool = await t.run((ctx) => ctx.db.get(toolId));
    expect(tool?.deletedAt).toBeDefined();
    expect(tool?.deletedBy).toBe(admin.id);
  });

  it("cancels pending requests when a listing is deleted", async () => {
    const { t, admin, toolId, requestId } = await world();
    await admin.as.mutation(api.tools.remove, { toolId });
    expect((await t.run((ctx) => ctx.db.get(requestId)))?.status).toBe("cancelled");
  });

  it("cancels an approved loan that hasn't started, but keeps one that is already out", async () => {
    const { t, alice, bob, toolId, requestId } = await world(); // approved below: starts tomorrow
    await alice.as.mutation(api.requests.approve, { requestId });
    const outId = await t.run((ctx) =>
      ctx.db.insert("requests", {
        toolId,
        ownerId: alice.id,
        borrowerId: bob.id,
        startDate: isoDate(-3),
        endDate: isoDate(0),
        status: "approved",
      }),
    );
    await alice.as.mutation(api.tools.remove, { toolId });
    expect((await t.run((ctx) => ctx.db.get(requestId)))?.status).toBe("cancelled");
    expect((await t.run((ctx) => ctx.db.get(outId)))?.status).toBe("approved");
    // The lender can still close the loan that is out.
    await alice.as.mutation(api.requests.markReturned, { requestId: outId });
    expect((await t.run((ctx) => ctx.db.get(outId)))?.status).toBe("returned");
  });
});

describe("requests: only the right party can act", () => {
  it("only the tool owner can approve, reject or mark returned", async () => {
    const { bob, mallory, admin, requestId } = await world();
    for (const caller of [bob, mallory, admin]) {
      expect(await errorCode(caller.as.mutation(api.requests.approve, { requestId }))).toBe("FORBIDDEN");
      expect(await errorCode(caller.as.mutation(api.requests.reject, { requestId }))).toBe("FORBIDDEN");
      expect(await errorCode(caller.as.mutation(api.requests.markReturned, { requestId }))).toBe("FORBIDDEN");
    }
  });

  it("only the borrower can cancel their request", async () => {
    const { alice, mallory, bob, requestId } = await world();
    expect(await errorCode(alice.as.mutation(api.requests.cancel, { requestId }))).toBe("FORBIDDEN");
    expect(await errorCode(mallory.as.mutation(api.requests.cancel, { requestId }))).toBe("FORBIDDEN");
    expect(await errorCode(bob.as.mutation(api.requests.cancel, { requestId }))).toBe("NO_ERROR");
  });

  it("does not let you borrow your own tool", async () => {
    const { alice, toolId } = await world();
    expect(
      await errorCode(alice.as.mutation(api.requests.create, { toolId, startDate: isoDate(1), endDate: isoDate(2) })),
    ).toBe("INVALID_INPUT");
  });

  it("shows each user only their own requests", async () => {
    const { alice, bob, mallory } = await world();
    expect(await bob.as.query(api.requests.mine, {})).toHaveLength(1);
    expect(await alice.as.query(api.requests.incoming, {})).toHaveLength(1);
    expect(await mallory.as.query(api.requests.mine, {})).toHaveLength(0);
    expect(await mallory.as.query(api.requests.incoming, {})).toHaveLength(0);
  });

  it("never exposes other users' emails before a loan is approved", async () => {
    const { alice, bob } = await world();
    const serialized = JSON.stringify([
      (await bob.as.query(api.tools.list, firstPage)).page,
      await bob.as.query(api.requests.mine, {}),
      await alice.as.query(api.requests.incoming, {}),
    ]);
    expect(serialized).not.toContain("@example.com");
  });

  it("shares emails only between the lender and borrower of an approved loan", async () => {
    const { alice, bob, mallory, requestId } = await world();
    await alice.as.mutation(api.requests.approve, { requestId });
    expect((await bob.as.query(api.requests.mine, {}))[0].contactEmail).toBe(alice.email);
    expect((await alice.as.query(api.requests.incoming, {}))[0].contactEmail).toBe(bob.email);
    expect(JSON.stringify((await mallory.as.query(api.tools.list, firstPage)).page)).not.toContain("@example.com");

    vi.setSystemTime(new Date("2026-12-09T10:00:00Z")); // the loan has started
    await alice.as.mutation(api.requests.markReturned, { requestId });
    expect((await bob.as.query(api.requests.mineHistory, firstPage)).page[0].contactEmail).toBeNull();
  });
});

describe("admin-only features", () => {
  it("hides all loans, the user list and Trusted Lender from regular users", async () => {
    const { alice, bob } = await world();
    expect(await errorCode(bob.as.query(api.requests.allLoans, { ...firstPage, status: "approved" }))).toBe("FORBIDDEN");
    expect(await errorCode(bob.as.query(api.users.listForAdmin, firstPage))).toBe("FORBIDDEN");
    expect(await errorCode(bob.as.mutation(api.users.setTrustedLender, { userId: bob.id, trusted: true }))).toBe("FORBIDDEN");
    expect(await errorCode(alice.as.mutation(api.users.setTrustedLender, { userId: alice.id, trusted: true }))).toBe("FORBIDDEN");
  });

  it("lets an admin see all loans and mark a Trusted Lender", async () => {
    const { alice, bob, admin, requestId } = await world();
    await alice.as.mutation(api.requests.approve, { requestId });
    expect((await admin.as.query(api.requests.allLoans, { ...firstPage, status: "approved" })).page).toHaveLength(1);
    await admin.as.mutation(api.users.setTrustedLender, { userId: alice.id, trusted: true });
    const tools = (await bob.as.query(api.tools.list, firstPage)).page;
    expect(tools[0].owner).toEqual({ name: "Alice", trustedLender: true });
  });

  it("creates every new user as a regular user; only an operator can promote", async () => {
    const { t, mallory } = await world();
    expect((await mallory.as.query(api.users.me, {}))?.role).toBe("user");
    const row = await t.run((ctx) => ctx.db.get(mallory.id));
    await t.mutation(internal.users.setRole, { tokenIdentifier: row!.tokenIdentifier, role: "admin" });
    expect((await mallory.as.query(api.users.me, {}))?.role).toBe("admin");
  });

  it("promotes an exact account, never whoever claims an email address", async () => {
    const { t, mallory } = await world();
    // Mallory's profile says she is the admin's address; set-role targets a Clerk account, not an email.
    await t.run((ctx) => ctx.db.patch(mallory.id, { email: "ada@example.com" }));
    expect(await errorCode(t.mutation(internal.users.setRole, { tokenIdentifier: "unknown|user", role: "admin" }))).toBe(
      "NOT_FOUND",
    );
    expect((await mallory.as.query(api.users.me, {}))?.role).toBe("user");
  });
});
