"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { AuthGate } from "@/components/auth-gate";
import { RequestCard } from "@/components/request-card";
import { Button, EmptyState, LoadMore, PAGE_SIZE, PageHeader, SkeletonCards } from "@/components/ui";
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
  const { results: requests, status, loadMore } = usePaginatedQuery(api.requests.mine, { today }, { initialNumItems: PAGE_SIZE });
  const cancel = useMutation(api.requests.cancel);
  const { isBusy, run } = useRunner();

  return (
    <>
      <PageHeader title="My requests" description="Tools you asked to borrow and the ones you have now." />
      {status === "LoadingFirstPage" ? (
        <SkeletonCards count={3} />
      ) : requests.length === 0 ? (
        <EmptyState title="No requests yet">
          <Link href="/tools" className="text-brand-700 underline">
            Find something to borrow
          </Link>
        </EmptyState>
      ) : (
        <div className="stagger space-y-3">
          {requests.map((r) => {
            return (
              <RequestCard
                key={r._id}
                request={r}
                viewer="borrower"
                today={today}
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
          })}
        </div>
      )}
      <LoadMore status={status} loadMore={loadMore} />
    </>
  );
}
