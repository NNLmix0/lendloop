import { ConvexError } from "convex/values";

// Every expected failure is a ConvexError with a stable code, so the UI can show
// `error.data.message` and tests can assert on `code` instead of on wording.
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT"
  | "RATE_LIMITED";

export function appError(code: ErrorCode, message: string) {
  return new ConvexError({ code, message });
}
