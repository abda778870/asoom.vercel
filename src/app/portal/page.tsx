import type { Metadata } from "next";
import "./portal-experience.css";
import { notFound } from "next/navigation";
import { isolatedPortalRuntime } from "@/lib/v2/portal-runtime";
import PortalClient from "@/components/v2/portal-client";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata: Metadata = {
  title: "ASOOM WORLDS — طلبك",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default function PortalPage() {
  if (!isolatedPortalRuntime()) notFound();
  return <PortalClient />;
}
