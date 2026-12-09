"use client";

import type { PaginationStatus } from "convex/react";
import { cloneElement, isValidElement, useId, type ComponentProps, type ReactElement, type ReactNode } from "react";

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "danger" | "dangerSolid" | "ghost";

const variants: Record<Variant, string> = {
  primary: "bg-brand-700 text-white shadow-button hover:bg-brand-800 disabled:bg-stone-300 disabled:shadow-none",
  secondary:
    "border border-stone-200 bg-white text-stone-800 shadow-card hover:border-stone-300 hover:bg-stone-50 disabled:text-stone-400",
  danger: "border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:text-red-300",
  dangerSolid: "bg-red-600 text-white shadow-card hover:bg-red-700 disabled:bg-red-300",
  ghost: "text-stone-600 hover:bg-stone-100 hover:text-stone-900",
};

/** Button styling, also for links that should look like buttons (a <button> inside <a> is invalid HTML). */
export function buttonClass({
  variant = "primary",
  size = "md",
  className,
}: { variant?: Variant; size?: "sm" | "md"; className?: string } = {}) {
  return cx(
    // A slight press on click; colours ease rather than snap.
    "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-[color,background-color,border-color,transform] duration-150 ease-out-quart active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed disabled:active:scale-100",
    size === "sm" ? "h-8 px-3 text-sm" : "h-10 px-4 text-sm",
    variants[variant],
    className,
  );
}

export function Button({
  variant,
  size,
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: "sm" | "md" }) {
  return <button type="button" className={buttonClass({ variant, size, className })} {...props} />;
}

type Tone = "neutral" | "green" | "amber" | "red" | "blue";
const tones: Record<Tone, string> = {
  neutral: "bg-stone-100 text-stone-700",
  green: "bg-brand-50 text-brand-700 ring-brand-600/20",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/20",
  red: "bg-red-50 text-red-700 ring-red-600/20",
  blue: "bg-sky-50 text-sky-700 ring-sky-600/20",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ring-transparent", tones[tone])}>
      {children}
    </span>
  );
}

/** `flush` drops the padding, for content that runs to the edges (a photo on top). */
export function Card({ children, className, flush }: { children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <div className={cx("rounded-xl border border-stone-200/80 bg-white shadow-card", !flush && "p-5", className)}>
      {children}
    </div>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="mb-8 flex animate-enter flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight text-stone-900">{title}</h1>
        {description && <p className="mt-1.5 text-sm text-stone-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="animate-enter rounded-xl border border-dashed border-stone-300 bg-white/60 px-6 py-14 text-center">
      <p className="font-medium text-stone-800">{title}</p>
      {children && <div className="mt-2 text-sm text-stone-600">{children}</div>}
    </div>
  );
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-stone-500" role="status">
      <span className="size-4 animate-spin rounded-full border-2 border-stone-200 border-t-brand-600" />
      {label}
    </div>
  );
}

/** A labelled form control. The hint is linked with aria-describedby rather than folded into the label. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const hintId = useId();
  const control =
    hint && isValidElement(children)
      ? cloneElement(children as ReactElement<{ "aria-describedby"?: string }>, { "aria-describedby": hintId })
      : children;
  return (
    <div>
      <label className="block">
        <span className="text-sm font-medium text-stone-800">{label}</span>
        <span className="mt-1 block">{control}</span>
      </label>
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-stone-500">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed disabled:opacity-60",
        checked ? "bg-brand-700" : "bg-stone-300",
      )}
    >
      <span
        className={cx(
          "inline-block size-5 rounded-full bg-white shadow-sm transition-transform",
          checked ? "translate-x-5.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/** Focus shows as a brand border plus a soft halo: visible, without a heavy outline. */
export const inputClass =
  "block w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 shadow-card transition-[border-color,box-shadow] duration-150 ease-out-quart placeholder:text-stone-400 hover:border-stone-400 focus:border-brand-600 focus:ring-4 focus:ring-brand-600/15 focus:outline-none";

/** A toggle in a row of filters (aria-pressed). */
export function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={cx(
        "rounded-full border px-3 py-1 text-sm transition-[color,background-color,border-color,transform] duration-150 ease-out-quart active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
        pressed
          ? "border-brand-700 bg-brand-700 text-white shadow-button"
          : "border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:text-stone-900",
      )}
    >
      {children}
    </button>
  );
}

/** Items per page for every paged list. */
export const PAGE_SIZE = 20;

/** "Show more" under a paged list; gone once everything is loaded. */
export function LoadMore({ status, loadMore }: { status: PaginationStatus; loadMore: (numItems: number) => void }) {
  if (status === "LoadingFirstPage" || status === "Exhausted") return null;
  const loading = status === "LoadingMore";
  return (
    <div className="mt-6 flex justify-center">
      <Button variant="secondary" disabled={loading} aria-busy={loading} onClick={() => loadMore(PAGE_SIZE)}>
        {loading ? "Loading…" : "Show more"}
      </Button>
    </div>
  );
}

/** Placeholder cards shaped like the real ones, so the page doesn't jump when data arrives. */
export function SkeletonCards({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cx("grid gap-4", className)} role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="h-36 rounded-xl border border-stone-200/80 bg-white p-5 shadow-card">
          <div className="skeleton h-4 w-1/3 rounded" />
          <div className="skeleton mt-2.5 h-3 w-1/4 rounded" />
          <div className="skeleton mt-6 h-3 w-2/3 rounded" />
        </div>
      ))}
    </div>
  );
}

/** A titled group of cards. `count` is shown when the list is complete; paged history has none. */
export function Section({ title, count, empty, children }: { title: string; count?: number; empty?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-stone-900">
        {title}
        {count !== undefined && (
          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600">{count}</span>
        )}
      </h2>
      {count === 0 ? <p className="text-sm text-stone-600">{empty}</p> : <div className="stagger space-y-3">{children}</div>}
    </section>
  );
}
