"use client";

import { useMutation, usePaginatedQuery, type PaginatedQueryItem } from "convex/react";
import Link from "next/link";
import { useRef, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { AvailabilityBadge, CONDITION_LABEL } from "@/components/badges";
import { ConfirmButton } from "@/components/confirm-button";
import { RequestForm } from "@/components/request-form";
import { ToolPhoto } from "@/components/tool-photo";
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  LoadMore,
  PAGE_SIZE,
  PageHeader,
  SkeletonCards,
  buttonClass,
  cx,
  inputClass,
} from "@/components/ui";
import { formatRange } from "@/lib/format";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { useDebounced } from "@/lib/use-debounced";
import { api } from "../../../../convex/_generated/api";
import { TOOL_CATEGORIES, type ToolCategory } from "../../../../convex/lib/validators";

type ToolView = PaginatedQueryItem<typeof api.tools.list>;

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
  const [searchText, setSearchText] = useState("");
  const search = useDebounced(searchText.trim());
  const today = useUtcToday();
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.list,
    { category, search: search || undefined, today },
    { initialNumItems: PAGE_SIZE },
  );
  // Availability changes by the day, so it is filtered here over the pages loaded so far.
  const tools = availableOnly ? results.filter((t) => t.availability.status === "available") : results;
  const where = [search && `matching “${search}”`, category && `in ${category}`].filter(Boolean).join(" ");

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

      <div className="mb-6 space-y-4">
        <form role="search" onSubmit={(e) => e.preventDefault()} className="relative max-w-md">
          <label htmlFor="tool-search" className="sr-only">
            Search tools by name
          </label>
          <SearchIcon />
          <input
            id="tool-search"
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search by name, e.g. drill"
            maxLength={60}
            autoComplete="off"
            className={cx(inputClass, "h-11 pl-10")}
          />
        </form>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
            {[undefined, ...TOOL_CATEGORIES].map((c) => (
              <Chip key={c ?? "all"} pressed={category === c} onClick={() => setCategory(c)}>
                {c ?? "All"}
              </Chip>
            ))}
          </div>
          <Chip pressed={availableOnly} onClick={() => setAvailableOnly((v) => !v)}>
            Available now
          </Chip>
        </div>
      </div>

      {status === "LoadingFirstPage" ? (
        <SkeletonCards className="md:grid-cols-2" />
      ) : tools.length === 0 ? (
        availableOnly && results.length ? (
          <EmptyState title="Nothing available right now">
            Everything {where ? `${where} ` : ""}loaded so far is out on loan.{" "}
            {status === "CanLoadMore"
              ? "Show more to look further, or turn off “Available now” to see when things are back."
              : "Turn off “Available now” to see when it’s back."}
          </EmptyState>
        ) : search ? (
          <EmptyState title={`No tools ${where}`}>Try a shorter word, or another category.</EmptyState>
        ) : (
          <EmptyState title={category ? `No tools in ${category} yet` : "No tools listed yet"}>
            <Link href="/my/listings?new" className="text-brand-700 underline">
              List one of yours
            </Link>
          </EmptyState>
        )
      ) : (
        // items-start: an open request form makes one card taller without stretching its neighbour.
        <div className="stagger grid items-start gap-4 md:grid-cols-2">
          {tools.map((tool) => (
            <ToolCard key={tool._id} tool={tool} />
          ))}
        </div>
      )}
      <LoadMore status={status} loadMore={loadMore} />
    </>
  );
}

function SearchIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-stone-400"
    >
      <circle cx="9" cy="9" r="5.5" />
      <path d="m13.5 13.5 3 3" />
    </svg>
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
    // Lifts slightly on hover to say "this is one item"; stays put while its request form is open.
    <Card
      flush
      className={cx(
        "group overflow-hidden transition-[transform,box-shadow] duration-300 ease-out-quart",
        !requesting && "hover:-translate-y-0.5 hover:shadow-lift",
      )}
    >
      <ToolPhoto url={tool.photoUrl} name={tool.name} category={tool.category} className="aspect-[2/1]" />
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate font-semibold text-stone-900">{tool.name}</h2>
            <p className="mt-0.5 text-sm text-stone-600">
              {tool.category} · {CONDITION_LABEL[tool.condition]}
            </p>
          </div>
          <AvailabilityBadge availability={tool.availability} />
        </div>
        {tool.description && <p className="mt-3 text-sm whitespace-pre-line text-stone-700">{tool.description}</p>}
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
            {tool.isMine ? null : tool.mustReturnFirst ? (
              <Badge tone="red">With you, overdue</Badge>
            ) : tool.myPendingRequest ? (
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
      </div>
    </Card>
  );
}
