import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { EARLY_ACCESS_ENABLED } from "@/lib/billing/early-access";

// Stripe sends people here after paying for verification. Paid verification is off during early access.
export default function VerificationCompleteLayout({ children }: { children: ReactNode }) {
  if (EARLY_ACCESS_ENABLED) redirect("/pricing");
  return children;
}
