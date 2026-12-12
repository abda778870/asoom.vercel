"use client";
import { useEffect, useRef, useState } from "react";
import type { PortalDraftDto } from "@/lib/v2/portal-http";
import {
  UploadQueue,
  queueFiles,
  resumeQueue,
  type LocalFile,
  type LocalDraft,
} from "@/lib/v2/upload-queue";
import {
  previewBulkText,
  intakeCounters,
  type TextCandidate,
} from "@/lib/v2/bulk-input";
export default function BulkIntake({
  draft,
  csrf,
  editable,
  unsaved,
  onChange,
  onUploaded,
  onWorking,
}: {
  draft: PortalDraftDto;
  csrf: string;
  editable: boolean;
  unsaved: boolean;
  onChange: (d: PortalDraftDto) => void;
  onUploaded: () => Promise<unknown>;
  onWorking: (value: boolean) => void;
}) {
  const [queue, setQueue] = useState<UploadQueue | null>(null),
    [files, setFiles] = useState<LocalFile[]>([]),
    [message, setMessage] = useState(""),
    [lineId, setLineId] = useState(""),
    [text, setText] = useState(""),
    [preview, setPreview] = useState<TextCandidate[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [running, setRunning] = useState(false),
    [recovery, setRecovery] = useState<LocalDraft | null>(null),
    [ready, setReady] = useState(false);
  const controller = useRef<AbortController | null>(null),
    active = useRef(true);
  const content = (d: Pick<PortalDraftDto, "rawText" | "lines"> | LocalDraft) =>
    JSON.stringify({ rawText: d.rawText, lines: d.lines });
  useEffect(() => {
    active.current = true;
    let store: UploadQueue | undefined;
    UploadQueue.open()
      .then(async (q) => {
        store = q;
        if (!active.current) {
          q.close();
          return;
        }
        setQueue(q);
        const [local, list, scratch] = await Promise.all([
          q.draft(draft.id),
          q.files(draft.id),
          q.scratch(draft.id),
        ]);
        if (!active.current) return;
        setFiles(list);
        setText(scratch?.text || "");
        if (local && content(local) !== content(draft)) setRecovery(local);
        setReady(true);
      })
      .catch(() => {
        if (active.current) {
          setQueue(null);
          setReady(true);
          setMessage(
            "التخزين المحلي غير متاح أو ممتلئ. لا تغلق الصفحة قبل حفظ النص على الخادم؛ الرفع المستديم متوقف.",
          );
        }
      });
    return () => {
      active.current = false;
      controller.current?.abort();
      store?.close();
    };
  }, [draft.id]);
  useEffect(() => {
    if (queue && ready && !recovery) {
      queue
        .saveDraft({
          requestId: draft.id,
          revision: draft.revision,
          rawText: draft.rawText,
          lines: draft.lines,
        })
        .catch(() =>
          setMessage(
            "فشل حفظ النسخة المحلية؛ لا يوجد ضمان استكمال بعد إغلاق المتصفح. احفظ النص على الخادم.",
          ),
        );
    }
  }, [draft, queue, ready, recovery, unsaved]);
  useEffect(() => {
    if (queue && ready)
      queue
        .saveScratch(draft.id, text)
        .catch(() =>
          setMessage(
            "فشل حفظ النص غير المعتمد محلياً؛ أبق الصفحة مفتوحة أو انسخ النص قبل الإغلاق.",
          ),
        );
  }, [queue, ready, text, draft.id]);
  async function refreshFiles() {
    if (queue && active.current) setFiles(await queue.files(draft.id));
  }
  async function enqueue(input: HTMLInputElement) {
    if (!queue || !lineId) return;
    setRunning(true);
    onWorking(true);
    try {
      await queueFiles(queue, draft.id, lineId, Array.from(input.files || []));
      await refreshFiles();
      setMessage(
        "أُضيفت الملفات إلى طابور الجهاز فقط، وليست محفوظة على الخادم.",
      );
    } catch {
      setMessage(
        "لم تُضف الدفعة محلياً. تحقق من المساحة وحد100 صورة و100MiB، وPNG/JPEG حتى2MiB للملف. لا ضغط أو حذف صامت.",
      );
    } finally {
      input.value = "";
      setRunning(false);
      onWorking(false);
    }
  }
  async function upload() {
    if (!queue || running) return;
    setRunning(true);
    onWorking(true);
    setMessage("");
    controller.current = new AbortController();
    async function request(path: string, data: unknown, binary = false) {
      const response = await fetch("/api/portal/uploads" + path, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": binary
            ? (data as LocalFile).mime
            : "application/json",
          "X-ASOOM-CSRF": csrf,
          "X-ASOOM-Revision": String(draft.revision),
        },
        body: binary ? (data as LocalFile).blob : JSON.stringify(data),
      });
      if (!response.ok) throw Error("UNCONFIRMED");
      return response.json();
    }
    try {
      const result = await resumeQueue(
        queue,
        draft.id,
        {
          begin: (file) =>
            request("", {
              fileId: file.id,
              batchId: file.batchId,
              batchSize: file.batchSize,
              lineId: file.lineId,
              role: file.role,
              parentId: file.parentId,
              mime: file.mime,
              bytes: file.bytes,
              sha256: file.sha256,
              expectedRevision: draft.revision,
            }),
          content: (file) => request("/" + file.id + "/content", file, true),
          summary: (batchId) => request("/summary", { batchId }),
        },
        controller.current.signal,
        () => {
          void refreshFiles();
        },
      );
      await onUploaded();
      await refreshFiles();
      setMessage(
        result.failed
          ? "بعض الملفات أو ملخص الدفعة لم يؤكدها الخادم. الملفات غير المؤكدة باقية لإعادة المحاولة؛ حدّث الطلب عند التعارض."
          : result.stopped
            ? "توقف بدء ملفات جديدة؛ اكتملت العمليات الجارية. يمكنك الاستكمال."
            : "أكد الخادم حفظ الملفات والتحقق منها. لا يعني ذلك دفعاً أو شراءً.",
      );
    } catch {
      setMessage(
        "تعذر تأكيد الاستكمال. لا تحذف الملفات المحلية؛ أعد المحاولة بعد تحديث الطلب.",
      );
    } finally {
      setRunning(false);
      onWorking(false);
      controller.current = null;
    }
  }
  const counts = intakeCounters(
    draft.lines,
    files.filter((f) => f.role === "customer-original").length,
  );
  return (
    <section
      aria-label="إدخال جماعي ومرفقات"
      style={{
        border: "1px solid var(--brand-line)",
        padding: 12,
        margin: "16px 0",
        maxWidth: "100%",
      }}
    >
      <h2>الإدخال الجماعي والصور</h2>
      <p>
        منتجات: {counts.products} — صور الطابور: {counts.images} — قطع معلومة:{" "}
        {counts.pieces} — كميات غير محددة: {counts.unknownQuantities}
      </p>
      <p>
        100 صورة لا تعني100 منتج أو قطعة. اختر المنتج المقصود صراحةً. ملفات أصلية
        خاصة دون تحويل؛ الحد المعزول2MiB للملف. سياسات الإنتاج والحصص لم تُعتمد
        بعد.
      </p>
      <p>
        قد يُحذف IndexedDB عند تنظيف المتصفح أو نفاد مساحة الجهاز. «محلي» ليس
        تأكيد حفظ خادم. الاستكمال يعيد الملف غير المؤكد من بدايته؛ ليس استئناف
        بايتات. لا مزامنة خلفية مضمونة.
      </p>
      {message && <p role="status">{message}</p>}
      {recovery && (
        <aside aria-label="مسودة محلية مستعادة">
          <p>
            توجد نسخة محلية غير متطابقة. إصدارها{recovery.revision} وإصدار
            الخادم{draft.revision}. لن نكتب فوق الخادم تلقائياً.
          </p>
          <textarea
            aria-label="معاينة النسخة المحلية"
            readOnly
            value={JSON.stringify(
              { rawText: recovery.rawText, lines: recovery.lines },
              null,
              2,
            )}
            style={{ width: "100%", maxHeight: 160 }}
          />
          <button
            disabled={
              !editable || recovery.revision !== draft.revision || running
            }
            onClick={() => {
              onChange({
                ...draft,
                rawText: recovery.rawText,
                lines: recovery.lines,
              });
              setRecovery(null);
            }}
          >
            استعادة محلية للتحرير فقط
          </button>
          <button
            disabled={running}
            onClick={async () => {
              try {
                await queue?.saveDraft({
                  requestId: draft.id,
                  revision: draft.revision,
                  rawText: draft.rawText,
                  lines: draft.lines,
                });
                setRecovery(null);
              } catch {
                setMessage("لم نتأكد من حذف النسخة المحلية.");
              }
            }}
          >
            الاحتفاظ بنسخة الخادم وتجاهل النص المحلي
          </button>
        </aside>
      )}
      {editable && (
        <>
          <label>
            نص وروابط وSKU للمراجعة
            <textarea
              aria-label="نص الإدخال الجماعي"
              disabled={!ready || running}
              value={text}
              maxLength={20000}
              onChange={(e) => setText(e.target.value)}
              style={{ width: "100%", minHeight: 80 }}
            />
          </label>
          <button
            disabled={running}
            onClick={() => {
              try {
                const p = previewBulkText(text);
                setPreview(p);
                setSelected(p.map((x) => x.id));
              } catch {
                setMessage(
                  "الحد100 سطر و20000 حرف. لم يُفقد النص؛ عدّله وأعد المعاينة.",
                );
              }
            }}
          >
            معاينة التقسيم قبل الإضافة
          </button>
          {preview.length > 0 && (
            <>
              <ol style={{ maxHeight: 240, overflow: "auto" }}>
                {preview.map((p, index) => (
                  <li key={p.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.includes(p.id)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? [...selected, p.id]
                              : selected.filter((id) => id !== p.id),
                          )
                        }
                      />
                      {p.raw}
                    </label>{" "}
                    — روابط:{p.urls.length}
                    {p.duplicateOf !== null && (
                      <strong>
                        {" "}
                        — تشابه مع السطر{p.duplicateOf + 1}؛ لن نحذفه تلقائياً
                      </strong>
                    )}
                  </li>
                ))}
              </ol>
              <button
                disabled={
                  running ||
                  draft.lines.length + selected.length > 100 ||
                  !selected.length
                }
                onClick={() => {
                  const rows = preview.filter((p) => selected.includes(p.id));
                  if (draft.rawText.length + text.length + 1 > 20000) {
                    setMessage("سيُتجاوز حد النص؛ لم تُضف البنود.");
                    return;
                  }
                  onChange({
                    ...draft,
                    rawText: [draft.rawText, text].filter(Boolean).join("\n"),
                    lines: [
                      ...draft.lines,
                      ...rows.map((p) => ({
                        id: p.id,
                        name: p.name.slice(0, 20000),
                        details: p.raw,
                        quantity: null,
                        imageIds: [],
                      })),
                    ],
                  });
                  setPreview([]);
                  setText("");
                }}
              >
                اعتماد البنود المحددة في المسودة
              </button>
            </>
          )}
          <div>
            <label>
              المنتج الذي تخصه هذه الصور
              <select
                aria-label="ربط صور الدفعة بمنتج"
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
                disabled={running}
              >
                <option value="">اختر صراحةً</option>
                {draft.lines.map((line, i) => (
                  <option key={line.id} value={line.id}>
                    {i + 1} — {line.name || "منتج غير مسمى"}
                  </option>
                ))}
              </select>
            </label>
            <input
              aria-label="اختيار صور متعددة"
              type="file"
              accept="image/png,image/jpeg"
              multiple
              disabled={!queue || running || unsaved || !lineId || !!recovery}
              onChange={(e) => void enqueue(e.currentTarget)}
            />
          </div>
          {unsaved && (
            <p>احفظ البنود النصية على الخادم أولاً قبل ربط ملفات بها.</p>
          )}
          <button
            disabled={
              !queue || running || unsaved || !!recovery || !files.length
            }
            onClick={() => void upload()}
          >
            رفع أو استكمال الطابور
          </button>
          <button
            disabled={!running}
            onClick={() => controller.current?.abort()}
          >
            إيقاف بعد الملفات الجارية
          </button>
        </>
      )}
      <details>
        <summary>حالات الملفات ({files.length})</summary>
        <ul style={{ maxHeight: 220, overflow: "auto" }}>
          {files.map((f, index) => (
            <li key={f.id}>
              ملف{index + 1} —{" "}
              {f.state === "confirmed"
                ? "محفوظ ومؤكد على الخادم"
                : f.state === "uploading"
                  ? "جارٍ؛ لم يؤكد بعد"
                  : f.state === "failed"
                    ? "فشل التأكيد؛ محلي"
                    : "محلي فقط"}{" "}
              — {f.bytes} بايت {f.error}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
export function PrivateGallery({ ids }: { ids: string[] }) {
  const [page, setPage] = useState(0);
  return (
    <div>
      {ids.slice(page * 4, page * 4 + 4).map((id) => (
        <img
          key={id}
          src={"/api/portal/media/" + id}
          alt="مرفق المنتج"
          width={100}
          loading="lazy"
        />
      ))}
      {ids.length > 4 && (
        <div>
          <button disabled={page === 0} onClick={() => setPage(page - 1)}>
            الصور السابقة
          </button>
          <span>
            {page + 1}/{Math.ceil(ids.length / 4)}
          </span>
          <button
            disabled={(page + 1) * 4 >= ids.length}
            onClick={() => setPage(page + 1)}
          >
            الصور التالية
          </button>
        </div>
      )}
    </div>
  );
}
