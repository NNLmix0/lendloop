// @vitest-environment node
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { signedHeaders, verify } from "../convex/lib/hmac";

// Checks the exported n8n workflows themselves: no secrets in the JSON, error
// handling switched on, and the HMAC code inside the Code nodes agrees with the
// Convex implementation (both directions), by running that code here.

const dir = "n8n/workflows";
type Node = { name: string; type: string; parameters: Record<string, unknown>; retryOnFail?: boolean; credentials?: object };
type Workflow = { id: string; name: string; nodes: Node[]; settings: { errorWorkflow?: string } };
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
const workflows = Object.fromEntries(
  files.map((f) => [f, JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) as Workflow]),
);
const nodeRequire = createRequire(import.meta.url);
const SECRET = "shared-test-secret";

/** Runs an n8n Code node's source with the minimal n8n globals it uses. */
type CodeContext = {
  $input?: unknown;
  $json?: unknown;
  $?: unknown;
  binary?: string;
  staticData?: Record<string, unknown>;
};

async function runCode(wf: string, nodeName: string, ctx: CodeContext) {
  const node = workflows[wf].nodes.find((n) => n.name === nodeName)!;
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const fn = new AsyncFunction(
    "$input",
    "$json",
    "$",
    "$env",
    "$getWorkflowStaticData",
    "require",
    node.parameters.jsCode as string,
  );
  const self = { helpers: { getBinaryDataBuffer: async () => Buffer.from(ctx.binary ?? "", "utf8") } };
  const env = {
    LENDLOOP_CONVEX_TO_N8N_SECRET: SECRET,
    LENDLOOP_N8N_TO_CONVEX_SECRET: SECRET,
    LENDLOOP_CONVEX_SITE_URL: "http://convex:3211",
    LENDLOOP_APP_URL: "http://localhost:3000",
  };
  const staticData = ctx.staticData ?? {};
  return fn.call(self, ctx.$input, ctx.$json, ctx.$, env, () => staticData, nodeRequire);
}

describe("exported n8n workflows", () => {
  it("contains the three LendLoop workflows", () => {
    expect(Object.values(workflows).map((w) => w.id).sort()).toEqual(["LendLoopErrors01", "LendLoopNotify01", "LendLoopReminder"]);
  });

  it("contain no secrets: values come from $env or n8n credentials", () => {
    for (const [file, wf] of Object.entries(workflows)) {
      const text = JSON.stringify(wf);
      expect(text, file).not.toMatch(/[0-9a-f]{40,}/i); // no hex keys or tokens
      expect(text, file).not.toMatch(/sk_(test|live)_|pk_(test|live)_/);
      for (const node of wf.nodes) {
        if (node.credentials) expect(Object.values(node.credentials)[0], `${file}/${node.name}`).toHaveProperty("id");
      }
    }
    expect(JSON.stringify(workflows)).toContain("$env.LENDLOOP_CONVEX_TO_N8N_SECRET");
  });

  it("route failures to the error workflow and retry network/email steps", () => {
    for (const [file, wf] of Object.entries(workflows)) {
      if (wf.id !== "LendLoopErrors01") expect(wf.settings.errorWorkflow, file).toBe("LendLoopErrors01");
      for (const node of wf.nodes.filter((n) => /httpRequest|emailSend/.test(n.type))) {
        expect(node.retryOnFail, `${file}/${node.name}`).toBe(true);
      }
    }
  });
});

describe("HMAC compatibility between Convex and n8n", () => {
  const path = "/webhook/lendloop-request-events";

  async function webhookItem(body: string, secret = SECRET, staticData: Record<string, unknown> = {}) {
    const headers = await signedHeaders(secret, { method: "POST", path, body });
    return { $input: { first: () => ({ json: { headers }, binary: { data: {} } }) }, binary: body, staticData };
  }

  it("n8n accepts an event signed by Convex", async () => {
    const body = JSON.stringify({ eventId: "notify:1", event: "request.created", tool: { name: "Drill" } });
    const [out] = await runCode("request-notifications.json", "Verify HMAC signature", await webhookItem(body));
    expect(out.json).toEqual({ valid: true, duplicate: false, event: JSON.parse(body) });
  });

  it("n8n acknowledges a redelivered event without emailing again", async () => {
    const body = JSON.stringify({ eventId: "notify:1", event: "request.created" });
    const staticData: Record<string, unknown> = {};
    const $ = () => ({ first: () => ({ json: { eventId: "notify:1" } }) });
    await runCode("request-notifications.json", "Remember delivery", { $, $input: { all: () => [] }, staticData });
    const [out] = await runCode("request-notifications.json", "Verify HMAC signature", await webhookItem(body, SECRET, staticData));
    expect(out.json.duplicate).toBe(true);
  });

  it("n8n rejects a wrong secret or a tampered body", async () => {
    const body = JSON.stringify({ event: "request.created" });
    const [wrong] = await runCode("request-notifications.json", "Verify HMAC signature", await webhookItem(body, "other"));
    expect(wrong.json).toEqual({ valid: false, reason: "bad_signature" });

    const tampered = await webhookItem(body);
    tampered.binary = JSON.stringify({ event: "request.approved" });
    const [bad] = await runCode("request-notifications.json", "Verify HMAC signature", tampered);
    expect(bad.json.valid).toBe(false);
  });

  it("Convex accepts the claim call signed by n8n", async () => {
    const [out] = await runCode("overdue-reminders.json", "Sign request", {});
    const { url, timestamp, signature } = out.json;
    expect(url).toBe("http://convex:3211/automation/reminders/claim");
    expect(
      await verify(SECRET, { timestamp, signature, method: "POST", path: "/automation/reminders/claim", body: "" }),
    ).toEqual({ ok: true });
  });

  it("Convex accepts the write-back signed by n8n", async () => {
    const loan = { loanId: "abc123", runDate: "2026-12-08" };
    const out = await runCode("overdue-reminders.json", "Status: sent", { $: () => ({ item: { json: loan } }) });
    const { body, timestamp, signature } = out.json;
    expect(JSON.parse(body)).toEqual({ ...loan, status: "sent" });
    expect(await verify(SECRET, { timestamp, signature, method: "POST", path: "/automation/reminder-status", body })).toEqual({ ok: true });
  });
});

describe("overdue reminder run", () => {
  it("fails the execution (so ops get an alert) when any reminder email failed", async () => {
    const failedNode = (count: number) => () => ({ all: () => Array.from({ length: count }, () => ({})) });
    await expect(runCode("overdue-reminders.json", "Fail run if any email failed", { $: failedNode(2) })).rejects.toThrow(
      "2 overdue reminder email(s) failed",
    );
    const notRun = () => {
      throw new Error("Node 'Status: failed' hasn't been executed");
    };
    const [ok] = await runCode("overdue-reminders.json", "Fail run if any email failed", { $: notRun });
    expect(ok.json).toEqual({ ok: true });
  });

  it("writes a failed email back with the error detail", async () => {
    const loan = { loanId: "abc123", runDate: "2026-12-08" };
    const out = await runCode("overdue-reminders.json", "Status: failed", {
      $: () => ({ item: { json: loan } }),
      $json: { error: { message: "SMTP 554 rejected" } },
    });
    expect(JSON.parse(out.json.body)).toEqual({ ...loan, status: "failed", detail: "SMTP 554 rejected" });
  });
});
