"use client";

import { useId, useRef, useState } from "react";
import { Button } from "./ui";

/**
 * Two-step destructive action: the first click arms it and shows what will
 * happen, the second click runs it. Keeps the decision next to the item
 * instead of in a blocking native dialog. Escape or "Keep" disarms it and
 * returns focus to the original button.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  consequence,
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  consequence?: string;
  onConfirm: () => Promise<unknown>;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const consequenceId = useId();

  function disarm() {
    setArmed(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  if (!armed) {
    return (
      <Button ref={trigger} variant="danger" size="sm" onClick={() => setArmed(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span
      className="inline-flex flex-wrap items-center justify-end gap-2"
      role="group"
      aria-label={label}
      onKeyDown={(e) => e.key === "Escape" && !busy && disarm()}
    >
      {consequence && (
        <span id={consequenceId} className="text-xs text-stone-600">
          {consequence}
        </span>
      )}
      <Button variant="ghost" size="sm" disabled={busy} onClick={disarm} autoFocus>
        Keep
      </Button>
      <Button
        variant="dangerSolid"
        aria-describedby={consequence ? consequenceId : undefined}
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setArmed(false);
          }
        }}
      >
        {busy ? "Working…" : confirmLabel}
      </Button>
    </span>
  );
}
