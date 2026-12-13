"use client";
import type { AppData, Profile, Order, Customer } from "../domain";
import { orderDocument, type SalesDocument } from "../sales-document";
import type { InvoicePrice } from "../v2/invoice-pricing";
import { moneyToDecimal } from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";
import type { Command } from "../commands";
import type { OperationPanel, OperationsPort } from "../operations-ui";
export interface WorkspaceConnection {
  invoiceDocument?(orderId: string): SalesDocument | undefined;
  uploadImage?(image: string, caption: string): Promise<string>;
  load(): Promise<{ data: AppData; profile: Profile }>;
  login(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  mutate(action: Command, payload: Record<string, unknown>): Promise<void>;
}
export function createIntegratedConnection(): WorkspaceConnection & {
  port: OperationsPort;
} {
  let csrf = "";
  let lastData: AppData | undefined;
  let documents: Record<
    string,
    {
      order: Order;
      customer: Customer;
      price: InvoicePrice;
      approvedAt: string;
    }
  > = {};
  const pending = new Map<string, string>();
  async function call<T>(
    path: string,
    method = "GET",
    value?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch("/api/operations/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(method !== "GET" ? { "X-ASOOM-CSRF": csrf } : {}),
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || "تعذر تأكيد العملية على الخادم.");
    return result;
  }
  return {
    invoiceDocument(orderId) {
      const frozen = documents[orderId];
      if (!frozen || !lastData) return undefined;
      const doc = orderDocument(
        frozen.order,
        frozen.customer,
        lastData.payments,
      );
      doc.note = `فاتورة معتمدة ${frozen.approvedAt} · خصم مثبت ${moneyToDecimal(frozen.price.discountTotal, currencyExponent(frozen.order.currency))} ${frozen.order.currency}`;
      if (frozen.order.pricingMode === "per_item")
        doc.rows = doc.rows.map((row, index) => {
          const line = frozen.price.lines[index];
          return line
            ? {
                ...row,
                amount: Number(
                  moneyToDecimal(
                    line.net,
                    currencyExponent(frozen.order.currency),
                  ),
                ),
                details:
                  row.details +
                  ` · الخصم الموزع: ${moneyToDecimal({ currency: frozen.order.currency, minor: (BigInt(line.lineDiscount.minor) + BigInt(line.invoiceDiscountShare.minor)).toString() }, currencyExponent(frozen.order.currency))}`,
              }
            : row;
        });
      return doc;
    },
    async uploadImage(image) {
      const blob = await (await fetch(image)).blob();
      const form = new FormData();
      form.append("file", blob, "image.jpg");
      const response = await fetch("/api/operations/media", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-ASOOM-CSRF": csrf },
        body: form,
      });
      const result = await response.json();
      if (
        !response.ok ||
        result.confirmed !== true ||
        typeof result.path !== "string"
      )
        throw new Error("لم يؤكد الخادم حفظ الصورة.");
      return result.path;
    },
    async load() {
      const result = await call<{
        data: AppData;
        profile: Profile;
        csrf: string;
        documents: typeof documents;
      }>("workspace");
      lastData = result.data;
      documents = result.documents || {};
      csrf = result.csrf;
      return result;
    },
    async login(username, password) {
      const result = await call<{ csrf: string }>("login", "POST", {
        username,
        password,
      });
      csrf = result.csrf;
    },
    async logout() {
      await call("logout", "POST", {});
      csrf = "";
      pending.clear();
    },
    async mutate(action, payload) {
      const fingerprint = JSON.stringify({ action, payload });
      let operationId = pending.get(fingerprint);
      if (!operationId) {
        operationId = crypto.randomUUID();
        pending.set(fingerprint, operationId);
      }
      await call("command", "POST", { action, payload, operationId });
      pending.delete(fingerprint);
    },
    port: {
      async readEvidence(orderId, imageId, signal) {
        const response = await fetch(
          `/api/operations/proof-media/${encodeURIComponent(orderId)}/${encodeURIComponent(imageId)}`,
          { credentials: "same-origin", cache: "no-store", signal },
        );
        if (
          !response.ok ||
          response.headers.get("content-type") !== "image/jpeg"
        )
          throw Error("تعذر تحميل الإثبات الخاص.");
        return response.blob();
      },
      load(orderId, section, signal, query) {
        const params = new URLSearchParams({
          orderId,
          section,
          ...(query?.question ? { question: query.question } : {}),
        });
        return call<OperationPanel>(
          "panel?" + params,
          "GET",
          undefined,
          signal,
        );
      },
      execute(input) {
        return call<{ confirmed: true; message: string }>(
          "execute",
          "POST",
          input,
        );
      },
    },
  };
}
