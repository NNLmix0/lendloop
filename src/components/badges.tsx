import type { Availability } from "../../convex/lib/rules";
import { formatDate } from "@/lib/format";
import { Badge } from "./ui";

export function AvailabilityBadge({ availability }: { availability: Availability }) {
  if (availability.status === "available") return <Badge tone="green">Available</Badge>;
  if (availability.overdue) return <Badge tone="red">Overdue · was due {formatDate(availability.until)}</Badge>;
  return <Badge tone="amber">On loan until {formatDate(availability.until)}</Badge>;
}

const STATUS = {
  pending: { label: "Pending", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Declined", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  returned: { label: "Returned", tone: "blue" },
} as const;

export function StatusBadge({ status, overdue }: { status: keyof typeof STATUS; overdue?: boolean }) {
  if (overdue) return <Badge tone="red">Overdue</Badge>;
  const s = STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export const CONDITION_LABEL = { new: "Like new", good: "Good", fair: "Fair", worn: "Well used" } as const;
