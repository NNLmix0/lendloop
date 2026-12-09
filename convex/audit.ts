import { paginationOptsValidator } from "convex/server";
import { query } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { clampPage } from "./lib/paging";

/** Admin: the audit log, newest first, a page at a time, with names resolved. */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = await ctx.db.query("auditLog").order("desc").paginate(clampPage(args.paginationOpts));
    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (e) => {
          const [actor, user, tool] = await Promise.all([
            e.actorId ? ctx.db.get(e.actorId) : null,
            e.userId ? ctx.db.get(e.userId) : null,
            e.toolId ? ctx.db.get(e.toolId) : null,
          ]);
          return {
            _id: e._id,
            at: e._creationTime,
            action: e.action,
            actor: actor?.name ?? null,
            user: user?.name ?? null,
            tool: tool?.name ?? null,
            detail: e.detail ?? null,
          };
        }),
      ),
    };
  },
});
