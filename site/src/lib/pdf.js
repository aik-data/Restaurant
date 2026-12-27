/*
 * A small PDF writer for what the kitchen app prints (kitchen/paper): pages of an exact size, with the
 * print fonts inside the file, so a menu comes out the same from an iPad, a computer or a print shop.
 *
 * Everything is measured in CSS pixels from the page's top left corner (96 to the inch), as the page on
 * the screen is; the file itself is in points (72 to the inch). Nothing here touches the browser.
 */

const PT = 0.75; // points in a pixel

/**
 * What a TrueType file says about its letters (src/assets/print-fonts, made plain by scripts/make-print-fonts.py).
 * @param {ArrayBuffer} buffer
 */
export function readFont(buffer) {
  const v = new DataView(buffer), at = /** @type {Record<string, number>} */ ({});
  for (let i = 0, n = v.getUint16(4); i < n; i++) {
    const o = 12 + 16 * i;
    at[String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))] = v.getUint32(o + 8);
  }
  const upm = v.getUint16(at.head + 18), k = 1000 / upm;
  const bbox = [36, 38, 40, 42].map((o) => Math.round(v.getInt16(at.head + o) * k));
  const glyphs = v.getUint16(at.maxp + 4), full = v.getUint16(at.hhea + 34);
  const widths = Array.from({ length: glyphs }, (_, g) => v.getUint16(at.hmtx + 4 * Math.min(g, full - 1)) * k);
  // Which glyph draws each character (the cmap's format 4 table: all of these fonts' characters are in it)
  const map = /** @type {Map<number, number>} */ (new Map());
  for (let i = 0, n = v.getUint16(at.cmap + 2); i < n; i++) {
    const t = at.cmap + v.getUint32(at.cmap + 4 + 8 * i + 4);
    if (v.getUint16(t) !== 4) continue;
    const segs = v.getUint16(t + 6) / 2, ends = t + 14, starts = ends + 2 * segs + 2, deltas = starts + 2 * segs, offsets = deltas + 2 * segs;
    for (let s = 0; s < segs; s++) {
      const from = v.getUint16(starts + 2 * s), to = v.getUint16(ends + 2 * s), delta = v.getUint16(deltas + 2 * s), off = v.getUint16(offsets + 2 * s);
      for (let c = from; c <= to && c !== 0xffff; c++) {
        const g = off ? v.getUint16(offsets + 2 * s + off + 2 * (c - from)) : c;
        if (off ? g : true) { const id = (g + delta) & 0xffff; if (id) map.set(c, id); }
      }
    }
    break;
  }
  return {
    bytes: new Uint8Array(buffer), bbox, map, widths,
    ascent: v.getInt16(at.hhea + 4) / upm, descent: -v.getInt16(at.hhea + 6) / upm,
    slant: v.getInt32(at.post + 4) / 65536,
  };
}
/** @typedef {ReturnType<typeof readFont>} Font */
/** @typedef {[number, number, number, number]} Color red, green, blue and how solid, each 0 to 1 */

const n2 = (/** @type {number} */ x) => String(Math.round(x * 1000) / 1000);
const hex4 = (/** @type {number} */ x) => x.toString(16).padStart(4, "0");
/** A title or name, in the PDF's own Unicode writing */
const words = (/** @type {string} */ s) => "<feff" + Array.from({ length: s.length }, (_, i) => hex4(s.charCodeAt(i))).join("") + ">";

/**
 * Starts a PDF. title: its name in the PDF reader; flip: how the paper turns over for the other side
 * ("long" or "short" edge; none for one side), which most PDF readers then choose by themselves.
 * page(w, h) starts a page and returns the pen that draws on it; bytes() is the finished file.
 * @param {{ title: string, fonts: Record<string, Font>, flip?: "long" | "short" | "" }} about
 */
export function makePdf({ title, fonts, flip = "" }) {
  const names = Object.keys(fonts);
  const used = /** @type {Record<string, Set<number>>} */ (Object.fromEntries(names.map((n) => [n, new Set()])));
  const pages = /** @type {{ w: number, h: number, ops: string[] }[]} */ ([]);
  const solid = /** @type {Map<string, string>} */ (new Map()); // how solid → its name
  const shades = /** @type {string[]} */ ([]);

  /** @param {number} w @param {number} h */
  const page = (w, h) => {
    const ops = [`${PT} 0 0 ${-PT} 0 ${n2(h * PT)} cm`]; // pixels, from the top left
    pages.push({ w, h, ops });
    let alpha = 1;
    /** @param {Color} c @param {"rg" | "RG"} how */
    const ink = (c, how) => {
      const a = Math.round(c[3] * 100) / 100;
      if (a !== alpha) {
        alpha = a;
        const key = n2(a);
        if (!solid.has(key)) solid.set(key, "G" + solid.size);
        ops.push(`/${solid.get(key)} gs`);
      }
      ops.push(`${n2(c[0])} ${n2(c[1])} ${n2(c[2])} ${how}`);
    };
    /** @param {number} x @param {number} y @param {number} bw @param {number} bh @param {number} r */
    const box = (x, y, bw, bh, r) => {
      if (!(r > 0)) return `${n2(x)} ${n2(y)} ${n2(bw)} ${n2(bh)} re`;
      const q = Math.min(r, bw / 2, bh / 2), c = q * 0.4477;
      const X = x + bw, Y = y + bh;
      return [`${n2(x + q)} ${n2(y)} m`, `${n2(X - q)} ${n2(y)} l`, `${n2(X - c)} ${n2(y)} ${n2(X)} ${n2(y + c)} ${n2(X)} ${n2(y + q)} c`,
        `${n2(X)} ${n2(Y - q)} l`, `${n2(X)} ${n2(Y - c)} ${n2(X - c)} ${n2(Y)} ${n2(X - q)} ${n2(Y)} c`, `${n2(x + q)} ${n2(Y)} l`,
        `${n2(x + c)} ${n2(Y)} ${n2(x)} ${n2(Y - c)} ${n2(x)} ${n2(Y - q)} c`, `${n2(x)} ${n2(y + q)} l`, `${n2(x)} ${n2(y + c)} ${n2(x + c)} ${n2(y)} ${n2(x + q)} ${n2(y)} c h`].join(" ");
    };
    const line = (/** @type {number} */ width, /** @type {number[]} */ dash, /** @type {boolean} */ round) => ops.push(`${n2(width)} w ${round ? 1 : 0} J ${round ? 1 : 0} j [${dash.map(n2).join(" ")}] 0 d`);
    const states = /** @type {number[]} */ ([]);
    return {
      save() { states.push(alpha); ops.push("q"); },
      restore() { alpha = states.pop() ?? 1; ops.push("Q"); },
      /** Upside down, around a point (the back of a card that stands) @param {number} cx @param {number} cy */
      turn(cx, cy) { ops.push(`-1 0 0 -1 ${n2(2 * cx)} ${n2(2 * cy)} cm`); },
      /** @param {number} x @param {number} y @param {number} bw @param {number} bh @param {number} [r] */
      clip(x, y, bw, bh, r = 0) { ops.push(box(x, y, bw, bh, r) + " W n"); },
      /** @param {number} x @param {number} y @param {number} bw @param {number} bh @param {number} r @param {Color} color */
      fill(x, y, bw, bh, r, color) { ink(color, "rg"); ops.push(box(x, y, bw, bh, r) + " f"); },
      /** @param {number} x @param {number} y @param {number} bw @param {number} bh @param {number} r @param {Color} color @param {number} width @param {number[]} [dash] */
      outline(x, y, bw, bh, r, color, width, dash = []) { ink(color, "RG"); line(width, dash, false); ops.push(box(x, y, bw, bh, r) + " S"); },
      /** @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {Color} color @param {number} width @param {number[]} [dash] @param {boolean} [round] */
      line(x1, y1, x2, y2, color, width, dash = [], round = false) { ink(color, "RG"); line(width, dash, round); ops.push(`${n2(x1)} ${n2(y1)} m ${n2(x2)} ${n2(y2)} l S`); },
      /** Two or more colors running into each other, between two points, inside a box @param {[number, number, number, number]} along @param {{ at: number, color: Color }[]} stops @param {number} x @param {number} y @param {number} bw @param {number} bh @param {number} r */
      shade(along, stops, x, y, bw, bh, r) {
        const rgb = (/** @type {Color} */ c) => `[${c.slice(0, 3).map(n2).join(" ")}]`;
        const parts = stops.slice(1).map((s, i) => `<< /FunctionType 2 /Domain [0 1] /C0 ${rgb(stops[i].color)} /C1 ${rgb(s.color)} /N 1 >>`);
        shades.push(`<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${along.map(n2).join(" ")}] /Extend [true true] /Function << /FunctionType 3 /Domain [0 1] /Functions [${parts.join(" ")}] /Bounds [${stops.slice(1, -1).map((s) => n2(s.at)).join(" ")}] /Encode [${parts.map(() => "0 1").join(" ")}] >> >>`);
        ops.push(`q ${box(x, y, bw, bh, r)} W n /S${shades.length - 1} sh Q`);
      },
      /** A drawing: d with M, L, H, V, C, S and Z (big or small letters), placed at x, y and made k times bigger @param {string} d @param {number} x @param {number} y @param {number} k @param {{ fill?: Color | null, stroke?: Color | null, width?: number }} how */
      path(d, x, y, k, { fill = null, stroke = null, width = 1 }) {
        const draw = pathOps(d, x, y, k);
        if (fill) { ink(fill, "rg"); ops.push(draw + " f"); }
        if (stroke) { ink(stroke, "RG"); line(width * k, [], true); ops.push(draw + " S"); }
      },
      /** Letters on one line: where each starts (xs) and the line they stand on (y) @param {string} font @param {number} size @param {Color} color @param {string} text @param {number[]} xs @param {number} y */
      text(font, size, color, text, xs, y) {
        const f = fonts[font], out = [];
        let run = "", x = xs[0], start = NaN;
        for (let i = 0; i < text.length; i++) {
          const g = f.map.get(text.charCodeAt(i));
          if (!g) continue;
          used[font].add(text.charCodeAt(i));
          if (Number.isNaN(start)) { start = xs[i]; x = xs[i]; }
          const gap = Math.round(((x - xs[i]) * 1000) / size);
          if (gap) { if (run) out.push(`<${run}>`); run = ""; out.push(String(gap)); x -= (gap * size) / 1000; }
          run += hex4(g);
          x += (f.widths[g] * size) / 1000;
        }
        if (run) out.push(`<${run}>`);
        if (!out.length) return;
        ink(color, "rg");
        ops.push(`BT /F${names.indexOf(font)} ${n2(size)} Tf 1 0 0 -1 ${n2(start)} ${n2(y)} Tm [${out.join(" ")}] TJ ET`);
      },
    };
  };

  const bytes = () => {
    const enc = new TextEncoder(), parts = /** @type {Uint8Array[]} */ ([]), offsets = /** @type {number[]} */ ([]);
    let length = 0;
    const put = (/** @type {string | Uint8Array} */ x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); length += b.length; };
    /** @param {number} id @param {string} body @param {Uint8Array | string} [stream] */
    const obj = (id, body, stream) => {
      offsets[id] = length;
      put(`${id} 0 obj\n`);
      if (stream === undefined) put(body);
      else {
        const data = typeof stream === "string" ? enc.encode(stream) : stream;
        put(`<< ${body} /Length ${data.length} >>\nstream\n`); put(data); put("\nendstream");
      }
      put("\nendobj\n");
    };
    put(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // %PDF-1.7
    const inUse = names.filter((n) => used[n].size);
    const fontAt = (/** @type {string} */ n) => 5 + 5 * inUse.indexOf(n), pageAt = (/** @type {number} */ i) => 5 + 5 * inUse.length + 2 * i;
    // At full size, never "fit to page"; both sides, and the paper that fits
    const how = `/ViewerPreferences << /PrintScaling /None /PickTrayByPDFSize true /DisplayDocTitle true${flip ? ` /Duplex /DuplexFlip${flip === "short" ? "Short" : "Long"}Edge` : " /Duplex /Simplex"} >>`;
    obj(1, `<< /Type /Catalog /Pages 2 0 R /Lang (en-US) ${how} >>`);
    obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageAt(i)} 0 R`).join(" ")}] >>`);
    obj(3, `<< /Title ${words(title)} /Producer (Perfetto Kitchen) >>`);
    obj(4, `<< /Font << ${inUse.map((n) => `/F${names.indexOf(n)} ${fontAt(n)} 0 R`).join(" ")} >> /ExtGState << ${[...solid].map(([a, g]) => `/${g} << /ca ${a} /CA ${a} >>`).join(" ")} >> /Shading << ${shades.map((s, i) => `/S${i} ${s}`).join(" ")} >> >>`);
    for (const n of inUse) {
      const f = fonts[n], id = fontAt(n), name = "PRFTTO+Perfetto" + n.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join("");
      const chars = [...used[n]].sort((a, b) => a - b).map((c) => /** @type {const} */ ([c, /** @type {number} */ (f.map.get(c))]));
      const wide = new Map(chars.map(([, g]) => [g, f.widths[g]]));
      obj(id, `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${id + 1} 0 R] /ToUnicode ${id + 4} 0 R >>`);
      obj(id + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor ${id + 2} 0 R /DW 500 /W [${[...wide].sort((a, b) => a[0] - b[0]).map(([g, w]) => `${g} [${n2(w)}]`).join(" ")}] >>`);
      obj(id + 2, `<< /Type /FontDescriptor /FontName /${name} /Flags ${f.slant ? 68 : 4} /FontBBox [${f.bbox.join(" ")}] /ItalicAngle ${n2(f.slant)} /Ascent ${Math.round(f.ascent * 1000)} /Descent ${-Math.round(f.descent * 1000)} /CapHeight ${Math.round(f.ascent * 900)} /StemV 80 /FontFile2 ${id + 3} 0 R >>`);
      obj(id + 3, `/Length1 ${f.bytes.length}`, f.bytes);
      // So the words can be searched and copied; at most 100 to a list
      const lists = [];
      for (let i = 0; i < chars.length; i += 100) { const some = chars.slice(i, i + 100); lists.push(`${some.length} beginbfchar\n${some.map(([c, g]) => `<${hex4(g)}> <${hex4(c)}>`).join("\n")}\nendbfchar`); }
      obj(id + 4, "", `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Perfetto def /CMapType 2 def\n1 begincodespacerange <0000> <ffff> endcodespacerange\n${lists.join("\n")}\nendcmap end end`);
    }
    pages.forEach((p, i) => {
      const size = `[0 0 ${n2(p.w * PT)} ${n2(p.h * PT)}]`;
      obj(pageAt(i), `<< /Type /Page /Parent 2 0 R /MediaBox ${size} /TrimBox ${size} /Resources 4 0 R /Contents ${pageAt(i) + 1} 0 R >>`);
      obj(pageAt(i) + 1, "", p.ops.join("\n"));
    });
    const count = pageAt(pages.length), start = length;
    put(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => String(offsets[i + 1]).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    const file = new Uint8Array(length);
    let o = 0;
    for (const p of parts) { file.set(p, o); o += p.length; }
    return file;
  };
  return { page, bytes };
}

/** An SVG path (M, L, H, V, C, S, Z, big or small) as the PDF draws it @param {string} d @param {number} ox @param {number} oy @param {number} k */
export function pathOps(d, ox, oy, k) {
  const X = (/** @type {number} */ x) => n2(ox + x * k), Y = (/** @type {number} */ y) => n2(oy + y * k), out = [];
  let x = 0, y = 0, sx = 0, sy = 0, hx = 0, hy = 0, curve = false; // hx, hy: how the last curve arrived, for S
  for (const [, cmd, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const nums = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number), rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    if (C === "Z") { out.push("h"); x = sx; y = sy; continue; }
    const size = /** @type {Record<string, number>} */ ({ M: 2, L: 2, H: 1, V: 1, C: 6, S: 4 })[C];
    if (!size) throw new Error(`Can't print a drawing with "${cmd}"`);
    for (let i = 0; i + size <= nums.length; i += size) {
      let p = nums.slice(i, i + size);
      const bx = rel ? x : 0, by = rel ? y : 0;
      // S carries on smoothly from the curve before
      if (C === "S") p = [curve ? x - hx + (x - bx) : x - bx, curve ? y - hy + (y - by) : y - by, ...p];
      if (size > 2) { out.push(`${X(bx + p[0])} ${Y(by + p[1])} ${X(bx + p[2])} ${Y(by + p[3])} ${X(bx + p[4])} ${Y(by + p[5])} c`); hx = bx + p[2]; hy = by + p[3]; x = bx + p[4]; y = by + p[5]; curve = true; }
      else {
        curve = false;
        if (C !== "V") x = bx + p[0];
        if (C === "V") y = by + p[0]; else if (C !== "H") y = by + p[1];
        const start = C === "M" && i === 0;
        if (start) { sx = x; sy = y; }
        out.push(`${X(x)} ${Y(y)} ${start ? "m" : "l"}`);
      }
    }
  }
  return out.join(" ");
}
