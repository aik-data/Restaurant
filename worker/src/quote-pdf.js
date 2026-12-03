/*
 * The catering quote as a PDF, attached to both order emails.
 * ------------------------------------------------------------
 * A small PDF writer of our own rather than a library: US Letter pages, the
 * fonts every PDF reader has built in (Helvetica and Times), text, lines and
 * shaded boxes. It keeps the email backend small and quick: a PDF library
 * would add hundreds of KB and use up much of the free plan's per-request
 * computing time on every order.
 *
 * Text is written in the Windows-1252 character set those fonts use, which
 * covers English, Spanish and Italian letters (é, ñ, à...); anything else
 * (emoji, for example) prints as "?".
 */

const PAGE_W = 612; // US Letter, in points (1/72 inch)
const PAGE_H = 792;
const M = 50; // margin
const RIGHT = PAGE_W - M;

// Character widths (1/1000 em) for codes 32-255, from the fonts' standard metrics
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const HELV_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
// Unicode characters that Windows-1252 puts at codes 128-159
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };

const COLOR = {
  ink: [0.11, 0.086, 0.071],
  soft: [0.369, 0.322, 0.282],
  faint: [0.541, 0.49, 0.439],
  gold: [0.529, 0.396, 0.165],
  wine: [0.478, 0.122, 0.122],
  rule: [0.886, 0.847, 0.788],
  cream: [0.969, 0.945, 0.906],
};

/** A string of single-byte character codes in Windows-1252 */
function toWin(s) {
  let out = "";
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c < 127) out += ch;
    else if (c >= 160 && c <= 255) out += String.fromCharCode(c);
    else if (CP1252[c]) out += String.fromCharCode(CP1252[c]);
    else if (ch === "\t") out += " ";
    else out += "?";
  }
  return out;
}

function widthOf(win, bold, size) {
  const table = bold ? HELV_BOLD : HELV;
  let w = 0;
  for (let i = 0; i < win.length; i++) w += table[win.charCodeAt(i) - 32] || 0;
  return (w / 1000) * size;
}

/** Split text into lines no wider than maxWidth (words longer than a line are cut).
 *  Works on the original text, so lines are converted once, when drawn. */
function wrap(text, bold, size, maxWidth) {
  const fits = (str) => widthOf(toWin(str), bold, size) <= maxWidth;
  const lines = [];
  for (const para of String(text).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/ +/)) {
      const next = line ? line + " " + word : word;
      if (fits(next)) { line = next; continue; }
      if (line) lines.push(line);
      let rest = Array.from(word);
      while (!fits(rest.join("")) && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && !fits(rest.slice(0, cut).join(""))) cut--;
        lines.push(rest.slice(0, cut).join(""));
        rest = rest.slice(cut);
      }
      line = rest.join("");
    }
    lines.push(line);
  }
  return lines;
}

const num = (n) => (Math.round(n * 100) / 100).toString();
const esc = (win) => win.replace(/[\\()]/g, (c) => "\\" + c);

/** Pages of drawing commands; y counts from the top of the page */
class Doc {
  constructor() { this.pages = []; this.addPage(); }
  addPage() { this.ops = []; this.pages.push(this.ops); this.y = M; }
  color([r, g, b], stroke) { return `${num(r)} ${num(g)} ${num(b)} ${stroke ? "RG" : "rg"}`; }
  /** font: "regular" | "bold" | "italic-serif"; align: "left" | "right"; returns the text's width */
  text(x, y, str, { size = 10, font = "regular", color = COLOR.ink, align = "left", spacing = 0 } = {}) {
    const win = toWin(str);
    const bold = font === "bold";
    let w = font === "italic-serif" ? 0 : widthOf(win, bold, size) + spacing * Math.max(0, win.length - 1);
    const left = align === "right" ? x - w : x;
    const f = font === "bold" ? "F2" : font === "italic-serif" ? "F3" : "F1";
    this.ops.push(`BT /${f} ${size} Tf ${this.color(color)} ${spacing ? num(spacing) + " Tc " : ""}${num(left)} ${num(PAGE_H - y)} Td (${esc(win)}) Tj ${spacing ? "0 Tc " : ""}ET`);
    return w;
  }
  line(x1, y1, x2, y2, { color = COLOR.rule, width = 0.6 } = {}) {
    this.ops.push(`${this.color(color, true)} ${num(width)} w ${num(x1)} ${num(PAGE_H - y1)} m ${num(x2)} ${num(PAGE_H - y2)} l S`);
  }
  box(x, y, w, h, color = COLOR.cream) {
    this.ops.push(`${this.color(color)} ${num(x)} ${num(PAGE_H - y - h)} ${num(w)} ${num(h)} re f`);
  }
}

/** Assemble the PDF file (as a string of bytes) from the pages' drawing commands */
function pdfBytes(pages, title) {
  const objects = []; // index + 1 = object number
  const add = (body) => { objects.push(body); return objects.length; };
  const catalog = add(null);
  const pagesObj = add(null);
  const fonts = [["F1", "Helvetica"], ["F2", "Helvetica-Bold"], ["F3", "Times-Italic"]].map(([name, base]) =>
    [name, add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`)]);
  const fontRes = fonts.map(([name, n]) => `/${name} ${n} 0 R`).join(" ");
  const pageNums = pages.map((ops) => {
    const stream = ops.join("\n");
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << ${fontRes} >> >> /Contents ${content} 0 R >>`);
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageNums.map((n) => n + " 0 R").join(" ")}] /Count ${pageNums.length} >>`;
  const info = add(`<< /Title (${esc(toWin(title))}) /Author (Perfetto Italian Restaurant) /Creator (perfettotehachapi.com) >>`);

  let out = "%PDF-1.4\n%âãÏÓ\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

/**
 * The quote for one catering order.
 *   q: { number, issued, order, est, data, details: [[label, value]], money }
 * Returns the PDF as base64, ready for an email attachment.
 */
export function quotePdfBase64(q) {
  const { number, issued, order, est, data, details, money } = q;
  const doc = new Doc();
  const bottom = PAGE_H - 70; // keep clear of the footer
  const ensure = (h) => {
    if (doc.y + h <= bottom) return;
    doc.addPage();
    doc.text(M, 56, "Perfetto", { size: 18, font: "italic-serif" });
    doc.text(RIGHT, 54, `Catering quote ${number}, continued`, { size: 9, color: COLOR.soft, align: "right" });
    doc.line(M, 66, RIGHT, 66);
    doc.y = 90;
  };

  // Header
  doc.text(M, 78, "Perfetto", { size: 32, font: "italic-serif" });
  doc.text(RIGHT, 62, "CATERING QUOTE", { size: 9, font: "bold", color: COLOR.gold, align: "right", spacing: 1.4 });
  doc.text(RIGHT, 78, number, { size: 11, font: "bold", align: "right" });
  doc.text(M, 96, `${data.info.name} · ${data.info.address}, ${data.info.city}`, { size: 9, color: COLOR.soft });
  doc.text(M, 109, `${data.info.phone} · ${data.info.orderEmail}`, { size: 9, color: COLOR.soft });
  doc.line(M, 122, RIGHT, 122, { color: COLOR.gold, width: 1 });

  // Prepared for (left) and the event (right)
  let left = 146;
  doc.text(M, left, "PREPARED FOR", { size: 8, font: "bold", color: COLOR.gold, spacing: 1 });
  left += 17;
  doc.text(M, left, order.name, { size: 11, font: "bold" });
  for (const line of [order.phone, order.email]) { left += 15; doc.text(M, left, line, { size: 10, color: COLOR.soft }); }
  left += 22;
  doc.text(M, left, "ISSUED", { size: 8, font: "bold", color: COLOR.gold, spacing: 1 });
  left += 15;
  doc.text(M, left, issued, { size: 10 });

  const RX = 320;
  let right = 146;
  doc.text(RX, right, "EVENT", { size: 8, font: "bold", color: COLOR.gold, spacing: 1 });
  right += 3;
  for (const [label, value] of details) {
    const lines = wrap(value, false, 10, RIGHT - RX - 92);
    lines.forEach((ln, i) => {
      right += i === 0 ? 15 : 13;
      if (i === 0) doc.text(RX, right, label, { size: 9, color: COLOR.soft });
      doc.text(RX + 92, right, ln, { size: 10 });
    });
  }
  doc.y = Math.max(left, right) + 30;

  // Order lines
  doc.box(M, doc.y, RIGHT - M, 22);
  doc.text(M + 10, doc.y + 15, "ITEM", { size: 8, font: "bold", color: COLOR.soft, spacing: 1 });
  doc.text(RIGHT - 10, doc.y + 15, "AMOUNT", { size: 8, font: "bold", color: COLOR.soft, spacing: 1, align: "right" });
  doc.y += 22;
  if (!est.hasFood) {
    doc.y += 20;
    doc.text(M + 10, doc.y, "No package or trays chosen yet. See the notes below.", { size: 10, color: COLOR.soft });
    doc.y += 12;
  }
  let first = true;
  for (const l of est.lines) {
    if (l.sub) {
      const lines = wrap(l.label, false, 9, RIGHT - M - 150);
      ensure(lines.length * 12 + 2);
      lines.forEach((ln) => { doc.y += 12; doc.text(M + 24, doc.y, ln, { size: 9, color: COLOR.soft }); });
      continue;
    }
    const lines = wrap(l.label, false, 10.5, RIGHT - M - 130);
    ensure(lines.length * 14 + 14);
    if (!first) doc.line(M, doc.y + 7, RIGHT, doc.y + 7);
    first = false;
    doc.y += 7;
    lines.forEach((ln, i) => {
      doc.y += 14;
      doc.text(M + 10, doc.y, ln, { size: 10.5 });
      if (i === 0) doc.text(RIGHT - 10, doc.y, money(l.amount), { size: 10.5, align: "right" });
    });
  }

  // Total
  if (est.hasFood) {
    ensure(60);
    doc.y += 14;
    doc.line(M, doc.y, RIGHT, doc.y, { color: COLOR.ink, width: 1.2 });
    doc.y += 24;
    doc.text(M + 10, doc.y, "Estimated total", { size: 12, font: "bold" });
    doc.text(RIGHT - 10, doc.y + 1, money(est.total), { size: 18, font: "bold", color: COLOR.wine, align: "right" });
    doc.y += 16;
    const perGuest = est.guests > 0 ? `About ${money(est.perGuest)} per guest for ${est.guests} guests. ` : "";
    doc.text(M + 10, doc.y, perGuest + "Before tax and gratuity.", { size: 9, color: COLOR.soft });
  }

  // Customer's notes
  if (order.notes) {
    const lines = wrap(order.notes, false, 10, RIGHT - M);
    ensure(40 + lines.length * 14);
    doc.y += 30;
    doc.text(M, doc.y, "YOUR NOTES", { size: 8, font: "bold", color: COLOR.gold, spacing: 1 });
    doc.y += 2;
    lines.forEach((ln) => { ensure(14); doc.y += 14; doc.text(M, doc.y, ln, { size: 10 }); });
  }

  // What happens next, and the catering terms
  const steps = [
    "We'll call or email you within one business day to confirm the date, headcount and menu.",
    "Once confirmed, we'll email you a secure invoice to pay by card. The invoice has the final price.",
    ...(data.payment.steps[2] ? [data.payment.steps[2].text] : []),
  ];
  const stepLines = steps.map((s) => wrap(s, false, 9.5, RIGHT - M - 50));
  const terms = data.cateringTerms.map((t) => wrap(`${t.title}: ${t.text}`, false, 8.5, RIGHT - M - 30));
  const boxH = 46 + stepLines.reduce((n, ls) => n + ls.length * 13 + 4, 0) + 14 + terms.reduce((n, ls) => n + ls.length * 11.5, 0) + 12;
  ensure(boxH + 30);
  doc.y += 30;
  doc.box(M, doc.y, RIGHT - M, boxH);
  let by = doc.y + 24;
  doc.text(M + 15, by, "This is an estimate, not a bill. Nothing has been charged.", { size: 10.5, font: "bold" });
  by += 8;
  stepLines.forEach((ls, i) => {
    ls.forEach((ln, j) => {
      by += 13;
      if (j === 0) doc.text(M + 15, by, String(i + 1), { size: 9.5, font: "bold", color: COLOR.gold });
      doc.text(M + 32, by, ln, { size: 9.5 });
    });
    by += 4;
  });
  by += 10;
  terms.forEach((ls) => ls.forEach((ln) => { by += 11.5; doc.text(M + 15, by, ln, { size: 8.5, color: COLOR.soft }); }));
  doc.y += boxH;

  // Footer on every page
  doc.pages.forEach((ops, i) => {
    doc.ops = ops;
    doc.line(M, PAGE_H - 52, RIGHT, PAGE_H - 52);
    doc.text(M, PAGE_H - 38, `Questions or changes? Reply to the email this came with, or call ${data.info.phone}.`, { size: 8, color: COLOR.faint });
    doc.text(RIGHT, PAGE_H - 38, `${number} · Page ${i + 1} of ${doc.pages.length}`, { size: 8, color: COLOR.faint, align: "right" });
  });

  return btoa(pdfBytes(doc.pages, `Perfetto catering quote ${number}`));
}
