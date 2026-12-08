// One command from a fresh clone to a running local stack. Idempotent: safe to re-run.
//
//   1. .env        - generates random secrets for docker compose (if missing)
//   2. .env.local  - created from .env.local.example (if missing)
//   3. docker compose up (Convex, Convex dashboard, n8n, Mailpit)
//   4. Convex admin key -> .env.local
//   5. Convex deployment env vars (HMAC secrets, n8n webhook URL, Clerk issuer)
//   6. Push Convex functions + schema
//   7. Import + activate the n8n workflows
import { copyFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { convex, readEnvFile, run, setEnvValue } from "./lib.mjs";
import { setupN8n } from "./n8n-setup.mjs";

const SECRET_KEYS = [
  "CONVEX_INSTANCE_SECRET",
  "N8N_ENCRYPTION_KEY",
  "LENDLOOP_CONVEX_TO_N8N_SECRET",
  "LENDLOOP_N8N_TO_CONVEX_SECRET",
];

function step(title) {
  console.log(`\n== ${title}`);
}

step("1/7 Docker secrets (.env)");
if (!existsSync(".env")) copyFileSync(".env.example", ".env");
for (const key of SECRET_KEYS) {
  if (!readEnvFile(".env")[key]) {
    setEnvValue(".env", key, randomBytes(32).toString("hex"));
    console.log(`generated ${key}`);
  }
}
const dockerEnv = readEnvFile(".env");

step("2/7 App settings (.env.local)");
if (!existsSync(".env.local")) {
  copyFileSync(".env.local.example", ".env.local");
  console.log("created .env.local from .env.local.example");
}

step("3/7 Starting docker compose");
run("docker compose up -d --wait");

step("4/7 Convex admin key");
if (!readEnvFile(".env.local").CONVEX_SELF_HOSTED_ADMIN_KEY) {
  const out = run("docker compose exec -T convex ./generate_admin_key.sh", { capture: true, quiet: true });
  const key = out.trim().split(/\r?\n/).pop().trim();
  setEnvValue(".env.local", "CONVEX_SELF_HOSTED_ADMIN_KEY", key);
  console.log("admin key written to .env.local");
} else {
  console.log("already set");
}
const appEnv = readEnvFile(".env.local");

step("5/7 Convex environment variables");
function convexEnvSet(name, value) {
  // The value goes in on stdin: it never appears in a command line (process
  // list), a shell history or the console.
  convex(["env", "set", name], { input: value, stdio: ["pipe", "ignore", "inherit"] });
  console.log(`set ${name}`);
}
convexEnvSet("LENDLOOP_CONVEX_TO_N8N_SECRET", dockerEnv.LENDLOOP_CONVEX_TO_N8N_SECRET);
convexEnvSet("LENDLOOP_N8N_TO_CONVEX_SECRET", dockerEnv.LENDLOOP_N8N_TO_CONVEX_SECRET);
convexEnvSet("N8N_REQUEST_WEBHOOK_URL", "http://n8n:5678/webhook/lendloop-request-events");
convexEnvSet("APP_URL", dockerEnv.LENDLOOP_APP_URL || "http://localhost:3000");
const issuer = appEnv.CLERK_JWT_ISSUER_DOMAIN;
// Until Clerk is configured, an unresolvable issuer: no token can validate against it.
convexEnvSet("CLERK_JWT_ISSUER_DOMAIN", issuer || "https://issuer.invalid");

step("6/7 Deploying Convex functions");
run("pnpm exec convex dev --once");

step("7/7 n8n workflows");
setupN8n();

const missingClerk = ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY", "CLERK_JWT_ISSUER_DOMAIN"].filter(
  (k) => !appEnv[k],
);
console.log(`
Done.
  App (after \`pnpm dev\`)  http://localhost:3000
  Convex dashboard        http://localhost:6791  (admin key is in .env.local)
  n8n                     http://localhost:5678  (create the owner account on first visit)
  Mailpit (all emails)    http://localhost:8025
${
  missingClerk.length
    ? `\n!! Fill in ${missingClerk.join(", ")} in .env.local, then run \`pnpm bootstrap\` again.\n`
    : ""
}`);
