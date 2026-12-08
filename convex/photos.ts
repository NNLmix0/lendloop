import { internalMutation } from "./_generated/server";
import { DAY_MS } from "./lib/dates";

/** An upload is attached within seconds of finishing; an hour is plenty of grace. */
const GRACE_MS = 60 * 60 * 1000;
/** Files are checked by every hourly run during their first day, so a missed run loses nothing. */
const BATCH = 500;

/** Deletes recent uploads that no listing points to. */
export const deleteUnused = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const recent = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", now - DAY_MS).lt("_creationTime", now - GRACE_MS))
      .take(BATCH);
    let deleted = 0;
    for (const file of recent) {
      const used = await ctx.db
        .query("tools")
        .withIndex("by_photo", (q) => q.eq("photoId", file._id))
        .first();
      if (!used) {
        await ctx.storage.delete(file._id);
        deleted++;
      }
    }
    return { checked: recent.length, deleted };
  },
});
