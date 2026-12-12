"use client";
import { useMemo } from "react";
import SalesApp from "./sales-app";
import { createIntegratedConnection } from "@/lib/operations/client";
export default function IntegratedWorkspace() {
  const connection = useMemo(() => createIntegratedConnection(), []);
  return (
    <>
      <div
        role="note"
        style={{
          position: "relative",
          zIndex: 40,
          padding: "12px 20px",
          background: "var(--brand-surface)",
          borderBottom: "1px solid var(--border)",
          textAlign: "center",
          lineHeight: 1.8,
        }}
      >
        معاينة تكامل معزولة — خادم وقاعدة تطوير دائمة، دون إنتاج أو مورد حي. لا
        تدخلي بيانات حقيقية. الدخول: <bdi>preview</bdi> /{" "}
        <bdi>asoom-preview-2026</bdi> · قراءة فقط: <bdi>viewer</bdi> ·{" "}
        <a href="/downloads/asoom-purchase-extension.zip">تنزيل إضافة Chrome</a>
      </div>
      <SalesApp workspace={connection} operationsPort={connection.port} />
    </>
  );
}
