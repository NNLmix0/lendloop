"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AuthGate } from "@/components/auth-gate";
import { AvailabilityBadge, CONDITION_LABEL } from "@/components/badges";
import { ConfirmButton } from "@/components/confirm-button";
import { Badge, Button, Card, EmptyState, Field, PageHeader, Spinner, inputClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { plural } from "@/lib/format";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  LIMITS,
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  type ToolCategory,
  type ToolCondition,
} from "../../../../convex/lib/validators";

type Draft = { name: string; category: ToolCategory; condition: ToolCondition; description: string };
const EMPTY: Draft = { name: "", category: "Power tools", condition: "good", description: "" };

export default function MyListingsPage() {
  return (
    <AuthGate>
      <MyListings />
    </AuthGate>
  );
}

function MyListings() {
  const today = useUtcToday();
  const tools = useQuery(api.tools.myListings, { today });
  const remove = useMutation(api.tools.remove);
  // "List a tool" elsewhere in the app links here with ?new to open the form straight away.
  const [editing, setEditing] = useState<Id<"tools"> | "new" | null>(() =>
    new URLSearchParams(window.location.search).has("new") ? "new" : null,
  );
  const { run } = useRunner();

  return (
    <>
      <PageHeader
        title="My listings"
        description="Tools you lend to the neighbourhood."
        action={editing !== "new" && <Button onClick={() => setEditing("new")}>List a tool</Button>}
      />
      {editing === "new" && (
        <Card className="mb-6">
          <h2 className="mb-4 font-semibold">New listing</h2>
          <ToolForm onDone={() => setEditing(null)} />
        </Card>
      )}
      {tools === undefined ? (
        <Spinner />
      ) : tools.length === 0 ? (
        editing !== "new" && (
          <EmptyState title="You haven't listed anything yet">
            Got a drill or a ladder gathering dust? Add it and help a neighbour.
          </EmptyState>
        )
      ) : (
        <div className="space-y-3">
          {tools.map((tool) => (
            <Card key={tool._id}>
              {editing === tool._id ? (
                <ToolForm toolId={tool._id} initial={tool} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold text-stone-900">{tool.name}</h2>
                      <AvailabilityBadge availability={tool.availability} />
                      {tool.pendingRequests > 0 && (
                        <Link href="/my/incoming">
                          <Badge tone="amber">
                            {plural(tool.pendingRequests, "pending request")}
                          </Badge>
                        </Link>
                      )}
                    </div>
                    <p className="mt-0.5 text-sm text-stone-600">
                      {tool.category} · {CONDITION_LABEL[tool.condition]}
                    </p>
                    {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setEditing(tool._id)}>
                      Edit
                    </Button>
                    <ConfirmButton
                      label="Delete"
                      confirmLabel="Delete listing"
                      consequence="Open requests and upcoming loans are cancelled; borrowers are emailed."
                      onConfirm={() => run(tool._id, () => remove({ toolId: tool._id }), `Deleted ${tool.name}`)}
                    />
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

function ToolForm({ toolId, initial, onDone }: { toolId?: Id<"tools">; initial?: Draft; onDone: () => void }) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const [draft, setDraft] = useState<Draft>(
    initial
      ? { name: initial.name, category: initial.category, condition: initial.condition, description: initial.description }
      : EMPTY,
  );
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (toolId) await update({ toolId, ...draft });
      else await create(draft);
      toast.success(toolId ? "Listing updated" : `${draft.name} is now listed`);
      onDone();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && onDone()} className="space-y-4">
      <Field label="Name">
        <input
          className={inputClass}
          required
          autoFocus
          minLength={LIMITS.nameMin}
          maxLength={LIMITS.nameMax}
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          placeholder="e.g. Cordless drill"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <select className={inputClass} value={draft.category} onChange={(e) => set("category", e.target.value as ToolCategory)}>
            {TOOL_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Condition">
          <select className={inputClass} value={draft.condition} onChange={(e) => set("condition", e.target.value as ToolCondition)}>
            {TOOL_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Description" hint={`Optional, up to ${LIMITS.descriptionMax} characters.`}>
        <textarea
          className={inputClass}
          rows={3}
          maxLength={LIMITS.descriptionMax}
          value={draft.description}
          onChange={(e) => set("description", e.target.value)}
          placeholder="What's included, anything borrowers should know"
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : toolId ? "Save changes" : "List tool"}
        </Button>
      </div>
    </form>
  );
}
