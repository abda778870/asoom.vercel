"use client";
import { useEffect, useRef, useState } from "react";
import type { PortalDraftDto } from "@/lib/v2/portal-http";
import BulkIntake, { PrivateGallery } from "./bulk-intake";
import { UploadQueue } from "@/lib/v2/upload-queue";
import { BRAND_MARK, BRAND_NAME } from "@/lib/brand";
import CustomerRequestSummary from "./customer-request-summary";

/** P03 private single-request screen; no admin store, analytics or persistent token storage. */
export default function PortalClient() {
  const [token, setToken] = useState(""),
    [pin, setPin] = useState(""),
    [csrf, setCsrf] = useState(""),
    [draft, setDraft] = useState<PortalDraftDto | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [linePage, setLinePage] = useState(0);
  const persisted = useRef(""),
    initialized = useRef(false),
    pending = useRef<{ fingerprint: string; operationId: string } | null>(null);
  const editable =
    !!draft &&
    ["draft", "needs-info"].includes(draft.status) &&
    draft.capabilities.includes("edit") &&
    draft.intake.state === "open";
  async function api(
    path: string,
    method = "GET",
    data?: unknown,
    csrfValue = csrf,
  ) {
    const response = await fetch("/api/portal/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-ASOOM-Portal": "1",
        ...(csrfValue ? { "X-ASOOM-CSRF": csrfValue } : {}),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const result = await response.json();
    if (!response.ok) {
      const code = result?.error?.code;
      throw new Error(
        ["CONFLICT", "CLOSED", "STATE", "OPERATION_REUSED"].includes(code)
          ? code
          : "DENIED",
      );
    }
    return result;
  }
  const contentKey = (value: PortalDraftDto) =>
    JSON.stringify({ rawText: value.rawText, lines: value.lines });
  async function load() {
    const result = await api("request");
    setDraft(result);
    persisted.current = contentKey(result);
    return result;
  }
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1)),
      value = params.get("token");
    // Fragment never reaches HTTP; remove both fragment and query before any exchange.
    window.history.replaceState(null, "", window.location.pathname);
    if (value) {
      setToken(value);
      return;
    }
    setBusy(true);
    api("session/resume", "POST", {})
      .then(async (value) => {
        setCsrf(value.csrf);
        await load();
      })
      .catch(() => setMessage("افتح رابط طلبك الخاص أو أدخل رمز الوصول."))
      .finally(() => setBusy(false));
  }, []);
  async function connect() {
    setBusy(true);
    setMessage("");
    try {
      const value = await api("session", "POST", { token, pin: pin || null });
      setCsrf(value.csrf);
      setToken("");
      setPin("");
      await load();
    } catch {
      setMessage("تعذر فتح الطلب. تحقق من الرابط والرمز أو تواصل مع المتجر.");
    } finally {
      setBusy(false);
    }
  }
  async function mutate(kind: "save" | "submit") {
    if (!draft) return;
    if (kind === "submit" && persisted.current !== contentKey(draft)) {
      setMessage("احفظ تعديلات المسودة على الخادم قبل إرسالها للمراجعة.");
      return;
    }
    if (kind === "submit") {
      let queue: UploadQueue | undefined;
      try {
        queue = await UploadQueue.open();
        if (
          (await queue.files(draft.id)).some((f) => f.state !== "confirmed")
        ) {
          setMessage(
            "أكمل رفع الملفات المحلية أو عالج فشلها قبل إرسال الطلب؛ لم يؤكد الخادم حفظها بعد.",
          );
          return;
        }
      } catch {
        setMessage(
          "تعذر فحص المرفقات المحلية؛ لن نرسل الطلب مع نتيجة حفظ مجهولة.",
        );
        return;
      } finally {
        queue?.close();
      }
    }
    setBusy(true);
    setMessage("");
    const data =
      kind === "save"
        ? {
            expectedRevision: draft.revision,
            rawText: draft.rawText,
            lines: draft.lines.map(({ imageIds, ...line }) => line),
          }
        : { expectedRevision: draft.revision };
    const fingerprint = JSON.stringify({ kind, data });
    if (pending.current?.fingerprint !== fingerprint)
      pending.current = { fingerprint, operationId: crypto.randomUUID() };
    try {
      const result = await api(
        kind === "save" ? "request" : "submit",
        kind === "save" ? "PATCH" : "POST",
        { ...data, operationId: pending.current.operationId },
      );
      setDraft(result);
      persisted.current = contentKey(result);
      pending.current = null;
      setMessage(
        kind === "save"
          ? "تم حفظ المسودة على الخادم."
          : "تم إرسال الطلب للمراجعة؛ ليس فاتورة أو تأكيد دفع.",
      );
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "CONFLICT") {
        pending.current = null;
        setMessage("تغير الطلب من جلسة أخرى. حدّث الطلب قبل إعادة التعديل.");
      } else if (code === "CLOSED")
        setMessage("أُغلق الاستقبال. يمكنك متابعة طلبك دون إضافة منتجات.");
      else
        setMessage(
          "لم نتأكد من نجاح العملية. أعد المحاولة؛ لا نعرض حفظًا مؤكدًا دون رد الخادم.",
        );
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (!draft) return;
    let local: UploadQueue | undefined;
    try {
      local = await UploadQueue.open();
      const files = await local.files(draft.id);
      const snapshot = await local.draft(draft.id),
        scratch = await local.scratch(draft.id);
      if (
        (files.some((f) => f.state !== "confirmed") ||
          persisted.current !== contentKey(draft) ||
          !!scratch?.text ||
          (!!snapshot &&
            JSON.stringify({
              rawText: snapshot.rawText,
              lines: snapshot.lines,
            }) !== contentKey(draft))) &&
        !window.confirm(
          "تسجيل الخروج سيحذف الملفات والنصوص المحلية غير المؤكدة لهذا الطلب من الجهاز. هل تريد الخروج والحذف؟",
        )
      ) {
        local.close();
        return;
      }
    } catch {
      if (
        !window.confirm(
          "تعذر فحص النسخ المحلية. قد تبقى بيانات الطلب على هذا الجهاز؛ هل تريد إغلاق جلسة الخادم؟",
        )
      )
        return;
    }
    setBusy(true);
    try {
      await api("session", "DELETE", undefined);
      let cleared = !!local;
      try {
        await local?.clear(draft.id);
      } catch {
        cleared = false;
      }
      setDraft(null);
      setCsrf("");
      setMessage(
        cleared
          ? "أُغلقت جلسة الطلب."
          : "أُغلقت جلسة الخادم، لكن تعذر حذف النسخ المحلية؛ امسح بيانات الموقع على الجهاز المشترك.",
      );
    } catch {
      setMessage("تعذر تأكيد إغلاق الجلسة. اطلب إلغاء الرابط إذا لزم.");
    } finally {
      local?.close();
      setBusy(false);
    }
  }
  const visiblePage = draft
    ? Math.min(linePage, Math.max(0, Math.ceil(draft.lines.length / 20) - 1))
    : 0;
  return (
    <main
      className="customer-portal"
      dir="rtl"
      style={{
        maxWidth: 850,
        margin: "0 auto",
        padding: 20,
        color: "var(--brand-ink)",
        overflowWrap: "anywhere",
      }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <img src={BRAND_MARK} alt="" width={48} height={58} />
        <div>
          <h1>{BRAND_NAME}</h1>
          <p>متابعة طلبك الخاص</p>
        </div>
      </header>
      {message && (
        <p
          role="status"
          style={{ padding: 12, border: "1px solid var(--brand-line)" }}
        >
          {message}
        </p>
      )}
      {!draft ? (
        <section aria-label="دخول الطلب">
          <label>
            رمز الوصول
            <input
              aria-label="رمز الوصول"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <label>
            رمز PIN إن طُلب
            <input
              aria-label="رمز PIN"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
            />
          </label>
          <button disabled={busy || !token} onClick={connect}>
            فتح طلبي
          </button>
        </section>
      ) : (
        <>
          <aside aria-label="قائمة الطلب">
            <button disabled={busy} onClick={logout}>
              إغلاق جلسة الطلب
            </button>
            <button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                load()
                  .then(() => {
                    pending.current = null;
                    setMessage("تم تحديث الطلب.");
                  })
                  .catch(() =>
                    setMessage(
                      "تعذر تحديث الطلب؛ قد تكون صلاحية الرابط انتهت.",
                    ),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              تحديث الطلب
            </button>
          </aside>
          <CustomerRequestSummary
            draft={draft}
            unsaved={persisted.current !== contentKey(draft)}
          />
          <h2>{draft.intake.name}</h2>
          <p>
            حالة الطلب: <span data-testid="request-status">{draft.status}</span>
          </p>
          <p>
            الاستقبال: {draft.intake.state} — الإغلاق: {draft.intake.closesAt}
          </p>
          {draft.imageIds.map((id) => (
            <img
              key={id}
              src={`/api/portal/media/${id}`}
              alt="مرفق الطلب"
              width={100}
              loading="lazy"
            />
          ))}
          <label>
            النص الأصلي
            <textarea
              aria-label="النص الأصلي"
              disabled={!editable || busy}
              value={draft.rawText}
              onChange={(e) => setDraft({ ...draft, rawText: e.target.value })}
            />
          </label>
          <p>{draft.lines.length} بند — المسودة ليست مبيعات أو إثبات تحصيل.</p>
          <BulkIntake
            draft={draft}
            csrf={csrf}
            editable={editable}
            unsaved={persisted.current !== contentKey(draft)}
            onChange={setDraft}
            onUploaded={load}
            onWorking={setBusy}
          />
          {draft.lines.length > 20 && (
            <nav aria-label="صفحات المنتجات">
              <button
                disabled={busy || visiblePage === 0}
                onClick={() => setLinePage(visiblePage - 1)}
              >
                المنتجات السابقة
              </button>
              <span>
                {visiblePage + 1}/{Math.ceil(draft.lines.length / 20)}
              </span>
              <button
                disabled={busy || (visiblePage + 1) * 20 >= draft.lines.length}
                onClick={() => setLinePage(visiblePage + 1)}
              >
                المنتجات التالية
              </button>
            </nav>
          )}
          {draft.lines
            .slice(visiblePage * 20, visiblePage * 20 + 20)
            .map((line, localIndex) => {
              const index = visiblePage * 20 + localIndex;
              return (
                <fieldset
                  key={line.id}
                  style={{
                    minWidth: 0,
                    margin: "16px 0",
                    padding: 12,
                    border: "1px solid var(--brand-line)",
                    background: "var(--brand-surface)",
                  }}
                >
                  <legend>المنتج {index + 1}</legend>
                  {(["name", "details", "size", "color", "sku"] as const).map(
                    (field) => (
                      <label key={field} style={{ display: "block" }}>
                        {
                          {
                            name: "المنتج",
                            details: "التفاصيل",
                            size: "المقاس",
                            color: "اللون",
                            sku: "SKU اختياري",
                          }[field]
                        }
                        <input
                          aria-label={`${field}-${index}`}
                          style={{ maxWidth: "100%", width: "100%" }}
                          disabled={!editable || busy}
                          value={line[field] ?? ""}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              lines: draft.lines.map((x) =>
                                x.id === line.id
                                  ? { ...x, [field]: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        />
                      </label>
                    ),
                  )}
                  <label>
                    الكمية
                    <input
                      aria-label={`quantity-${index}`}
                      type="number"
                      min={1}
                      max={10000}
                      disabled={!editable || busy}
                      value={line.quantity ?? ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          lines: draft.lines.map((x) =>
                            x.id === line.id
                              ? {
                                  ...x,
                                  quantity:
                                    e.target.value === ""
                                      ? null
                                      : Number(e.target.value),
                                }
                              : x,
                          ),
                        })
                      }
                    />
                  </label>
                  <PrivateGallery ids={line.imageIds} />
                  {editable && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          lines: draft.lines.filter((x) => x.id !== line.id),
                        })
                      }
                    >
                      إزالة المنتج {index + 1}
                    </button>
                  )}
                </fieldset>
              );
            })}
          {editable && (
            <>
              <button
                disabled={busy || draft.lines.length >= 100}
                onClick={() =>
                  setDraft({
                    ...draft,
                    lines: [
                      ...draft.lines,
                      {
                        id: crypto.randomUUID(),
                        name: "",
                        quantity: null,
                        imageIds: [],
                      },
                    ],
                  })
                }
              >
                إضافة منتج
              </button>
              <button disabled={busy} onClick={() => mutate("save")}>
                حفظ المسودة
              </button>
            </>
          )}
          {editable && draft.capabilities.includes("submit") && (
            <button
              disabled={busy || !draft.lines.length}
              onClick={() => mutate("submit")}
            >
              إرسال للمراجعة
            </button>
          )}
        </>
      )}
    </main>
  );
}
