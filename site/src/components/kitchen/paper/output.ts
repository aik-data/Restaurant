/*
 * From a page on the screen to the printer. A computer prints the pages themselves, at the paper's exact
 * size with no margins of its own. An iPhone or iPad gets the PDF in its own list of things to do with
 * it (Print, Mail, Save to Files): Safari's own printing changes a page's size. Safari on a Mac opens it.
 */
export const isTouchApple = () => /iP(ad|hone|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isMacSafari = () => /Macintosh.*Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent);

const fileName = (title: string) => title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() + ".pdf";
const blobUrl = (pdf: Uint8Array) => {
  const url = URL.createObjectURL(new Blob([pdf as Uint8Array<ArrayBuffer>], { type: "application/pdf" }));
  window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
  return url;
};

export function savePdf(pdf: Uint8Array, title: string) {
  const a = Object.assign(document.createElement("a"), { href: blobUrl(pdf), download: fileName(title) });
  document.body.append(a);
  a.click();
  a.remove();
}

/** Prints the pages. make: their PDF, only made where it's needed. Has to run right on a tap: the iPad allows nothing later */
export async function printPages(pages: HTMLElement[], make: () => Uint8Array, title: string) {
  if (isTouchApple()) {
    const pdf = make(), files = [new File([pdf as Uint8Array<ArrayBuffer>], fileName(title), { type: "application/pdf" })];
    if (navigator.canShare?.({ files })) {
      try { await navigator.share({ files }); return; }
      catch (e) { if ((e as Error).name === "AbortError") return; } // closed the list
    }
    return savePdf(pdf, title);
  }
  if (isMacSafari()) {
    const pdf = make();
    if (!window.open(blobUrl(pdf), "_blank")) savePdf(pdf, title);
    return;
  }
  document.getElementById("print-pages")?.remove();
  const host = Object.assign(document.createElement("div"), { id: "print-pages" });
  host.setAttribute("aria-hidden", "true");
  const size = (px: number) => `${px / 96}in`;
  host.append(Object.assign(document.createElement("style"), { textContent: `@page { size: ${size(pages[0].offsetWidth)} ${size(pages[0].offsetHeight)}; margin: 0; }` }));
  for (const p of pages) { const c = p.cloneNode(true) as HTMLElement; c.style.transform = "none"; host.append(c); }
  document.body.append(host);
  const was = document.title;
  document.title = title; // the name it gets if they save it as a PDF
  window.addEventListener("afterprint", () => { host.remove(); document.title = was; }, { once: true });
  window.print();
}
