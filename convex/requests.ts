import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import {
  assertRequestBorrower,
  assertRequestOwner,
  publicName,
  requireAdmin,
  requireUser,
} from "./lib/auth";
import { DAY_MS, formatRange, todayUtc, viewDate } from "./lib/dates";
import { appError } from "./lib/errors";
import { approvedLoans, pendingRequestBy, pendingRequests } from "./lib/loans";
import { notify } from "./lib/notify";
import { clampPage } from "./lib/paging";
import { enforceRateLimit } from "./lib/rateLimits";
import {
  assertTransition,
  canApprove,
  canCancel,
  canDecline,
  canMarkReturned,
  findOverlap,
  overdueLoanHeldBy,
  validateMessage,
  validateRequestDates,
} from "./lib/rules";
import { ACTIVE_REQUESTS_LIMIT, LIMITS } from "./lib/validators";

async function loadRequest(ctx: QueryCtx, requestId: Doc<"requests">["_id"]) {
  const request = await ctx.db.get(requestId);
  if (!request) throw appError("NOT_FOUND", "Request not found.");
  return request;
}

type PresentOptions = {
  today: string;
  /**
   * Whose list this is. Decides the actions offered (`can`), whose email is
   * shared once the loan is approved, and whether delivery details are shown.
   */
  viewer: "borrower" | "owner" | "admin";
};

/**
 * Joins a request with the bits the UI needs. Users are reduced to first names;
 * the one exception is an approved loan, where lender and borrower see each
 * other's email to arrange the handover.
 */
async function present(ctx: QueryCtx, request: Doc<"requests">, opts: PresentOptions) {
  const [tool, owner, borrower, events] = await Promise.all([
    ctx.db.get(request.toolId),
    ctx.db.get(request.ownerId),
    ctx.db.get(request.borrowerId),
    ctx.db
      .query("automationEvents")
      .withIndex("by_request", (q) => q.eq("requestId", request._id))
      .collect(),
  ]);
  return {
    _id: request._id,
    startDate: request.startDate,
    endDate: request.endDate,
    message: request.message,
    status: request.status,
    overdue: request.status === "approved" && request.endDate < opts.today,
    tool: { _id: request.toolId, name: tool?.name ?? "Deleted tool", deleted: tool?.deletedAt !== undefined },
    owner: { name: publicName(owner), trustedLender: owner?.trustedLender ?? false },
    borrower: { name: publicName(borrower) },
    contactEmail:
      request.status === "approved" && opts.viewer !== "admin"
        ? ((opts.viewer === "borrower" ? owner : borrower)?.email ?? null)
        : null,
    can: {
      cancel: opts.viewer === "borrower" && canCancel(request, opts.today),
      approve: opts.viewer === "owner" && canApprove(request, opts.today),
      decline: opts.viewer === "owner" && canDecline(request),
      markReturned: opts.viewer === "owner" && canMarkReturned(request, opts.today),
    },
    activity: events
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((e) => ({
        event: e.event,
        recipient: e.recipient,
        status: e.status,
        attempts: e.attempts,
        at: e.updatedAt,
        detail: opts.viewer === "admin" ? e.detail : undefined,
      })),
  };
}

export const create = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "notifyingAction", viewer._id);
    const tool = await ctx.db.get(args.toolId);
    if (!tool || tool.deletedAt !== undefined) throw appError("NOT_FOUND", "Listing not found.");
    if (tool.ownerId === viewer._id) throw appError("INVALID_INPUT", "You can't borrow your own tool.");

    const today = todayUtc();
    validateRequestDates(args.startDate, args.endDate, today);
    const message = validateMessage(args.message);

    const loans = await approvedLoans(ctx, tool._id);
    if (overdueLoanHeldBy(viewer._id, loans, today)) {
      throw appError("CONFLICT", "You still have this tool from an earlier loan. Return it first.");
    }
    const clash = findOverlap(args, loans, today);
    if (clash) {
      throw appError("CONFLICT", `Already booked ${formatRange(clash.startDate, clash.endDate)}. Pick other dates.`);
    }
    // Every request emails the lender; a cap stops request/cancel loops from flooding their inbox.
    const recent = await ctx.db
      .query("requests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id).gt("_creationTime", Date.now() - DAY_MS))
      .take(LIMITS.requestsPerDay);
    if (recent.length >= LIMITS.requestsPerDay) {
      throw appError("CONFLICT", `You can send up to ${LIMITS.requestsPerDay} requests a day. Try again tomorrow.`);
    }
    const duplicate = await pendingRequestBy(ctx, tool._id, viewer._id);
    if (duplicate) throw appError("CONFLICT", "You already have a pending request for this tool.");

    const requestId = await ctx.db.insert("requests", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: viewer._id,
      startDate: args.startDate,
      endDate: args.endDate,
      message,
      status: "pending",
    });
    await notify(ctx, requestId, "request.created", "owner");
    return requestId;
  },
});

/** The borrower withdraws a pending request, or an approved loan before it starts. */
export const cancel = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "notifyingAction", viewer._id);
    const request = await loadRequest(ctx, requestId);
    assertRequestBorrower(viewer, request);
    assertTransition(request.status, "cancelled");
    if (!canCancel(request, todayUtc())) {
      throw appError("CONFLICT", "This loan has started. Return the tool and the lender will mark it returned.");
    }
    await ctx.db.patch(requestId, { status: "cancelled", decidedAt: Date.now() });
    await notify(ctx, requestId, "request.cancelled", "owner");
  },
});

export const approve = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "notifyingAction", viewer._id);
    const request = await loadRequest(ctx, requestId);
    assertRequestOwner(viewer, request);
    assertTransition(request.status, "approved");

    const tool = await ctx.db.get(request.toolId);
    if (!tool || tool.deletedAt !== undefined) throw appError("CONFLICT", "This listing was removed.");
    const today = todayUtc();
    if (!canApprove(request, today)) {
      throw appError("CONFLICT", "The start date has passed. Decline this request; the borrower can ask again.");
    }
    // Re-check at decision time: another request may have been approved meanwhile.
    const clash = findOverlap(request, await approvedLoans(ctx, request.toolId), today);
    if (clash) throw appError("CONFLICT", `Overlaps an approved loan (${formatRange(clash.startDate, clash.endDate)}).`);

    const now = Date.now();
    await ctx.db.patch(requestId, { status: "approved", decidedAt: now });
    await notify(ctx, requestId, "request.approved", "borrower");

    // Other pending requests for the same dates can no longer be granted.
    const pending = await pendingRequests(ctx, request.toolId);
    const overlapping = pending.filter((p) => findOverlap(p, [request], today));
    for (const other of overlapping) {
      await ctx.db.patch(other._id, { status: "rejected", decidedAt: now });
      await notify(ctx, other._id, "request.rejected", "borrower");
    }
    return { declined: overlapping.length };
  },
});

export const reject = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "notifyingAction", viewer._id);
    const request = await loadRequest(ctx, requestId);
    assertRequestOwner(viewer, request);
    assertTransition(request.status, "rejected");
    await ctx.db.patch(requestId, { status: "rejected", decidedAt: Date.now() });
    await notify(ctx, requestId, "request.rejected", "borrower");
  },
});

export const markReturned = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const viewer = await requireUser(ctx);
    await enforceRateLimit(ctx, "notifyingAction", viewer._id);
    const request = await loadRequest(ctx, requestId);
    // The lender confirms the return: they are the one who has the tool back.
    assertRequestOwner(viewer, request);
    assertTransition(request.status, "returned");
    if (!canMarkReturned(request, todayUtc())) {
      throw appError("CONFLICT", "This loan hasn't started yet.");
    }
    await ctx.db.patch(requestId, { status: "returned", returnedAt: Date.now() });
    await notify(ctx, requestId, "loan.returned", "borrower");
  },
});

// Read queries take the client's UTC date (see viewDate) so "overdue" flips at midnight without a reload.
const viewArgs = { today: v.optional(v.string()) };
const pagedViewArgs = { paginationOpts: paginationOptsValidator, ...viewArgs };

/**
 * "My requests", the part still in play: requests waiting for an answer and
 * loans (with me now or coming up). Complete rather than paged, like incoming,
 * so a loan I still have is never hidden behind "Show more"; finished requests
 * move to mineHistory.
 */
export const mine = query({
  args: viewArgs,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const withStatus = (status: "pending" | "approved") =>
      ctx.db
        .query("requests")
        .withIndex("by_borrower_status", (q) => q.eq("borrowerId", viewer._id).eq("status", status))
        .order("desc")
        .take(ACTIVE_REQUESTS_LIMIT);
    const [pending, approved] = await Promise.all([withStatus("pending"), withStatus("approved")]);
    const open = [...pending, ...approved].sort((a, b) => b._creationTime - a._creationTime);
    return Promise.all(open.map((r) => present(ctx, r, { today, viewer: "borrower" })));
  },
});

/** "My requests" history: declined, cancelled and returned, newest first, a page at a time. */
export const mineHistory = query({
  args: pagedViewArgs,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const result = await ctx.db
      .query("requests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id))
      .order("desc")
      .filter((q) => q.and(q.neq(q.field("status"), "pending"), q.neq(q.field("status"), "approved")))
      .paginate(clampPage(args.paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((r) => present(ctx, r, { today, viewer: "borrower" }))),
    };
  },
});

/**
 * "Incoming requests", the part that needs action: pending requests and loans
 * (out now or upcoming) for tools I own. Complete rather than paged, so nothing
 * waiting for an answer is ever hidden behind "Show more"; it stays small
 * because finished requests move to incomingHistory.
 */
export const incoming = query({
  args: viewArgs,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const withStatus = (status: "pending" | "approved") =>
      ctx.db
        .query("requests")
        .withIndex("by_owner_status", (q) => q.eq("ownerId", viewer._id).eq("status", status))
        .order("desc")
        .take(ACTIVE_REQUESTS_LIMIT);
    const [pending, approved] = await Promise.all([withStatus("pending"), withStatus("approved")]);
    const open = [...pending, ...approved].sort((a, b) => b._creationTime - a._creationTime);
    return Promise.all(open.map((r) => present(ctx, r, { today, viewer: "owner" })));
  },
});

/** "Incoming requests" history: declined, cancelled and returned, newest first, a page at a time. */
export const incomingHistory = query({
  args: pagedViewArgs,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const result = await ctx.db
      .query("requests")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .filter((q) => q.and(q.neq(q.field("status"), "pending"), q.neq(q.field("status"), "approved")))
      .paginate(clampPage(args.paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((r) => present(ctx, r, { today, viewer: "owner" }))),
    };
  },
});

/** Admin: loans on loan now or returned, with automation details, latest due date first, a page at a time. */
export const allLoans = query({
  args: { status: v.union(v.literal("approved"), v.literal("returned")), ...pagedViewArgs },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const today = viewDate(args.today);
    const result = await ctx.db
      .query("requests")
      .withIndex("by_status_endDate", (q) => q.eq("status", args.status))
      .order("desc")
      .paginate(clampPage(args.paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((r) => present(ctx, r, { today, viewer: "admin" }))),
    };
  },
});
