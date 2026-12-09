// Runs the overdue-reminder workflow now instead of waiting for its daily 09:00 schedule (in the TZ set in .env, UTC by default).
//   pnpm reminders:run
import { execFileSync } from "node:child_process";

// `n8n execute` starts a second n8n process inside the container. The running
// server already holds the task-runner broker port (5679), so the one-off
// process needs its own or it fails to start its JS runner.
execFileSync(
  "docker",
  ["compose", "exec", "-T", "-e", "N8N_RUNNERS_BROKER_PORT=5690", "n8n", "n8n", "execute", "--id", "LendLoopReminder"],
  { stdio: "inherit" },
);
