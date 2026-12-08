// Small helpers shared by the setup scripts (plain Node, no dependencies).
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// convex/package.json "exports" hides bin/, so resolve the package root and join.
const CONVEX_CLI = join(dirname(createRequire(import.meta.url).resolve("convex/package.json")), "bin", "main.js");

/**
 * Runs the Convex CLI without a shell: arguments (JSON, secrets) reach it
 * verbatim, with no quoting differences between bash, cmd.exe and PowerShell.
 */
export function convex(args, opts = {}) {
  return execFileSync(process.execPath, [CONVEX_CLI, ...args], { encoding: "utf8", ...opts });
}

export function run(cmd, opts = {}) {
  if (!opts.quiet) console.log(`$ ${opts.display ?? cmd}`);
  return execSync(cmd, { stdio: opts.capture ? "pipe" : "inherit", encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
}

export function readEnvFile(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim()]),
  );
}

/** Sets KEY=value in an env file, keeping comments and other lines intact. */
export function setEnvValue(file, key, value) {
  const lines = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : [];
  const i = lines.findIndex((line) => line.startsWith(`${key}=`));
  if (i >= 0) lines[i] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
  writeFileSync(file, lines.join("\n").replace(/\n*$/, "\n"));
}

export const N8N_WORKFLOWS = {
  LendLoopNotify01: "request-notifications.json",
  LendLoopReminder: "overdue-reminders.json",
  LendLoopErrors01: "error-alerts.json",
};
