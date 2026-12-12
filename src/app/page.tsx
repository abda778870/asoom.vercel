import SalesApp from "@/components/sales-app";
import IntegratedWorkspace from "@/components/integrated-workspace";
import { isolatedOperationsEnabled } from "@/lib/operations/store";
export const dynamic = "force-dynamic";
export default function Page() {
  return isolatedOperationsEnabled() ? <IntegratedWorkspace /> : <SalesApp />;
}
