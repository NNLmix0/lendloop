import { auth } from "@clerk/nextjs/server";
import type { ReactNode } from "react";

// Every page in this group needs a signed-in account; signed-out visitors are
// sent to sign-in. The check lives with the pages it guards rather than in a
// path list in the proxy, so a new page here can't be left out by a pattern.
// It is a UX guard: the authorisation that matters runs in every Convex function.
export default async function MemberLayout({ children }: { children: ReactNode }) {
  await auth.protect();
  return children;
}
