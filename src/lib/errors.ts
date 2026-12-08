import { ConvexError } from "convex/values";

type AppErrorData = { code?: string; message?: string };

function isAppErrorData(data: unknown): data is AppErrorData {
  return typeof data === "object" && data !== null && "message" in data;
}

/** Convex functions throw ConvexError({ code, message }) for expected failures. */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (typeof data === "string") return data;
    if (isAppErrorData(data) && typeof data.message === "string") return data.message;
    return "Something went wrong.";
  }
  return "Something went wrong. Please try again.";
}
