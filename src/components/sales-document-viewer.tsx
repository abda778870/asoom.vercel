"use client";
import { useEffect, useRef, useState } from "react";
import {
  type SalesDocument,
  documentPages,
  documentGreeting,
} from "@/lib/sales-document";
import InvoiceSheet from "./invoice-sheet";
import InvoiceImageActions from "./invoice-image-actions";

function download(file: File) {
  const url = URL.createObjectURL(file),
    link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export default function SalesDocumentViewer({
  document: doc,
  orderId,
  number = 0,
  notify,
}: {
  document: SalesDocument;
  orderId?: string;
  number?: number;
  notify: (message: string) => void;
}) {
  const target = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState("");
  const [pdf, setPdf] = useState<{ file: File; revision: string } | null>(null),
    [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const revision = JSON.stringify(doc),
    pages = documentPages(doc),
    currentPage = Math.min(page, pages.length);
  const pdfFile = pdf?.revision === revision ? pdf.file : null;
  useEffect(() => {
    setPdf(null);
    setError("");
    setBusy(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [revision]);
  async function preparePdf() {
    if (pdfFile) {
      download(pdfFile);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setProgress("جارٍ تجهيز الملف…");
    try {
      const { renderDocumentPdf } = await import("@/lib/document-pdf");
      const blob = await renderDocumentPdf(
        doc,
        controller.signal,
        (done, total) => {
          if (!controller.signal.aborted)
            setProgress(`تجهيز الصفحة ${done} من ${total}`);
        },
      );
      if (controller.signal.aborted || active.current !== controller) return;
      const file = new File([blob], `${doc.fileBase}.pdf`, {
        type: "application/pdf",
      });
      setPdf({ file, revision });
      download(file);
      notify(
        "تم تجهيز PDF كامل. أرفقي الملف كمستند في محادثة العميل؛ لا يُرسل تلقائياً.",
      );
    } catch (e) {
      if (active.current === controller && !controller.signal.aborted)
        setError(
          "تعذر تجهيز PDF كامل. تأكدي من اتصالك وتحميل الصور ثم أعيدي المحاولة؛ لم ننزّل ملفاً ناقصاً.",
        );
    } finally {
      if (active.current === controller) {
        setBusy(false);
        active.current = null;
      }
    }
  }
  async function sharePdf() {
    if (!pdfFile) return;
    if (!navigator.share || !navigator.canShare?.({ files: [pdfFile] })) {
      notify(
        "المشاركة المباشرة غير متاحة. نزّلي PDF ثم أرفقيه كمستند داخل محادثة العميل.",
      );
      return;
    }
    try {
      await navigator.share({ files: [pdfFile], title: doc.title });
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        notify("تعذرت المشاركة؛ استخدمي تنزيل PDF ثم الإرفاق اليدوي.");
    }
  }
  if (!pages.length)
    return (
      <p className="info-banner">
        لا توجد طلبات غير ملغاة بهذه العملة لعرض الكشف.
      </p>
    );
  return (
    <>
      {pages.length > 1 && (
        <div
          className="invoice-pagination"
          role="navigation"
          aria-label="صفحات الفاتورة"
        >
          <p>
            {doc.kind === "statement" ? "الكشف" : "الفاتورة"} موزع على{" "}
            {pages.length} صفحات. يمكن تنزيل صور الصفحات أو PDF كامل.
          </p>
          <div>
            <button
              className="btn secondary"
              disabled={busy || currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
            >
              الصفحة السابقة
            </button>
            <label>
              صفحة الفاتورة
              <select
                aria-label="صفحة الفاتورة"
                value={currentPage}
                disabled={busy}
                onChange={(e) => setPage(Number(e.target.value))}
              >
                {pages.map((_, index) => (
                  <option key={index} value={index + 1}>
                    {index + 1} من {pages.length}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="btn secondary"
              disabled={busy || currentPage === pages.length}
              onClick={() => setPage(currentPage + 1)}
            >
              الصفحة التالية
            </button>
          </div>
        </div>
      )}
      <InvoiceSheet
        document={doc}
        rows={pages[currentPage - 1]}
        page={currentPage}
        pageCount={pages.length}
        target={target}
      />
      <InvoiceImageActions
        target={target}
        orderId={orderId}
        number={number}
        phone={doc.customer.phone}
        customerName={doc.customer.name}
        page={currentPage}
        pageCount={pages.length}
        revision={`${revision}:${currentPage}`}
        notify={notify}
        fileBase={doc.fileBase}
        documentTitle={`${doc.title} ${doc.reference}`}
        greeting={doc.kind === "statement" ? documentGreeting(doc) : undefined}
        exportControls={
          <section className="document-pdf-actions" aria-label="ملف PDF كامل">
            <p role="status">
              {pdfFile
                ? "الملف جاهز. يمكنك مشاركته أو إرفاقه يدويًا."
                : busy
                  ? progress
                  : `نزّلي الملف أولًا لتفعيل المشاركة. عدد الصفحات ${pages.length}.`}
            </p>
            <div className="button-row">
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => void preparePdf()}
              >
                {busy ? progress : "تنزيل PDF كامل"}
              </button>
              <button
                className="btn secondary"
                disabled={!pdfFile || busy}
                onClick={() => void sharePdf()}
              >
                مشاركة PDF
              </button>
              {busy && (
                <button
                  className="btn secondary"
                  onClick={() => active.current?.abort()}
                >
                  إلغاء التجهيز
                </button>
              )}
            </div>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
          </section>
        }
      />
    </>
  );
}
