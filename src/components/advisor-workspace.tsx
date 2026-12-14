"use client";
import { useState } from "react";
import type { ViewProps } from "./sales-app";
import type { OperationsPort } from "@/lib/operations-ui";
import SmartNotifications from "./smart-notifications";
import AdvisorSimulation from "./advisor-simulation";
import AdvisorOverview from "./advisor-overview";
import IntegratedDesk from "./integrated-desk";
import OperationsWorkspace from "./operations-workspace";
export default function AdvisorWorkspace({
  production,
  port,
  ...props
}: ViewProps & { production: boolean; port?: OperationsPort }) {
  const [tab, setTab] = useState("summary");
  const tabs = [
    ["summary", "ملخص النشاط"],
    ["simulation", "محاكاة الهامش والخصم"],
    ["opportunity.", "الفرص والقرارات"],
    ["target.", "الأهداف"],
    ["campaign.", "الحملات"],
    ["consent.", "الموافقات"],
    ["reports", "التقارير والجدولة"],
    ["notifications", "التنبيهات وTelegram"],
    ["order", "استشارة مرتبطة بطلب محدد"],
  ];
  return (
    <section aria-label="مساحة المستشار التجاري">
      <label className="compact-task">
        مهمة المستشار
        <select
          value={tab}
          onChange={(e) => {
            const option = tabs.find(([id]) => id === e.target.value);
            if (option) setTab(option[0]);
          }}
        >
          {tabs.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <nav className="ops-section-tabs" aria-label="أقسام المستشار">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "summary" ? (
        <AdvisorOverview production={production} />
      ) : tab === "notifications" ? (
        <SmartNotifications production={production} />
      ) : tab === "simulation" ? (
        <AdvisorSimulation data={props.data} production={production} />
      ) : tab === "order" ? (
        <OperationsWorkspace {...props} initialSection="advisor" port={port} />
      ) : (
        <IntegratedDesk
          key={tab}
          data={props.data}
          profile={props.profile}
          production={production}
          reload={props.onReload || (async () => {})}
          view="advisor"
          focus={tab}
        />
      )}
    </section>
  );
}
