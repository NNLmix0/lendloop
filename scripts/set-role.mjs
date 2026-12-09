// Promotes or demotes a user. Roles can't be changed from the browser; this
// calls the internal users:setRole mutation with the deployment admin key.
//   pnpm set-role you@example.com admin
//   pnpm set-role you@example.com user
// The email is looked up in Clerk, and only an address Clerk has verified is
// accepted, so nobody gets a role by signing up with someone else's address.
import { findUserByEmail, hasClerk, issuer } from "./clerk.mjs";
import { convex } from "./lib.mjs";

const [email, role = "admin"] = process.argv.slice(2);
if (!email || !["admin", "user"].includes(role)) {
  console.error("Usage: pnpm set-role <email> [admin|user]");
  process.exit(1);
}
if (!hasClerk()) {
  console.error("set-role needs CLERK_SECRET_KEY and CLERK_JWT_ISSUER_DOMAIN in .env.local.");
  process.exit(1);
}

// Exit by setting exitCode: process.exit() right after fetch trips a libuv assertion on Windows.
async function main() {
  const user = await findUserByEmail(email);
  const address = user?.email_addresses.find((a) => a.email_address.toLowerCase() === email.toLowerCase());
  if (!user || !address) return `No Clerk account with the email ${email}.`;
  if (address.verification?.status !== "verified") return `${email} is not verified in Clerk, so it can't be given a role.`;
  const tokenIdentifier = `${issuer}|${user.id}`;
  process.stdout.write(convex(["run", "users:setRole", JSON.stringify({ tokenIdentifier, role })]));
}

const error = await main();
if (error) {
  console.error(error);
  process.exitCode = 1;
}
