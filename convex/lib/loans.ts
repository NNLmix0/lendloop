import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

// Request lookups shared by the tool and request functions.

/** Approved, not yet returned loans of one tool: what decides availability and overlaps. */
export function approvedLoans(ctx: QueryCtx, toolId: Id<"tools">) {
  return ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
}

/** Pending requests for one tool. */
export function pendingRequests(ctx: QueryCtx, toolId: Id<"tools">) {
  return ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
    .collect();
}

/** The borrower's own pending request for a tool, if any (at most one is allowed). */
export function pendingRequestBy(ctx: QueryCtx, toolId: Id<"tools">, borrowerId: Id<"users">) {
  return ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
    .filter((q) => q.eq(q.field("borrowerId"), borrowerId))
    .first();
}
