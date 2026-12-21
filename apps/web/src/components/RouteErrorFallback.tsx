"use client";

import { useEffect } from "react";

export interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export function RouteErrorFallback({ error, reset }: RouteErrorProps) {
  useEffect(() => {
    console.error("[RouteError] Unhandled route error:", error);
  }, [error]);

  return (
    <section
      role="alert"
      aria-live="assertive"
      className="mx-auto my-12 max-w-lg rounded-xl border border-[var(--border)] bg-[var(--background)] px-6 py-10 text-center shadow-sm"
    >
      <h1 className="mb-3 text-2xl font-bold text-[var(--foreground)]">
        This page couldn&apos;t load
      </h1>
      <p className="mb-6 text-[var(--text-muted)]">
        Something went wrong while loading this page. Please try again.
      </p>
      <button
        type="button"
        onClick={reset}
        className="rounded-lg bg-violet-600 px-5 py-2.5 font-semibold text-white transition-colors hover:bg-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2"
      >
        Try again
      </button>
    </section>
  );
}
