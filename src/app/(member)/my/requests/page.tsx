"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { AuthGate } from "@/components/auth-gate";
import { RequestCard, type RequestView } from "@/components/request-card";
import { Button, EmptyState, LoadMore, PAGE_SIZE, PageHeader, Section, SkeletonCards } from "@/components/ui";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../../../convex/_generated/api";

export default function MyRequestsPage() {
  return (
    <AuthGate>
      <MyRequests />
    </AuthGate>
  );
}

function MyRequests() {
  const today = useUtcToday();
  // Requests still in play are loaded in full; finished ones come a page at a time.
  const requests = useQuery(api.requests.mine, { today });
  const history = usePaginatedQuery(api.requests.mineHistory, { today }, { initialNumItems: PAGE_SIZE });
  const cancel = useMutation(api.requests.cancel);
  const { isBusy, run } = useRunner();

  const header = <PageHeader title="My requests" description="Tools you asked to borrow and the ones you have now." />;
  if (requests === undefined || history.status === "LoadingFirstPage") {
    return (
      <>
        {header}
        <SkeletonCards count={3} />
      </>
    );
  }

  const withYou = requests.filter((r) => r.status === "approved" && r.startDate <= today);
  const pending = requests.filter((r) => r.status === "pending");
  const upcoming = requests.filter((r) => r.status === "approved" && r.startDate > today);

  const card = (r: RequestView) => (
    <RequestCard
      key={r._id}
      request={r}
      viewer="borrower"
      today={today}
      headingLevel={3}
      title={r.tool.name}
      subtitle={
        <>
          from {r.owner.name}
          {r.owner.trustedLender && <span className="ml-1 text-brand-700">· Trusted Lender</span>}
        </>
      }
      actions={
        r.can.cancel && (
          <Button
            variant="secondary"
            size="sm"
            disabled={isBusy(r._id)}
            onClick={() =>
              run(
                r._id,
                () => cancel({ requestId: r._id }),
                r.status === "pending" ? "Request cancelled" : `Loan cancelled. We'll email ${r.owner.name}.`,
              )
            }
          >
            {r.status === "pending" ? "Cancel request" : "Cancel loan"}
          </Button>
        )
      }
    />
  );

  return (
    <>
      {header}
      {requests.length === 0 && history.results.length === 0 ? (
        <EmptyState title="No requests yet">
          <Link href="/tools" className="text-brand-700 underline">
            Find something to borrow
          </Link>
        </EmptyState>
      ) : (
        <div className="space-y-8">
          <Section title="With you now" count={withYou.length} empty="You aren't borrowing anything right now.">
            {withYou.map(card)}
          </Section>
          <Section title="Waiting for a reply" count={pending.length} empty="No requests waiting for an answer.">
            {pending.map(card)}
          </Section>
          {upcoming.length > 0 && (
            <Section title="Coming up" count={upcoming.length}>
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
