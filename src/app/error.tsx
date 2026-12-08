"use client";

import { useEffect } from "react";
import { Button, EmptyState } from "@/components/ui";
import { errorMessage } from "@/lib/errors";

/** Route-level boundary: a failing query (e.g. a revoked admin role) shows this instead of a blank page. */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <EmptyState title="Something went wrong">
      <p>{errorMessage(error)}</p>
      <Button variant="secondary" size="sm" className="mt-4" onClick={retry}>
        Try again
      </Button>
    </EmptyState>
  );
}
