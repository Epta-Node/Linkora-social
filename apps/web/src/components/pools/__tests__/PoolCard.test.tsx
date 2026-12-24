import { render, screen } from "@testing-library/react";
import { PoolCard, PoolCardSkeleton } from "../PoolCard";
import LegacyPoolCard from "../../PoolCard";
import { PoolEmptyState } from "../PoolEmptyState";
import type { PoolData } from "@/hooks/usePools";

const ACTIVE_POOL: PoolData = {
  pool_id: "creator-grants",
  token: "CTOKENAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  balance: BigInt(125_000_000),
  admins: [
    "GADMIN1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "GADMIN2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "GADMIN3AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  ],
  threshold: 2,
};

describe("PoolCard", () => {
  it("renders active pool details, threshold badge, and link", () => {
    render(
      <PoolCard
        pool={ACTIVE_POOL}
        tokenMeta={{ symbol: "USDC", decimals: 7, name: "USD Coin" }}
      />
    );

    expect(screen.getByRole("link", { name: "View pool creator-grants" })).toHaveAttribute(
      "href",
      "/pools/creator-grants"
    );
    expect(screen.getByText("creator-grants")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("USDC")).toBeInTheDocument();
    expect(screen.getByText(/12\.5.*USDC/)).toBeInTheDocument();
    expect(screen.getByText("3 admins")).toBeInTheDocument();
  });

  it("renders empty pool badge and placeholder dash when balance is zero", () => {
    render(
      <PoolCard
        pool={{ ...ACTIVE_POOL, balance: BigInt(0) }}
        tokenMeta={null}
      />
    );

    expect(screen.getByText("Empty")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("renders legacy summary PoolCard with threshold badge and formatted balance", () => {
    render(
      <LegacyPoolCard
        poolId="treasury-v1"
        token="XLM"
        balance={BigInt(50_000_000)}
        adminCount={4}
        threshold={3}
      />
    );

    expect(screen.getByText("treasury-v1")).toBeInTheDocument();
    expect(screen.getByText("3 of 4 admins")).toBeInTheDocument();
    expect(screen.getByText(/5\.00\s*XLM/)).toBeInTheDocument();
  });

  it("renders PoolCardSkeleton loading state", () => {
    render(<PoolCardSkeleton />);
    expect(screen.getByTestId("pool-card-skeleton")).toHaveAttribute("aria-hidden", "true");
  });

  it("renders PoolEmptyState across no-pools, zero-balance, and not-found variants", () => {
    const { rerender } = render(<PoolEmptyState variant="no-pools" />);
    expect(screen.getByRole("heading", { name: "No pools available" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create a pool" })).toHaveAttribute("href", "/pools/new");

    rerender(<PoolEmptyState variant="zero-balance" />);
    expect(screen.getByRole("heading", { name: "Pool is empty" })).toBeInTheDocument();

    rerender(<PoolEmptyState variant="not-found" poolId="missing-pool" headingLevel={3} />);
    expect(screen.getByRole("heading", { level: 3, name: "Pool not found" })).toBeInTheDocument();
    expect(screen.getByText("missing-pool")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse pools" })).toHaveAttribute("href", "/pools");
  });
});
