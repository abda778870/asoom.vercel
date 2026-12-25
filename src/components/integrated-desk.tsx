"use client";
import { useEffect, useState, useRef } from "react";
import { normalizeOrderSearch } from "@/lib/order-query";
import { formatExact } from "@/lib/operations/format-exact";
import PrivateIntakeImage from "./private-intake-image";
import IntakeArchiveStatus from "./intake-archive-status";
import CopyShare from "./copy-share";
import IntakeSmartReview from "./intake-smart-review";
import type { ProductAttributes } from "@/lib/intake/product";
import { uid, type AppData, type Customer, type Profile } from "@/lib/domain";
import { intakeWhatsAppPhone } from "@/lib/intake/whatsapp-phone";
import type { OperationAction } from "@/lib/operations-ui";
import type { advancedPanel } from "@/lib/operations/advanced";
type Panel = ReturnType<typeof advancedPanel>;
type Inbox = {
  id: string;
  customerName: string;
  customer_id: string;
  state: string;
  count: number;
}[];
type IntakePage = {
  contact?: { name: string; phone: string };
  requestId: string;
  state: string;
  customerName: string;
  count: number;
  items: (Partial<ProductAttributes> & {
    id: string;
    cartUrl?: string;
    imageUrl?: string;
    url: string;
    note: string;
    quantity: number;
    orderId?: string;
    processedQuantity?: number;
    pricing?: { currency: string; minor: string; name: string };
  })[];
  nextCursor: number | null;
};
type Scheduled = {
  jobs: {
    id: string;
    order_id: string;
    enabled: boolean;
    next_at: number;
    interval_minutes: number;
    timezone: string;
  }[];
  runs: {
    id: string;
    artifact: { title: string; lines: string[]; generatedAt: string };
    outbox: { state: string };
  }[];
};
export default function IntegratedDesk({
  data,
  profile,
  reload,
  production = false,
  view = "all",
  customerId,
  focus,
  initialOrderId,
  saveCustomer,
  editCustomer,
}: {
  data: AppData;
  profile: Profile;
  reload: () => Promise<void>;
  production?: boolean;
  view?: "all" | "intake" | "finance" | "advisor";
  customerId?: string;
  focus?: string;
  initialOrderId?: string;
  saveCustomer?: (customer: Customer) => Promise<void>;
  editCustomer?: (id: string) => void;
}) {
  const [lookup, setLookup] = useState("");
  const [inbox, setInbox] = useState<Inbox>([]),
    [customer, setCustomer] = useState(
      customerId || data.customers[0]?.id || "",
    ),
    [invite, setInvite] = useState<{
      path: string;
      requestId: string;
      phone: string;
      customerName: string;
    } | null>(null),
    [request, setRequest] = useState<IntakePage | null>(null),
    [order, setOrder] = useState(
      initialOrderId ||
        data.orders.find((o) => !customerId || o.customerId === customerId)
          ?.id ||
        "",
    ),
    [panel, setPanel] = useState<Panel | null>(null),
    [action, setAction] = useState<OperationAction | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [schedules, setSchedules] = useState<Scheduled | null>(null);
  const [selectedGroup, setSelectedGroup] = useState(
    view === "advisor" ? "opportunity." : "wallet.",
  );
  const [links, setLinks] = useState(Boolean(customerId));
  const [showEmpty, setShowEmpty] = useState(false);
  const [renewed, setRenewed] = useState(false);
  const [manual, setManual] = useState(false);
  const [addingCustomer, setAddingCustomer] = useState(
    Boolean(saveCustomer && !customerId && !data.customers.length),
  );
  const newCustomerId = useRef<string | null>(null);
  const selectedCustomer = data.customers.find((c) => c.id === customer);
  const selectedPhone = selectedCustomer
    ? intakeWhatsAppPhone(selectedCustomer.phone)
    : null;
  const emptyDraft = (r: Inbox[number]) =>
    r.state === "draft" && Number(r.count) === 0;
  const emptyCount = inbox.filter(emptyDraft).length;
  const rows = inbox.filter((r) => showEmpty || !emptyDraft(r));
  function stopLink(id: string) {
    if (!window.confirm("إيقاف جميع روابط هذا الطلب وجلساته؟")) return;
    void task(async () => {
      await api("intake/admin/revoke", "POST", { requestId: id });
      if (invite?.requestId === id) {
        setInvite(null);
        setPreview(null);
        setManual(false);
      }
      setMessage("توقفت روابط الطلب وجلساته.");
      await refresh();
    });
  }
  const activeGroup = focus || selectedGroup;
  const [preview, setPreview] = useState<IntakePage | null>(null);
  const csrf = useRef(""),
    pending = useRef<{ fingerprint: string; operationId: string } | null>(null);
  async function api<T>(
    path: string,
    method = "GET",
    value?: unknown,
  ): Promise<T> {
    const authorization = production ? await originalAuthorization() : {};
    const r = await fetch("/api/operations/" + path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        ...authorization,
        "Content-Type": "application/json",
        "X-ASOOM-CSRF": csrf.current,
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    });
    const p = await r.json();
    if (!r.ok) throw Error(p.error || "تعذر التأكيد.");
    return p;
  }
  const [inboxCursor, setInboxCursor] = useState(0),
    [inboxNext, setInboxNext] = useState<number | null>(null);
  async function refresh(cursor = inboxCursor) {
    if (!production) {
      const workspace = await api<{ csrf: string }>("workspace");
      csrf.current = workspace.csrf;
    }
    if (view === "intake" || view === "all") {
      const params = new URLSearchParams();
      if (customerId) params.set("customerId", customerId);
      if (cursor) params.set("cursor", String(cursor));
      const result = await api<{ requests: Inbox; nextCursor?: number | null }>(
        "intake/admin/requests" + (params.size ? "?" + params : ""),
      );
      setInbox(result.requests);
      setInboxNext(result.nextCursor ?? null);
      setInboxCursor(cursor);
    }
    if (view === "advisor" || view === "all")
      setSchedules(await api<Scheduled>("schedules"));
  }
  async function loadPanel(id = order) {
    if (!id) return;
    setPanel(await api<Panel>("advanced?orderId=" + encodeURIComponent(id)));
  }
  useEffect(() => {
    if (profile.role === "admin") refresh().catch((e) => setMessage(e.message));
  }, [profile.id]);
  useEffect(() => {
    if (view !== "intake" && profile.role === "admin" && order)
      loadPanel(order).catch((e) => setMessage(e.message));
  }, [order, profile.id]);
  const term = normalizeOrderSearch(lookup);
  const customersById = new Map(data.customers.map((c) => [c.id, c]));
  const matchesOrder = (o: AppData["orders"][number]) => {
    const c = customersById.get(o.customerId);
    return (
      !term ||
      normalizeOrderSearch(o.number + " " + c?.name + " " + c?.phone).includes(
        term,
      )
    );
  };
  if (profile.role !== "admin")
    return (
      <p role="status" className="ops-note">
        هذه الأدوات متاحة لمالكة المتجر فقط.
      </p>
    );
  async function task(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (!production && !csrf.current)
        csrf.current = (await api<{ csrf: string }>("workspace")).csrf;
      await fn();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const groups = [
    ["wallet.", "المحافظ"],
    ["excess.", "الفائض"],
    ["fx.", "الصرف"],
    ["supplier.", "التسويات"],
    ["refund.", "رد بعملة بديلة"],
    ["opportunity.", "الفرص"],
    ["target.", "الأهداف"],
    ["consent.", "الموافقة والانسحاب"],
    ["campaign.", "الحملات"],
  ];
  return (
    <section
      className="operations-workspace operations-desk"
      aria-label="استكمال التشغيل"
    >
      {view !== "intake" && (
        <section className="panel ops-intro">
          <div>
            <h2>
              {view === "finance"
                ? "الأرصدة والتسويات"
                : view === "advisor"
                  ? "المستشار"
                  : "استكمال التشغيل"}
            </h2>
          </div>
          <button
            className="btn secondary"
            disabled={busy}
            onClick={() =>
              void task(async () => {
                await refresh();
                await reload();
                await loadPanel();
              })
            }
          >
            تحديث البيانات
          </button>
        </section>
      )}
      {message && (
        <p role="status" className="ops-note">
          {message}
        </p>
      )}
      {(view === "all" || view === "intake") && (
        <>
          {view === "intake" && (
            <nav className="ops-section-tabs" aria-label="مهام الاستقبال">
              <button
                aria-pressed={!links}
                className={!links ? "active" : ""}
                onClick={() => {
                  setLinks(false);
                  setPreview(null);
                  setRequest(null);
                  setMessage("");
                }}
              >
                الطلبات الواردة
              </button>
              <button
                aria-pressed={links}
                className={links ? "active" : ""}
                onClick={() => {
                  setLinks(true);
                  setRequest(null);
                  setMessage("");
                }}
              >
                إنشاء رابط للعميلة
              </button>
            </nav>
          )}
          <section
            className="panel invite-panel"
            hidden={!!preview || (view === "intake" && !links)}
          >
            {!addingCustomer && (
              <>
                <label>
                  العميلة
                  <select
                    aria-label="العميلة"
                    value={customer}
                    disabled={busy}
                    onChange={(e) => {
                      setRenewed(false);
                      setCustomer(e.target.value);
                      setInvite(null);
                      setPreview(null);
                      setManual(false);
                      setMessage("");
                    }}
                  >
                    {data.customers
                      .filter((c) => !customerId || c.id === customerId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>
                {selectedCustomer && (
                  <label>
                    رقم واتساب العميلة
                    <input
                      dir="ltr"
                      readOnly
                      value={
                        selectedPhone
                          ? "+" + selectedPhone
                          : selectedCustomer.phone
                      }
                    />
                  </label>
                )}
                {!invite && editCustomer && selectedCustomer && (
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => editCustomer(selectedCustomer.id)}
                  >
                    تعديل بيانات العميلة
                  </button>
                )}
                {!invite && saveCustomer && !customerId && (
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => {
                      newCustomerId.current = null;
                      setAddingCustomer(true);
                      setMessage("");
                    }}
                  >
                    عميلة جديدة
                  </button>
                )}
                <button
                  className="btn primary"
                  disabled={busy || !selectedCustomer}
                  hidden={!!invite}
                  onClick={() =>
                    void task(async () => {
                      setRenewed(false);
                      setInvite(
                        await api("intake/admin/invite", "POST", {
                          customerId: customer,
                        }),
                      );
                      await refresh();
                    })
                  }
                >
                  إنشاء الرابط
                </button>
              </>
            )}
            {addingCustomer && saveCustomer && !customerId && (
              <form
                className="ops-action-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  const name = String(fields.get("name")).trim();
                  const phone = intakeWhatsAppPhone(
                    String(fields.get("phone")),
                  );
                  if (!name || !phone || phone.length < 9) {
                    setMessage("أدخلي اسم العميلة ورقم واتساب صحيحًا.");
                    return;
                  }
                  void task(async () => {
                    const id = newCustomerId.current ?? uid();
                    newCustomerId.current = id;
                    await saveCustomer({
                      id,
                      name,
                      phone,
                      city: "",
                      tag: "trusted",
                    });
                    setCustomer(id);
                    setAddingCustomer(false);
                    newCustomerId.current = null;
                    setRenewed(false);
                    setInvite(
                      await api("intake/admin/invite", "POST", {
                        customerId: id,
                      }),
                    );
                    await refresh();
                  });
                }}
              >
                <h3>عميلة جديدة</h3>
                <label>
                  اسم العميلة
                  <input name="name" required maxLength={100} disabled={busy} />
                </label>
                <label>
                  رقم الواتساب
                  <input
                    name="phone"
                    type="tel"
                    dir="ltr"
                    placeholder="77xxxxxxx أو +96777xxxxxxx"
                    required
                    disabled={busy}
                  />
                </label>
                <button className="btn primary" disabled={busy}>
                  حفظ العميلة وإنشاء الرابط
                </button>
                <button
                  type="button"
                  className="back-link"
                  disabled={busy}
                  onClick={() => {
                    setAddingCustomer(false);
                    newCustomerId.current = null;
                    setMessage("");
                  }}
                >
                  اختيار عميلة موجودة
                </button>
              </form>
            )}
            {invite && (
              <div className="invite-result">
                <strong>{invite.customerName}</strong>
                <p>
                  واتساب:{" "}
                  <bdi>
                    {intakeWhatsAppPhone(invite.phone)
                      ? "+" + intakeWhatsAppPhone(invite.phone)
                      : invite.phone}
                  </bdi>
                </p>
                <p>للفتح خلال ٧ أيام · الجلسة ٧ أيام</p>
                <div className="invite-actions">
                  <button
                    className="btn secondary"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          new URL(invite.path, location.origin).href,
                        );
                        setManual(false);
                        setMessage("تم نسخ الرابط.");
                      } catch {
                        setManual(true);
                        setMessage("انسخي الرابط من الحقل أدناه.");
                      }
                    }}
                  >
                    نسخ الرابط
                  </button>
                  <button
                    className="btn secondary"
                    disabled={busy}
                    onClick={() =>
                      void task(async () =>
                        setPreview(
                          await api("intake/admin/request/" + invite.requestId),
                        ),
                      )
                    }
                  >
                    معاينة
                  </button>
                  <button
                    className="btn primary"
                    onClick={async () => {
                      const target = window.open("about:blank", "_blank");
                      if (target) target.opener = null;
                      try {
                        const share = await api<{ url: string }>(
                          "intake/admin/share",
                          "POST",
                          { path: invite.path },
                        );
                        if (target && !target.closed)
                          target.location.href = share.url;
                        else window.location.assign(share.url);
                      } catch (e) {
                        target?.close();
                        setMessage((e as Error).message);
                      }
                    }}
                  >
                    مشاركة واتساب
                  </button>
                  <button
                    disabled={busy}
                    className="btn secondary stop-link"
                    onClick={() => stopLink(invite.requestId)}
                  >
                    إيقاف الرابط
                  </button>
                </div>
                <small>
                  مشاركة واتساب تفتح رسالة جاهزة للعميلة؛ اضغطي إرسال داخل
                  واتساب.
                </small>
                {manual && (
                  <input
                    dir="ltr"
                    aria-label="الرابط الخاص"
                    readOnly
                    onFocus={(e) => e.currentTarget.select()}
                    onClick={(e) => e.currentTarget.select()}
                    value={new URL(invite.path, location.origin).href}
                  />
                )}
                <button
                  className="back-link"
                  onClick={() => {
                    if (renewed) setLinks(false);
                    setInvite(null);
                    setManual(false);
                    setPreview(null);
                    setMessage("");
                  }}
                >
                  رجوع
                </button>
              </div>
            )}
            <IntakeArchiveStatus production={production} />
          </section>
          {preview && (view === "all" || links) && (
            <section
              className="panel purchase-helper"
              aria-label="معاينة العميلة الآمنة"
            >
              <button
                className="btn secondary"
                onClick={() => setPreview(null)}
              >
                إغلاق المعاينة
              </button>
              <h3>معاينة {preview.customerName}</h3>
              {preview.items.map((i) => (
                <article className="intake-reference" key={i.id}>
                  {i.imageUrl && (
                    <PrivateIntakeImage
                      url={i.imageUrl}
                      production={production}
                    />
                  )}
                  <h4>{i.name || "منتج"}</h4>
                  <p>
                    المقاس: {i.size || "غير محدد"} · اللون:{" "}
                    {i.color || "غير محدد"} · الكمية: {i.quantity}
                  </p>
                  <p>{i.note}</p>
                </article>
              ))}
              {!preview.items.length && <p>لم تضف العميلة منتجات بعد.</p>}
            </section>
          )}
          <section className="panel" hidden={view === "intake" && links}>
            {!request && (
              <>
                <div className="ops-actions">
                  <h3>الوارد</h3>
                  {view === "intake" && (
                    <button
                      className="btn secondary"
                      disabled={busy}
                      onClick={() =>
                        void task(async () => {
                          await refresh();
                          await reload();
                        })
                      }
                    >
                      تحديث
                    </button>
                  )}
                </div>
                {emptyCount > 0 && (
                  <button
                    className="back-link"
                    aria-expanded={showEmpty}
                    onClick={() => setShowEmpty(!showEmpty)}
                  >
                    {showEmpty ? "إخفاء المسودات الفارغة" : "المسودات الفارغة"}{" "}
                    ({emptyCount})
                  </button>
                )}
                {!rows.length && <p>لا توجد طلبات في هذه الصفحة.</p>}
                <div className="inbox-grid">
                  {rows.map((r) => (
                    <article key={r.id} className="ops-order-row intake-card">
                      <strong>{r.customerName}</strong>
                      <small>
                        {r.state === "submitted"
                          ? "للمراجعة"
                          : r.state === "draft"
                            ? "مسودة"
                            : "وارد"}{" "}
                        · المنتجات {r.count}
                      </small>
                      <div className="card-actions">
                        <button
                          className="btn secondary"
                          disabled={busy}
                          onClick={() =>
                            void task(async () =>
                              setRequest(
                                await api("intake/admin/request/" + r.id),
                              ),
                            )
                          }
                        >
                          عرض الطلب
                        </button>
                        {["draft", "submitted"].includes(r.state) && (
                          <button
                            className="btn secondary"
                            disabled={busy}
                            onClick={() =>
                              void task(async () => {
                                setInvite(
                                  await api("intake/admin/invite", "POST", {
                                    customerId: r.customer_id,
                                    requestId: r.id,
                                  }),
                                );
                                setRenewed(true);
                                setCustomer(r.customer_id);
                                setManual(false);
                                setLinks(true);
                                setPreview(null);
                                setMessage("الرابط جاهز.");
                                requestAnimationFrame(() =>
                                  document
                                    .querySelector<HTMLElement>(
                                      ".invite-result",
                                    )
                                    ?.scrollIntoView({ block: "center" }),
                                );
                              })
                            }
                          >
                            {r.state === "draft"
                              ? "رابط استكمال"
                              : "تجديد الرابط"}
                          </button>
                        )}
                        <button
                          className="btn secondary stop-link"
                          disabled={busy}
                          onClick={() => stopLink(r.id)}
                        >
                          إيقاف الرابط
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                {(inboxCursor > 0 || inboxNext !== null) && (
                  <div className="ops-actions">
                    <button
                      className="btn secondary"
                      disabled={busy || inboxCursor === 0}
                      onClick={() =>
                        void task(() => refresh(Math.max(0, inboxCursor - 50)))
                      }
                    >
                      السابق
                    </button>
                    <button
                      className="btn secondary"
                      disabled={busy || inboxNext === null}
                      onClick={() => void task(() => refresh(inboxNext!))}
                    >
                      التالي
                    </button>
                  </div>
                )}
              </>
            )}
            {request && (
              <div>
                <button
                  className="back-link"
                  disabled={busy}
                  onClick={() => setRequest(null)}
                >
                  رجوع إلى الوارد
                </button>
                <h4>
                  طلب {request.customerName} — {request.count} منتجًا
                </h4>
                {request.contact && (
                  <p>
                    بيانات التواصل المقدمة · {request.contact.name} ·{" "}
                    <bdi>{request.contact.phone}</bdi>
                  </p>
                )}
                {request.items.map((i) => (
                  <article key={i.id} className="customer-request-summary">
                    {i.imageUrl && (
                      <>
                        <PrivateIntakeImage
                          url={i.imageUrl}
                          production={production}
                        />
                      </>
                    )}
                    {i.url && (
                      <a href={i.url} target="_blank" rel="noreferrer noopener">
                        رابط المنتج
                      </a>
                    )}
                    <p>
                      {i.name && <strong>{i.name} · </strong>}
                      {i.size && <>المقاس: {i.size} · </>}
                      {i.color && <>اللون: {i.color} · </>}
                      {i.note} · الكمية {i.quantity}
                    </p>
                    {i.referencePrice && (
                      <p>
                        سعر مرجعي غير معتمد: {i.referencePrice}{" "}
                        {i.referenceCurrency || "عملة غير محددة"}
                      </p>
                    )}
                    {i.extraction && (
                      <details>
                        <summary>
                          مصدر الصورة والثقة{" "}
                          {Math.round(i.extraction.confidence)}% — مراجعة بشرية
                        </summary>
                        <p>{new Date(i.extraction.at).toLocaleString("ar")}</p>
                        <p style={{ whiteSpace: "pre-wrap" }}>
                          {i.extraction.text}
                        </p>
                        {i.extraction.candidates.map((c, n) => (
                          <p key={n}>
                            {c.amount} {c.currency} ({c.label})
                          </p>
                        ))}
                      </details>
                    )}
                    <small>مرجع دائم: {i.id}</small>
                    {i.orderId ? (
                      <p>
                        سُجل {i.processedQuantity} من {i.quantity} قطعة؛ آخر طلب
                        إدارة: {i.orderId}
                      </p>
                    ) : (
                      request.state === "submitted" &&
                      (i.cartUrl && !i.name ? (
                        <BasketReview
                          item={i}
                          busy={busy}
                          save={(lines) =>
                            void task(async () => {
                              await api("intake/admin/basket-review", "POST", {
                                requestId: request.requestId,
                                itemId: i.id,
                                lines,
                              });
                              setRequest(
                                await api(
                                  "intake/admin/request/" + request.requestId,
                                ),
                              );
                            })
                          }
                        />
                      ) : (
                        <IntakeSmartReview
                          production={production}
                          requestId={request.requestId}
                          item={i}
                          saved={async () => {
                            setRequest(
                              await api(
                                "intake/admin/request/" + request.requestId,
                              ),
                            );
                          }}
                        />
                      ))
                    )}
                  </article>
                ))}
                <button
                  className="btn secondary"
                  onClick={() =>
                    void task(async () =>
                      setRequest(
                        await api("intake/admin/request/" + request.requestId),
                      ),
                    )
                  }
                >
                  أول صفحة
                </button>
                {request.state === "submitted" && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      void task(async () => {
                        if (production) {
                          for (let count = 0; count < 26; count++) {
                            setMessage(
                              `تأكيد أرشفة الصور الأصلية ومشتقات العرض في تليجرام: ${count}`,
                            );
                            const archived = await api<{
                              confirmed: boolean;
                              pending: boolean;
                            }>("intake/admin/archive-next", "POST", {
                              requestId: request.requestId,
                              currency: String(fd.get("currency")),
                            });
                            if (archived.confirmed !== true)
                              throw Error(
                                "لم يؤكد الخادم الأرشفة؛ لم يُنشأ طلب.",
                              );
                            if (!archived.pending) break;
                            if (count === 25)
                              throw Error(
                                "حُفظ تقدم الأرشفة؛ أعيدي المتابعة لإكمال الدفعة.",
                              );
                          }
                        }
                        const result = await api<{
                          message: string;
                          orderId: string;
                        }>("intake/admin/create-order", "POST", {
                          requestId: request.requestId,
                          orderId: crypto.randomUUID(),
                          currency: String(fd.get("currency")),
                          departmentId: String(fd.get("department")),
                        });
                        setMessage(result.message);
                        setRequest(
                          await api(
                            "intake/admin/request/" + request.requestId,
                          ),
                        );
                        await reload();
                        setOrder(result.orderId);
                      });
                    }}
                  >
                    <p>
                      تسجيل تدريجي للمنتجات المسعرة: حتى 25 في دفعة معالجة، دون
                      سقف إجمالي لطلب الاستقبال. لا تنقل المنتجات مرتين ولا
                      تُعتمد الفاتورة تلقائيًا.
                    </p>
                    <label>
                      عملة دفعة المراجعة
                      <select name="currency">
                        <option>SAR</option>
                        <option>YER</option>
                        <option>USD</option>
                      </select>
                    </label>
                    <label>
                      القسم
                      <select name="department">
                        {data.departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button className="btn primary" disabled={busy}>
                      تسجيل الدفعة المسعرة في الإدارة
                    </button>
                  </form>
                )}
                {request.nextCursor && (
                  <button
                    className="btn secondary"
                    onClick={() =>
                      void task(async () =>
                        setRequest(
                          await api(
                            "intake/admin/request/" +
                              request.requestId +
                              "?cursor=" +
                              request.nextCursor,
                          ),
                        ),
                      )
                    }
                  >
                    المزيد من المنتجات
                  </button>
                )}
              </div>
            )}
          </section>
        </>
      )}
      {view !== "intake" && (
        <section className="panel">
          <h3>
            {view === "advisor"
              ? "تحليل النشاط والقرارات"
              : "محفظة العميلة وتسويات الطلب"}
          </h3>
          {!focus && (
            <div
              className="ops-section-tabs"
              role="group"
              aria-label="أقسام التسويات والمستشار"
            >
              {groups
                .filter(([prefix]) =>
                  view === "advisor"
                    ? /^(opportunity|target|consent|campaign)\./.test(prefix)
                    : !/^(opportunity|target|consent|campaign)\./.test(prefix),
                )
                .map(([prefix, label]) => (
                  <button
                    type="button"
                    key={prefix}
                    aria-pressed={activeGroup === prefix}
                    className={activeGroup === prefix ? "active" : ""}
                    onClick={() => {
                      setSelectedGroup(prefix);
                      setAction(null);
                    }}
                  >
                    {label}
                  </button>
                ))}
              {view === "advisor" && (
                <button
                  type="button"
                  aria-pressed={activeGroup === "reports"}
                  onClick={() => {
                    setSelectedGroup("reports");
                    setAction(null);
                  }}
                >
                  التقارير والجدولة
                </button>
              )}
            </div>
          )}
          {view === "finance" && (
            <label>
              البحث في طلبات المحافظ
              <input
                className="task-input"
                type="search"
                value={lookup}
                placeholder="رقم الطلب أو الاسم أو الهاتف"
                onChange={(e) => {
                  setLookup(e.target.value);
                  setAction(null);
                  setOrder("");
                  setPanel(null);
                }}
              />
            </label>
          )}
          <label>
            الطلب
            <select
              value={order}
              onChange={(e) => {
                setOrder(e.target.value);
                setAction(null);
              }}
            >
              <option value="">اختاري طلبًا</option>
              {data.orders
                .filter(
                  (o) =>
                    (!customerId || o.customerId === customerId) &&
                    matchesOrder(o),
                )
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    #AS-{o.number} —{" "}
                    {data.customers.find((c) => c.id === o.customerId)?.name}
                  </option>
                ))}
            </select>
          </label>
          {view === "finance" && term && !order && (
            <p role="status" className="ops-note">
              {data.orders.some(matchesOrder)
                ? "اختاري الطلب من نتائج البحث لعرض رصيد العميلة."
                : "لا توجد طلبات مطابقة."}
            </p>
          )}
          {panel && panel.orderId === order && (
            <>
              <div className="ops-facts desk-facts">
                <p>عملة مستقلة: {panel.currency}</p>
                {view !== "advisor" && (
                  <>
                    <p>المحفظة: {panel.facts.wallet}</p>
                    <p>التزام الفائض المتاح: {panel.facts.excess}</p>
                  </>
                )}
                <p>إيراد مسلم: {panel.facts.revenueDisplay}</p>
                <p>ردود موثقة: {panel.facts.refundsDisplay}</p>
                <p>
                  هامش بعد الردود قبل استرداد تكلفة المورد:{" "}
                  {panel.facts.profitDisplay ??
                    "غير مكتمل — تكلفة مجهولة أو تسليم جزئي"}
                </p>
                <p>السيولة ليست الربح. {panel.facts.liquidity.warning}</p>
                {panel.facts.loss && (
                  <p>
                    خسارة معلنة؛ الجزء غير المفسر بأدلة:{" "}
                    {formatExact(
                      panel.currency,
                      panel.facts.loss.unexplainedMinor,
                    )}
                    . لا نفترض سببًا.
                  </p>
                )}
              </div>
              {groups
                .filter(([prefix]) => view === "all" || prefix === activeGroup)
                .filter(([prefix]) =>
                  view === "advisor"
                    ? /^(opportunity|target|consent|campaign)\./.test(prefix)
                    : view === "finance"
                      ? !/^(opportunity|target|consent|campaign)\./.test(prefix)
                      : true,
                )
                .map(([prefix, label]) => (
                  <details key={prefix} open={prefix === activeGroup}>
                    <summary>{label}</summary>
                    <div className="ops-actions">
                      {panel.actions
                        .filter((a) => a.id.startsWith(prefix))
                        .map((a) => (
                          <button
                            key={a.id}
                            className="btn secondary"
                            disabled={busy}
                            onClick={() => setAction(a)}
                          >
                            {a.label}
                          </button>
                        ))}
                    </div>
                  </details>
                ))}
              {action && (
                <form
                  key={action.id}
                  className="customer-request-summary"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget),
                      values = Object.fromEntries(
                        action.fields.map((f) => [
                          f.id,
                          String(fd.get(f.id) || ""),
                        ]),
                      ) as Record<string, string>;
                    if (action.id === "supplier.match")
                      values.lines = JSON.stringify(
                        panel.supplierLines.map((l) => ({
                          lineId: l.lineId,
                          amount: String(
                            fd.get("supplier-cost:" + l.lineId) || "",
                          ),
                        })),
                      );
                    void task(async () => {
                      const input = {
                          orderId: order,
                          revision: panel.revision,
                          actionId: action.id,
                          values,
                        },
                        fingerprint = JSON.stringify(input);
                      if (pending.current?.fingerprint !== fingerprint)
                        pending.current = {
                          fingerprint,
                          operationId: crypto.randomUUID(),
                        };
                      const result = await api<{ message: string }>(
                        "advanced",
                        "POST",
                        { ...input, operationId: pending.current.operationId },
                      );
                      pending.current = null;
                      setMessage(result.message);
                      setAction(null);
                      await reload();
                      await loadPanel();
                    });
                  }}
                >
                  <h4>
                    {action.label} — {panel.currency}
                  </h4>
                  {action.fields.map((f) =>
                    f.id === "lines" && action.id === "supplier.match" ? (
                      <fieldset key={f.id}>
                        <legend>
                          تكلفة بنود فاتورة المورد قبل الكوبون —{" "}
                          {panel.currency}
                        </legend>
                        {panel.supplierLines.map((l) => (
                          <label key={l.lineId}>
                            {l.name} · كمية {l.quantity}
                            <input
                              name={"supplier-cost:" + l.lineId}
                              required
                              inputMode="decimal"
                              placeholder="تكلفة مجموع البند"
                            />
                          </label>
                        ))}
                      </fieldset>
                    ) : (
                      <label key={f.id}>
                        {f.label}
                        {f.kind === "select" ? (
                          <select name={f.id} aria-label={f.label} required>
                            {f.options?.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <textarea
                            aria-label={f.label}
                            name={f.id}
                            required
                            maxLength={20000}
                            rows={f.id === "lines" ? 4 : 2}
                          />
                        )}
                      </label>
                    ),
                  )}
                  <label>
                    <input type="checkbox" required />
                    {action.confirmation}
                  </label>
                  <button className="btn primary" disabled={busy}>
                    تأكيد وحفظ العملية
                  </button>
                  <button
                    className="btn secondary"
                    type="button"
                    onClick={() => setAction(null)}
                  >
                    إلغاء
                  </button>
                </form>
              )}
              {(view === "all" || view === "finance") && (
                <details>
                  <summary>حركات المحفظة ولقطات الصرف والتسويات</summary>
                  {!panel.movements.length &&
                    !panel.fx.length &&
                    !panel.settlements.length && (
                      <p>لا توجد حركات موثقة بعد.</p>
                    )}
                  {panel.movements.map((m) => (
                    <article className="intake-reference" key={m.id}>
                      <p>
                        {m.kind === "withdrawal"
                          ? "سحب"
                          : m.kind === "refund"
                            ? "رد للمحفظة"
                            : "إيداع"}{" "}
                        · {formatExact(m.currency, m.minor)}
                      </p>
                      <p>
                        المرجع: {m.reference} · الموافقة:{" "}
                        {m.consent || "غير مطلوبة لهذا الإجراء"}
                      </p>
                      <p>{new Date(m.at).toLocaleString("ar")}</p>
                    </article>
                  ))}
                  {panel.fx.map((f) => (
                    <p key={f.id}>
                      لقطة صرف {f.from} ← {f.to} · {f.numerator}/{f.denominator}{" "}
                      · مرجع {f.approvalRef}
                    </p>
                  ))}
                  {panel.settlements.map((x, i) => (
                    <article className="intake-reference" key={i}>
                      <h4>مطابقة المورد {x.invoice.id}</h4>
                      <p>
                        التكلفة المثبتة:{" "}
                        {formatExact(panel.currency, x.costMinor)} ·{" "}
                        {x.result.matched ? "متطابقة" : "تحتاج مراجعة"}
                      </p>
                      {(x.result.couponAllocation || []).map((l) => (
                        <p key={l.key}>
                          {panel.supplierLines.find((x) => x.lineId === l.key)
                            ?.name || l.key}
                          : حصة الكوبون {formatExact(panel.currency, l.minor)} ·
                          تكلفة مشتركة{" "}
                          {formatExact(
                            panel.currency,
                            x.shared.find((x) => x.key === l.key)?.minor || "0",
                          )}
                        </p>
                      ))}
                    </article>
                  ))}
                </details>
              )}
              {(view === "all" || activeGroup === "opportunity.") && (
                <details open>
                  <summary>A3 — الأدلة والقرارات البشرية</summary>
                  {panel.suggestions.map((s) => (
                    <article key={s.key}>
                      <p>
                        {s.kind} · إصدار {s.version} · ينتهي {s.validUntil} ·
                        ثقة قاعدة {s.confidenceBasisPoints / 100}% وليست تنبؤًا
                      </p>
                      {s.evidence.map((e, i) => (
                        <p key={i}>
                          {e.detail} — {e.ref}
                        </p>
                      ))}
                      <p>
                        القرار:{" "}
                        {panel.decisions.find((d) => d.suggestionKey === s.key)
                          ?.action || "بانتظار المراجعة"}
                        . لا تنفيذ آلي.
                      </p>
                    </article>
                  ))}
                </details>
              )}
              {(view === "all" || activeGroup === "target.") && (
                <details open>
                  <summary>A4 — الأهداف وتقدم الإيراد المسلم</summary>
                  {panel.targets.map((t) => (
                    <p key={t.id}>
                      {t.period.from} — {t.period.to}: الهدف{" "}
                      {formatExact(t.currency, t.targetMinor)}؛ الإنجاز{" "}
                      {t.progress
                        ? t.progress.attainmentBasisPoints / 100
                        : "غير مكتمل"}
                      %؛ الفرق{" "}
                      {t.progress
                        ? formatExact(t.currency, t.progress.varianceMinor)
                        : "غير مكتمل"}
                      ؛ المصدر: الكميات المسلمة والتكلفة المثبتة لهذا الطلب، لا
                      التحصيل.
                    </p>
                  ))}
                </details>
              )}
              {(view === "all" ||
                ["consent.", "campaign."].includes(activeGroup)) && (
                <details open>
                  <summary>A5 — الحملات والموافقة والقياس</summary>
                  <p>
                    موافقة التسويق الحالية:{" "}
                    {panel.consent ? "موثقة" : "غير متاحة / انسحاب"}. لا إرسال
                    تلقائي.
                  </p>
                  {panel.campaigns.map((c) => (
                    <article key={c.id}>
                      <h4>{c.name}</h4>
                      <p>{c.message}</p>
                      <p>
                        الجمهور المؤهل الآن: {c.eligible.length}؛ التسليم مجهول
                        دون إيصال مزود. القياس:{" "}
                        {c.measurement
                          ? "توجد تحويلات موثقة بالإسناد؛ لا تعني وصول الرسالة"
                          : "لم يسجل إسناد تحويلات بعد"}
                      </p>
                      <button
                        className="btn secondary"
                        disabled={!c.eligible.length}
                        onClick={async () => {
                          const target = window.open("about:blank", "_blank");
                          if (target) target.opener = null;
                          try {
                            const share = await api<{ url: string }>(
                              "advanced/share",
                              "POST",
                              { orderId: order, campaignId: c.id },
                            );
                            if (target) target.location.href = share.url;
                            setMessage(
                              "فتح مشاركة يدوية بعد فحص الموافقة الحالية؛ لا ادعاء إرسال.",
                            );
                          } catch (e) {
                            target?.close();
                            setMessage((e as Error).message);
                          }
                        }}
                      >
                        مشاركة يدوية للقالب المعتمد
                      </button>
                    </article>
                  ))}
                </details>
              )}
            </>
          )}
        </section>
      )}
      {!production && view === "all" && (
        <section className="panel">
          <h3>نسخة استعادة المعاينة المعزولة</h3>
          <p>
            نسخة خاصة تتضمن السجلات المالية والصور الأصلية وأجزاء الرفع. لا
            تتضمن جلسات الدخول أو روابط صالحة، وتستأنف الجدولة متوقفة للمراجعة.
            احفظيها في مكان خاص؛ ليست اتصالًا بقاعدة الإنتاج.
          </p>
          <button
            className="btn secondary"
            disabled={busy}
            onClick={() =>
              void task(async () => {
                const backup = await api<unknown>(
                  "recovery/export",
                  "POST",
                  {},
                );
                const url = URL.createObjectURL(
                  new Blob([JSON.stringify(backup)], {
                    type: "application/json",
                  }),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = "ASOOM-isolated-workspace-backup.json";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                setMessage(
                  "جهز الخادم نسخة ذات بصمات تحقق، وبدأ المتصفح التنزيل؛ احتفظي بالملف خارج المعاينة.",
                );
              })
            }
          >
            تنزيل نسخة بيانات وصور قابلة للاستعادة
          </button>
        </section>
      )}
      {(view === "all" ||
        (view === "advisor" && activeGroup === "reports")) && (
        <section className="panel">
          <h3>جدولة تقارير داخلية من الحقائق</h3>
          <p>
            {production
              ? "تقارير داخلية عبر المهمة اليومية الأصلية أو التشغيل اليدوي المصرح به. لا نعد بتنفيذ كل دقيقة على الخادم."
              : "عامل المعاينة يعمل كل 15 ثانية ما دام خادم المعاينة يعمل."}{" "}
            لا يرسل إلى بريد أو تليجرام ولا يغير المال.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              void task(async () => {
                await api("schedules/create", "POST", {
                  id: crypto.randomUUID(),
                  orderId: order,
                  intervalMinutes: Number(fd.get("minutes")),
                  nextAt: new Date(String(fd.get("next"))).toISOString(),
                  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                });
                await refresh();
                setMessage(
                  "حُفظ الموعد. التوقيت المعروض محلي على جهازك والمخزن UTC.",
                );
              });
            }}
          >
            <label>
              أول موعد — بتوقيت جهازك
              <input name="next" type="datetime-local" required />
            </label>
            <label>
              التكرار بالدقائق
              <input
                name="minutes"
                type="number"
                min={1}
                max={525600}
                defaultValue={1440}
              />
            </label>
            <button className="btn primary" disabled={!order || busy}>
              جدولة تقرير الطلب المختار
            </button>
          </form>
          <button
            className="btn secondary"
            disabled={busy}
            onClick={() =>
              void task(async () => {
                const result = await api<{ generated: number }>(
                  "schedules/run",
                  "POST",
                  {},
                );
                await refresh();
                setMessage(
                  `أُنشئ ${result.generated} تقرير مستحق؛ لم يُرسل شيء خارجيًا.`,
                );
              })
            }
          >
            معالجة المواعيد المستحقة الآن
          </button>
          {schedules?.jobs.map((j) => (
            <p key={j.id}>
              {j.enabled ? "نشط" : "متوقف"} —{" "}
              {new Date(Number(j.next_at)).toLocaleString("ar")} · كل{" "}
              {j.interval_minutes} دقيقة{" "}
              <button
                className="btn secondary"
                disabled={busy}
                onClick={() =>
                  void task(async () => {
                    await api("schedules/toggle", "POST", {
                      id: j.id,
                      enabled: !j.enabled,
                    });
                    await refresh();
                  })
                }
              >
                {j.enabled ? "إيقاف" : "استئناف"}
              </button>
            </p>
          ))}
          {schedules?.runs.map((r) => (
            <article key={r.id}>
              <h4>{r.artifact.title}</h4>
              <p>{r.artifact.generatedAt}</p>
              {r.artifact.lines.map((l, i) => (
                <p key={i}>{l}</p>
              ))}
              <p>التقرير متاح داخليًا؛ الإرسال الخارجي غير مفعل.</p>
              <CopyShare
                text={[
                  r.artifact.title,
                  r.artifact.generatedAt,
                  ...r.artifact.lines,
                ].join("\n")}
                label="نسخ التقرير"
              />
            </article>
          ))}
        </section>
      )}
    </section>
  );
}

async function originalAuthorization(): Promise<Record<string, string>> {
  const { supabase } = await import("@/lib/supabase");
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  if (!token) throw Error("يرجى تسجيل الدخول أولاً");
  return { Authorization: `Bearer ${token}` };
}

function BasketReview({
  item,
  busy,
  save,
}: {
  item: IntakePage["items"][number];
  busy: boolean;
  save: (lines: unknown[]) => void;
}) {
  const [rows, setRows] = useState([0]);
  return (
    <form
      className="shared-basket"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        save(
          rows.map((i) => ({
            name: f.get("name" + i),
            size: f.get("size" + i),
            color: f.get("color" + i),
            quantity: f.get("quantity" + i),
          })),
        );
      }}
    >
      <a
        className="btn secondary"
        target="_blank"
        rel="noopener noreferrer"
        href={item.cartUrl}
      >
        معاينة السلة للتسعير
      </a>
      <small>
        راجعي السلة دون إضافة للشراء. أدخلي كل مقاس ولون في صف مستقل.
      </small>
      {rows.map((i, n) => (
        <fieldset key={i} disabled={busy}>
          <legend>القطعة {n + 1}</legend>
          <label>
            المنتج
            <input name={"name" + i} required maxLength={160} />
          </label>
          <label>
            المقاس
            <input
              name={"size" + i}
              required
              maxLength={80}
              defaultValue={i === 0 ? item.size : ""}
            />
          </label>
          <label>
            اللون
            <input
              name={"color" + i}
              required
              maxLength={80}
              defaultValue={i === 0 ? item.color : ""}
            />
          </label>
          <label>
            الكمية
            <input
              name={"quantity" + i}
              required
              type="number"
              min="1"
              max="1000000"
              defaultValue={i === 0 ? item.quantity : 1}
            />
          </label>
          {n > 0 && (
            <button
              className="btn secondary"
              type="button"
              onClick={() => setRows(rows.filter((k) => k !== i))}
            >
              إزالة
            </button>
          )}
        </fieldset>
      ))}
      <button
        className="btn secondary"
        type="button"
        disabled={busy || rows.length >= 100}
        onClick={() => setRows([...rows, Math.max(...rows) + 1])}
      >
        إضافة قطعة
      </button>
      <button className="btn primary" disabled={busy}>
        تثبيت القطع للتسعير
      </button>
    </form>
  );
}
