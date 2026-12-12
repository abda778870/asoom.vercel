import { notFound } from "next/navigation";
import { isolatedOperationsEnabled } from "@/lib/operations/store";
import IntegratedWorkspace from "@/components/integrated-workspace";
export const dynamic = "force-dynamic";
export default function Page() {
  if (!isolatedOperationsEnabled()) notFound();
  return <IntegratedWorkspace />;
}
