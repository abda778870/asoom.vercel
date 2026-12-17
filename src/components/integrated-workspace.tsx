"use client";
import { useMemo } from "react";
import SalesApp from "./sales-app";
import { createIntegratedConnection } from "@/lib/operations/client";
export default function IntegratedWorkspace() {
  const connection = useMemo(() => createIntegratedConnection(), []);
  return (
    <>
      <details className="preview-note">
        <summary>معاينة معزولة · استخدمي بيانات تجريبية فقط</summary>
        حساب الإدارة <bdi>preview</bdi> · حساب القراءة <bdi>viewer</bdi> · كلمة
        مرور التجربة <bdi>asoom-preview-2026</bdi>
      </details>
      <SalesApp workspace={connection} operationsPort={connection.port} />
    </>
  );
}
