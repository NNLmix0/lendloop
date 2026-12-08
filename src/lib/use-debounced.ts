"use client";

import { useEffect, useState } from "react";

/** `value`, once it has stopped changing for `delayMs`: one query per pause in typing, not per key. */
export function useDebounced<T>(value: T, delayMs = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}
