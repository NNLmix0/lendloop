"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { RequestCard } from "@/components/request-card";
import { Badge, Card, EmptyState, PageHeader, Spinner, Switch, cx } from "@/components/ui";
import { plural, timeAgo } from "@/lib/format";
import { useRunner } from "@/lib/use-action";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../../convex/_generated/api";
import { ALL_LOANS_LIMIT } from "../../../convex/lib/validators";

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
            Moderate listings on All tools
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
  const loans = useQuery(api.requests.allLoans, { today });
  if (loans === undefined) return <Spinner />;
  if (loans.length === 0) return <EmptyState title="No loans yet" />;
  const overdue = loans.filter((l) => l.overdue).length;
  const active = loans.filter((l) => l.status === "approved").length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">
        {plural(loans.length, "loan")} · {active} active ·{" "}
        <span className={overdue ? "font-medium text-red-700" : ""}>{overdue} overdue</span>
        {loans.length >= ALL_LOANS_LIMIT && ` · showing the ${ALL_LOANS_LIMIT} most recent`}
      </p>
      {loans.map((l) => (
        <RequestCard
          key={l._id}
          request={l}
          viewer="admin"
          today={today}
          title={l.tool.name}
          subtitle={`${l.owner.name} → ${l.borrower.name}`}
          showDetail
        />
      ))}
    </div>
  );
}

function Users() {
  const users = useQuery(api.users.listForAdmin);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { isBusy, run } = useRunner();
  if (users === undefined) return <Spinner />;
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-stone-200 text-xs text-stone-500 uppercase">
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
              <td className="px-5 py-3 text-stone-600">{u.email ?? "—"}</td>
              <td className="px-5 py-3 text-stone-600">{timeAgo(u.joinedAt)}</td>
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
  );
}
