"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AuthGate } from "@/components/auth-gate";
import { AvailabilityBadge, CONDITION_LABEL } from "@/components/badges";
import { ConfirmButton } from "@/components/confirm-button";
import { ToolPhoto } from "@/components/tool-photo";
import { Badge, Button, Card, EmptyState, Field, PageHeader, Spinner, buttonClass, inputClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { plural } from "@/lib/format";
import { preparePhoto, uploadPhoto } from "@/lib/photo";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import {
  LIMITS,
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  type ToolCategory,
  type ToolCondition,
} from "../../../../../convex/lib/validators";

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
  const searchParams = useSearchParams();
  const router = useRouter();
  const [editing, setEditing] = useState<Id<"tools"> | "new" | null>(() => (searchParams.has("new") ? "new" : null));
  const closeNew = () => {
    setEditing(null);
    if (searchParams.has("new")) router.replace("/my/listings");
  };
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
          <ToolForm onDone={closeNew} />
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
        <div className="stagger space-y-3">
          {tools.map((tool) => (
            <Card key={tool._id}>
              {editing === tool._id ? (
                <ToolForm toolId={tool._id} initial={tool} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <ToolPhoto
                    url={tool.photoUrl}
                    name={tool.name}
                    category={tool.category}
                    className="aspect-[4/3] w-full shrink-0 rounded-lg sm:w-28"
                  />
                  <div className="min-w-0 flex-1">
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
                    {tool.description && <p className="mt-2 text-sm whitespace-pre-line text-stone-700">{tool.description}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-start gap-2 sm:justify-end">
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

/** The photo field: keep what's there, a newly chosen file, or none. */
type PhotoChoice = { kind: "keep" } | { kind: "none" } | { kind: "new"; blob: Blob; preview: string };

function ToolForm({
  toolId,
  initial,
  onDone,
}: {
  toolId?: Id<"tools">;
  initial?: Draft & { photoUrl: string | null };
  onDone: () => void;
}) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const generateUploadUrl = useMutation(api.tools.generateUploadUrl);
  const [photo, setPhoto] = useState<PhotoChoice>({ kind: initial?.photoUrl ? "keep" : "none" });
  const [preparing, setPreparing] = useState(false);

  // Object URLs for the preview hold the image in memory until revoked.
  useEffect(() => {
    if (photo.kind !== "new") return;
    return () => URL.revokeObjectURL(photo.preview);
  }, [photo]);

  async function choosePhoto(file: File | undefined) {
    if (!file) return;
    setPreparing(true);
    try {
      const blob = await preparePhoto(file);
      setPhoto({ kind: "new", blob, preview: URL.createObjectURL(blob) });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPreparing(false);
    }
  }

  async function photoArgs() {
    if (photo.kind === "new") {
      const photoId = (await uploadPhoto(await generateUploadUrl(), photo.blob)) as Id<"_storage">;
      return { photoId };
    }
    return { removePhoto: photo.kind === "none" && Boolean(initial?.photoUrl) };
  }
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
      const { photoId, removePhoto } = await photoArgs();
      if (toolId) await update({ toolId, ...draft, photoId, removePhoto });
      else await create({ ...draft, photoId });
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
      <div>
        <span className="text-sm font-medium text-stone-800">Photo</span>
        <div className="mt-1 flex items-center gap-4">
          <ToolPhoto
            url={photo.kind === "new" ? photo.preview : photo.kind === "keep" ? (initial?.photoUrl ?? null) : null}
            name={draft.name || "your tool"}
            category={draft.category}
            className="aspect-[4/3] w-28 shrink-0 rounded-lg ring-1 ring-stone-200"
          />
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {/* The real input sits inside the label, so it stays keyboard-reachable with a visible focus ring. */}
              <label
                className={buttonClass({
                  variant: "secondary",
                  size: "sm",
                  className:
                    "cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600",
                })}
              >
                {preparing ? "Preparing…" : photo.kind === "none" ? "Add photo" : "Change photo"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={preparing}
                  onChange={(e) => {
                    void choosePhoto(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              {photo.kind !== "none" && (
                <Button variant="ghost" size="sm" onClick={() => setPhoto({ kind: "none" })}>
                  Remove
                </Button>
              )}
            </div>
            <p className="text-xs text-stone-500">Optional. Resized on your device; location data is removed.</p>
          </div>
        </div>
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
        <Button type="submit" disabled={busy || preparing}>
          {busy ? "Saving…" : toolId ? "Save changes" : "List tool"}
        </Button>
      </div>
    </form>
  );
}
