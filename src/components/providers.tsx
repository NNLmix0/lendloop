"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { CurrentUserProvider } from "@/lib/use-current-user";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!convexUrl) throw new Error("NEXT_PUBLIC_CONVEX_URL is not set. Run `pnpm bootstrap` to write .env.local.");
const convex = new ConvexReactClient(convexUrl);

/** Clerk signs the user in; Convex receives Clerk's JWT and validates it server-side. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <CurrentUserProvider>{children}</CurrentUserProvider>
      <Toaster position="bottom-right" richColors closeButton />
    </ConvexProviderWithClerk>
  );
}
