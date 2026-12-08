"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { AvailabilityBadge, CONDITION_LABEL } from "@/components/badges";
import { ConfirmButton } from "@/components/confirm-button";
import { RequestForm } from "@/components/request-form";
import { Badge, Button, Card, EmptyState, PageHeader, Spinner, buttonClass, cx } from "@/components/ui";
import { formatRange } from "@/lib/format";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../convex/_generated/api";
import { TOOL_CATEGORIES, type ToolCategory } from "../../../convex/lib/validators";

type ToolView = FunctionReturnType<typeof api.tools.list>[number];

export default function ToolsPage() {
  return (
    <AuthGate>
      <Catalogue />
    </AuthGate>
  );
}

function Catalogue() {
  const [category, setCategory] = useState<ToolCategory | undefined>();
  const [availableOnly, setAvailableOnly] = useState(false);
  const today = useUtcToday();
  const all = useQuery(api.tools.list, { category, today });
  const tools = availableOnly ? all?.filter((t) => t.availability.status === "available") : all;

  return (
    <>
      <PageHeader
        title="All tools"
        description="Everything your neighbours are lending, with live availability."
        action={
          <Link href="/my/listings?new" className={buttonClass({ variant: "secondary" })}>
            List a tool
          </Link>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
          {[undefined, ...TOOL_CATEGORIES].map((c) => (
            <FilterChip key={c ?? "all"} pressed={category === c} onClick={() => setCategory(c)}>
              {c ?? "All"}
            </FilterChip>
          ))}
        </div>
        <FilterChip pressed={availableOnly} onClick={() => setAvailableOnly((v) => !v)}>
          Available now
        </FilterChip>
      </div>

      {tools === undefined ? (
        <Spinner />
      ) : tools.length === 0 ? (
        availableOnly && all?.length ? (
          <EmptyState title="Nothing available right now">
            Everything{category ? ` in ${category}` : ""} is out on loan. Turn off “Available now” to see when it&apos;s back.
          </EmptyState>
        ) : (
          <EmptyState title={category ? `No tools in ${category} yet` : "No tools listed yet"}>
            <Link href="/my/listings?new" className="text-brand-700 underline">
              List one of yours
            </Link>
          </EmptyState>
        )
      ) : (
        // items-start: an open request form makes one card taller without stretching its neighbour.
        <div className="grid items-start gap-4 md:grid-cols-2">
          {tools.map((tool) => (
            <ToolCard key={tool._id} tool={tool} />
          ))}
        </div>
      )}
    </>
  );
}

function FilterChip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={cx(
        "rounded-full border px-3 py-1 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
        pressed
          ? "border-brand-700 bg-brand-700 text-white"
          : "border-stone-300 bg-white text-stone-700 hover:border-stone-400",
      )}
    >
      {children}
    </button>
  );
}

function ToolCard({ tool }: { tool: ToolView }) {
  const [requesting, setRequesting] = useState(false);
  const requestButton = useRef<HTMLButtonElement>(null);
  const remove = useMutation(api.tools.remove);
  const { run } = useRunner();

  function closeForm() {
    setRequesting(false);
    requestAnimationFrame(() => requestButton.current?.focus());
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold text-stone-900">{tool.name}</h2>
          <p className="mt-0.5 text-sm text-stone-600">
            {tool.category} · {CONDITION_LABEL[tool.condition]}
          </p>
        </div>
        <AvailabilityBadge availability={tool.availability} />
      </div>
      {tool.description && <p className="mt-3 text-sm text-stone-700">{tool.description}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2 text-stone-600">
          {tool.isMine ? "Your listing" : `Lent by ${tool.owner.name}`}
          {tool.owner.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
        </span>
        <div className="flex flex-wrap justify-end gap-2">
          {tool.canDelete && !tool.isMine && (
            <ConfirmButton
              label="Remove (admin)"
              confirmLabel="Remove listing"
              consequence="Open requests and upcoming loans are cancelled; borrowers are emailed."
              onConfirm={() => run(tool._id, () => remove({ toolId: tool._id }), `Removed ${tool.name}`)}
            />
          )}
          {tool.isMine ? null : tool.myPendingRequest ? (
            <Badge tone="amber">
              Requested {formatRange(tool.myPendingRequest.startDate, tool.myPendingRequest.endDate)}
            </Badge>
          ) : (
            !requesting && (
              <Button ref={requestButton} size="sm" onClick={() => setRequesting(true)}>
                Request to borrow
              </Button>
            )
          )}
        </div>
      </div>
      {requesting && (
        <RequestForm
          toolId={tool._id}
          toolName={tool.name}
          ownerName={tool.owner.name}
          bookings={tool.bookings}
          onDone={closeForm}
        />
      )}
    </Card>
  );
}
