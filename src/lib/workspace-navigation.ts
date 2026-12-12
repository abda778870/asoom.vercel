import type { Page } from "./domain";
import type { OperationSection } from "./operations-ui";

/** One navigation contract for original Auth and the existing engine screens. */
export const operationEntries = [
  ["operations", "مركز العمليات"],
  ["intake", "استقبال طلبات العميلات"],
  ["advisor", "المستشار التجاري"],
  ["wallets", "المحافظ والتسويات"],
  ["purchase", "الشراء"],
  ["shipping", "الشحن والتسليم"],
  ["extension", "إضافة Chrome"],
] as const;
export type OperationEntry = (typeof operationEntries)[number][0];
export type WorkspacePage = Page | OperationEntry;
export function operationEntry(
  value: string | null | undefined,
): OperationEntry | undefined {
  return operationEntries.find(([id]) => id === value)?.[0];
}
export function entrySection(entry: OperationEntry): OperationSection {
  return entry === "extension"
    ? "purchase"
    : ["purchase", "shipping", "advisor"].includes(entry)
      ? (entry as OperationSection)
      : "overview";
}
