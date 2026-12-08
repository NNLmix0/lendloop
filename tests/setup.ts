import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

export const modules = import.meta.glob("../convex/**/*.*s");

export function newTest() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}

export type T = ReturnType<typeof newTest>;

/** Signs a user in (fake Clerk identity) and creates their users row. */
export async function signUp(t: T, name: string, opts: { admin?: boolean } = {}) {
  const email = `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`;
  const as = t.withIdentity({ subject: `clerk_${name}`, name, email });
  const id = (await as.mutation(api.users.store, {})) as Id<"users">;
  if (opts.admin) await t.run((ctx) => ctx.db.patch(id, { role: "admin" }));
  return { as, id, email };
}

export const hammer = {
  name: "Cordless drill",
  category: "Power tools",
  condition: "good",
  description: "18V with two batteries",
} as const;

/** Resolves the ConvexError code thrown by a call, or "NO_ERROR". */
export async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "NO_ERROR";
  } catch (error) {
    const data = (error as { data?: { code?: string } }).data;
    return data?.code ?? `UNEXPECTED: ${String(error)}`;
  }
}

export function isoDate(offsetDays: number, from = Date.now()) {
  return new Date(from + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** Moves the frozen clock forward, e.g. to let a rate limit refill. */
export function advanceClock(ms: number) {
  vi.setSystemTime(Date.now() + ms);
}

/** Freezes Date.now() for every test in the file; "today" is then a known UTC date. */
export function freezeClock(at = "2026-12-08T10:00:00Z") {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(at));
  });
  afterEach(() => vi.useRealTimers());
}

/** Arguments for the first page of a paginated list query. */
export const firstPage = { paginationOpts: { numItems: 50, cursor: null } };
