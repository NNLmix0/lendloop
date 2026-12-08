import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { contentSecurityPolicy, newNonce } from "./lib/csp";

// Signed-out visitors only see the landing page. This is a UX guard (redirect
// to sign-in); the real authorisation happens in every Convex function.
const isProtected = createRouteMatcher(["/tools(.*)", "/my(.*)", "/admin(.*)"]);

export default clerkMiddleware(
  async (auth, req) => {
    if (isProtected(req)) await auth.protect();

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
