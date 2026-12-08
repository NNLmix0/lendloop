"use client";

import { SignInButton } from "@clerk/nextjs";
import { AuthLoading, Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { Badge, Button, EmptyState, Spinner, buttonClass } from "@/components/ui";
import { plural } from "@/lib/format";
import { api } from "../../convex/_generated/api";

const STEPS = [
  ["List", "Add the drill, ladder or tent that sits unused in your shed."],
  ["Request", "Neighbours ask to borrow it for specific dates."],
  ["Lend", "You approve, hand it over, and mark it returned. We send the reminders."],
];

export default function Home() {
  // Public query: name + category only, no owners or availability.
  const tools = useQuery(api.tools.listPublic);

  return (
    <div className="space-y-12">
      <section className="rounded-2xl bg-gradient-to-br from-brand-50 to-white px-6 py-14 text-center ring-1 ring-brand-100 sm:px-12">
        <p className="text-sm font-medium tracking-wide text-brand-700 uppercase">Neighbourhood tool library</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight text-stone-900 sm:text-5xl">
          Borrow what you need.
          <br />
          Lend what you don&apos;t.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-stone-600">
          LendLoop helps neighbours share tools instead of buying them twice. Requests, approvals and
          friendly return reminders, all handled for you.
        </p>
        <div className="mt-8">
          <AuthLoading>
            <span aria-hidden className="inline-block h-11 w-60 animate-pulse rounded-lg bg-stone-200" />
          </AuthLoading>
          <Unauthenticated>
            <SignInButton mode="modal" forceRedirectUrl="/tools">
              <Button className="h-11 px-6">Sign in to lend or borrow</Button>
            </SignInButton>
          </Unauthenticated>
          <Authenticated>
            <Link href="/tools" className={buttonClass({ className: "h-11 px-6" })}>
              Browse all tools
            </Link>
          </Authenticated>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {STEPS.map(([title, text], i) => (
          <div key={title} className="rounded-xl border border-stone-200 bg-white p-5">
            <span className="text-xs font-semibold text-brand-700">STEP {i + 1}</span>
            <h2 className="mt-1 font-semibold text-stone-900">{title}</h2>
            <p className="mt-1 text-sm text-stone-600">{text}</p>
          </div>
        ))}
      </section>

      <section>
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold text-stone-900">In the library</h2>
          {tools && <span className="text-sm text-stone-600">{plural(tools.length, "tool")}</span>}
        </div>
        {tools === undefined ? (
          <Spinner />
        ) : tools.length === 0 ? (
          <EmptyState title="No tools listed yet">Be the first to lend something.</EmptyState>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((tool) => (
              <li
                key={tool._id}
                className="flex items-center justify-between gap-3 rounded-lg border border-stone-200 bg-white px-4 py-3"
              >
                <span className="truncate font-medium text-stone-800">{tool.name}</span>
                <Badge>{tool.category}</Badge>
              </li>
            ))}
          </ul>
        )}
        <Unauthenticated>
          <p className="mt-4 text-center text-sm text-stone-500">
            Sign in to see details, availability and to request a tool.
          </p>
        </Unauthenticated>
      </section>
    </div>
  );
}
