"use client";

import { RouteErrorFallback } from "@/components/RouteErrorFallback";
import type { RouteErrorProps } from "@/components/RouteErrorFallback";

export default function RouteError(props: RouteErrorProps) {
  return <RouteErrorFallback {...props} />;
}
