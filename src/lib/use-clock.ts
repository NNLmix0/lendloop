"use client";

import { useEffect, useState } from "react";
import { todayUtc } from "../../convex/lib/dates";

/** Current time, refreshed every `intervalMs` so relative labels ("5 minutes ago") stay true. */
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Today's date in UTC, the calendar the server validates bookings against.
 * Using the same calendar keeps date pickers and action buttons consistent
 * with what the server will accept, whatever the browser's timezone.
 */
export function useUtcToday() {
  return todayUtc(useNow());
}
