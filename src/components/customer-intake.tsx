"use client";
import { useEffect, useRef, useState } from "react";
import { Brand } from "./ui";
type Queued = {
  id: string;
  file?: File;
  url: string;
  note: string;
  quantity: number;
  done?: boolean;
};
type Item = {
  id: string;
  imageUrl?: string;
  url: string;
  note: string;
  quantity: number;
};
type Page = {
  requestId: string;
  customerName: string;
  state: string;
  count: number;
  items: Item[];
  nextCursor: number | null;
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
            .map((r) => r.item);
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
  const csrf = useRef(""),
    requestId = useRef(""),
    working = useRef(false),
    started = useRef(false),
    paused = useRef(false);
  const queue = useRef<Queued[]>([]);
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
    if (!r.ok) throw Error(p.error || "تعذر تأكيد الحفظ.");
    return p;
  }
  async function load(cursor?: number) {
    const p = await api<Page>("request" + (cursor ? "?cursor=" + cursor : ""));
    setData(p);
    return p;
  }
  async function processQueue() {
    if (working.current) return;
    working.current = true;
    paused.current = false;
    setBusy(true);
    setMessage("");
    try {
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
        }
        await api("item", "POST", {
          id: item.id,
          uploadId,
          url: item.url,
          quantity: item.quantity,
          note: item.note,
        });
        item.done = true;
        await queueStore(requestId.current, "delete", item);
        setQueued((q) => Math.max(0, q - 1));
        setProgress("أكد الخادم حفظ المنتج.");
      }
      queue.current = queue.current.filter((i) => !i.done);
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
      queue.current = await queueStore(session.requestId, "get");
      setQueued(queue.current.length);
      if (page.state === "draft" && queue.current.length) await processQueue();
    })().catch(() =>
      setMessage(
        "افتحي رابطك الخاص من الإدارة. عند انتهاء الجلسة اطلبي رابط استكمال جديدًا.",
      ),
    );
    return () => {
      paused.current = true;
    };
  }, []);
  async function add(items: Queued[]) {
    try {
      for (const item of items) {
        if (item.file && item.file.size > 20 * 1024 * 1024)
          throw Error(
            "الصورة أكبر من 20MB؛ اختاري نسخة أصغر. لا يوجد حد إجمالي لعدد المنتجات.",
          );
        await queueStore(requestId.current, "put", item);
        queue.current.push(item);
        setQueued((q) => q + 1);
      }
      await processQueue();
    } catch (e) {
      setMessage(
        "تعذر حفظ بعض العناصر على الجهاز: " +
          (e as Error).message +
          " . العناصر المحفوظة متاحة للاستكمال.",
      );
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
        بوابة العميلة فقط — ليست لوحة الإدارة. معاينة معزولة؛ استخدمي بيانات
        تجريبية.
      </p>
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          <h2>{data.customerName}</h2>
          <p>
            حفظ الخادم {data.count} منتجًا ·{" "}
            {data.state === "draft"
              ? "مسودة قابلة للاستكمال"
              : "استلمت الإدارة الطلب"}
          </p>
          {data.state === "draft" && (
            <section className="customer-request-summary">
              <h2>أضيفي صورًا أو روابط أو الاثنين معًا</h2>
              <p>
                لا حد إجمالي ثابت للمنتجات. نعالج الصور واحدة تلو الأخرى بأجزاء
                مؤكدة. الحفظ التلقائي على الخادم؛ تبقى الملفات المعلقة في هذا
                المتصفح إلى أن يؤكد حفظها. لا تغلقي المتصفح قبل تأكيد الحفظ على
                الجهاز. لا يوجد رفع في الخلفية بعد إغلاقه.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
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
                  const items: Queued[] = [];
                  for (let i = 0; i < Math.max(files.length, links.length); i++)
                    items.push({
                      id: crypto.randomUUID(),
                      file: files[i],
                      url: links[i] || "",
                      note: String(fd.get("note") || ""),
                      quantity: Number(fd.get("quantity") || 1),
                    });
                  form.reset();
                  await add(items);
                }}
              >
                <label>
                  صور المنتجات
                  <input
                    name="photos"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                    multiple
                    disabled={busy}
                  />
                </label>
                <label>
                  روابط المنتجات — رابط في كل سطر
                  <textarea name="links" rows={4} disabled={busy} />
                </label>
                <label>
                  ملاحظات المقاس واللون
                  <textarea name="note" maxLength={2000} disabled={busy} />
                </label>
                <label>
                  الكمية لكل منتج
                  <input
                    name="quantity"
                    type="number"
                    min={1}
                    max={1000000}
                    defaultValue={1}
                    disabled={busy}
                  />
                </label>
                <button className="btn primary" disabled={busy}>
                  إضافة وحفظ تلقائي
                </button>
              </form>
              <p aria-live="polite">
                {progress} · {queued} بانتظار تأكيد الحفظ
              </p>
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
                    onClick={() => void processQueue()}
                  >
                    استكمال الرفع المحفوظ
                  </button>
                )
              )}
              <button
                className="btn primary"
                disabled={busy || queued > 0 || data.count === 0}
                onClick={async () => {
                  try {
                    const r = await api<{ message: string }>(
                      "submit",
                      "POST",
                      {},
                    );
                    setMessage(r.message);
                    await load();
                  } catch (e) {
                    setMessage((e as Error).message);
                  }
                }}
              >
                إرسال الطلب للإدارة للمراجعة
              </button>
            </section>
          )}
          <section className="customer-request-summary">
            <h2>منتجات محفوظة — 25 في الصفحة</h2>
            {data.items.map((i) => (
              <article key={i.id}>
                {i.imageUrl && (
                  <img
                    src={i.imageUrl}
                    alt="صورة المنتج المحفوظة"
                    style={{ maxWidth: "100%", width: 180 }}
                  />
                )}
                {i.url && (
                  <p>
                    <a href={i.url} target="_blank" rel="noreferrer noopener">
                      رابط المنتج
                    </a>
                  </p>
                )}
                <p>
                  {i.note} · الكمية {i.quantity}
                </p>
              </article>
            ))}
            <button className="btn secondary" onClick={() => void load()}>
              الصفحة الأولى
            </button>
            {data.nextCursor && (
              <button
                className="btn secondary"
                onClick={() => void load(data.nextCursor!)}
              >
                الصفحة التالية
              </button>
            )}
          </section>
          <button
            className="btn secondary"
            disabled={busy}
            onClick={async () => {
              await api("logout", "POST", {});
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
