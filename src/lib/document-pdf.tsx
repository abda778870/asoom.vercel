"use client";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import InvoiceSheet from "@/components/invoice-sheet";
import { documentPages, type SalesDocument } from "./sales-document";
import { renderInvoiceImage, INVOICE_EXPORT_WIDTH } from "./invoice-image";

/** A PDF of the exact same paper used for PNG export, generated on-device, one page at a time. */
export async function renderDocumentPdf(
  doc: SalesDocument,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
): Promise<Blob> {
  const pages = documentPages(doc);
  if (!pages.length) throw new Error("لا توجد سجلات لتجهيز الملف");
  const { jsPDF } = await import("jspdf");
  signal.throwIfAborted();
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: true,
  });
  pdf.setProperties({
    title: `ASOOM WORLDS - ${doc.reference}`,
    creator: "ASOOM WORLDS",
  });
  const host = document.createElement("div");
  host.setAttribute("inert", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${INVOICE_EXPORT_WIDTH}px;`;
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    for (let i = 0; i < pages.length; i++) {
      signal.throwIfAborted();
      flushSync(() =>
        root.render(
          <InvoiceSheet
            document={doc}
            rows={pages[i]}
            page={i + 1}
            pageCount={pages.length}
          />,
        ),
      );
      const image = await renderInvoiceImage(
        host.firstElementChild as HTMLElement,
        signal,
      );
      signal.throwIfAborted();
      const bytes = new Uint8Array(await image.arrayBuffer());
      const dimensions = pdf.getImageProperties(bytes);
      const pageWidth = pdf.internal.pageSize.getWidth(),
        pageHeight = pdf.internal.pageSize.getHeight();
      const scale = Math.min(
        pageWidth / dimensions.width,
        pageHeight / dimensions.height,
      );
      if (i) pdf.addPage();
      pdf.addImage(
        bytes,
        "PNG",
        (pageWidth - dimensions.width * scale) / 2,
        0,
        dimensions.width * scale,
        dimensions.height * scale,
        undefined,
        "FAST",
      );
      progress(i + 1, pages.length);
    }
    signal.throwIfAborted();
    return pdf.output("blob");
  } finally {
    root.unmount();
    host.remove();
  }
}
