// Prints a one-time sign-in link for a demo account (Clerk sign-in token, valid
// for 5 minutes). Handy for switching between alice / bob / admin quickly.
//   pnpm signin-link bob
import { DEMO_PEOPLE, clerk, findUserByEmail } from "./clerk.mjs";

const key = process.argv[2] ?? "alice";
const person = DEMO_PEOPLE.find((p) => p.key === key);
if (!person) throw new Error(`Unknown demo user "${key}". Use one of: ${DEMO_PEOPLE.map((p) => p.key).join(", ")}`);
const user = await findUserByEmail(person.email);
if (!user) throw new Error(`${person.email} doesn't exist yet. Run \`pnpm seed\` first.`);
const { token } = await clerk("/sign_in_tokens", {
  method: "POST",
  body: JSON.stringify({ user_id: user.id, expires_in_seconds: 300 }),
});
console.log(`http://localhost:3000/sign-in?__clerk_ticket=${token}`);
