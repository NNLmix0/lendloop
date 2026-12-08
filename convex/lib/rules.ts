import type { Doc } from "../_generated/dataModel";
import { addDays, daysBetween, isIsoDate, rangesOverlap } from "./dates";
import { appError } from "./errors";
import { LIMITS, type RequestStatus } from "./validators";

// Pure business rules (no database access) so they are easy to unit-test.

export function validateToolInput(input: { name: string; description: string }) {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < LIMITS.nameMin || name.length > LIMITS.nameMax) {
    throw appError("INVALID_INPUT", `Name must be ${LIMITS.nameMin}-${LIMITS.nameMax} characters.`);
  }
  if (description.length > LIMITS.descriptionMax) {
    throw appError("INVALID_INPUT", `Description must be at most ${LIMITS.descriptionMax} characters.`);
  }
  return { name, description };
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
