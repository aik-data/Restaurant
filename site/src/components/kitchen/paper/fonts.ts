/*
 * The fonts everything is printed with. The same files draw the page on the screen and go inside the PDF
 * (lib/pdf.js), so what's on the screen is what comes out on paper. Downloaded once, the first time
 * something is printed. "PF Display" is for big words, "PF Serif" for sentences, "PF Sans" for the rest.
 */
import { useEffect, useState } from "react";
import display from "@/assets/print-fonts/display.ttf?url";
import displayItalic from "@/assets/print-fonts/display-italic.ttf?url";
import serif from "@/assets/print-fonts/serif.ttf?url";
import serifItalic from "@/assets/print-fonts/serif-italic.ttf?url";
import sans from "@/assets/print-fonts/sans.ttf?url";
import sansBold from "@/assets/print-fonts/sans-bold.ttf?url";
import { readFont, type Font } from "@/lib/pdf.js";

export type Fonts = Record<string, Font>;
const FILES: [string, string, FontFaceDescriptors, string][] = [
  ["display", "PF Display", {}, display], ["display-italic", "PF Display", { style: "italic" }, displayItalic],
  ["serif", "PF Serif", {}, serif], ["serif-italic", "PF Serif", { style: "italic" }, serifItalic],
  ["sans", "PF Sans", {}, sans], ["sans-bold", "PF Sans", { weight: "700" }, sansBold],
];

let pending: Promise<Fonts> | null = null;
export function loadFonts(): Promise<Fonts> {
  pending ??= Promise.all(FILES.map(async ([key, family, how, url]) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error("font " + r.status);
    const file = await r.arrayBuffer(), face = new FontFace(family, file.slice(0), how);
    document.fonts.add(await face.load());
    return [key, readFont(file)] as const;
  })).then((all) => Object.fromEntries(all)).catch((e) => { pending = null; throw e; });
  return pending;
}

/** The print fonts once they're here; failed: they couldn't be downloaded (retry asks again) */
export function useFonts() {
  const [fonts, setFonts] = useState<Fonts | null>(null);
  const [failed, setFailed] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    let on = true;
    setFailed(false);
    loadFonts().then((f) => { if (on) setFonts(f); }, () => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [n]);
  return { fonts, failed, retry: () => setN((x) => x + 1) };
}

/** Words typed by hand or from the menu, without what the fonts can't print (an emoji, say) */
export const printable = (s: string, fonts: Fonts) => Array.from(s.normalize("NFC")).filter((c) => c === "\n" || fonts.sans.map.has(c.codePointAt(0)!)).join("").replace(/ {2,}/g, " ").trim();
