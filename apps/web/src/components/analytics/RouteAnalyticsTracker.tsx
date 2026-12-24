"use client";

import { useEffect } from "react";
import * as nextNav from "next/navigation";
import { analytics } from "@/lib/analyticsClient";

const hasNextNavHooks =
  typeof nextNav.usePathname === "function" &&
  typeof nextNav.useSearchParams === "function";

function NextRouteTracker() {
  const pathname = nextNav.usePathname();
  const searchParams = nextNav.useSearchParams();
  const search = searchParams?.toString() ?? "";

  useEffect(() => {
    if (!pathname) return;
    analytics.trackPageView({ path: pathname, search });
  }, [pathname, search]);

  return null;
}

/**
 * Emits a `page_view` analytics event once per Next.js route transition.
 * Safe when tests partially mock `next/navigation`.
 */
export function RouteAnalyticsTracker() {
  if (!hasNextNavHooks) return null;
  return <NextRouteTracker />;
}
