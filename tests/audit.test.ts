import { describe, expect, it } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { errorCode, firstPage, freezeClock, hammer, isoDate, newTest, signUp } from "./setup";

// Privileged changes leave a record of who did what to whom, written in the
// same transaction as the change.

freezeClock();

async function world() {
  const t = newTest();
  const alice = await signUp(t, "Alice");
  const bob = await signUp(t, "Bob");
  const admin = await signUp(t, "Ada", { admin: true });
  const toolId = await alice.as.mutation(api.tools.create, hammer);
  return { t, alice, bob, admin, toolId };
}

const log = (admin: Awaited<ReturnType<typeof world>>["admin"]) =>
  admin.as.query(api.audit.list, firstPage).then((r) => r.page);

describe("audit log", () => {
  it("records Trusted Lender changes with the admin who made them, once per real change", async () => {
    const { alice, admin } = await world();
    await admin.as.mutation(api.users.setTrustedLender, { userId: alice.id, trusted: true });
    await admin.as.mutation(api.users.setTrustedLender, { userId: alice.id, trusted: true }); // no change
    await admin.as.mutation(api.users.setTrustedLender, { userId: alice.id, trusted: false });
    expect(await log(admin)).toEqual([
      expect.objectContaining({ action: "trusted_lender.revoked", actor: "Ada", user: "Alice" }),
      expect.objectContaining({ action: "trusted_lender.granted", actor: "Ada", user: "Alice" }),
    ]);
  });

  it("records an admin removing someone else's listing, with the requests it cancelled", async () => {
    const { alice, bob, admin, toolId } = await world();
    await bob.as.mutation(api.requests.create, { toolId, startDate: isoDate(1), endDate: isoDate(2) });
    await admin.as.mutation(api.tools.remove, { toolId });
    expect(await log(admin)).toEqual([
      expect.objectContaining({
        action: "listing.removed",
        actor: "Ada",
        user: "Alice",
        tool: hammer.name,
        detail: "1 open request(s) cancelled",
      }),
    ]);
    // An owner deleting their own listing is ordinary use, not moderation.
    const own = await alice.as.mutation(api.tools.create, { ...hammer, name: "Saw" });
    await alice.as.mutation(api.tools.remove, { toolId: own });
    expect(await log(admin)).toHaveLength(1);
  });

  it("records operator role changes, which have no signed-in actor", async () => {
    const { t, bob, admin } = await world();
    const row = await t.run((ctx) => ctx.db.get(bob.id));
    await t.mutation(internal.users.setRole, { tokenIdentifier: row!.tokenIdentifier, role: "admin" });
    expect(await log(admin)).toEqual([
      expect.objectContaining({ action: "role.changed", actor: null, user: "Bob", detail: "user → admin" }),
    ]);
  });

  it("is readable by admins only", async () => {
    const { t, alice } = await world();
    expect(await errorCode(alice.as.query(api.audit.list, firstPage))).toBe("FORBIDDEN");
    expect(await errorCode(t.query(api.audit.list, firstPage))).toBe("UNAUTHENTICATED");
  });
});
