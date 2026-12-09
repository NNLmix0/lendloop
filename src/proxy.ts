import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { contentSecurityPolicy, newNonce } from "./lib/csp";

// clerkMiddleware gives pages their auth context; the sign-in check itself is
// in src/app/(member)/layout.tsx, next to the pages it guards.
export default clerkMiddleware(
  async (_auth, req) => {
    // A fresh nonce per page. Next reads it from the request's CSP header while
    // rendering and puts it on its scripts; Clerk reads x-nonce for its own.
    const nonce = newNonce();
    const csp = contentSecurityPolicy(nonce);
    const requestHeaders = new Headers(req.headers);
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set("Content-Security-Policy", csp);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("Content-Security-Policy", csp);
    return response;
  },
  // The app's own pages, not Clerk's hosted ones, for the server-side redirect.
  { signInUrl: "/sign-in", signUpUrl: "/sign-up" },
);

export const config = {
  matcher: [
    // Skips Next internals and static files. "\." is a literal dot once the string is unescaped.
    "/((?!_next|[^?]*\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
