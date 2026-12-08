"use client";

import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "./errors";

/**
 * Runs mutations with per-item busy state and success/error toasts. Several
 * items can be in flight at once; each key stays busy until its own call settles.
 */
export function useRunner() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  async function run(key: string, fn: () => Promise<unknown>, success: string) {
    if (busy.has(key)) return;
    setBusy((keys) => new Set(keys).add(key));
    try {
      await fn();
      toast.success(success);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy((keys) => {
        const next = new Set(keys);
        next.delete(key);
        return next;
      });
    }
  }

  return { isBusy: (key: string) => busy.has(key), run };
}
