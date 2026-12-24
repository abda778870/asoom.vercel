"use client";
import { useEffect, useRef, useState } from "react";
import { Brand } from "./ui";
import { statusLabel, type Status } from "@/lib/domain";
import IntakeProductCard, { type IntakeCard } from "./intake-product-card";
import { createProductReader } from "@/lib/intake/ocr-client";
import { sharedCart, cartKey, cartLineKey } from "@/lib/intake/shared-cart";
import { productIdentity } from "@/lib/intake/product";
type Queued = IntakeCard & {
  done?: boolean;
  saved?: boolean;
  localOrder?: number;
};
type Item = IntakeCard;
type Page = {
  requestId: string;
  customerName: string;
  state: string;
  count: number;
  items: Item[];
  nextCursor: number | null;
  orders?: {
    id: string;
    number: number;
    status: Status;
    approved: boolean;
    total: string;
  }[];
  ordersNextCursor?: number | null;
};
async function queueStore(
  requestId: string,
  mode: "get" | "put" | "delete",
  item?: Queued,
) {
  return new Promise<Queued[]>((resolve, reject) => {
    const open = indexedDB.open("asoom-private-intake-v1", 1);
    open.onupgradeneeded = () =>
      open.result.createObjectStore("queue", { keyPath: "key" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction("queue", mode === "get" ? "readonly" : "readwrite"),
        store = tx.objectStore("queue");
      const req =
        mode === "get"
          ? store.getAll()
          : mode === "put"
            ? store.put({ key: requestId + ":" + item!.id, requestId, item })
            : store.delete(requestId + ":" + item!.id);
      let rows: Queued[] = [];
      req.onsuccess = () => {
        if (mode === "get")
          rows = (req.result as { requestId: string; item: Queued }[])
            .filter((r) => r.requestId === requestId)
            .map((r) => r.item)
            .sort((a, b) => (a.localOrder || 0) - (b.localOrder || 0));
      };
      tx.oncomplete = () => {
        db.close();
        resolve(rows);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
export default function CustomerIntake() {
  const [data, setData] = useState<Page | null>(null),
    [message, setMessage] = useState(""),
    [progress, setProgress] = useState(""),
    [queued, setQueued] = useState(0),
    [busy, setBusy] = useState(false);
  const [contactName, setContactName] = useState(""),
    [phone, setPhone] = useState("");
  const [photos, setPhotos] = useState(0),
    [links, setLinks] = useState(""),
    [adding, setAdding] = useState(false),
    [sending, setSending] = useState(false),
    [ready, setReady] = useState(false);
  const linkCount = links.split(/\r?\n/).filter((line) => line.trim()).length;
  const selected = photos + linkCount;
  const locked = !ready || adding || sending;
  const csrf = useRef(""),
    requestId = useRef(""),
    working = useRef(false),
    started = useRef(false),
    paused = useRef(false);
  const queue = useRef<Queued[]>([]);
  const [cards, setCards] = useState<Queued[]>([]),
    [reading, setReading] = useState(""),
    [ocrBusy, setOcrBusy] = useState(false);
  const refreshCards = () => {
    setCards([...queue.current]);
    setQueued(queue.current.filter((i) => !i.done).length);
  };
  const persistence = useRef(Promise.resolve());
  const readerAbort = useRef<AbortController | null>(null);
  const [localPending, setLocalPending] = useState(0);
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (localPending || busy || ocrBusy || selected || adding || sending) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [localPending, busy, ocrBusy, selected, adding, sending]);
  function updateCard(item: Queued) {
    queue.current = queue.current.map((i) => (i.id === item.id ? item : i));
    refreshCards();
    setLocalPending((n) => n + 1);
    persistence.current = persistence.current
      .then(() => queueStore(requestId.current, "put", item))
      .then(() => {})
      .catch(() => {
        setMessage(
          "تعذر الحفظ على الجهاز؛ أبقي هذه الصفحة مفتوحة وأعيدي المحاولة.",
        );
      })
      .finally(() => setLocalPending((n) => Math.max(0, n - 1)));
  }
  async function readCards(items: Queued[]) {
    if (ocrBusy || working.current) return;
    setOcrBusy(true);
    const controller = new AbortController();
    readerAbort.current = controller;
    let reader: Awaited<ReturnType<typeof createProductReader>> | undefined;
    try {
      setProgress("تجهيز قارئ الصور المحلي؛ التحميل الأول قد يستغرق وقتًا.");
      reader = await createProductReader(
        (f) => setProgress(`قراءة الصورة ${Math.round(f * 100)}%`),
        controller.signal,
      );
      for (let n = 0; n < items.length; n++) {
        const item = items[n];
        if (controller.signal.aborted) break;
        if (!item.file) continue;
        setReading(item.id);
        setProgress(`قراءة المنتج ${n + 1} من ${items.length}`);
        try {
          const result = await reader.read(item.file);
          const current = queue.current.find((i) => i.id === item.id);
          if (!current) continue;
          updateCard({
            ...current,
            ...Object.fromEntries(
              Object.entries(result).filter(
                ([k, v]) =>
                  k === "extraction" ||
                  (((k !== "referencePrice" && k !== "referenceCurrency") ||
                    (!current.referencePrice && !current.referenceCurrency)) &&
                    !current[k as keyof Queued] &&
                    v),
              ),
            ),
          });
        } catch {
          if (controller.signal.aborted) break;
          setMessage(
            "تعذرت قراءة إحدى الصور؛ يمكنك كتابة بياناتها يدويًا أو إعادة المحاولة.",
          );
        }
      }
      setProgress(
        controller.signal.aborted
          ? "توقفت القراءة. بقيت الصور والبيانات محفوظة للمراجعة."
          : "انتهت قراءة الصور. راجعي المقاس واللون والأسعار المحتملة قبل الحفظ.",
      );
    } catch {
      setMessage(
        "لم يجهز قارئ الصور. أعيدي المحاولة عند توفر الاتصال لتحميل الملفات المحلية، أو أدخلي البيانات يدويًا.",
      );
    } finally {
      await reader?.close();
      readerAbort.current = null;
      setReading("");
      setOcrBusy(false);
    }
  }
  async function api<T>(
    path: string,
    method = "GET",
    value?: unknown,
  ): Promise<T> {
    const r = await fetch("/api/operations/intake/customer/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "X-ASOOM-CSRF": csrf.current,
        ...(value instanceof Blob
          ? {}
          : { "Content-Type": "application/json" }),
      },
      ...(value === undefined
        ? {}
        : { body: value instanceof Blob ? value : JSON.stringify(value) }),
    });
    const p = await r.json();
    if (!r.ok && p.error === "DUPLICATE_CART_PRODUCT")
      throw Error(
        "هذه القطعة محفوظة. عدّلي كميتها أو اختاري مقاسًا أو لونًا آخر.",
      );
    if (!r.ok && p.error === "INVALID_SHARED_CART")
      throw Error("راجعي رابط مشاركة السلة من شي إن.");
    if (!r.ok) throw Error(p.error || "تعذر تأكيد الحفظ.");
    return p;
  }
  async function load(cursor?: number, ordersCursor?: number) {
    const params = new URLSearchParams();
    if (cursor) params.set("cursor", String(cursor));
    if (ordersCursor) params.set("ordersCursor", String(ordersCursor));
    const p = await api<Page>("request" + (params.size ? "?" + params : ""));
    setData(p);
    return p;
  }
  async function processQueue() {
    if (working.current || ocrBusy) return;
    const lines = new Set<string>();
    for (const item of queue.current.filter((i) => !i.done)) {
      if (sharedCart(item.url)) {
        setMessage("أضيفي رابط السلة في مربع الروابط الرئيسي.");
        return;
      }
      if (!item.cartUrl) continue;
      const key = cartLineKey(item);
      if (
        !key &&
        ![...queue.current, ...(data?.items ?? [])].some(
          (i) =>
            i.id !== item.id && cartKey(i.cartUrl) === cartKey(item.cartUrl),
        )
      )
        continue;
      if (!key) {
        setMessage("أدخلي اسم كل منتج في السلة المشتركة.");
        return;
      }
      if (
        lines.has(key) ||
        data?.items.some(
          (i) =>
            i.id !== item.id &&
            cartLineKey(i) === key &&
            !queue.current.some((q) => q.id === i.id),
        )
      ) {
        setMessage("منتج مكرر في السلة. عدّلي الكمية أو حددي المقاس واللون.");
        return;
      }
      lines.add(key);
    }
    if (
      queue.current.some(
        (i) =>
          !i.done &&
          (!Number.isSafeInteger(i.quantity) ||
            i.quantity < 1 ||
            i.quantity > 1000000 ||
            (i.url && !productIdentity(i.url)) ||
            (!i.file && !i.url && !i.cartUrl && !i.imageUrl)),
      )
    ) {
      setMessage("راجعي رابط وكمية كل منتج قبل الحفظ.");
      return;
    }
    working.current = true;
    paused.current = false;
    setBusy(true);
    setMessage("");
    try {
      await persistence.current;
      for (const item of queue.current) {
        if (item.done) continue;
        if (paused.current) break;
        let uploadId = "";
        if (item.file) {
          uploadId = item.id;
          setProgress("تجهيز " + item.file.name);
          const bytes = await item.file.arrayBuffer(),
            digest = Array.from(
              new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
            )
              .map((b) => b.toString(16).padStart(2, "0"))
              .join("");
          const init = await api<{
            ready: boolean;
            received: number[];
            chunkSize: number;
          }>("upload/init", "POST", {
            id: uploadId,
            size: item.file.size,
            sha256: digest,
          });
          if (!init.ready) {
            for (
              let idx = 0;
              idx < Math.ceil(item.file.size / init.chunkSize);
              idx++
            ) {
              if (paused.current) break;
              if (init.received.includes(idx)) continue;
              await api(
                "upload/" + uploadId + "/chunk/" + idx,
                "PUT",
                item.file.slice(
                  idx * init.chunkSize,
                  (idx + 1) * init.chunkSize,
                ),
              );
              setProgress(
                `${item.file.name} — حفظ الخادم الجزء ${idx + 1} من ${Math.ceil(item.file.size / init.chunkSize)}`,
              );
            }
            if (paused.current) break;
            await api("upload/complete", "POST", { id: uploadId });
          }
          setProgress(
            "تأكيد الأرشفة الدائمة في تليجرام قبل إزالة الملف المؤقت…",
          );
          await api("upload/archive", "POST", { id: uploadId });
        }
        await api(
          item.saved ? "item/" + item.id : "item",
          item.saved ? "PUT" : "POST",
          {
            ...item,
            file: undefined,
            expectedRevision: item.revision || 0,
            id: item.id,
            uploadId,
            url: item.url,
            quantity: item.quantity,
            note: item.note,
          },
        );
        item.done = true;
        await queueStore(requestId.current, "delete", item);
        queue.current = queue.current.filter((i) => i.id !== item.id);
        refreshCards();
        setProgress("أكد الخادم حفظ المنتج.");
      }
      queue.current = queue.current.filter((i) => !i.done);
      refreshCards();
      await load();
      setMessage(
        paused.current
          ? "توقف الرفع؛ الأجزاء المؤكدة محفوظة."
          : "حُفظت العناصر على الخادم. يمكنك إضافة المزيد أو إرسال الطلب للإدارة.",
      );
    } catch (e) {
      setMessage(
        (e as Error).message +
          " — توقفت المحاولة. اضغطي استكمال؛ لا تعيدي اختيار الصور.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    history.replaceState(null, "", location.pathname);
    (async () => {
      if (token)
        try {
          await api("exchange", "POST", { token });
        } catch {
          /* Existing same-device session can resume after a previously used link. */
        }
      const session = await api<{ csrf: string; requestId: string }>("session");
      csrf.current = session.csrf;
      requestId.current = session.requestId;
      const page = await load();
      setContactName(page.customerName);
      queue.current = await queueStore(session.requestId, "get");
      refreshCards();
      setReady(true);
      if (page.state === "draft" && queue.current.length)
        setMessage("استعدنا مسودتك من هذا الجهاز. راجعيها ثم استكملي الحفظ.");
    })().catch(() =>
      setMessage(
        "افتحي رابطك الخاص من الإدارة. عند انتهاء الجلسة اطلبي رابط استكمال جديدًا.",
      ),
    );
    return () => {
      paused.current = true;
      readerAbort.current?.abort();
    };
  }, []);
  const watching =
    data &&
    data.state !== "draft" &&
    !data.ordersNextCursor &&
    (data.orders?.length ?? 0) < 25;
  useEffect(() => {
    if (!watching || busy) return;
    const controller = new AbortController();
    let loading = false;
    const refresh = async () => {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const result = await api<Page>("request");
        if (
          !controller.signal.aborted &&
          result.requestId === requestId.current
        )
          setData(result);
      } catch {
        /* Manual refresh retains the last confirmed status. */
      } finally {
        loading = false;
      }
    };
    const timer = setInterval(refresh, 45000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [watching, busy]);
  async function another(cartUrl: string) {
    if (busy || locked || ocrBusy) return;
    setAdding(true);
    try {
      await add([
        { id: crypto.randomUUID(), cartUrl, url: "", note: "", quantity: 1 },
      ]);
    } finally {
      setAdding(false);
    }
  }
  async function add(items: Queued[]) {
    let stored = 0;
    try {
      let localOrder = queue.current.reduce(
        (max, i) => Math.max(max, (i.localOrder || 0) + 1),
        Date.now(),
      );
      for (const item of items) {
        item.localOrder = localOrder++;
        if (item.file && item.file.size > 20 * 1024 * 1024)
          throw Error(
            "الصورة أكبر من 20MB؛ اختاري نسخة أصغر. لا يوجد حد إجمالي لعدد المنتجات.",
          );
        await queueStore(requestId.current, "put", item);
        queue.current.push(item);
        stored++;
        setQueued((q) => q + 1);
      }
      refreshCards();
      return items.length;
    } catch (e) {
      refreshCards();
      setMessage(
        "تعذر حفظ بعض العناصر على الجهاز: " +
          (e as Error).message +
          " . العناصر المحفوظة متاحة للاستكمال.",
      );
      return stored;
    }
  }
  return (
    <main
      className="customer-portal"
      style={{ maxWidth: 850, margin: "auto", padding: 20 }}
    >
      <Brand />
      <h1>طلبك الخاص</h1>
      <p>
        أهلاً بك في ASOOM WORLDS. هذا رابط طلبك الخاص؛ لا تشاركيه مع الآخرين.
      </p>
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          <h2>{data.customerName}</h2>
          <p>
            {data.count} منتجًا محفوظًا ·{" "}
            {data.state === "draft"
              ? "مسودة قابلة للاستكمال"
              : "استلمت الإدارة الطلب"}
          </p>
          {data.state !== "draft" && (
            <section className="customer-request-summary">
              <h2>فواتيرك ومتابعة الشراء والشحن</h2>
              <div aria-live="polite">
                {data.orders
                  ?.filter((o) => o.approved)
                  .map((o) => (
                    <p className="invoice-ready" key={o.id}>
                      فاتورة الطلب AS-{o.number} جاهزة · {statusLabel[o.status]}
                    </p>
                  ))}
              </div>
              <button className="btn secondary" onClick={() => void load()}>
                تحديث حالة الطلب
              </button>
              {!data.orders?.length && (
                <p>
                  طلبك لدى الإدارة للمراجعة. تظهر الفواتير هنا بعد تسجيل
                  المنتجات واعتمادها.
                </p>
              )}
              {data.orders?.map((o) => (
                <article className="intake-reference" key={o.id}>
                  <h3>طلب #AS-{o.number}</h3>
                  <p>
                    {statusLabel[o.status]} ·{" "}
                    {o.approved ? "فاتورة معتمدة" : "قيد المراجعة"} · {o.total}
                  </p>
                  <button
                    className="btn primary"
                    disabled={busy || !o.approved}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const result = await api<{ path: string }>(
                          "open-order",
                          "POST",
                          { orderId: o.id },
                        );
                        if (result.path !== "/development/request")
                          throw Error("تعذر مطابقة المسار الآمن.");
                        location.assign(result.path);
                      } catch (e) {
                        setMessage((e as Error).message);
                        setBusy(false);
                      }
                    }}
                  >
                    الفاتورة والمدفوعات والشحن
                  </button>
                </article>
              ))}
              {data.ordersNextCursor && (
                <button
                  className="btn secondary"
                  onClick={() => void load(undefined, data.ordersNextCursor!)}
                >
                  المزيد من الفواتير
                </button>
              )}
            </section>
          )}
          {data.state === "draft" && (
            <section className="customer-request-summary">
              <details className="contact-fields">
                <summary>
                  بيانات التواصل · {contactName || "الاسم والهاتف"}
                </summary>
                <label>
                  الاسم
                  <input
                    autoComplete="name"
                    maxLength={100}
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                  />
                </label>
                <label>
                  رقم الهاتف
                  <input
                    type="tel"
                    dir="ltr"
                    autoComplete="tel"
                    maxLength={25}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </label>
                <small>اتركي الرقم فارغًا لاستخدام رقمك المسجّل.</small>
              </details>
              <ol className="intake-steps">
                {["إضافة المنتجات", "مراجعة وحفظ", "إرسال الطلب"].map(
                  (label, i) => (
                    <li
                      key={label}
                      aria-current={
                        i ===
                        (selected || adding
                          ? 0
                          : queued
                            ? 1
                            : data.count
                              ? 2
                              : 0)
                          ? "step"
                          : undefined
                      }
                    >
                      {label}
                    </li>
                  ),
                )}
              </ol>
              <h2>أضيفي سلة شي إن أو روابط أو صورًا</h2>
              <p>
                يكفي لصق رابط السلة وحده. سنراجع القطع قبل إصدار الفاتورة. يمكنك
                الجمع بين السلال والمنتجات المنفردة.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (locked || busy || ocrBusy) return;
                  const form = e.currentTarget,
                    fd = new FormData(form),
                    files = (fd.getAll("photos") as File[]).filter(
                      (f) => f.size,
                    ),
                    links = String(fd.get("links") || "")
                      .split(/\r?\n/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                  if (!files.length && !links.length) return;
                  const known = new Set(
                    [...queue.current, ...data.items]
                      .map((i) => cartKey(i.cartUrl))
                      .filter(Boolean),
                  );
                  const fresh = links.filter((url) => {
                    const id = cartKey(url);
                    if (!id) return true;
                    if (known.has(id)) return false;
                    known.add(id);
                    return true;
                  });
                  if (fresh.length !== links.length)
                    setMessage(
                      "السلة موجودة. استخدمي «منتج آخر من السلة» لإضافة قطعها.",
                    );
                  const items: Queued[] = [
                    ...files.map((file) => ({
                      id: crypto.randomUUID(),
                      file,
                      url: "",
                      note: "",
                      quantity: 1,
                    })),
                    ...fresh.map((url) => ({
                      id: crypto.randomUUID(),
                      url: sharedCart(url) ? "" : url,
                      cartUrl: sharedCart(url) || undefined,
                      note: "",
                      quantity: 1,
                    })),
                  ];
                  setAdding(true);
                  setProgress("");
                  try {
                    for (const item of items) {
                      if (
                        !item.url ||
                        productIdentity(item.url)?.supplier !== "SHEIN"
                      )
                        continue;
                      setProgress("جارٍ جلب بيانات المنتج…");
                      try {
                        const {
                          jpeg,
                          name,
                          sku,
                          referencePrice,
                          referenceCurrency,
                        } = await api<Partial<IntakeCard> & { jpeg?: string }>(
                          "lookup",
                          "POST",
                          { url: item.url },
                        );
                        if (jpeg)
                          item.file = new File(
                            [
                              Uint8Array.from(atob(jpeg), (c) =>
                                c.charCodeAt(0),
                              ),
                            ],
                            "shein.jpg",
                            { type: "image/jpeg" },
                          );
                        Object.assign(item, {
                          name,
                          sku,
                          referencePrice,
                          referenceCurrency,
                        });
                      } catch {
                        /* Link remains usable for manual review. */
                      }
                    }
                    setProgress("");
                    const count = await add(items);
                    const accepted = items.slice(0, count);
                    if (count === items.length) {
                      form.reset();
                      setPhotos(0);
                      setLinks("");
                    } else if (count > 0) {
                      const remaining = items.slice(count);
                      const transfer = new DataTransfer();
                      remaining.forEach((i) => {
                        if (i.file && !i.url) transfer.items.add(i.file);
                      });
                      (
                        form.elements.namedItem("photos") as HTMLInputElement
                      ).files = transfer.files;
                      setPhotos(transfer.files.length);
                      setLinks(
                        remaining
                          .filter((i) => i.url || i.cartUrl)
                          .map((i) => i.cartUrl || i.url)
                          .join("\n"),
                      );
                    }
                    const images = accepted.filter((i) => i.file && !i.url);
                    if (images.length) void readCards(images);
                  } finally {
                    setAdding(false);
                  }
                }}
              >
                <label>
                  صور المنتجات
                  <input
                    name="photos"
                    onChange={(e) =>
                      setPhotos(e.currentTarget.files?.length || 0)
                    }
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                    multiple
                    disabled={busy || ocrBusy || locked}
                  />
                </label>
                <label>
                  روابط السلال والمنتجات — رابط في كل سطر
                  <textarea
                    dir="ltr"
                    placeholder="https://…"
                    name="links"
                    value={links}
                    onPaste={(e) => {
                      if (links.trim()) return;
                      const urls = e.clipboardData
                        .getData("text/plain")
                        .match(/https:\/\/[^\s]+/gi);
                      if (
                        urls?.length !== 1 ||
                        productIdentity(urls[0])?.supplier !== "SHEIN"
                      )
                        return;
                      const input = e.currentTarget;
                      e.preventDefault();
                      setLinks(urls[0]);
                      if (photos) return;
                      requestAnimationFrame(() => {
                        if (input.value === urls[0] && !input.disabled)
                          input.form?.requestSubmit();
                      });
                    }}
                    onChange={(e) => setLinks(e.target.value)}
                    rows={2}
                    disabled={busy || ocrBusy || locked}
                  />
                </label>
                {selected > 0 && (
                  <div className="intake-next" role="status">
                    <strong>
                      الصور {photos} · الروابط {linkCount}
                    </strong>
                    <span>
                      لم تُضف إلى المسودة بعد. اضغطي «إضافة للمراجعة» قبل
                      الإرسال.
                    </span>
                    {photos > 0 && linkCount > 0 && (
                      <span>
                        ستظهر {selected} بطاقات منفصلة. لنفس المنتج، أضيفي
                        الرابط داخل بطاقة الصورة.
                      </span>
                    )}
                  </div>
                )}
                <button
                  className="btn primary"
                  disabled={!selected || busy || ocrBusy || locked}
                >
                  إضافة للمراجعة
                </button>
              </form>
              {cards.length > 0 && (
                <p role="status">
                  {localPending
                    ? "جارٍ حفظ المسودة على الجهاز…"
                    : "المسودة محفوظة على هذا الجهاز"}
                </p>
              )}
              {cards.map((item, index) => (
                <IntakeProductCard
                  csrf={csrf.current}
                  key={item.id}
                  item={item}
                  onAnother={another}
                  onPhoto={
                    !item.saved
                      ? (file) => {
                          const next = { ...item, file };
                          updateCard(next);
                          void readCards([next]);
                        }
                      : undefined
                  }
                  index={index}
                  disabled={busy || ocrBusy || locked}
                  onChange={updateCard}
                  onRemoveLabel={
                    item.saved ? "إلغاء التعديل" : "حذف من المسودة"
                  }
                  onRemove={async () => {
                    await persistence.current;
                    await queueStore(requestId.current, "delete", item);
                    queue.current = queue.current.filter(
                      (i) => i.id !== item.id,
                    );
                    refreshCards();
                  }}
                  onRead={() => void readCards([item])}
                  reading={reading === item.id}
                />
              ))}
              {ocrBusy && (
                <button
                  className="btn secondary"
                  onClick={() => readerAbort.current?.abort()}
                >
                  إيقاف القراءة مع حفظ المسودة
                </button>
              )}
              {(queued > 0 || data.count > 0 || !!progress) && (
                <div aria-live="polite" className="intake-next">
                  <strong>
                    المحفوظ في الطلب {data.count} · بانتظار الحفظ {queued}
                  </strong>
                  {progress && <span>{progress}</span>}
                  <span>
                    {!ready
                      ? "جارٍ استعادة المسودة…"
                      : adding
                        ? "جارٍ إضافة المنتجات…"
                        : sending
                          ? "جارٍ إرسال طلبك…"
                          : selected
                            ? "أضيفي الصور أو الروابط المحددة للمراجعة أولًا."
                            : queued
                              ? "راجعي الكمية والمقاس واللون ثم احفظي المنتجات."
                              : data.count
                                ? "تم الحفظ. أرسلي الطلب للإدارة عند اكتمال اختياراتك."
                                : "اختاري صورة أو الصقي رابط منتج للبدء."}
                  </span>
                </div>
              )}
              {busy ? (
                <button
                  className="btn secondary"
                  onClick={() => {
                    paused.current = true;
                  }}
                >
                  إيقاف بعد الجزء الجاري
                </button>
              ) : (
                queued > 0 && (
                  <button
                    className="btn secondary"
                    disabled={ocrBusy || locked || localPending > 0}
                    onClick={() => void processQueue()}
                  >
                    حفظ المنتجات المراجعة / استكمال الرفع
                  </button>
                )
              )}
              <button
                className="btn primary"
                disabled={
                  locked ||
                  selected > 0 ||
                  localPending > 0 ||
                  busy ||
                  ocrBusy ||
                  queued > 0 ||
                  data.count === 0
                }
                onClick={async () => {
                  setSending(true);
                  try {
                    const r = await api<{ message: string }>(
                      "submit",
                      "POST",
                      phone.trim()
                        ? { contact: { name: contactName, phone } }
                        : {},
                    );
                    setMessage(r.message);
                    await load();
                  } catch (e) {
                    setMessage((e as Error).message);
                  } finally {
                    setSending(false);
                  }
                }}
              >
                إرسال الطلب للإدارة للمراجعة
              </button>
            </section>
          )}
          {(data.count > 0 || data.items.length > 0) && (
            <section className="customer-request-summary">
              <h2>منتجات محفوظة {data.count > 25 && "— 25 في الصفحة"}</h2>
              {data.items
                .filter((i) => !cards.some((c) => c.id === i.id))
                .map((i, index) => (
                  <IntakeProductCard
                    key={i.id}
                    csrf={data.state === "draft" ? csrf.current : undefined}
                    item={i}
                    onAnother={data.state === "draft" ? another : undefined}
                    index={index}
                    saved
                    onRemove={
                      data.state === "draft"
                        ? async () => {
                            if (
                              !window.confirm("حذف هذا المنتج من مسودة الطلب؟")
                            )
                              return;
                            setBusy(true);
                            try {
                              await api("item/" + i.id, "DELETE", {
                                expectedRevision: i.revision || 0,
                              });
                              await load();
                            } catch (e) {
                              setMessage((e as Error).message);
                            } finally {
                              setBusy(false);
                            }
                          }
                        : undefined
                    }
                    disabled={
                      data.state !== "draft" || busy || ocrBusy || locked
                    }
                    onChange={(item) => {
                      const edit = { ...item, saved: true };
                      queue.current.push(edit);
                      updateCard(edit);
                    }}
                  />
                ))}
              {(data.count > 25 || data.nextCursor || !data.items.length) && (
                <button className="btn secondary" onClick={() => void load()}>
                  الصفحة الأولى
                </button>
              )}
              {data.nextCursor && (
                <button
                  className="btn secondary"
                  onClick={() => void load(data.nextCursor!)}
                >
                  الصفحة التالية
                </button>
              )}
            </section>
          )}
          <button
            className="btn secondary"
            disabled={busy || ocrBusy || sending || adding}
            onClick={async () => {
              if (
                selected &&
                !window.confirm(
                  "لم تضيفي اختياراتك الأخيرة للمسودة. هل تريدين الخروج دون إضافتها؟",
                )
              )
                return;
              await persistence.current;
              await api("logout", "POST", {});
              setPhotos(0);
              setLinks("");
              setData(null);
              setMessage(
                "أغلقت الجلسة. الملفات المعلقة غير المرسلة تبقى على جهازك فقط.",
              );
            }}
          >
            إغلاق الجلسة الخاصة
          </button>
        </>
      )}
    </main>
  );
}
