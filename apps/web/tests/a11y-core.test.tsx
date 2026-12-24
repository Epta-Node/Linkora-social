import React from "react";
import { render } from "@testing-library/react";
import { axe } from "jest-axe";
import { PostCard } from "../src/components/PostCard";
import { PoolCard } from "../src/components/pools/PoolCard";
import { PoolEmptyState } from "../src/components/pools/PoolEmptyState";
import { EmptyFeedState } from "../src/components/EmptyFeedState";
import { EmptyState } from "../src/components/ui/EmptyState";
import { ProfileCard } from "../src/components/ProfileCard";
import { ErrorBoundary } from "../src/components/ErrorBoundary";
import { Toaster } from "../src/components/ui/Toaster";

jest.mock("@/contexts/OnboardingContext", () => ({
  useOnboarding: () => ({
    shouldShowOnboarding: () => false,
  }),
}));

async function expectNoAxeViolations(ui: React.ReactElement) {
  const { container } = render(ui);
  const results = await axe(container, {
    rules: {
      // jsdom does not compute stylesheet contrast; token contrast is verified in CSS.
      "color-contrast": { enabled: false },
    },
  });
  expect(results).toHaveNoViolations();
}

describe("Core UI Accessibility (axe-core, #2056)", () => {
  it("PostCard has no axe violations", async () => {
    await expectNoAxeViolations(
      <PostCard
        post={{
          id: "post-1",
          author: "GALICE1234567890",
          content: "Accessible post content",
          like_count: 3,
          tip_total: 10,
        }}
        onLike={jest.fn()}
        onTip={jest.fn()}
      />
    );
  });

  it("PoolCard and PoolEmptyState have no axe violations", async () => {
    await expectNoAxeViolations(
      <div>
        <PoolCard
          pool={{
            pool_id: "community-pool",
            token: "CTOKENAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            balance: BigInt(10_000_000),
            admins: ["GADMIN1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
            threshold: 1,
          }}
          tokenMeta={{ symbol: "USDC", decimals: 7, name: "USD Coin" }}
        />
        <PoolEmptyState variant="no-pools" />
      </div>
    );
  });

  it("EmptyState and EmptyFeedState have no axe violations", async () => {
    await expectNoAxeViolations(
      <div>
        <EmptyState
          variant="feed"
          title="No posts yet"
          description="Share the first update or discover creators."
          primaryAction={{ label: "Explore Creators", href: "/explore" }}
        />
        <EmptyFeedState variant="following" />
      </div>
    );
  });

  it("ProfileCard, Toaster, and ErrorBoundary have no axe violations", async () => {
    await expectNoAxeViolations(
      <div>
        <ProfileCard
          profile={{
            address: "GALICE1234567890",
            username: "alice",
            followerCount: 42,
            isVerified: true,
          }}
        />
        <Toaster />
        <ErrorBoundary>
          <p>Healthy child</p>
        </ErrorBoundary>
      </div>
    );
  });
});
