import type { PaginationOptions } from "convex/server";

/** The largest page a client may ask for. The UI asks for 20; this stops `numItems: 1e6`. */
export const PAGE_MAX = 50;

export function clampPage(opts: PaginationOptions): PaginationOptions {
  return { ...opts, numItems: Math.max(1, Math.min(Math.floor(opts.numItems), PAGE_MAX)) };
}

/** Search text is trimmed and capped: it only ever matches a tool name (≤ 60 characters). */
export const SEARCH_MAX = 60;

export function cleanSearch(search: string | undefined) {
  const text = search?.trim().slice(0, SEARCH_MAX);
  return text ? text : undefined;
}
