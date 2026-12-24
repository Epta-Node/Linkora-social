import { act, fireEvent, render, screen } from "@testing-library/react";
import { toast, resetToasts, DEFAULT_MAX_VISIBLE_TOASTS } from "@/lib/toast";
import { Toaster } from "../Toaster";

describe("Toaster & queued toast manager", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetToasts();
  });

  afterEach(() => {
    resetToasts();
    jest.useRealTimers();
  });

  it("links to Stellar Expert and dismisses a transaction success toast after five seconds", () => {
    render(<Toaster />);
    toast.success({ title: "Follow confirmed", txHash: "sample-hash", duration: 5000 });

    expect(screen.getByRole("link", { name: /View transaction: sample-hash/ })).toHaveAttribute(
      "href",
      "https://stellar.expert/explorer/testnet/tx/sample-hash"
    );

    act(() => {
      jest.advanceTimersByTime(4999);
    });
    expect(screen.getByText("Follow confirmed")).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.queryByText("Follow confirmed")).not.toBeInTheDocument();
  });

  it("renders error, success, and info variants with appropriate ARIA roles", () => {
    render(<Toaster />);

    act(() => {
      toast.error({ title: "Error notice", description: "Mutation failed", duration: 0 });
      toast.success({ title: "Success notice", duration: 0 });
      toast.info({ title: "Info notice", duration: 0 });
    });

    expect(screen.getByTestId("toast-error")).toHaveAttribute("role", "alert");
    expect(screen.getByTestId("toast-success")).toHaveAttribute("role", "status");
    expect(screen.getByTestId("toast-info")).toHaveAttribute("role", "status");
  });

  it("queues overflow toasts and promotes them as visible toasts dismiss", () => {
    render(<Toaster />);

    act(() => {
      for (let i = 1; i <= DEFAULT_MAX_VISIBLE_TOASTS + 2; i++) {
        toast.info({ title: `Toast ${i}`, duration: 0 });
      }
    });

    expect(screen.getAllByTestId("toast-info")).toHaveLength(DEFAULT_MAX_VISIBLE_TOASTS);
    expect(screen.queryByText(`Toast ${DEFAULT_MAX_VISIBLE_TOASTS + 1}`)).not.toBeInTheDocument();
    expect(screen.getByTestId("toast-queue-indicator")).toHaveTextContent("+2 more queued");

    const dismissButtons = screen.getAllByRole("button", { name: "Dismiss notification" });
    fireEvent.click(dismissButtons[0]);

    expect(screen.getByText(`Toast ${DEFAULT_MAX_VISIBLE_TOASTS + 1}`)).toBeInTheDocument();
    expect(screen.getByTestId("toast-queue-indicator")).toHaveTextContent("+1 more queued");
  });

  it("renders a Retry button for failed mutations and invokes onRetry when clicked", () => {
    const onRetry = jest.fn();
    render(<Toaster />);

    act(() => {
      toast.error({
        title: "Like didn't go through",
        description: "RPC unavailable",
        duration: 0,
        onRetry,
      });
    });

    const retryButton = screen.getByTestId("toast-action");
    expect(retryButton).toHaveTextContent("Retry");

    fireEvent.click(retryButton);

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Like didn't go through")).not.toBeInTheDocument();
  });

  it("respects prefers-reduced-motion and clears navigation chrome", () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));

    render(<Toaster />);

    act(() => {
      toast.info({ title: "Reduced motion toast", duration: 0 });
    });

    const toaster = screen.getByTestId("toaster");
    expect(toaster).toHaveAttribute("data-reduced-motion", "true");
    expect(toaster).toHaveAttribute("data-chrome-safe", "true");
    expect(toaster.className).toContain("bottom-[calc(env(safe-area-inset-bottom,0px)+5.5rem)]");
    expect(toaster.className).toContain("md:bottom-20");

    const row = screen.getByTestId("toast-info");
    expect(row).toHaveAttribute("data-reduced-motion", "true");
    expect(row.className).toContain("motion-reduce:transition-none");

    window.matchMedia = originalMatchMedia;
  });
});
