"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCurrentUser } from "@/lib/use-current-user";
import { Badge, Button, cx } from "./ui";

const NAV = [
  { href: "/tools", label: "All tools" },
  { href: "/my/listings", label: "My listings" },
  { href: "/my/requests", label: "My requests" },
  { href: "/my/incoming", label: "Incoming" },
];

export function Header() {
  const pathname = usePathname();
  const { user } = useCurrentUser();
  const links = user?.role === "admin" ? [...NAV, { href: "/admin", label: "Admin" }] : NAV;

  return (
    <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-6 px-4">
        <Link href="/" className="flex items-center gap-2 font-semibold text-stone-900">
          <span aria-hidden className="grid size-7 place-items-center rounded-lg bg-brand-700 text-xs text-white">
            LL
          </span>
          LendLoop
        </Link>
        <Authenticated>
          <nav className="hidden flex-1 items-center gap-1 sm:flex" aria-label="Main">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={pathname.startsWith(link.href) ? "page" : undefined}
                className={cx(
                  "rounded-md px-3 py-1.5 text-sm transition-colors",
                  pathname.startsWith(link.href)
                    ? "bg-stone-100 font-medium text-stone-900"
                    : "text-stone-600 hover:text-stone-900",
                )}
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {user?.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
            {user?.role === "admin" && <Badge tone="blue">Admin</Badge>}
            <UserButton />
          </div>
        </Authenticated>
        <Unauthenticated>
          <div className="ml-auto">
            <SignInButton mode="modal" forceRedirectUrl="/tools">
              <Button size="sm">Sign in</Button>
            </SignInButton>
          </div>
        </Unauthenticated>
      </div>
      <Authenticated>
        <nav className="flex gap-1 overflow-x-auto border-t border-stone-100 px-4 py-2 sm:hidden" aria-label="Main">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={pathname.startsWith(link.href) ? "page" : undefined}
              className={cx(
                "shrink-0 rounded-md px-3 py-1 text-sm",
                pathname.startsWith(link.href) ? "bg-stone-100 font-medium" : "text-stone-600",
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </Authenticated>
    </header>
  );
}
