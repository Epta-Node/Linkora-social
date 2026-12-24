"use client";

/**
 * Tiny framework-free toast store with queued presentation and retry actions.
 *
 * Optimistic and async mutations call `toast.error(...)` with an `onRetry`
 * handler from their error/rollback path. Because the store lives outside React,
 * mutations can emit actionable toasts even when invoked from hooks or modules
 * without toast context, and `<Toaster />` subscribes to present a bounded
 * stack while queueing overflow items until slots free up.
 */

import { useSyncExternalStore } from "react";

export type ToastVariant = "error" | "success" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
  /** Dismisses the toast automatically when the action is clicked. Defaults to true. */
  dismissOnClick?: boolean;
}

export interface ToastOptions {
  /** Headline shown in bold. */
  title: string;
  /** Optional supporting line, e.g. what the user can do next. */
  description?: string;
  /** Transaction hash rendered as a Stellar Expert link. */
  txHash?: string;
  /** Auto-dismiss delay in ms. Use 0 to keep the toast until dismissed. */
  duration?: number;
  /** Optional primary action rendered inside the toast. */
  action?: ToastAction;
  /** Shorthand retry handler turned into a "Retry" action button when `action` is omitted. */
  onRetry?: () => void;
  /** Custom label for `onRetry` (defaults to "Retry"). */
  retryLabel?: string;
}

export interface Toast {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
  txHash?: string;
  duration: number;
  action?: ToastAction;
}

export interface ToastQueueSnapshot {
  visible: Toast[];
  queuedCount: number;
}

export const DEFAULT_MAX_VISIBLE_TOASTS = 3;
const DEFAULT_DURATION_MS = 6000;
const EMPTY_TOASTS: Toast[] = [];
const EMPTY_QUEUE_SNAPSHOT: ToastQueueSnapshot = {
  visible: EMPTY_TOASTS,
  queuedCount: 0,
};

let maxVisibleToasts = DEFAULT_MAX_VISIBLE_TOASTS;
let visibleToasts: Toast[] = EMPTY_TOASTS;
let queuedToasts: Toast[] = EMPTY_TOASTS;
let queueSnapshot: ToastQueueSnapshot = EMPTY_QUEUE_SNAPSHOT;
let nextId = 0;

const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function syncSnapshot() {
  queueSnapshot =
    visibleToasts.length === 0 && queuedToasts.length === 0
      ? EMPTY_QUEUE_SNAPSHOT
      : { visible: visibleToasts, queuedCount: queuedToasts.length };
}

function emit() {
  syncSnapshot();
  for (const listener of listeners) listener();
}

function scheduleDismiss(id: string, duration: number) {
  if (duration <= 0) return;
  const timer = setTimeout(() => dismiss(id), duration);
  // Node's timer object keeps the test process alive without this.
  (timer as unknown as { unref?: () => void }).unref?.();
  timers.set(id, timer);
}

function resolveAction(options: ToastOptions): ToastAction | undefined {
  if (options.action) return options.action;
  if (options.onRetry) {
    return {
      label: options.retryLabel ?? "Retry",
      onClick: options.onRetry,
      dismissOnClick: true,
    };
  }
  return undefined;
}

function promoteQueuedToasts() {
  while (visibleToasts.length < maxVisibleToasts && queuedToasts.length > 0) {
    const [nextFromQueue, ...restQueue] = queuedToasts;
    queuedToasts = restQueue;
    visibleToasts = [nextFromQueue, ...visibleToasts];
    scheduleDismiss(nextFromQueue.id, nextFromQueue.duration);
  }
}

function push(variant: ToastVariant, options: ToastOptions | string): string {
  const resolved: ToastOptions = typeof options === "string" ? { title: options } : options;
  const id = `toast-${++nextId}`;
  const next: Toast = {
    id,
    variant,
    title: resolved.title,
    description: resolved.description,
    txHash: resolved.txHash,
    duration: resolved.duration ?? DEFAULT_DURATION_MS,
    action: resolveAction(resolved),
  };

  if (visibleToasts.length < maxVisibleToasts) {
    visibleToasts = [next, ...visibleToasts];
    scheduleDismiss(id, next.duration);
  } else {
    queuedToasts = [...queuedToasts, next];
  }

  emit();
  return id;
}

function dismiss(id: string) {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }

  const inVisible = visibleToasts.some((entry) => entry.id === id);
  const inQueue = !inVisible && queuedToasts.some((entry) => entry.id === id);
  if (!inVisible && !inQueue) return;

  if (inVisible) {
    visibleToasts = visibleToasts.filter((entry) => entry.id !== id);
    promoteQueuedToasts();
  } else {
    queuedToasts = queuedToasts.filter((entry) => entry.id !== id);
  }

  emit();
}

function triggerAction(id: string) {
  const entry =
    visibleToasts.find((item) => item.id === id) ?? queuedToasts.find((item) => item.id === id);
  if (!entry?.action) return;

  const { onClick, dismissOnClick = true } = entry.action;
  if (dismissOnClick) {
    dismiss(id);
  }
  onClick();
}

function clear() {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  if (visibleToasts.length === 0 && queuedToasts.length === 0) return;
  visibleToasts = EMPTY_TOASTS;
  queuedToasts = EMPTY_TOASTS;
  emit();
}

export const toast = {
  error: (options: ToastOptions | string) => push("error", options),
  success: (options: ToastOptions | string) => push("success", options),
  info: (options: ToastOptions | string) => push("info", options),
  dismiss,
  triggerAction,
  getQueueLength: () => queuedToasts.length,
  setMaxVisible: (limit: number) => {
    maxVisibleToasts = Math.max(1, Math.floor(limit));
    if (visibleToasts.length < maxVisibleToasts && queuedToasts.length > 0) {
      promoteQueuedToasts();
      emit();
    }
  },
  /** Removes every queued and visible toast (used when the user signs out and in tests). */
  clear,
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): Toast[] {
  return visibleToasts;
}

function getServerSnapshot(): Toast[] {
  return EMPTY_TOASTS;
}

function getQueueSnapshot(): ToastQueueSnapshot {
  return queueSnapshot;
}

function getServerQueueSnapshot(): ToastQueueSnapshot {
  return EMPTY_QUEUE_SNAPSHOT;
}

/** Subscribes a component to the visible toast stack. */
export function useToasts(): Toast[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Subscribes a component to both the visible toast stack and pending queue count. */
export function useToastQueue(): ToastQueueSnapshot {
  return useSyncExternalStore(subscribe, getQueueSnapshot, getServerQueueSnapshot);
}

/**
 * Test helper: drains the visible and queued stores, resets the visible cap,
 * and cancels pending auto-dismiss timers so one test cannot leak into the next.
 */
export function resetToasts() {
  maxVisibleToasts = DEFAULT_MAX_VISIBLE_TOASTS;
  clear();
}
