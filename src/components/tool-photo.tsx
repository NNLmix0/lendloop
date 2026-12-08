import Image from "next/image";
import type { ReactNode } from "react";
import type { ToolCategory } from "../../convex/lib/validators";
import { cx } from "./ui";

/** A listing's photo, or a quiet category illustration when there is none. */
export function ToolPhoto({
  url,
  name,
  category,
  className,
}: {
  url: string | null;
  name: string;
  category: ToolCategory;
  className?: string;
}) {
  return (
    <div className={cx("relative overflow-hidden bg-stone-100", className)}>
      {url ? (
        // Short-lived URLs from Convex storage: already resized on upload, nothing for Next to optimise.
        <Image
          src={url}
          alt={`Photo of ${name}`}
          fill
          unoptimized
          sizes="(min-width: 768px) 50vw, 100vw"
          // Inside a `group` card the photo eases in a touch on hover.
          className="object-cover transition-transform duration-500 ease-out-quart group-hover:scale-[1.03]"
        />
      ) : (
        <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-stone-50 to-stone-100">
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-10 text-stone-300"
          >
            {CATEGORY_ICON[category]}
          </svg>
        </div>
      )}
    </div>
  );
}

const CATEGORY_ICON: Record<ToolCategory, ReactNode> = {
  "Power tools": <path d="M13 2 5 13h6l-1 9 8-11h-6l1-9z" />,
  "Hand tools": (
    <>
      <path d="M5 5h10v4H5z" />
      <path d="M15 7h3" />
      <path d="M9 9v12" />
    </>
  ),
  Garden: (
    <>
      <path d="M12 21v-9" />
      <path d="M12 12c0-4 3-7 8-7 0 5-3 7-8 7z" />
      <path d="M12 15c0-3-2.5-5-7-5 0 4 2.5 5 7 5z" />
    </>
  ),
  "Ladders & access": (
    <>
      <path d="M8 3v18M16 3v18" />
      <path d="M8 7h8M8 12h8M8 17h8" />
    </>
  ),
  Cleaning: (
    <>
      <path d="M6 9h12l-1.5 12h-9z" />
      <path d="M8 9a4 4 0 0 1 8 0" />
    </>
  ),
  "Camping & outdoor": (
    <>
      <path d="M3 20 12 4l9 16z" />
      <path d="m10 20 2-5 2 5" />
    </>
  ),
  Other: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
    </>
  ),
};
