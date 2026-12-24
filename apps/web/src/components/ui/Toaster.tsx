"use client";

import { useReducedMotion } from "@/hooks/useReducedMotion";
import { toast, useToastQueue, type Toast } from "@/lib/toast";

const STELLAR_EXPERT_BASE = process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE?.includes("Public")
  ? "https://stellar.expert/explorer/public/tx"
  : "https://stellar.expert/explorer/testnet/tx";

const VARIANT_CLASS: Record<Toast["variant"], string> = {
  error: "border-[var(--color-error)] bg-[var(--color-error-light)] text-[var(--color-error)]",
  success: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
  info: "border-[var(--border)] bg-[var(--muted)] text-[var(--foreground)]",
};

function ToastRow({ entry, reducedMotion }: { entry: Toast; reducedMotion: boolean }) {
  return (
    <div
      role={entry.variant === "error" ? "alert" : "status"}
      data-testid={`toast-${entry.variant}`}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      className={`pointer-events-auto flex w-full items-start gap-3 rounded-xl border p-3 shadow-lg backdrop-blur ${
        reducedMotion
          ? "motion-reduce:transition-none motion-reduce:animate-none"
          : "toast-enter transition-all duration-200 ease-out"
      } ${VARIANT_CLASS[entry.variant]}`}
      style={reducedMotion ? { transition: "none", animation: "none" } : undefined}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{entry.title}</p>
        {entry.description && <p className="mt-0.5 text-xs opacity-90">{entry.description}</p>}
        {entry.txHash && (
          <a
            href={`${STELLAR_EXPERT_BASE}/${encodeURIComponent(entry.txHash)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 block break-all text-xs underline"
          >
            View transaction: {entry.txHash}
          </a>
        )}
        {entry.action && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => toast.triggerAction(entry.id)}
              data-testid="toast-action"
              className="inline-flex items-center rounded-lg border border-current/40 px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-black/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {entry.action.label}
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => toast.dismiss(entry.id)}
        aria-label="Dismiss notification"
        className="shrink-0 rounded p-1 text-xs opacity-70 transition-opacity hover:opacity-100"
      >
        ✕
      </button>
    </div>
  );
}

/**
 * Renders the global toast queue.
 *
 * Positioned clear of navigation chrome on both mobile (above `BottomNav` /
 * `MobileNav` safe-area offset) and desktop (above `ReturnToTop` and below the
 * sticky `NavBar`), while capping visible toasts and presenting queued items in
 * order.
 */
export function Toaster() {
  const { visible: toasts, queuedCount } = useToastQueue();
  const prefersReducedMotion = useReducedMotion();

  return (
    <div
      aria-live="assertive"
      aria-atomic="false"
      data-testid="toaster"
      data-chrome-safe="true"
      data-reduced-motion={prefersReducedMotion ? "true" : "false"}
      className="pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom,0px)+5.5rem)] left-4 right-4 z-[2000] flex max-h-[calc(100dvh-10rem)] flex-col gap-2 overflow-y-auto sm:left-auto sm:w-[min(92vw,360px)] md:bottom-20 md:right-6"
    >
      {toasts.map((entry) => (
        <ToastRow key={entry.id} entry={entry} reducedMotion={prefersReducedMotion} />
      ))}
      {queuedCount > 0 && (
        <div
          data-testid="toast-queue-indicator"
          role="status"
          className="pointer-events-auto self-end rounded-full border border-[var(--border)] bg-[var(--muted)] px-3 py-1 text-xs font-medium text-[var(--text-muted)] shadow-sm"
        >
          +{queuedCount} more queued
        </div>
      )}
    </div>
  );
}
