"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { CurrentUserProvider } from "@/lib/use-current-user";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!convexUrl) throw new Error("NEXT_PUBLIC_CONVEX_URL is not set. Run `pnpm bootstrap` to write .env.local.");
// The Convex client logs every failed mutation or action with console.error,
// including expected refusals (a clash, a rate limit) that the caller already
// gets as a rejected promise and shows as a toast. Those lines go to warn, so
// the Next dev overlay doesn't report them as crashes; failed queries and
// client errors stay errors.
const isMutationOrActionResult = (line: unknown) => typeof line === "string" && /^\[CONVEX [MA]\(/.test(line);
const convex = new ConvexReactClient(convexUrl, {
  logger: {
    logVerbose: () => {},
    log: (...args: unknown[]) => console.log(...args),
    warn: (...args: unknown[]) => console.warn(...args),
    error: (...args: unknown[]) => (isMutationOrActionResult(args[0]) ? console.warn : console.error)(...args),
  },
});

/** Clerk signs the user in; Convex receives Clerk's JWT and validates it server-side. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <CurrentUserProvider>{children}</CurrentUserProvider>
      <Toaster position="bottom-right" richColors closeButton />
    </ConvexProviderWithClerk>
  );
}
