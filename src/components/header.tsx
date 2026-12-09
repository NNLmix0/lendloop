"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCurrentUser } from "@/lib/use-current-user";
import { LogoMark } from "./logo";
import { Badge, Button, cx } from "./ui";

const NAV = [
  { href: "/tools", label: "All tools" },
  { href: "/my/listings", label: "My listings" },
  { href: "/my/requests", label: "My requests" },
  { href: "/my/incoming", label: "Incoming requests" },
];

export function Header() {
  const pathname = usePathname();
  const { user } = useCurrentUser();
  const links = user?.role === "admin" ? [...NAV, { href: "/admin", label: "Admin" }] : NAV;
  // The sign-in form is already on screen there.
  const onAuthPage = pathname.startsWith("/sign-in") || pathname.startsWith("/sign-up");

  return (
    <header className="sticky top-0 z-10 border-b border-stone-200/70 bg-white/75 backdrop-blur-md backdrop-saturate-150">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-6 px-4">
        <Link href="/" className="flex shrink-0 items-center gap-2 text-lg font-bold tracking-tight text-stone-900">
          <LogoMark className="size-8" />
          LendLoop
        </Link>
        <Authenticated>
          <nav className="hidden flex-1 items-center gap-1 md:flex" aria-label="Main">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={pathname.startsWith(link.href) ? "page" : undefined}
                className={cx(
                  "rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition-colors duration-150 ease-out-quart",
                  pathname.startsWith(link.href)
                    ? "bg-stone-900/[0.06] font-medium text-stone-900"
                    : "text-stone-600 hover:bg-stone-900/[0.03] hover:text-stone-900",
                )}
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            <span className="hidden items-center gap-2 lg:flex">
              {user?.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
              {user?.role === "admin" && <Badge tone="blue">Admin</Badge>}
            </span>
            <UserButton />
          </div>
        </Authenticated>
        <Unauthenticated>
          <div className={cx("ml-auto", onAuthPage && "invisible")}>
            <SignInButton mode="modal" forceRedirectUrl="/tools">
              <Button size="sm">Sign in</Button>
            </SignInButton>
          </div>
        </Unauthenticated>
      </div>
      <Authenticated>
        {/* Wraps instead of scrolling sideways, so no link sits hidden past the edge of a phone screen. */}
        <nav className="flex flex-wrap gap-1 border-t border-stone-100 px-4 py-2 md:hidden" aria-label="Main">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={pathname.startsWith(link.href) ? "page" : undefined}
              className={cx(
                "shrink-0 rounded-md px-3 py-1 text-sm transition-colors duration-150 ease-out-quart",
                pathname.startsWith(link.href) ? "bg-stone-900/[0.06] font-medium text-stone-900" : "text-stone-600",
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
