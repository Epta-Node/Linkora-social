"use client";

import React from "react";
import Link from "next/link";

export type EmptyStateVariant = "feed" | "profile" | "pools" | "search";

export interface EmptyStateAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface EmptyStateProps {
  variant?: EmptyStateVariant;
  title: string;
  description: string;
  primaryAction?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  headingLevel?: 2 | 3;
  testId?: string;
  className?: string;
}

function EmptyStateIllustration({ variant }: { variant: EmptyStateVariant }) {
  if (variant === "profile") {
    return (
      <svg width="96" height="96" viewBox="0 0 96 96" fill="none" aria-hidden="true">
        <circle cx="48" cy="48" r="42" fill="var(--color-surface-2)" stroke="var(--color-border)" strokeWidth="2" />
        <circle cx="48" cy="36" r="11" stroke="var(--color-primary)" strokeWidth="2.5" />
        <path
          d="M28 68c3.5-10.5 11.2-15 20-15s16.5 4.5 20 15"
          stroke="var(--color-primary)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (variant === "pools") {
    return (
      <svg width="96" height="96" viewBox="0 0 96 96" fill="none" aria-hidden="true">
        <circle cx="48" cy="48" r="42" fill="var(--color-surface-2)" stroke="var(--color-border)" strokeWidth="2" />
        <rect
          x="26"
          y="42"
          width="44"
          height="24"
          rx="4"
          stroke="var(--color-primary)"
          strokeWidth="2.5"
        />
        <path
          d="M24 42h48M48 25l22 17H26l22-17Z"
          stroke="var(--color-primary)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (variant === "search") {
    return (
      <svg width="96" height="96" viewBox="0 0 96 96" fill="none" aria-hidden="true">
        <circle cx="48" cy="48" r="42" fill="var(--color-surface-2)" stroke="var(--color-border)" strokeWidth="2" />
        <circle cx="44" cy="44" r="14" stroke="var(--color-primary)" strokeWidth="2.5" />
        <path d="m55 55 13 13" stroke="var(--color-primary)" strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg width="96" height="96" viewBox="0 0 96 96" fill="none" aria-hidden="true">
      <circle cx="48" cy="48" r="42" fill="var(--color-surface-2)" stroke="var(--color-border)" strokeWidth="2" />
      <rect
        x="28"
        y="26"
        width="40"
        height="44"
        rx="6"
        stroke="var(--color-primary)"
        strokeWidth="2.5"
      />
      <path
        d="M36 38h24M36 47h24M36 56h15"
        stroke="var(--color-primary)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ActionButton({
  action,
  primary,
}: {
  action: EmptyStateAction;
  primary: boolean;
}) {
  const className = primary
    ? "inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[var(--color-primary)] px-5 py-2 text-sm font-semibold text-[var(--color-text-on-brand)] transition-colors hover:bg-[var(--color-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] focus-visible:ring-offset-2"
    : "inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-5 py-2 text-sm font-semibold text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] focus-visible:ring-offset-2";

  if (action.href) {
    return (
      <Link href={action.href} className={className}>
        {action.label}
      </Link>
    );
  }

  return (
    <button type="button" onClick={action.onClick} className={className}>
      {action.label}
    </button>
  );
}

/**
 * Reusable empty state component across feed, profile, pools, and search (#2058).
 */
export function EmptyState({
  variant = "feed",
  title,
  description,
  primaryAction,
  secondaryAction,
  headingLevel = 2,
  testId,
  className = "",
}: EmptyStateProps) {
  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      data-empty-variant={variant}
      className={`flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--muted)] px-6 py-12 text-center ${className}`.trim()}
    >
      <div className="mb-4">
        <EmptyStateIllustration variant={variant} />
      </div>
      <Heading className="text-lg font-semibold text-[var(--foreground)]">{title}</Heading>
      <p className="mt-1.5 max-w-md text-sm text-[var(--text-muted)]">{description}</p>
      {(primaryAction || secondaryAction) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {primaryAction && <ActionButton action={primaryAction} primary />}
          {secondaryAction && <ActionButton action={secondaryAction} primary={false} />}
        </div>
      )}
    </div>
  );
}
