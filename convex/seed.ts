import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { addDays, todayUtc } from "./lib/dates";
import { appError } from "./lib/errors";
import { role } from "./lib/validators";
import type { ToolCategory, ToolCondition } from "./lib/validators";

// Demo data for local development. Internal only, so it can't be called from a
// browser. `pnpm seed` (scripts/seed.mjs) creates the Clerk demo accounts and
// then calls seed:demo with them. seed:demo is idempotent; overdueLoan adds a
// new overdue loan on every call, on purpose.

type ToolSeed = { name: string; category: ToolCategory; condition: ToolCondition; description: string };

// Neighbours without a Clerk account: they only exist so the catalogue isn't empty.
const NEIGHBOURS: { key: string; name: string; email: string; tools: ToolSeed[] }[] = [
  {
    key: "dana",
    name: "Dana Kovalenko",
    email: "dana@lendloop.local",
    tools: [
      { name: "Cordless drill (18V)", category: "Power tools", condition: "good", description: "Bosch, two batteries and a basic bit set." },
      { name: "Extension ladder 6m", category: "Ladders & access", condition: "fair", description: "Aluminium. Heavy, so plan to carry it with two people." },
      { name: "Hedge trimmer", category: "Garden", condition: "good", description: "Electric, comes with a 15m extension cable." },
      { name: "Tile cutter", category: "Hand tools", condition: "good", description: "Manual tile cutter, up to 60cm." },
    ],
  },
  {
    key: "eli",
    name: "Eli Moreau",
    email: "eli@lendloop.local",
    tools: [
      { name: "Pressure washer", category: "Cleaning", condition: "new", description: "Great for patios and bikes. Please return it dry." },
      { name: "4-person tent", category: "Camping & outdoor", condition: "good", description: "Easy to pitch, footprint included." },
      { name: "Socket wrench set", category: "Hand tools", condition: "worn", description: "Metric and imperial, 40 pieces." },
    ],
  },
];

const ALICE_TOOLS: ToolSeed[] = [
  { name: "Circular saw", category: "Power tools", condition: "good", description: "Makita, with a spare blade. Safety glasses included." },
  { name: "Step ladder 3m", category: "Ladders & access", condition: "new", description: "Light and stable, fits in a car boot." },
];

async function upsertUser(
  ctx: MutationCtx,
  u: { tokenIdentifier: string; name: string; email: string; role?: "user" | "admin" },
): Promise<Id<"users">> {
  const existing = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", u.tokenIdentifier))
    .unique();
  if (existing) {
    if (u.role && existing.role !== u.role) await ctx.db.patch(existing._id, { role: u.role });
    return existing._id;
  }
  return ctx.db.insert("users", { ...u, role: u.role ?? "user", trustedLender: false });
}

async function upsertTool(ctx: MutationCtx, ownerId: Id<"users">, tool: ToolSeed): Promise<Id<"tools">> {
  const existing = await ctx.db
    .query("tools")
    .withIndex("by_owner_live", (q) => q.eq("ownerId", ownerId))
    .filter((q) => q.eq(q.field("name"), tool.name))
    .first();
  return existing?._id ?? ctx.db.insert("tools", { ownerId, ...tool });
}

async function ensureRequest(
  ctx: MutationCtx,
  toolId: Id<"tools">,
  ownerId: Id<"users">,
  borrowerId: Id<"users">,
  fields: { startDate: string; endDate: string; status: "pending" | "approved"; message?: string },
) {
  const existing = await ctx.db
    .query("requests")
    .withIndex("by_borrower", (q) => q.eq("borrowerId", borrowerId))
    .filter((q) => q.eq(q.field("toolId"), toolId))
    .first();
  if (existing) return existing._id;
  return ctx.db.insert("requests", {
    toolId,
    ownerId,
    borrowerId,
    ...fields,
    decidedAt: fields.status === "approved" ? Date.now() : undefined,
  });
}

const person = v.object({ key: v.string(), tokenIdentifier: v.string(), name: v.string(), email: v.string(), role });

export const demo = internalMutation({
  args: { people: v.optional(v.array(person)) },
  handler: async (ctx, { people = [] }) => {
    const ids: Record<string, Id<"users">> = {};
    const toolIds: Record<string, Id<"tools">> = {};

    for (const n of NEIGHBOURS) {
      ids[n.key] = await upsertUser(ctx, { tokenIdentifier: `seed|${n.key}`, name: n.name, email: n.email });
      for (const tool of n.tools) toolIds[tool.name] = await upsertTool(ctx, ids[n.key], tool);
    }

    // Demo accounts that exist in Clerk. Their tokenIdentifier is "<issuer>|<clerk user id>",
    // exactly what ctx.auth returns, so their first sign-in finds this row.
    for (const { key, ...user } of people) ids[key] = await upsertUser(ctx, user);

    const today = todayUtc();
    if (ids.alice) {
      for (const tool of ALICE_TOOLS) toolIds[tool.name] = await upsertTool(ctx, ids.alice, tool);
    }
    if (ids.bob) {
      // Overdue loan, so the daily reminder workflow has work to do.
      await ensureRequest(ctx, toolIds["Tile cutter"], ids.dana, ids.bob, {
        startDate: addDays(today, -6),
        endDate: addDays(today, -2),
        status: "approved",
      });
    }
    if (ids.alice && ids.bob) {
      // A pending request waiting in Alice's "Incoming".
      await ensureRequest(ctx, toolIds["Circular saw"], ids.alice, ids.bob, {
        startDate: addDays(today, 2),
        endDate: addDays(today, 4),
        status: "pending",
        message: "Building a garden bench this weekend. I'll bring it back clean!",
      });
    }
    return { users: Object.keys(ids).length, tools: Object.keys(toolIds).length };
  },
});

function neighbourTool(key: string, toolName: string) {
  const owner = NEIGHBOURS.find((n) => n.key === key);
  const tool = owner?.tools.find((t) => t.name === toolName);
  if (!owner || !tool) throw new Error(`Seed data has no ${toolName} for ${key}`);
  return { owner, tool };
}

/** An approved loan that was due 2 days ago for any signed-in user (for trying reminders on yourself). */
export const overdueLoan = internalMutation({
  args: { borrowerEmail: v.string() },
  handler: async (ctx, { borrowerEmail }) => {
    const borrower = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", borrowerEmail.toLowerCase()))
      .unique();
    if (!borrower) throw appError("NOT_FOUND", `No user with email ${borrowerEmail}. Sign in once first.`);
    const { owner, tool } = neighbourTool("dana", "Tile cutter");
    const ownerId = await upsertUser(ctx, { tokenIdentifier: `seed|${owner.key}`, name: owner.name, email: owner.email });
    const toolId = await upsertTool(ctx, ownerId, tool);
    const today = todayUtc();
    const loanId = await ctx.db.insert("requests", {
      toolId,
      ownerId,
      borrowerId: borrower._id,
      startDate: addDays(today, -6),
      endDate: addDays(today, -2),
      status: "approved",
      decidedAt: Date.now(),
    });
    return { loanId };
  },
});
