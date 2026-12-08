import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { assertCanDeleteTool, assertToolOwner, isAdmin, publicName, requireUser } from "./lib/auth";
import { todayUtc, viewDate } from "./lib/dates";
import { appError } from "./lib/errors";
import { notify } from "./lib/notify";
import { availabilityOf, upcomingBookings, validateToolInput } from "./lib/rules";
import { toolCategory, toolCondition } from "./lib/validators";

const toolFields = {
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
};

/** Page size for the catalogue. Search and pagination are the next step past this. */
const CATALOGUE_LIMIT = 200;

async function activeLoans(ctx: QueryCtx, toolId: Id<"tools">) {
  return ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
}

function notDeleted(tool: Doc<"tools">) {
  return tool.deletedAt === undefined;
}

/**
 * Public landing page. No auth, and on purpose only name + category: no owner,
 * no description, no availability, so anonymous visitors learn nothing personal.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_live", (q) => q.eq("deletedAt", undefined))
      .order("desc")
      .take(CATALOGUE_LIMIT);
    return tools.map(({ _id, name, category }) => ({ _id, name, category }));
  },
});

/**
 * Signed-in catalogue: newest listings with availability, optionally by category.
 * `today` is the client's UTC date (see viewDate) so availability stays live.
 */
export const list = query({
  args: { category: v.optional(toolCategory), today: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const { category } = args;
    const tools = await (
      category
        ? ctx.db.query("tools").withIndex("by_category_live", (q) => q.eq("category", category).eq("deletedAt", undefined))
        : ctx.db.query("tools").withIndex("by_live", (q) => q.eq("deletedAt", undefined))
    )
      .order("desc")
      .take(CATALOGUE_LIMIT);

    return Promise.all(
      tools.map(async (tool) => {
        const [owner, loans, myPending] = await Promise.all([
          ctx.db.get(tool.ownerId),
          activeLoans(ctx, tool._id),
          ctx.db
            .query("requests")
            .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
            .filter((q) => q.eq(q.field("borrowerId"), viewer._id))
            .first(),
        ]);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          owner: { name: publicName(owner), trustedLender: owner?.trustedLender ?? false },
          isMine: tool.ownerId === viewer._id,
          canDelete: tool.ownerId === viewer._id || isAdmin(viewer),
          availability: availabilityOf(loans, today),
          bookings: upcomingBookings(loans, today),
          myPendingRequest: myPending
            ? { startDate: myPending.startDate, endDate: myPending.endDate }
            : null,
        };
      }),
    );
  },
});

export const myListings = query({
  args: { today: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .collect();
    return Promise.all(
      tools.filter(notDeleted).map(async (tool) => {
        const [loans, pending] = await Promise.all([
          activeLoans(ctx, tool._id),
          ctx.db
            .query("requests")
            .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
            .collect(),
        ]);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          availability: availabilityOf(loans, today),
          pendingRequests: pending.length,
        };
      }),
    );
  },
});

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const { name, description } = validateToolInput(args);
    return ctx.db.insert("tools", {
      ownerId: viewer._id, // always the caller: you can't list a tool on someone else's behalf
      name,
      category: args.category,
      condition: args.condition,
      description,
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const viewer = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || !notDeleted(tool)) throw appError("NOT_FOUND", "Listing not found.");
    assertToolOwner(viewer, tool);
    const { name, description } = validateToolInput(args);
    await ctx.db.patch(toolId, { name, description, category: args.category, condition: args.condition });
  },
});

/**
 * Soft delete (owner, or any listing for admins). Pending requests and loans that
 * haven't started yet are cancelled and the borrowers notified; a loan that is
 * already out stays open until the lender marks it returned.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const viewer = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || !notDeleted(tool)) throw appError("NOT_FOUND", "Listing not found.");
    assertCanDeleteTool(viewer, tool);

    const today = todayUtc();
    const open = [
      ...(await ctx.db
        .query("requests")
        .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
        .collect()),
      ...(await activeLoans(ctx, toolId)).filter((loan) => loan.startDate > today),
    ];
    for (const request of open) {
      await ctx.db.patch(request._id, { status: "cancelled", decidedAt: Date.now() });
      await notify(ctx, request._id, "request.cancelled", "borrower");
    }
    await ctx.db.patch(toolId, { deletedAt: Date.now(), deletedBy: viewer._id });
  },
});
