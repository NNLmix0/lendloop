// Content-Security-Policy for every page, with a fresh nonce per request
// (set in src/proxy.ts). Next adds the nonce to its own scripts while
// rendering, and 'strict-dynamic' lets those scripts load the chunks and
// Clerk's script they need, so no inline script without the nonce can run.

const isDev = process.env.NODE_ENV === "development";

/** Origin of a URL from the environment, or nothing if it isn't set yet (e.g. before `pnpm bootstrap`). */
function origin(url: string | undefined) {
  if (!url) return [];
  try {
    return [new URL(url).origin];
  } catch {
    return [];
  }
}

// Clerk's Frontend API serves its script and session calls; Convex is called
// over HTTP and a WebSocket and serves listing photos.
const convex = origin(process.env.NEXT_PUBLIC_CONVEX_URL);
const convexWs = convex.map((o) => o.replace(/^http/, "ws"));
const clerk = origin(process.env.CLERK_JWT_ISSUER_DOMAIN);
const turnstile = "https://challenges.cloudflare.com"; // Clerk's bot protection on sign-up
const clerkProtect = "https://*.protect.clerk.com"; // Clerk's bot-detection probes, on several ports

export function contentSecurityPolicy(nonce: string) {
  const directives = {
    "default-src": ["'self'"],
    // The host sources are a fallback for browsers without 'strict-dynamic' (CSP 2), which ignore it.
    // React needs eval in development only, for its error overlays.
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(isDev ? ["'unsafe-eval'"] : []),
      ...clerk,
      turnstile,
      clerkProtect,
    ],
    "connect-src": ["'self'", ...convex, ...convexWs, ...clerk, `${clerkProtect}:*`],
    // Listing photos come from Convex file storage; blob: is the local preview before upload.
    "img-src": ["'self'", "data:", "blob:", "https://img.clerk.com", ...convex],
    // React's style attributes and Clerk's runtime styles are inline. Styles can't run code, so this
    // stays open rather than threading the nonce through every library that injects CSS.
    "style-src": ["'self'", "'unsafe-inline'"],
    "font-src": ["'self'"],
    "frame-src": [turnstile, ...clerk, clerkProtect],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([directive, sources]) => `${directive} ${sources.join(" ")}`)
    .join("; ");
}

/** 128 random bits, base64: unguessable per response. */
export function newNonce() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}
