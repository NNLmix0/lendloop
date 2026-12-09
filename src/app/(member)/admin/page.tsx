"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { RequestCard } from "@/components/request-card";
import {
  Badge,
  Card,
  Chip,
  EmptyState,
  LoadMore,
  PAGE_SIZE,
  PageHeader,
  SkeletonCards,
  Spinner,
  Switch,
  cx,
} from "@/components/ui";
import { plural, timeAgo } from "@/lib/format";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../../convex/_generated/api";

export default function AdminPage() {
  return (
    <AuthGate admin>
      <Admin />
    </AuthGate>
  );
}

function Admin() {
  const [tab, setTab] = useState<"loans" | "users">("loans");
  return (
    <>
      <PageHeader
        title="Admin"
        description="All loans across the neighbourhood, and who is a Trusted Lender."
        action={
          <Link href="/tools" className="text-sm text-brand-700 underline">
            Moderate listings in All tools
          </Link>
        }
      />
      <div className="mb-6 inline-flex rounded-lg border border-stone-200 bg-white p-1" role="group" aria-label="View">
        {(["loans", "users"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={cx(
              "rounded-md px-4 py-1.5 text-sm capitalize focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
              tab === t ? "bg-stone-900 text-white" : "text-stone-600 hover:text-stone-900",
            )}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "loans" ? <Loans /> : <Users />}
    </>
  );
}

function Loans() {
  const today = useUtcToday();
  const [status, setStatus] = useState<"approved" | "returned">("approved");
  const loans = usePaginatedQuery(api.requests.allLoans, { status, today }, { initialNumItems: PAGE_SIZE });
  const overdue = loans.results.filter((l) => l.overdue).length;
  return (
    <div className="stagger space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2" role="group" aria-label="Loans">
          {(
            [
              ["approved", "On loan"],
              ["returned", "Returned"],
            ] as const
          ).map(([value, label]) => (
            <Chip key={value} pressed={status === value} onClick={() => setStatus(value)}>
              {label}
            </Chip>
          ))}
        </div>
        {status === "approved" && loans.status !== "LoadingFirstPage" && (
          <p className="text-sm text-stone-600">
            <span className={overdue ? "font-medium text-red-700" : ""}>{plural(overdue, "overdue loan")}</span>
            {loans.status !== "Exhausted" && " among those shown"}
          </p>
        )}
      </div>
      {loans.status === "LoadingFirstPage" ? (
        <SkeletonCards count={3} />
      ) : loans.results.length === 0 ? (
        <EmptyState title={status === "approved" ? "Nothing is on loan right now" : "No returned loans yet"} />
      ) : (
        loans.results.map((l) => (
          <RequestCard
            key={l._id}
            request={l}
            viewer="admin"
            today={today}
            title={l.tool.name}
            subtitle={`${l.owner.name} → ${l.borrower.name}`}
            showDetail
          />
        ))
      )}
      <LoadMore status={loans.status} loadMore={loans.loadMore} />
    </div>
  );
}

function Users() {
  const page = usePaginatedQuery(api.users.listForAdmin, {}, { initialNumItems: PAGE_SIZE });
  const users = page.results;
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { isBusy, run } = useRunner();
  if (page.status === "LoadingFirstPage") return <Spinner />;
  return (
    <>
      <Card flush className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-xs text-stone-600">
            <tr>
              <th className="px-5 py-3 font-medium">Name</th>
              <th className="px-5 py-3 font-medium">Email</th>
              <th className="px-5 py-3 font-medium">Joined</th>
              <th className="px-5 py-3 font-medium">Trusted Lender</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {users.map((u) => (
              <tr key={u._id}>
                <td className="px-5 py-3 font-medium whitespace-nowrap text-stone-900">
                  {u.name} {u.role === "admin" && <Badge tone="blue">Admin</Badge>}
                </td>
                <td className="px-5 py-3 whitespace-nowrap text-stone-600">{u.email ?? "—"}</td>
                <td className="px-5 py-3 whitespace-nowrap text-stone-600">{timeAgo(u.joinedAt)}</td>
                <td className="px-5 py-3">
                  <Switch
                    checked={u.trustedLender}
                    label={`Trusted Lender: ${u.name}`}
                    disabled={isBusy(u._id)}
                    onChange={(trusted) =>
                      run(
                        u._id,
                        () => setTrusted({ userId: u._id, trusted }),
                        trusted ? `${u.name} is now a Trusted Lender` : `${u.name} is no longer a Trusted Lender`,
                      )
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <LoadMore status={page.status} loadMore={page.loadMore} />
    </>
  );
}
