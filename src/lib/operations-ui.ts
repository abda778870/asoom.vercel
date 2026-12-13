export const operationSections = [
  ["overview", "متابعة الطلب"],
  ["pricing", "التسعير"],
  ["invoices", "الفواتير"],
  ["transfers", "الحوالات والتحصيل"],
  ["purchase", "الشراء"],
  ["shipping", "الشحن والتسليم"],
  ["returns", "المرتجعات"],
  ["advisor", "المستشار والتقارير"],
] as const;
export type OperationSection = (typeof operationSections)[number][0];
export type EngineSection = Exclude<OperationSection, "overview">;

/** UI projection, NOT the private engine's domain or HTTP contract.
 * A server-authorized adapter maps the completed engines onto this port.
 * Never populate it from an admin dataset for a customer portal.
 * Money/quantities arrive formatted by the engine; this UI does not calculate them.
 */
export interface OperationPanel {
  orderId: string;
  section: EngineSection;
  revision: string;
  title: string;
  summary: string;
  facts: { label: string; value: string }[];
  records: {
    id: string;
    title: string;
    status: string;
    detail: string;
    evidenceId?: string;
  }[];
  actions: OperationAction[];
}
export interface OperationAction {
  id: string;
  label: string;
  explanation: string;
  confirmation: string;
  disabledReason?: string;
  fields: {
    id: string;
    label: string;
    kind: "text" | "textarea" | "select";
    required?: boolean;
    options?: { value: string; label: string }[];
  }[];
}
export interface OperationsPort {
  readEvidence?(
    orderId: string,
    imageId: string,
    signal: AbortSignal,
  ): Promise<Blob>;
  /** Must enforce session/ownership/capabilities on the server and redact costs there. */
  load(
    orderId: string,
    section: EngineSection,
    signal: AbortSignal,
    query?: { question: string },
  ): Promise<OperationPanel>;
  /** Must atomically check revision, authorization and idempotency in the real engine.
   * Resolve only after durable server confirmation. No local or optimistic fallback.
   * Advisor adapters must never expose invoice/discount/campaign execution here.
   */
  execute(input: {
    orderId: string;
    section: EngineSection;
    actionId: string;
    revision: string;
    operationId: string;
    values: Record<string, string>;
  }): Promise<{ confirmed: true; message: string }>;
}
