import { v, type Infer } from "convex/values";

export const TOOL_CATEGORIES = [
  "Power tools",
  "Hand tools",
  "Garden",
  "Ladders & access",
  "Cleaning",
  "Camping & outdoor",
  "Other",
] as const;

export const TOOL_CONDITIONS = ["new", "good", "fair", "worn"] as const;

export const toolCategory = v.union(...TOOL_CATEGORIES.map((c) => v.literal(c)));
export const toolCondition = v.union(...TOOL_CONDITIONS.map((c) => v.literal(c)));

export const role = v.union(v.literal("user"), v.literal("admin"));

export const requestStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("cancelled"),
  v.literal("returned"),
);

/** Which side of a request an email goes to. */
export const recipient = v.union(v.literal("owner"), v.literal("borrower"));

export const automationKind = v.union(v.literal("notification"), v.literal("reminder"));
export const automationStatus = v.union(
  v.literal("sending"),
  v.literal("sent"),
  v.literal("retrying"),
  v.literal("failed"),
  v.literal("skipped"),
);

export type ToolCategory = Infer<typeof toolCategory>;
export type ToolCondition = Infer<typeof toolCondition>;
export type RequestStatus = Infer<typeof requestStatus>;
export type Recipient = Infer<typeof recipient>;

export const LIMITS = {
  nameMin: 2,
  nameMax: 60,
  descriptionMax: 500,
  messageMax: 300,
  maxLoanDays: 14,
  maxDaysAhead: 90,
  /** New requests per borrower in any 24 hours; every request emails the lender. */
  requestsPerDay: 10,
} as const;

/** The admin loan list shows at most this many loans (most recent due dates first). */
export const ALL_LOANS_LIMIT = 200;
