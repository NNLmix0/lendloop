import type { Doc } from "../_generated/dataModel";
import { addDays, daysBetween, isIsoDate, rangesOverlap } from "./dates";
import { appError } from "./errors";
import { LIMITS, type RequestStatus } from "./validators";

// Pure business rules (no database access) so they are easy to unit-test.

// User text ends up in other people's emails and screens. Control characters
// (other than line breaks in free text) have no legitimate use there and are
// how header or layout tricks start, so they are refused outright.
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const LINE_BREAKS = /[\r\n]/;

function hasControlChars(value: string) {
  return value.replace(CONTROL_CHARS, "") !== value;
}

function assertPlainText(value: string, field: string, opts: { multiline: boolean }) {
  if (hasControlChars(value) || (!opts.multiline && LINE_BREAKS.test(value))) {
    throw appError("INVALID_INPUT", `${field} contains characters that aren't allowed.`);
  }
}

export function validateToolInput(input: { name: string; description: string }) {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < LIMITS.nameMin || name.length > LIMITS.nameMax) {
    throw appError("INVALID_INPUT", `Name must be ${LIMITS.nameMin}-${LIMITS.nameMax} characters.`);
  }
  if (description.length > LIMITS.descriptionMax) {
    throw appError("INVALID_INPUT", `Description must be at most ${LIMITS.descriptionMax} characters.`);
  }
  assertPlainText(name, "Name", { multiline: false });
  assertPlainText(description, "Description", { multiline: true });
  return { name, description };
}

/** Optional note to the lender; empty means none. */
export function validateMessage(raw: string | undefined): string | undefined {
  const message = raw?.trim() || undefined;
  if (!message) return undefined;
  if (message.length > LIMITS.messageMax) {
    throw appError("INVALID_INPUT", `Message must be at most ${LIMITS.messageMax} characters.`);
  }
  assertPlainText(message, "Message", { multiline: true });
  return message;
}

/**
 * Display name from the identity provider, as shown to other users and in
 * emails: single line, no control characters, bounded length.
 */
export function cleanDisplayName(raw: string): string {
  const name = raw.replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim();
  return name.slice(0, LIMITS.nameMax) || "Neighbour";
}

export function validateRequestDates(startDate: string, endDate: string, today: string) {
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
    throw appError("INVALID_INPUT", "Dates must be valid YYYY-MM-DD dates.");
  }
  if (startDate < today) throw appError("INVALID_INPUT", "The start date can't be in the past.");
  if (endDate < startDate) throw appError("INVALID_INPUT", "The return date must be on or after the start date.");
  if (startDate > addDays(today, LIMITS.maxDaysAhead)) {
    throw appError("INVALID_INPUT", `You can book at most ${LIMITS.maxDaysAhead} days ahead.`);
  }
  if (daysBetween(startDate, endDate) + 1 > LIMITS.maxLoanDays) {
    throw appError("INVALID_INPUT", `A loan can last at most ${LIMITS.maxLoanDays} days.`);
  }
}

// What each party may do with a request right now. The mutations enforce these
// (after the ownership check) and queries return them to the UI as `can`, so
// the buttons a user sees always match what the server will accept.
type RequestState = Pick<Doc<"requests">, "status" | "startDate">;

/** Borrower: withdraw a pending request, or an approved loan before it starts. */
export function canCancel(request: RequestState, today: string) {
  return request.status === "pending" || (request.status === "approved" && request.startDate > today);
}

/** Lender: approve a pending request whose start date hasn't passed (it would be overdue at once). */
export function canApprove(request: RequestState, today: string) {
  return request.status === "pending" && request.startDate >= today;
}

/** Lender: decline any pending request, including one whose start date has passed. */
export function canDecline(request: RequestState) {
  return request.status === "pending";
}

/** Lender: confirm the tool is back, once the loan has started. */
export function canMarkReturned(request: RequestState, today: string) {
  return request.status === "approved" && request.startDate <= today;
}

// Allowed status changes. Anything else is rejected, e.g. approving twice or
// returning something that was never lent.
const TRANSITIONS: Record<RequestStatus, readonly RequestStatus[]> = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["returned", "cancelled"], // cancelled only before the loan starts
  rejected: [],
  cancelled: [],
  returned: [],
};

export function assertTransition(from: RequestStatus, to: RequestStatus) {
  if (!TRANSITIONS[from].includes(to)) {
    throw appError("CONFLICT", `This request is already ${from}.`);
  }
}

/**
 * First approved loan that clashes with `range`. A loan that is overdue and
 * not yet returned still has the tool, so it counts as running until today.
 */
export function findOverlap(
  range: { startDate: string; endDate: string },
  loans: Doc<"requests">[],
  today: string,
): Doc<"requests"> | undefined {
  return loans.find((loan) =>
    rangesOverlap(range, { startDate: loan.startDate, endDate: loan.endDate < today ? today : loan.endDate }),
  );
}

/**
 * The borrower's own approved loan of this tool that is past due. They still
 * have the tool, so asking for it again would only queue a second loan of it.
 */
export function overdueLoanHeldBy(
  borrowerId: Doc<"users">["_id"],
  loans: Doc<"requests">[],
  today: string,
): Doc<"requests"> | undefined {
  return loans.find((loan) => loan.borrowerId === borrowerId && loan.endDate < today);
}

export type Availability =
  | { status: "available" }
  | { status: "on_loan"; until: string; overdue: boolean };

/** `approved` = approved, not-yet-returned loans for one tool. */
export function availabilityOf(approved: Doc<"requests">[], today: string): Availability {
  const current = approved
    .filter((loan) => loan.startDate <= today)
    .sort((a, b) => a.endDate.localeCompare(b.endDate))[0];
  if (!current) return { status: "available" };
  return { status: "on_loan", until: current.endDate, overdue: current.endDate < today };
}

export function upcomingBookings(approved: Doc<"requests">[], today: string) {
  return approved
    .filter((loan) => loan.endDate >= today)
    .map(({ startDate, endDate }) => ({ startDate, endDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}
