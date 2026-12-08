// Promotes or demotes a user. Roles can't be changed from the browser; this
// calls the internal users:setRole mutation with the deployment admin key.
//   pnpm set-role you@example.com admin
//   pnpm set-role you@example.com user
import { convex } from "./lib.mjs";

const [email, role = "admin"] = process.argv.slice(2);
if (!email || !["admin", "user"].includes(role)) {
  console.error("Usage: pnpm set-role <email> [admin|user]");
  process.exit(1);
}
process.stdout.write(convex(["run", "users:setRole", JSON.stringify({ email, role })]));
