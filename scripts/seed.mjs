// Demo data: three Clerk accounts (alice, bob, admin) + neighbours, tools and loans in Convex.
// Idempotent. Run after `pnpm bootstrap` with Clerk keys in .env.local.
import { DEMO_PEOPLE, clerk, findUserByEmail, hasClerk, issuer } from "./clerk.mjs";
import { convex } from "./lib.mjs";

const people = [];
if (hasClerk()) {
  for (const p of DEMO_PEOPLE) {
    let user = await findUserByEmail(p.email);
    if (!user) {
      user = await clerk("/users", {
        method: "POST",
        body: JSON.stringify({
          email_address: [p.email],
          first_name: p.firstName,
          last_name: p.lastName,
          skip_password_requirement: true,
        }),
      });
      console.log(`created Clerk user ${p.email}`);
    } else {
      console.log(`Clerk user ${p.email} already exists`);
    }
    people.push({
      key: p.key,
      tokenIdentifier: `${issuer}|${user.id}`,
      name: `${p.firstName} ${p.lastName}`,
      email: p.email,
      role: p.role,
    });
  }
} else {
  console.log("No Clerk keys in .env.local: seeding neighbours and tools only.");
}

const out = convex(["run", "seed:demo", JSON.stringify({ people })]);
console.log(`Convex: ${out.trim().replace(/\s+/g, " ")}`);
if (people.length) {
  console.log(`
Demo accounts (sign in with email, verification code 424242):
${DEMO_PEOPLE.map((p) => `  ${p.email.padEnd(32)} ${p.role === "admin" ? "admin" : p.key === "alice" ? "lender" : "borrower"}`).join("\n")}
Or skip the code: pnpm signin-link alice`);
}
