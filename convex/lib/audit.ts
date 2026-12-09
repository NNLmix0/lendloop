import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type Entry = Omit<Doc<"auditLog">, "_id" | "_creationTime">;

/** Records a privileged change in the same transaction as the change itself, so neither exists without the other. */
export async function recordAudit(ctx: MutationCtx, entry: Entry) {
  await ctx.db.insert("auditLog", entry);
}
