// Gives a signed-in user an approved loan that was due two days ago, so the
// overdue reminder workflow has something to send them.
//   pnpm overdue-loan you@example.com
import { convex } from "./lib.mjs";

const [borrowerEmail] = process.argv.slice(2);
if (!borrowerEmail) {
  console.error("Usage: pnpm overdue-loan <email of a user who has signed in>");
  process.exit(1);
}
process.stdout.write(convex(["run", "seed:overdueLoan", JSON.stringify({ borrowerEmail })]));
