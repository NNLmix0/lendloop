// Minimal Clerk Backend API client for the dev scripts (uses CLERK_SECRET_KEY from .env.local).
import { readEnvFile } from "./lib.mjs";

const env = readEnvFile(".env.local");

export const issuer = (env.CLERK_JWT_ISSUER_DOMAIN || "").replace(/\/$/, "");

export function hasClerk() {
  return Boolean(env.CLERK_SECRET_KEY && issuer);
}

export async function clerk(path, init = {}) {
  if (!env.CLERK_SECRET_KEY?.startsWith("sk_test_")) {
    throw new Error("Refusing to run: CLERK_SECRET_KEY must be a development (sk_test_) key.");
  }
  const res = await fetch(`https://api.clerk.com/v1${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.CLERK_SECRET_KEY}`, "content-type": "application/json", ...init.headers },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Clerk ${init.method ?? "GET"} ${path} failed: ${JSON.stringify(body.errors ?? body)}`);
  return body;
}

// Clerk development instances accept "+clerk_test" addresses with the fixed
// verification code 424242, so the demo accounts need no password and no inbox.
export const DEMO_PEOPLE = [
  { key: "alice", firstName: "Alice", lastName: "Lender", role: "user" },
  { key: "bob", firstName: "Bob", lastName: "Borrower", role: "user" },
  { key: "admin", firstName: "Ada", lastName: "Admin", role: "admin" },
].map((p) => ({ ...p, email: `${p.key}+clerk_test@example.com` }));

export async function findUserByEmail(email) {
  const users = await clerk(`/users?email_address=${encodeURIComponent(email)}`);
  return users[0] ?? null;
}
