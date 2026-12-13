/** Customer-safe rule-based answers. No supplier prices, other customers or invented delivery promises. */
import type { State } from "./store";
import { getOrder, exact, display } from "./service";
import { money } from "../v2/exact-money";
export function customerAnswers(state: State, orderId: string) {
  const { order, flow } = getOrder(state, orderId);
  const paid = state.data.payments
    .filter((p) => p.orderId === orderId)
    .reduce(
      (s, p) => s + BigInt(exact(order.currency, p.amount).minor),
      BigInt(0),
    );
  const net = BigInt(flow.price.netTotal.minor),
    remaining = net > paid ? net - paid : BigInt(0);
  const parcels = flow.parcels,
    delivered = parcels.reduce((s, p) => s + p.deliveredQuantity, 0);
  const tracking = parcels
    .filter((p) => p.tracking)
    .map((p) => `${p.carrier || "شركة الشحن"}: ${p.tracking}`)
    .join(" · ");
  return [
    {
      id: "status",
      question: "أين وصل طلبي؟",
      answer:
        order.status === "cancelled"
          ? "طلبك ملغى حسب السجل الحالي؛ راجعي الإدارة لأي تسوية."
          : !flow.approved
            ? "طلبك قيد المراجعة؛ لم تعتمد الإدارة فاتورة نهائية بعد."
            : parcels.length
              ? `توجد ${parcels.length} شحنة مسجلة، والكمية المسلمة الموثقة ${delivered}. ${tracking || "لا يتوفر رقم تتبع مسجل بعد."} لا يوجد موعد وصول مؤكد ما لم تخبرك الإدارة.`
              : "فاتورتك معتمدة، ولم تُسجل شحنة بعد. لا نفترض إتمام الشراء أو موعد الوصول.",
    },
    {
      id: "invoice",
      question: "كم عليّ أن أدفع؟",
      answer: flow.approved
        ? `إجمالي الفاتورة المعتمدة ${display(flow.price.netTotal)} ${order.currency}، والمدفوع المؤكد ${display(money(order.currency, paid))}، والمتبقي ${display(money(order.currency, remaining))} قبل أي تسويات مرتجعات أو رصيد محفظة غير مطبق. راجعي الإدارة عند وجود تسوية.`
        : "لم تعتمد الفاتورة بعد؛ انتظري مراجعة الإدارة قبل اعتماد مبلغ نهائي.",
    },
    {
      id: "proof",
      question: "هل تأكد تحويلي؟",
      answer: flow.transfers.some((t) => t.state === "submitted")
        ? "يوجد إثبات تحويل ينتظر مطابقة الإدارة. رفع الصورة لا يؤكد استلام المبلغ. راجعي المدفوع المؤكد في الفاتورة بعد التحديث."
        : "تظهر الدفعات المؤكدة في قسم المدفوعات. لا نعد أي صورة تحويل دفعة قبل مطابقة الإدارة.",
    },
    {
      id: "shipping",
      question: "كيف أتابع الشحن والتسليم؟",
      answer: tracking
        ? `بيانات التتبع المسجلة: ${tracking}. الكمية المسلمة الموثقة ${delivered}. عرض رقم التتبع لا يعني وصول الشحنة.`
        : "لم يسجل رقم تتبع بعد. حدّثي هذه الصفحة لاحقًا أو تواصلي مع الإدارة؛ لن نخمن رقمًا أو تاريخ تسليم.",
    },
    {
      id: "returns",
      question: "ما حالة المرتجع؟",
      answer: flow.returns.length
        ? `طلبات الإرجاع المسجلة ${flow.returns.length}، منها ${flow.returns.filter((r) => r.state === "settled").length} بحالة تسوية. راجعي تفاصيل كل مرتجع؛ طلب الإرجاع وحده لا يعني رد مبلغ.`
        : "لا توجد مرتجعات مسجلة لهذا الطلب. تواصلي مع الإدارة لمراجعة أهليته قبل إرسال المنتج.",
    },
  ];
}
