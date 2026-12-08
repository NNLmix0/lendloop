import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { appError } from "./errors";

// RBAC lives here. Every public query/mutation that touches private data starts
// with requireUser / requireAdmin, and ownership checks use the helpers below,
// so the rules are enforced in Convex no matter what the UI shows or hides.

type Ctx = QueryCtx | MutationCtx;

export async function getCurrentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const user = await getCurrentUser(ctx);
  if (!user) throw appError("UNAUTHENTICATED", "Please sign in to continue.");
  return user;
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (!isAdmin(user)) throw appError("FORBIDDEN", "Only admins can do that.");
  return user;
}

export function isAdmin(user: Doc<"users">): boolean {
  return user.role === "admin";
}

/** Owners edit their own listings. Admins are deliberately NOT allowed to edit others' text. */
export function assertToolOwner(user: Doc<"users">, tool: Doc<"tools">) {
  if (tool.ownerId !== user._id) throw appError("FORBIDDEN", "You can only change your own listings.");
}

/** Owners may delete their own listing; admins may delete any listing (moderation). */
export function assertCanDeleteTool(user: Doc<"users">, tool: Doc<"tools">) {
  if (tool.ownerId !== user._id && !isAdmin(user)) {
    throw appError("FORBIDDEN", "You can only delete your own listings.");
  }
}

/** Approve / reject / mark returned: only the lender who owns the tool. */
export function assertRequestOwner(user: Doc<"users">, request: Doc<"requests">) {
  if (request.ownerId !== user._id) {
    throw appError("FORBIDDEN", "Only the owner of this tool can do that.");
  }
}

/** Cancel: only the borrower who made the request. */
export function assertRequestBorrower(user: Doc<"users">, request: Doc<"requests">) {
  if (request.borrowerId !== user._id) {
    throw appError("FORBIDDEN", "You can only cancel your own requests.");
  }
}

/** Shown to other users instead of the full name: first name only (data minimisation). */
export function publicName(user: Doc<"users"> | null): string {
  if (!user) return "Unknown neighbour";
  return user.name.trim().split(/\s+/)[0] || "Neighbour";
}
