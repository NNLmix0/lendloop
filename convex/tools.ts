import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { recordAudit } from "./lib/audit";
import { assertCanDeleteTool, assertToolOwner, isAdmin, publicName, requireUser } from "./lib/auth";
import { todayUtc, viewDate } from "./lib/dates";
import { appError } from "./lib/errors";
import { approvedLoans, pendingRequestBy, pendingRequests } from "./lib/loans";
import { notify } from "./lib/notify";
import { assertUsablePhoto, photoUrl } from "./lib/photos";
import { clampPage, cleanSearch } from "./lib/paging";
import { enforceRateLimit } from "./lib/rateLimits";
import { availabilityOf, overdueLoanHeldBy, upcomingBookings, validateToolInput } from "./lib/rules";
import { LIMITS, toolCategory, toolCondition } from "./lib/validators";

const toolFields = {
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
  /** A file uploaded with generateUploadUrl. On update: a new photo; `removePhoto` drops the current one. */
  photoId: v.optional(v.id("_storage")),
};

/** The public landing page shows only the newest few; the catalogue itself needs a sign-in. */
const PUBLIC_PREVIEW = 12;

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
      .take(PUBLIC_PREVIEW);
    return tools.map(({ _id, name, category }) => ({ _id, name, category }));
  },
});

/**
 * Signed-in catalogue, a page at a time: newest first, or best match when
 * searching by name. Both narrow to live listings and, optionally, a category
 * inside the index, so deleted rows never eat into a page.
 * `today` is the client's UTC date (see viewDate) so availability stays live.
 */
export const list = query({
  args: {
    paginationOpts: paginationOptsValidator,
    category: v.optional(toolCategory),
    search: v.optional(v.string()),
    today: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const { category } = args;
    const search = cleanSearch(args.search);
    const tools = ctx.db.query("tools");
    const ordered = search
      ? tools.withSearchIndex("search_name", (q) => {
          const live = q.search("name", search).eq("deletedAt", undefined);
          return category ? live.eq("category", category) : live;
        })
      : category
        ? tools
            .withIndex("by_category_live", (q) => q.eq("category", category).eq("deletedAt", undefined))
            .order("desc")
        : tools.withIndex("by_live", (q) => q.eq("deletedAt", undefined)).order("desc");
    const result = await ordered.paginate(clampPage(args.paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((tool) => catalogueEntry(ctx, tool, viewer, today))),
    };
  },
});

async function catalogueEntry(ctx: QueryCtx, tool: Doc<"tools">, viewer: Doc<"users">, today: string) {
  const [owner, loans, myPending] = await Promise.all([
    ctx.db.get(tool.ownerId),
    approvedLoans(ctx, tool._id),
    pendingRequestBy(ctx, tool._id, viewer._id),
  ]);
  return {
    _id: tool._id,
    name: tool.name,
    category: tool.category,
    condition: tool.condition,
    description: tool.description,
    photoUrl: await photoUrl(ctx, tool.photoId),
    owner: { name: publicName(owner), trustedLender: owner?.trustedLender ?? false },
    isMine: tool.ownerId === viewer._id,
    canDelete: tool.ownerId === viewer._id || isAdmin(viewer),
    availability: availabilityOf(loans, today),
    bookings: upcomingBookings(loans, today),
    myPendingRequest: myPending ? { startDate: myPending.startDate, endDate: myPending.endDate } : null,
    // The server refuses a new request while the viewer still has this tool overdue.
    mustReturnFirst: overdueLoanHeldBy(viewer._id, loans, today) !== undefined,
  };
}

export const myListings = query({
  args: { today: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    // Complete, not paged: an owner has at most LIMITS.listingsPerOwner live listings.
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner_live", (q) => q.eq("ownerId", viewer._id).eq("deletedAt", undefined))
      .order("desc")
      .take(LIMITS.listingsPerOwner);
    return Promise.all(
      tools.map(async (tool) => {
        const [loans, pending] = await Promise.all([approvedLoans(ctx, tool._id), pendingRequests(ctx, tool._id)]);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          photoUrl: await photoUrl(ctx, tool.photoId),
          availability: availabilityOf(loans, today),
          pendingRequests: pending.length,
        };
      }),
    );
  },
});

/** Step 1 of adding a photo: the browser uploads the file straight to Convex storage. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "photoUpload", viewer._id);
    return ctx.storage.generateUploadUrl();
  },
});

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "listingWrite", viewer._id);
    const { name, description } = validateToolInput(args);
    const live = await ctx.db
      .query("tools")
      .withIndex("by_owner_live", (q) => q.eq("ownerId", viewer._id).eq("deletedAt", undefined))
      .take(LIMITS.listingsPerOwner);
    if (live.length >= LIMITS.listingsPerOwner) {
      throw appError("CONFLICT", `You can have up to ${LIMITS.listingsPerOwner} listings. Delete one to add another.`);
    }
    if (args.photoId) await assertUsablePhoto(ctx, args.photoId);
    return ctx.db.insert("tools", {
      ownerId: viewer._id, // always the caller: you can't list a tool on someone else's behalf
      name,
      category: args.category,
      condition: args.condition,
      description,
      photoId: args.photoId,
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields, removePhoto: v.optional(v.boolean()) },
  handler: async (ctx, { toolId, photoId, removePhoto, ...args }) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "listingWrite", viewer._id);
    const tool = await ctx.db.get(toolId);
    if (!tool || !notDeleted(tool)) throw appError("NOT_FOUND", "Listing not found.");
    assertToolOwner(viewer, tool);
    const { name, description } = validateToolInput(args);
    const replacing = photoId !== undefined && photoId !== tool.photoId;
    if (replacing) await assertUsablePhoto(ctx, photoId);
    const nextPhoto = replacing ? photoId : removePhoto ? undefined : tool.photoId;
    await ctx.db.patch(toolId, {
      name,
      description,
      category: args.category,
      condition: args.condition,
      photoId: nextPhoto,
    });
    if (tool.photoId && tool.photoId !== nextPhoto) await ctx.storage.delete(tool.photoId);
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
    await enforceRateLimit(ctx, tool.ownerId === viewer._id ? "notifyingAction" : "adminAction", viewer._id);

    const today = todayUtc();
    const open = [
      ...(await pendingRequests(ctx, toolId)),
      ...(await approvedLoans(ctx, toolId)).filter((loan) => loan.startDate > today),
    ];
    for (const request of open) {
      await ctx.db.patch(request._id, { status: "cancelled", decidedAt: Date.now() });
      await notify(ctx, request._id, "request.cancelled", "borrower");
    }
    // An owner deleting their own listing is ordinary use; an admin removing someone else's is moderation.
    if (tool.ownerId !== viewer._id) {
      await recordAudit(ctx, {
        action: "listing.removed",
        actorId: viewer._id,
        userId: tool.ownerId,
        toolId,
        detail: open.length > 0 ? `${open.length} open request(s) cancelled` : undefined,
      });
    }
    // The photo goes with the listing; the row stays only so loan history keeps its name.
    if (tool.photoId) await ctx.storage.delete(tool.photoId);
    await ctx.db.patch(toolId, { deletedAt: Date.now(), deletedBy: viewer._id, photoId: undefined });
  },
});
