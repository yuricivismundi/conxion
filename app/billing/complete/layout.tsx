import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { EARLY_ACCESS_ENABLED } from "@/lib/billing/early-access";

// Stripe sends people here after paying for Plus. There are no paid plans during early access,
// so this page has nothing to confirm and would only show "Activating Plus".
export default function BillingCompleteLayout({ children }: { children: ReactNode }) {
  if (EARLY_ACCESS_ENABLED) redirect("/pricing");
  return children;
}
