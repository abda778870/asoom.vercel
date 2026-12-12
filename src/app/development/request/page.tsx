import { productionOperationsEnabled } from "@/lib/operations/production-context";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isolatedOperationsEnabled } from "@/lib/operations/store";
import IntegratedCustomer from "@/components/integrated-customer";
import "../../portal/portal-experience.css";
import "../../operations.css";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "ASOOM WORLDS — طلبك الخاص",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default function Page() {
  if (!isolatedOperationsEnabled() && !productionOperationsEnabled())
    notFound();
  return <IntegratedCustomer />;
}
