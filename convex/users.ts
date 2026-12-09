import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { recordAudit } from "./lib/audit";
import { getCurrentUser, requireAdmin } from "./lib/auth";
import { appError } from "./lib/errors";
import { clampPage } from "./lib/paging";
import { enforceRateLimit, rateLimiter } from "./lib/rateLimits";
import { cleanDisplayName } from "./lib/rules";
import { role } from "./lib/validators";

/** Called by the client right after sign-in: creates/updates the user row from the Clerk JWT. */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw appError("UNAUTHENTICATED", "Please sign in to continue.");

    // The name is user-editable in Clerk and shown to others and in emails, so it is cleaned here.
    const name = cleanDisplayName(
      identity.name ?? identity.givenName ?? identity.nickname ?? identity.email?.split("@")[0] ?? "",
    );
    const email = identity.email?.toLowerCase();

    const existing = await getCurrentUser(ctx);
    if (existing) {
      // Past the limit the profile just isn't refreshed this time: the row exists, so the app keeps working.
      const { ok } = await rateLimiter.limit(ctx, "profileSync", { key: existing._id });
      if (ok && (existing.name !== name || existing.email !== email)) {
        await ctx.db.patch(existing._id, { name, email });
      }
      return existing._id;
    }
    // New users always start as "user"; the client cannot pick a role.
    return ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

/** Admin: users with emails, newest first, a page at a time. */
export const listForAdmin = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = await ctx.db.query("users").order("desc").paginate(clampPage(args.paginationOpts));
    return {
      ...result,
      page: result.page.map(({ _id, name, email, role, trustedLender, _creationTime }) => ({
        _id,
        name,
        email,
        role,
        trustedLender,
        joinedAt: _creationTime,
      })),
    };
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    const admin = await requireAdmin(ctx);
    await enforceRateLimit(ctx, "adminAction", admin._id);
    const target = await ctx.db.get(userId);
    if (!target) throw appError("NOT_FOUND", "User not found.");
    if (target.trustedLender === trusted) return;
    await ctx.db.patch(userId, { trustedLender: trusted });
    await recordAudit(ctx, {
      action: trusted ? "trusted_lender.granted" : "trusted_lender.revoked",
      actorId: admin._id,
      userId,
    });
  },
});

/**
 * Operator-only: promote/demote a user. Internal functions can't be called from
 * the browser, only with the deployment admin key. The target is an exact Clerk
 * account, not an email address: an email in the users table is whatever the
 * account claimed, so `pnpm set-role` (scripts/set-role.mjs) first looks the
 * email up in Clerk, insists it is verified there, and passes that account's
 * token identifier.
 */
export const setRole = internalMutation({
  args: { tokenIdentifier: v.string(), role },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", args.tokenIdentifier))
      .unique();
    if (!user) throw appError("NOT_FOUND", "That account hasn't signed in to LendLoop yet.");
    if (user.role !== args.role) {
      await ctx.db.patch(user._id, { role: args.role });
      await recordAudit(ctx, { action: "role.changed", userId: user._id, detail: `${user.role} → ${args.role}` });
    }
    return { userId: user._id, role: args.role };
  },
});
