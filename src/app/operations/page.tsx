import SalesApp from "@/components/sales-app";
import { productionOperationsEnabled } from "@/lib/operations/production-context";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "ASOOM — مركز العمليات",
  robots: { index: false, follow: false },
};
/** Original Supabase Auth only. No alternate admin identity or preview login. */
export default function OperationsPage() {
  return (
    <SalesApp
      initialPage="operations"
      productionOperations={productionOperationsEnabled()}
      release={process.env.VERCEL_GIT_COMMIT_SHA}
    />
  );
}
