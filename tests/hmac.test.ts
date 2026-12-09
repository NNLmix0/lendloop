import { describe, expect, it } from "vitest";
import { MAX_CLOCK_SKEW_SECONDS, canonicalString, sign, signedHeaders, verify } from "../convex/lib/hmac";

const secret = "test-secret-please-ignore";
const now = Date.UTC(2026, 11, 8, 12, 0, 0);
const request = { method: "POST", path: "/automation/reminder-status", body: '{"loanId":"abc"}' };

async function signed(overrides: Partial<typeof request> = {}, at = now) {
  const headers = await signedHeaders(secret, { ...request, ...overrides }, at);
  return {
    timestamp: headers["x-lendloop-timestamp"],
    signature: headers["x-lendloop-signature"],
  };
}

describe("HMAC signing", () => {
  it("signs method, path, timestamp and body together", () => {
    expect(canonicalString({ timestamp: "1", method: "post", path: "/p", body: "{}" })).toBe("1.POST./p.{}");
  });

  it("matches a known HMAC-SHA256 vector", async () => {
    // printf '1700000000.GET./x.' | openssl dgst -sha256 -hmac test-secret-please-ignore
    const sig = await sign(secret, { timestamp: "1700000000", method: "GET", path: "/x", body: "" });
    expect(sig).toBe("sha256=e91a275b836348d8cf799d241d0a771fd9a555893957d2e3b17916af2d3068fd");
    expect(sig).toBe(await sign(secret, { timestamp: "1700000000", method: "get", path: "/x", body: "" }));
  });

  it("accepts a valid signature", async () => {
    const h = await signed();
    expect(await verify(secret, { ...request, ...h }, now)).toEqual({ ok: true });
  });

  it("rejects a tampered body", async () => {
    const h = await signed();
    const result = await verify(secret, { ...request, ...h, body: '{"loanId":"xyz"}' }, now);
    expect(result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a signature replayed against another endpoint or method", async () => {
    const h = await signed();
    expect(await verify(secret, { ...request, ...h, path: "/automation/reminders/claim" }, now)).toMatchObject({ ok: false });
    expect(await verify(secret, { ...request, ...h, method: "PUT" }, now)).toMatchObject({ ok: false });
  });

  it("rejects the wrong secret", async () => {
    const h = await signed();
    expect(await verify("another-secret", { ...request, ...h }, now)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects stale and future timestamps (replay window)", async () => {
    const old = await signed({}, now - (MAX_CLOCK_SKEW_SECONDS + 1) * 1000);
    const future = await signed({}, now + (MAX_CLOCK_SKEW_SECONDS + 1) * 1000);
    expect(await verify(secret, { ...request, ...old }, now)).toEqual({ ok: false, reason: "stale_timestamp" });
    expect(await verify(secret, { ...request, ...future }, now)).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("rejects missing headers and malformed signatures", async () => {
    const h = await signed();
    expect(await verify(secret, { ...request, timestamp: null, signature: h.signature }, now)).toEqual({ ok: false, reason: "missing_headers" });
    expect(await verify(secret, { ...request, timestamp: h.timestamp, signature: null }, now)).toEqual({ ok: false, reason: "missing_headers" });
    expect(await verify(secret, { ...request, timestamp: h.timestamp, signature: "sha256=nothex" }, now)).toEqual({ ok: false, reason: "bad_signature" });
    expect(await verify(secret, { ...request, timestamp: "12abc", signature: h.signature }, now)).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("fails closed when the secret is not configured", async () => {
    const h = await signed();
    expect(await verify(undefined, { ...request, ...h }, now)).toEqual({ ok: false, reason: "missing_secret" });
    expect(await verify("", { ...request, ...h }, now)).toEqual({ ok: false, reason: "missing_secret" });
  });
});
