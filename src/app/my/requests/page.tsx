"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { AuthGate } from "@/components/auth-gate";
import { RequestCard } from "@/components/request-card";
import { Button, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../../convex/_generated/api";

export default function MyRequestsPage() {
  return (
    <AuthGate>
      <MyRequests />
    </AuthGate>
  );
}

function MyRequests() {
  const today = useUtcToday();
  const requests = useQuery(api.requests.mine, { today });
  const cancel = useMutation(api.requests.cancel);
  const { isBusy, run } = useRunner();

  return (
    <>
      <PageHeader title="My requests" description="Tools you asked to borrow and your current loans." />
      {requests === undefined ? (
        <Spinner />
      ) : requests.length === 0 ? (
        <EmptyState title="No requests yet">
          <Link href="/tools" className="text-brand-700 underline">
            Find something to borrow
          </Link>
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => {
            // Mirrors requests.cancel: pending requests, and approved loans that haven't started.
            const cancellable = r.status === "pending" || (r.status === "approved" && r.startDate > today);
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
                  cancellable && (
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
    </>
  );
}
