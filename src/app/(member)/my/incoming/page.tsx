"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth-gate";
import { RequestCard, type RequestView } from "@/components/request-card";
import { Button, EmptyState, LoadMore, PAGE_SIZE, PageHeader, SkeletonCards } from "@/components/ui";
import { formatDay, plural } from "@/lib/format";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../../../convex/_generated/api";

export default function IncomingPage() {
  return (
    <AuthGate>
      <Incoming />
    </AuthGate>
  );
}

function Incoming() {
  const today = useUtcToday();
  // What needs action is loaded in full; finished requests come a page at a time.
  const requests = useQuery(api.requests.incoming, { today });
  const history = usePaginatedQuery(api.requests.incomingHistory, { today }, { initialNumItems: PAGE_SIZE });
  const approve = useMutation(api.requests.approve);
  const reject = useMutation(api.requests.reject);
  const markReturned = useMutation(api.requests.markReturned);
  const { isBusy, run } = useRunner();

  const header = (
    <PageHeader title="Incoming requests" description="Requests for your tools and the loans you have out." />
  );
  if (requests === undefined || history.status === "LoadingFirstPage") {
    return (
      <>
        {header}
        <SkeletonCards count={3} />
      </>
    );
  }

  const pending = requests.filter((r) => r.status === "pending");
  const out = requests.filter((r) => r.status === "approved" && r.startDate <= today);
  const upcoming = requests.filter((r) => r.status === "approved" && r.startDate > today);

  // What each request allows is decided by the server (requests.present), so the buttons match the mutations.
  const actions = (r: RequestView): ReactNode => {
    const busy = isBusy(r._id);
    if (r.can.markReturned) {
      return (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => run(r._id, () => markReturned({ requestId: r._id }), "Marked as returned")}
        >
          Mark returned
        </Button>
      );
    }
    if (!r.can.decline && !r.can.approve) return null;
    return (
      <>
        {r.can.decline && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => run(r._id, () => reject({ requestId: r._id }), `Declined. We'll email ${r.borrower.name}.`)}
          >
            Decline
          </Button>
        )}
        {r.can.approve && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              run(r._id, () => approve({ requestId: r._id }), ({ declined }) =>
                declined > 0
                  ? `Approved. We'll email ${r.borrower.name}; ${plural(declined, "overlapping request")} declined.`
                  : `Approved. We'll email ${r.borrower.name}.`,
              )
            }
          >
            Approve
          </Button>
        )}
      </>
    );
  };

  const card = (r: RequestView) => (
    <RequestCard
      key={r._id}
      request={r}
      viewer="owner"
      today={today}
      headingLevel={3}
      title={r.tool.name}
      subtitle={subtitle(r, today)}
      actions={actions(r)}
    />
  );

  return (
    <>
      {header}
      {requests.length === 0 && history.results.length === 0 ? (
        <EmptyState title="Nothing here yet">When a neighbour asks to borrow one of your tools, it shows up here.</EmptyState>
      ) : (
        <div className="space-y-8">
          <Section title="Awaiting your reply" count={pending.length} empty="No requests to answer.">
            {pending.map(card)}
          </Section>
          <Section title="Lent out now" count={out.length} empty="Nothing is out on loan.">
            {out.map(card)}
          </Section>
          {upcoming.length > 0 && (
            <Section title="Upcoming handovers" count={upcoming.length}>
              {upcoming.map(card)}
            </Section>
          )}
          {history.results.length > 0 && (
            <Section title="Past requests and loans">
              {history.results.map(card)}
              <LoadMore status={history.status} loadMore={history.loadMore} />
            </Section>
          )}
        </div>
      )}
    </>
  );
}

/** A titled group of cards. `count` is shown when the list is complete; paged history has none. */
function Section({ title, count, empty, children }: { title: string; count?: number; empty?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-stone-900">
        {title}
        {count !== undefined && (
          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600">{count}</span>
        )}
      </h2>
      {count === 0 ? <p className="text-sm text-stone-600">{empty}</p> : <div className="stagger space-y-3">{children}</div>}
    </section>
  );
}

function subtitle(r: RequestView, today: string) {
  if (r.status === "pending") {
    return r.startDate < today
      ? `requested by ${r.borrower.name} · the start date has passed`
      : `requested by ${r.borrower.name}`;
  }
  if (r.status === "approved" && r.startDate > today) {
    return `lent to ${r.borrower.name} · handover on ${formatDay(r.startDate)}`;
  }
  // Declined and cancelled requests never became a loan.
  return r.status === "approved" || r.status === "returned" ? `lent to ${r.borrower.name}` : `requested by ${r.borrower.name}`;
}
