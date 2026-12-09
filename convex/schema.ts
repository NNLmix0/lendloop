import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  auditAction,
  automationEvent,
  automationKind,
  recipient,
  automationStatus,
  requestStatus,
  role,
  toolCategory,
  toolCondition,
} from "./lib/validators";

export default defineSchema({
  // One row per Clerk user, created on first sign-in by users.store.
  // `role` is never writable from the client: admins are promoted with the
  // internal mutation users.setRole (CLI / dashboard only).
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role,
    trustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  // Append-only record of privileged changes: who did what to whom. Nothing
  // updates or deletes these rows. `actorId` is empty for operator changes made
  // with the deployment key (pnpm set-role), which have no signed-in user.
  auditLog: defineTable({
    action: auditAction,
    actorId: v.optional(v.id("users")),
    userId: v.optional(v.id("users")),
    toolId: v.optional(v.id("tools")),
    detail: v.optional(v.string()),
  }),

  // Listings are soft-deleted so loan history (and the admin view) stays intact.
  // The catalogue indexes include deletedAt, so `eq("deletedAt", undefined)`
  // reads live listings only and deleted rows never eat into a page.
  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategory,
    condition: toolCondition,
    description: v.string(),
    // Convex file storage; deleted with the listing or when replaced.
    photoId: v.optional(v.id("_storage")),
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.id("users")),
  })
    .index("by_owner_live", ["ownerId", "deletedAt"])
    .index("by_live", ["deletedAt"])
    .index("by_photo", ["photoId"])
    .index("by_category_live", ["category", "deletedAt"])
    // Full-text search on the name, narrowed to live listings and optionally a category.
    .searchIndex("search_name", { searchField: "name", filterFields: ["category", "deletedAt"] }),

  // A borrow request. Once approved it *is* the loan (status approved -> returned).
  // ownerId is denormalised from the tool so "incoming requests" is one index read
  // and the RBAC check doesn't depend on the tool still existing.
  requests: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD, inclusive
    endDate: v.string(), // YYYY-MM-DD, inclusive: the due date
    message: v.optional(v.string()),
    status: requestStatus,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_borrower_status", ["borrowerId", "status"])
    .index("by_owner", ["ownerId"])
    .index("by_owner_status", ["ownerId", "status"])
    .index("by_status_endDate", ["status", "endDate"]),

  // What the automation did for a request: webhook notifications (Convex -> n8n)
  // and overdue reminders (written back by n8n). `dedupeKey` makes every write
  // idempotent: one row per (request, event) or (loan, reminder day).
  // `claimId` is the n8n run that claimed a reminder, so a retried claim call
  // from the same run gets the same loans back.
  automationEvents: defineTable({
    requestId: v.id("requests"),
    kind: automationKind,
    event: automationEvent,
    recipient,
    status: automationStatus,
    attempts: v.number(),
    dedupeKey: v.string(),
    detail: v.optional(v.string()),
    claimId: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_request", ["requestId"])
    .index("by_dedupeKey", ["dedupeKey"])
    .index("by_status_updatedAt", ["status", "updatedAt"]),
});
