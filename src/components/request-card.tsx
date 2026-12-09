"use client";

import type { PaginatedQueryItem } from "convex/react";
import type { ReactNode } from "react";
import { formatRange, plural, timeAgo } from "@/lib/format";
import { useNow } from "@/lib/use-clock";
import { daysBetween } from "../../convex/lib/dates";
import type { api } from "../../convex/_generated/api";
import type { AutomationEvent } from "../../convex/lib/validators";
import { StatusBadge } from "./badges";
import { Badge, Card, cx } from "./ui";

export type RequestView = PaginatedQueryItem<typeof api.requests.mineHistory>;
type Activity = RequestView["activity"][number];

/** Whose screen the card is on: activity is phrased as "sent to you" for the recipient. */
export type Viewer = "owner" | "borrower" | "admin";

const EVENT_LABEL: Record<AutomationEvent, string> = {
  "request.created": "New request email",
  "request.approved": "Approval email",
  "request.rejected": "Decline email",
  "request.cancelled": "Cancellation email",
  "loan.returned": "Return confirmation",
  "loan.overdue_reminder": "Overdue reminder",
};

function activityText(a: Activity, viewer: Viewer, names: Record<Activity["recipient"], string>, now: number) {
  const what = EVENT_LABEL[a.event];
  const to = a.recipient === viewer ? "you" : names[a.recipient];
  switch (a.status) {
    case "sent":
      return `${what} sent to ${to} ${timeAgo(a.at, now)}`;
    case "retrying":
      return `${what} to ${to}: delivery failed, retrying (attempt ${a.attempts})`;
    case "failed":
      return `${what} to ${to} could not be delivered`;
    case "sending":
      return `${what} to ${to}: sending`;
    case "skipped":
      return `${what} to ${to} was not sent`;
  }
}

const DOT = {
  sent: "bg-brand-600",
  sending: "bg-sky-500",
  retrying: "bg-amber-500",
  failed: "bg-red-600",
  skipped: "bg-stone-400",
};

/** What the email automation did for one request, newest first. */
export function ActivityList({
  request,
  viewer,
  showDetail,
}: {
  request: RequestView;
  viewer: Viewer;
  showDetail?: boolean;
}) {
  const now = useNow();
  if (request.activity.length === 0) return null;
  const names = { owner: request.owner.name, borrower: request.borrower.name };
  return (
    <ul className="mt-3 space-y-1 border-t border-stone-100 pt-3" aria-label="Email activity">
      {request.activity.map((a) => (
        <li key={`${a.event}-${a.recipient}-${a.at}`} className="flex items-start gap-2 text-xs text-stone-600">
          <span className={cx("mt-1.5 size-1.5 shrink-0 rounded-full", DOT[a.status])} />
          <span>
            {activityText(a, viewer, names, now)}
            {showDetail && a.detail && <span className="text-stone-500"> · {a.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function RequestCard({
  request,
  title,
  subtitle,
  actions,
  viewer,
  showDetail,
  headingLevel = 2,
  today,
}: {
  request: RequestView;
  viewer: Viewer;
  /** 3 when the card sits under a section heading. */
  headingLevel?: 2 | 3;
  /** UTC date, for "overdue by N days". */
  today: string;
  title: ReactNode;
  subtitle: ReactNode;
  actions?: ReactNode;
  showDetail?: boolean;
}) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <Card>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Heading className="font-semibold text-stone-900">{title}</Heading>
            <StatusBadge status={request.status} overdue={request.overdue} />
            {request.tool.deleted && <Badge>Listing removed</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-stone-600">{subtitle}</p>
          <p className="mt-1 text-sm text-stone-800">
            {formatRange(request.startDate, request.endDate)}
            {request.overdue && (
              <span className="ml-2 text-xs font-medium text-red-700">
                {plural(daysBetween(request.endDate, today), "day")} overdue
              </span>
            )}
          </p>
          {request.contactEmail && (
            <p className="mt-1 text-sm text-stone-600">
              Contact {viewer === "borrower" ? request.owner.name : request.borrower.name}:{" "}
              <a
                href={`mailto:${request.contactEmail}`}
                className="font-medium text-brand-700 underline-offset-2 hover:underline"
              >
                {request.contactEmail}
              </a>
            </p>
          )}
          {request.message && (
            <p className="mt-2 rounded-md bg-stone-50 px-3 py-2 text-sm whitespace-pre-line text-stone-700 italic">“{request.message}”</p>
          )}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">{actions}</div>}
      </div>
      <ActivityList request={request} viewer={viewer} showDetail={showDetail} />
    </Card>
  );
}
