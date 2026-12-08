// Exports the LendLoop workflows from the running n8n into n8n/workflows/.
// Instance-specific and runtime fields (project sharing, version ids,
// timestamps, pinned test data, static data such as the delivered-event cache)
// are stripped so the files import cleanly anywhere. Secrets are never in the
// workflows to begin with: nodes read them via {{ $env.* }} or credentials.
// Every file is checked for secret-looking strings before anything is written.
import { writeFileSync } from "node:fs";
import { N8N_WORKFLOWS, run } from "./lib.mjs";

const DROP = [
  "shared",
  "activeVersionId",
  "versionId",
  "versionCounter",
  "triggerCount",
  "createdAt",
  "updatedAt",
  "versionMetadata",
  "isArchived",
  "pinData",
  "staticData",
  "meta",
];

const SECRET_PATTERNS = [
  [/\b[0-9a-f]{32,}\b/i, "a long hex string (key or token)"],
  [/\b(sk|pk|rk)_(test|live)_[A-Za-z0-9]+/, "an API key"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "a JWT"],
  [/"password"\s*:\s*"[^"]+"/i, "a password"],
];

const exported = Object.entries(N8N_WORKFLOWS).map(([id, file]) => {
  const raw = run(`docker compose exec -T n8n n8n export:workflow --id=${id}`, { capture: true, quiet: true });
  const [workflow] = JSON.parse(raw.slice(raw.indexOf("[")));
  for (const key of DROP) delete workflow[key];
  workflow.active = false; // n8n-setup publishes them after import
  const text = JSON.stringify(workflow, null, 2) + "\n";
  for (const [pattern, what] of SECRET_PATTERNS) {
    if (pattern.test(text)) throw new Error(`${file} contains ${what}; nothing was written.`);
  }
  return { id, file, text };
});

for (const { id, file, text } of exported) {
  writeFileSync(`n8n/workflows/${file}`, text);
  console.log(`exported ${id} -> n8n/workflows/${file}`);
}
