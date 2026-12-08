"use client";

import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { formatRange } from "@/lib/format";
import { useUtcToday } from "@/lib/use-clock";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { addDays, isIsoDate } from "../../convex/lib/dates";
import { LIMITS } from "../../convex/lib/validators";
import { Button, Field, inputClass } from "./ui";

/**
 * Borrow request for one tool. The date pickers enforce the same limits as
 * the server (no past dates, at most maxDaysAhead ahead, at most maxLoanDays
 * long) so most mistakes are caught before submitting.
 */
export function RequestForm({
  toolId,
  toolName,
  ownerName,
  bookings,
  onDone,
}: {
  toolId: Id<"tools">;
  toolName: string;
  ownerName: string;
  bookings: { startDate: string; endDate: string }[];
  onDone: () => void;
}) {
  const create = useMutation(api.requests.create);
  const today = useUtcToday();
  const [startDate, setStartDate] = useState(() => addDays(today, 1));
  const [endDate, setEndDate] = useState(() => addDays(today, 2));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // A date input reports "" while it is cleared or half-typed; only clamp real dates.
  const latestEnd = isIsoDate(startDate) ? addDays(startDate, LIMITS.maxLoanDays - 1) : undefined;

  function changeStart(value: string) {
    setStartDate(value);
    if (!isIsoDate(value)) return;
    if (value > endDate) setEndDate(value);
    else if (endDate > addDays(value, LIMITS.maxLoanDays - 1)) setEndDate(addDays(value, LIMITS.maxLoanDays - 1));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await create({ toolId, startDate, endDate, message: message.trim() || undefined });
      toast.success(`Request sent for ${toolName}`, { description: `We'll email ${ownerName}.` });
      onDone();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="mt-4 animate-enter space-y-3 rounded-lg bg-stone-50 p-4 ring-1 ring-stone-200"
      aria-label={`Request ${toolName}`}
    >
      {bookings.length > 0 && (
        <p className="text-xs text-stone-600">
          Already booked: {bookings.map((b) => formatRange(b.startDate, b.endDate)).join(", ")}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From">
          <input
            type="date"
            required
            autoFocus
            className={inputClass}
            min={today}
            max={addDays(today, LIMITS.maxDaysAhead)}
            value={startDate}
            onChange={(e) => changeStart(e.target.value)}
          />
        </Field>
        <Field label="Return by" hint={`Loans last up to ${LIMITS.maxLoanDays} days.`}>
          <input
            type="date"
            required
            className={inputClass}
            min={isIsoDate(startDate) ? startDate : today}
            max={latestEnd}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </Field>
      </div>
      <Field label="Message (optional)" hint={`Up to ${LIMITS.messageMax} characters. Only ${ownerName} sees it.`}>
        <textarea
          className={inputClass}
          rows={2}
          maxLength={LIMITS.messageMax}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="What do you need it for?"
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Sending…" : "Send request"}
        </Button>
      </div>
    </form>
  );
}
