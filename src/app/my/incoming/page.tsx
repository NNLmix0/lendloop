"use client";

import { useMutation, useQuery } from "convex/react";
import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth-gate";
import { RequestCard, type RequestView } from "@/components/request-card";
import { Button, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { formatDate, plural } from "@/lib/format";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../../convex/_generated/api";

export default function IncomingPage() {
  return (
    <AuthGate>
      <Incoming />
    </AuthGate>
  );
}

function Incoming() {
  const today = useUtcToday();
  const requests = useQuery(api.requests.incoming, { today });
  const approve = useMutation(api.requests.approve);
  const reject = useMutation(api.requests.reject);
  const markReturned = useMutation(api.requests.markReturned);
  const { isBusy, run } = useRunner();

  const header = (
    <PageHeader title="Incoming requests" description="Requests for your tools and the loans you have out." />
  );
  if (requests === undefined) {
    return (
      <>
        {header}
        <Spinner />
      </>
    );
  }

  const pending = requests.filter((r) => r.status === "pending");
  const out = requests.filter((r) => r.status === "approved" && r.startDate <= today);
  const upcoming = requests.filter((r) => r.status === "approved" && r.startDate > today);
  const history = requests.filter((r) => r.status !== "pending" && r.status !== "approved");

  const actions = (r: RequestView): ReactNode => {
    const busy = isBusy(r._id);
    if (r.status === "pending") {
      const expired = r.startDate < today;
      return (
        <>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => run(r._id, () => reject({ requestId: r._id }), `Declined. We'll email ${r.borrower.name}.`)}
          >
            Decline
          </Button>
          {!expired && (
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
    }
    if (r.status === "approved" && r.startDate <= today) {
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
    return null;
  };

  const card = (r: RequestView) => (
    <RequestCard
      key={r._id}
      request={r}
      viewer="owner"
      today={today}
      headingLevel={3}
      title={r.tool.name}
      subtitle={
        r.status === "pending" && r.startDate < today
          ? `requested by ${r.borrower.name} · the start date has passed`
          : r.status === "approved" && r.startDate > today
            ? `lent to ${r.borrower.name} · handover on ${formatDate(r.startDate)}`
            : r.status === "pending"
              ? `requested by ${r.borrower.name}`
              : `lent to ${r.borrower.name}`
      }
      actions={actions(r)}
    />
  );

  return (
    <>
      {header}
      {requests.length === 0 ? (
        <EmptyState title="Nothing here yet">When a neighbour asks to borrow one of your tools, it shows up here.</EmptyState>
      ) : (
        <div className="space-y-8">
          <Section title="Waiting for you" count={pending.length} empty="No pending requests.">
            {pending.map(card)}
          </Section>
          <Section title="Out now" count={out.length} empty="Nothing is out on loan.">
            {out.map(card)}
          </Section>
          {upcoming.length > 0 && (
            <Section title="Upcoming" count={upcoming.length}>
              {upcoming.map(card)}
            </Section>
          )}
          {history.length > 0 && (
            <Section title="History" count={history.length}>
              {history.map(card)}
            </Section>
          )}
        </div>
      )}
    </>
  );
}

function Section({ title, count, empty, children }: { title: string; count: number; empty?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-stone-600 uppercase">
        {title} <span className="font-normal">({count})</span>
      </h2>
      {count === 0 ? <p className="text-sm text-stone-600">{empty}</p> : <div className="space-y-3">{children}</div>}
    </section>
  );
}
