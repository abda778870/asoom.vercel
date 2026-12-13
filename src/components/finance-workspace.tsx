"use client";
import { useState } from "react";
import type { ViewProps } from "./sales-app";
import type { OperationsPort } from "@/lib/operations-ui";
import OperationsWorkspace from "./operations-workspace";
import IntegratedDesk from "./integrated-desk";
/** Collections/proofs and customer liabilities are separate focused screens, using the existing engines. */
export default function FinanceWorkspace({
  production,
  port,
  initialOrderId,
  initialTask,
  ...props
}: ViewProps & {
  production: boolean;
  port?: OperationsPort;
  initialOrderId?: string;
  initialTask?: string | null;
}) {
  const [tab, setTab] = useState(
    initialTask === "transfers" ? "transfers" : "balances",
  );
  return (
    <section aria-label="التحصيل والمحافظ والتسويات">
      <nav className="ops-section-tabs" aria-label="أقسام التحصيل والأرصدة">
        {[
          ["balances", "المحافظ والفائض والصرف"],
          ["transfers", "التحصيل والحوالات والإثباتات"],
        ].map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "transfers" ? (
        <OperationsWorkspace
          {...props}
          port={port}
          initialSection="transfers"
          initialOrderId={initialOrderId}
        />
      ) : (
        <IntegratedDesk
          data={props.data}
          profile={props.profile}
          production={production}
          reload={props.onReload || (async () => {})}
          view="finance"
          initialOrderId={initialOrderId}
        />
      )}
    </section>
  );
}
