import { toBlob } from "html-to-image";

export const INVOICE_EXPORT_WIDTH = 640;
export const INVOICE_EXPORT_SCALE = 2;

/** Use a separately laid-out copy: phone viewport styles must not turn exports into long cards. */
export async function renderInvoiceImage(
  element: HTMLElement,
  signal?: AbortSignal,
): Promise<Blob> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("inert", "");
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${INVOICE_EXPORT_WIDTH}px;pointer-events:none;`;
  const paper = element.cloneNode(true) as HTMLElement;
  paper.classList.add("invoice-export");
  paper.style.width = `${INVOICE_EXPORT_WIDTH}px`;
  paper.style.maxWidth = "none";
  host.appendChild(paper);
  document.body.appendChild(host);
  try {
    signal?.throwIfAborted();
    await document.fonts.ready;
    await Promise.all(
      Array.from(paper.querySelectorAll("img")).map((image) => image.decode()),
    );
    signal?.throwIfAborted();
    const blob = await toBlob(paper, {
      pixelRatio: INVOICE_EXPORT_SCALE,
      cacheBust: false,
      // Media tickets identify DIFFERENT files at the same /api/media path.
      // html-to-image otherwise drops the query from its resource cache key.
      includeQueryParams: true,
      backgroundColor: "#fff",
    });
    if (!blob) throw new Error("empty invoice image");
    return blob;
  } finally {
    // Also clean up when an image/font/export fails or the user changes page during rendering.
    host.remove();
  }
}
