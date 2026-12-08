import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser, requireAdmin } from "./lib/auth";
import { appError } from "./lib/errors";
import { cleanDisplayName } from "./lib/rules";
import { ADMIN_USERS_LIMIT, role } from "./lib/validators";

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
      if (existing.name !== name || existing.email !== email) {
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

export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(ADMIN_USERS_LIMIT);
    return users.map(({ _id, name, email, role, trustedLender, _creationTime }) => ({
      _id,
      name,
      email,
      role,
      trustedLender,
      joinedAt: _creationTime,
    }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get(userId);
    if (!target) throw appError("NOT_FOUND", "User not found.");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});

/**
 * Operator-only: promote/demote a user. Internal functions can't be called from
 * the browser, only with the deployment admin key, e.g.
 *   pnpm convex run users:setRole '{"email":"admin@example.com","role":"admin"}'
 */
export const setRole = internalMutation({
  args: { email: v.string(), role },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email.toLowerCase()))
      .unique();
    if (!user) throw appError("NOT_FOUND", `No user with email ${args.email} has signed in yet.`);
    await ctx.db.patch(user._id, { role: args.role });
    return { userId: user._id, role: args.role };
  },
});
