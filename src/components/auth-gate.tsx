"use client";

import type { ReactNode } from "react";
import { useCurrentUser } from "@/lib/use-current-user";
import { Button, EmptyState, Spinner } from "./ui";

/** Renders children once the Convex user row exists; optionally requires admin. */
export function AuthGate({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const { isLoading, user, error, retry } = useCurrentUser();
  if (error) {
    return (
      <EmptyState title={error}>
        <Button variant="secondary" size="sm" onClick={retry}>
          Try again
        </Button>
      </EmptyState>
    );
  }
  if (isLoading) return <Spinner />;
  if (!user) return <EmptyState title="Please sign in to continue." />;
  if (admin && user.role !== "admin") {
    return <EmptyState title="Admins only">This page is for LendLoop admins.</EmptyState>;
  }
  return <>{children}</>;
}
