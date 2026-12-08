// Imports the SMTP credential and the three workflows into the n8n container,
// publishes (activates) them and restarts n8n so webhooks/schedules register.
// Safe to re-run: imports overwrite by id.
import { pathToFileURL } from "node:url";
import { N8N_WORKFLOWS, run } from "./lib.mjs";

export function setupN8n() {
  const n8n = (args) => run(`docker compose exec -T n8n n8n ${args}`);
  n8n("import:credentials --input=/lendloop/credentials/mailpit-smtp.json");
  n8n("import:workflow --separate --input=/lendloop/workflows");
  for (const id of Object.keys(N8N_WORKFLOWS)) n8n(`publish:workflow --id=${id}`);
  run("docker compose restart n8n");
  run("docker compose up -d --wait n8n"); // returns once n8n reports ready again
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  setupN8n();
  console.log("\nn8n workflows imported and active: http://localhost:5678");
}
