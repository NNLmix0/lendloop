// HMAC-SHA256 request signing shared by both directions of the n8n integration.
//
//   signature = hex(HMAC_SHA256(secret, `${timestamp}.${METHOD}.${path}.${body}`))
//   headers:    x-lendloop-timestamp: <unix seconds>
//               x-lendloop-signature: sha256=<signature>
//
// Signing method + path (not only the body) stops a captured signature from being
// replayed against another endpoint; the timestamp window limits replay in time.
// Uses Web Crypto only, so the same code runs in Convex, Node and the tests.

export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const MAX_CLOCK_SKEW_SECONDS = 300;

export type SignedParts = {
  timestamp: string;
  method: string;
  path: string;
  body: string;
};

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing_secret" | "missing_headers" | "stale_timestamp" | "bad_signature" };

const encoder = new TextEncoder();

export function canonicalString({ timestamp, method, path, body }: SignedParts): string {
  return `${timestamp}.${method.toUpperCase()}.${path}.${body}`;
}

async function importKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export async function sign(secret: string, parts: SignedParts): Promise<string> {
  const key = await importKey(secret, "sign");
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(canonicalString(parts)));
  return `sha256=${toHex(mac)}`;
}

/** Headers to attach to an outgoing signed request. */
export async function signedHeaders(
  secret: string,
  request: { method: string; path: string; body: string },
  nowMs: number = Date.now(),
): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(nowMs / 1000));
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: await sign(secret, { ...request, timestamp }),
  };
}

export async function verify(
  secret: string | undefined,
  parts: { timestamp: string | null; signature: string | null; method: string; path: string; body: string },
  nowMs: number = Date.now(),
): Promise<VerifyResult> {
  // Fail closed: a missing secret must never mean "accept everything".
  if (!secret) return { ok: false, reason: "missing_secret" };
  if (!parts.timestamp || !parts.signature) return { ok: false, reason: "missing_headers" };

  const ts = Number(parts.timestamp);
  if (!/^\d+$/.test(parts.timestamp) || Math.abs(nowMs / 1000 - ts) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const provided = fromHex(parts.signature.replace(/^sha256=/, ""));
  if (!provided) return { ok: false, reason: "bad_signature" };

  // subtle.verify compares in constant time, so no timing side channel.
  const key = await importKey(secret, "verify");
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    provided,
    encoder.encode(canonicalString({ ...parts, timestamp: parts.timestamp })),
  );
  return valid ? { ok: true } : { ok: false, reason: "bad_signature" };
}
