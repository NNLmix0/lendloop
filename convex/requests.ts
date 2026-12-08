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
import {
  assertTransition,
  canApprove,
  canCancel,
  canDecline,
  canMarkReturned,
  findOverlap,
  validateMessage,
  validateRequestDates,
} from "./lib/rules";
import { ALL_LOANS_LIMIT, LIMITS, REQUEST_LIST_LIMIT } from "./lib/validators";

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
    const tool = await ctx.db.get(args.toolId);
    if (!tool || tool.deletedAt !== undefined) throw appError("NOT_FOUND", "Listing not found.");
    if (tool.ownerId === viewer._id) throw appError("INVALID_INPUT", "You can't borrow your own tool.");

    const today = todayUtc();
    validateRequestDates(args.startDate, args.endDate, today);
    const message = validateMessage(args.message);

    const clash = findOverlap(args, await approvedLoans(ctx, tool._id), today);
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

/** "My requests": everything I asked to borrow. */
export const mine = query({
  args: viewArgs,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const requests = await ctx.db
      .query("requests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id))
      .order("desc")
      .take(REQUEST_LIST_LIMIT);
    return Promise.all(requests.map((r) => present(ctx, r, { today, viewer: "borrower" })));
  },
});

/** "Incoming requests": requests and loans for tools I own. */
export const incoming = query({
  args: viewArgs,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = viewDate(args.today);
    const requests = await ctx.db
      .query("requests")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .take(REQUEST_LIST_LIMIT);
    return Promise.all(requests.map((r) => present(ctx, r, { today, viewer: "owner" })));
  },
});

/**
 * Admin: loans (approved or returned) with automation details, latest due date
 * first. Bounded: reads at most ALL_LOANS_LIMIT rows per status from the index.
 */
export const allLoans = query({
  args: viewArgs,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const today = viewDate(args.today);
    const latest = (status: "approved" | "returned") =>
      ctx.db
        .query("requests")
        .withIndex("by_status_endDate", (q) => q.eq("status", status))
        .order("desc")
        .take(ALL_LOANS_LIMIT);
    const [active, returned] = await Promise.all([latest("approved"), latest("returned")]);
    const loans = [...active, ...returned]
      .sort((a, b) => b.endDate.localeCompare(a.endDate) || b._creationTime - a._creationTime)
      .slice(0, ALL_LOANS_LIMIT);
    return Promise.all(loans.map((r) => present(ctx, r, { today, viewer: "admin" })));
  },
});
