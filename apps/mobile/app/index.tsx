import React, { useEffect, useState } from "react";
import { Redirect } from "expo-router";

import { hasCompletedOnboarding, onboardingRoute } from "../utils/onboarding";

/**
 * App entry. A new install goes through the walkthrough once (#2075);
 * everyone else lands on the feed.
 */
export default function Index() {
  const [status, setStatus] = useState<"checking" | "new" | "seen">("checking");

  useEffect(() => {
    let active = true;
    hasCompletedOnboarding()
      .then((done) => {
        if (active) setStatus(done ? "seen" : "new");
      })
      .catch(() => {
        // Unreadable storage: do not trap the user in the walkthrough.
        if (active) setStatus("seen");
      });
    return () => {
      active = false;
    };
  }, []);

  if (status === "checking") return null;
  return <Redirect href={(status === "new" ? onboardingRoute() : "/feed") as "/feed"} />;
}
