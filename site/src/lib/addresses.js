/*
 * The website's own list of addresses around Tehachapi (address-list.js), so suggestions come
 * up with every letter typed, on the phone itself, with nothing to wait for. The page loads it
 * when delivery is chosen; the Worker uses it to say where an address is (address.js).
 */
import { TEXT } from "./address-list.js";

/** Kinds of street, as the post office shortens them, and what people type */
const KINDS = {
  dr: "drive", ct: "court", rd: "road", st: "street", way: "wy", ln: "lane", ave: "avenue av", pl: "place", blvd: "boulevard bl", cir: "circle", trl: "trail",
  pkwy: "parkway", ter: "terrace", loop: "", hwy: "highway",
};
const SAME = { north: "n", south: "s", east: "e", west: "w", mt: "mount", mtn: "mountain", saint: "st" };
for (const [k, more] of Object.entries(KINDS)) for (const w of more.split(" ")) if (w) SAME[w] = k;
const WAYS = new Set(["n", "s", "e", "w"]);

/** The communities whose mail is a town's on the list */
const TOWNS = { tehachapi: "93561", "golden hills": "93561", "bear valley springs": "93561", "bear valley": "93561", "stallion springs": "93561", "cummings valley": "93561", "monolith": "93561" };

const words = (s) => String(s || "").toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9/]+/g, " ").trim().split(" ").filter(Boolean);
const short = (w) => SAME[w] || w;

let list = null;
/** The list, read once: { towns, streets: [{ name, town, zip, near, numbers, way, words, kind }] } */
export function addressList() {
  if (list) return list;
  const { towns, streets } = JSON.parse(TEXT);
  for (const t of towns) TOWNS[t.split(",")[0].toLowerCase()] ??= t.slice(-5);
  list = streets.map(([name, t, near, numbers]) => {
    const all = words(name).map(short);
    const way = all.length > 1 && WAYS.has(all[0]) ? all.shift() : "";
    const after = all.length > 2 && WAYS.has(all[all.length - 1]) ? all.pop() : "";
    const kind = all.length > 1 && Object.hasOwn(KINDS, all[all.length - 1]) ? all.pop() : "";
    return { name, town: towns[t], zip: towns[t].slice(-5), near, numbers: numbers ? numbers.replace(/_/g, " ").split(" ").reduce(halves, []) : [], way: way || after, words: all, kind };
  });
  return list;
}
/** "416 1/2" is one house number, and "20020 A" too */
const halves = (out, n) => { if (/^(1\/2|[A-Z])$/.test(n) && out.length) out[out.length - 1] += " " + n; else out.push(n); return out; };

/** How many letters are wrong (a letter off, missing, extra, or two swapped), up to `most`; b may go on past the end when `start` */
function slips(a, b, most, start) {
  let two = null, row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (two && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], two[j - 2] + 1);
    }
    if (Math.min(...next) > most) return most + 1;
    two = row;
    row = next;
  }
  return start ? Math.min(...row) : row[b.length];
}

/** What's typed, taken apart: the house number, the street's words, and the town or ZIP after them */
export function readTyped(text) {
  const parts = String(text || "").split(",");
  let zip = "", rest = words(parts[0]), number = "";
  // The house number, with "1/2" or a letter that isn't a street's ("12 E St")
  if (/^\d+[a-z]?$/.test(rest[0] || "") && (rest.length > 1 || /^\d+$/.test(rest[0]))) {
    number = rest.shift().toUpperCase().replace(/^(\d+)([A-Z])$/, "$1 $2");
    if (rest[0] === "1/2") number += " " + rest.shift();
  }
  let after = parts.slice(1).flatMap(words);
  // No comma: the state, ZIP and town at the end
  const z = rest.findIndex((w, i) => i > 0 && /^\d{5}$/.test(w));
  if (z > 0) { after.push(...rest.slice(z)); rest = rest.slice(0, z); }
  if (rest.length > 2 && /^(ca|calif|california)$/.test(rest[rest.length - 1])) { after.push("ca"); rest.pop(); }
  zip = after.find((w) => /^\d{5}$/.test(w)) || "";
  // ("Avenue A" and "W Avenue A 10" begin with theirs)
  const kindAt = rest.findIndex((w, i) => i > 0 && Object.hasOwn(KINDS, short(w)) && !(i === 1 && short(w) === "ave" && WAYS.has(short(rest[0])) && rest.length > 2));
  if (kindAt > 0) {
    // "sears dr teha": the town after the kind of street; "#4" or "apt 4" is left out
    const more = rest.slice(kindAt + 1);
    if (more.length && !Object.hasOwn(KINDS, short(more[more.length - 1])) && !(more.length === 1 && WAYS.has(short(more[0])))) { after = [...more, ...after]; rest = rest.slice(0, kindAt + 1); }
  }
  const town = after.filter((w) => !/^(\d.*|us|usa|apt|unit|ste|suite|spc|space)$/.test(w));
  // The state after the town, or the start of it ("tehachapi c"); not California City's
  if (town.length > 1 ? "california".startsWith(town[town.length - 1]) : /^(ca|calif|california)$/.test(town[0] || "")) town.pop();
  return { number, street: rest, town: town.join(" "), zip };
}

/** How well a street fits the words typed: 0 is the best, null isn't it. ending: the last word is still being typed */
function fit(s, typed, ending, loose) {
  const t = typed.map(short);
  // "E" of "E Tehachapi Blvd"; or the street's own name ("E St")
  if (t.length === 1 && WAYS.has(t[0]) && s.way === t[0]) return 0.5; // "209 S": Green St's next
  const own = fitName(s, t, typed, 0, ending, loose);
  if (t.length < 2 || !WAYS.has(t[0]) || (s.way && s.way !== t[0])) return own;
  const way = fitName(s, t.slice(1), typed.slice(1), s.way ? 0 : 1, ending, loose);
  return own === null ? way : way === null ? own : Math.min(own, way);
}
function fitName(s, t, typed, cost, ending, loose) {
  if (!t.length) return null;
  const raw = typed[typed.length - 1];
  const names = s.words;
  let i = 0;
  for (; i < t.length && i < names.length; i++) {
    const last = i === t.length - 1, a = last && ending ? typed[typed.length - 1] : t[i];
    const b = names[i];
    if (t[i] === b || a === b) continue;
    if (last && ending && b.startsWith(a)) { cost += 0.1; continue; }
    if (loose && a.length >= 4) {
      const most = a.length >= 7 ? 2 : 1, off = slips(a, b, most, last && ending);
      if (off <= most && a[0] === b[0]) { cost += 2 + off; continue; }
    }
    // Words run together or split: "rollingoak" is "Rolling Oak"
    const run = t.slice(i).join("");
    const left = names.slice(i).join("");
    if (run.length >= 4 && (left === run || (ending && left.startsWith(run)))) return cost + 0.5;
    return null;
  }
  if (i < t.length) {
    // The kind of street: "dr", "drive", or the start of it
    const k = t[i];
    if (t.length - i > 1 && !(t.length - i === 2 && WAYS.has(t[i + 1]))) return null;
    if (k === s.kind || (WAYS.has(k) && s.way === k)) return cost;
    if (ending && i === t.length - 1 && s.kind && (s.kind.startsWith(raw) || KINDS[s.kind].split(" ").some((w) => w.startsWith(raw)))) return cost + 0.1;
    if (Object.hasOwn(KINDS, k)) return cost + 3; // "Sears Rd" for Sears Dr: maybe
    return null;
  }
  return cost + (i < names.length ? 0.3 : 0);
}

/** Is the town typed so far this street's? ("teha", "golden hills", "93561") */
function inTown(s, { town, zip }, ending) {
  if (zip && zip !== s.zip) return false;
  if (!town) return true;
  return Object.entries(TOWNS).some(([name, z]) => z === s.zip && (ending ? name.startsWith(town) : name === town || slips(town, name, 1) <= 1));
}

/** Could a street have this house number? (about where its others are) */
function inRange(s, number) {
  if (s.numbers.length < 3) return true;
  const n = parseInt(number), low = parseInt(s.numbers[0]), high = parseInt(s.numbers[s.numbers.length - 1]);
  return n >= low * 0.8 - 100 && n <= high * 1.2 + 100;
}

const label = (s, number) => `${number ? number + " " : ""}${s.name}, ${s.town}`;

/**
 * Up to `most` suggestions for what's typed so far, best first, nearer the restaurant first:
 * [{ text, kind }]. kind "house" is an address on the list; "new" is the number typed on a
 * street that's on it (a new house, or a slip: the page asks to check it), only when no house
 * fits as well; "street" still needs its house number.
 */
export function suggestAddresses(typed, most = 6) {
  const q = readTyped(typed);
  const all = addressList();
  const out = [], fresh = [];
  const add = (s, number, kind, rank) => out.push({ text: label(s, number), kind, rank, near: s.near, size: number.length });
  const best = () => {
    const seen = new Set();
    return out.sort((a, b) => a.rank - b.rank || a.size - b.size || a.near - b.near || (a.text < b.text ? -1 : 1)).filter((x) => !seen.has(x.text) && seen.add(x.text)).slice(0, most).map(({ text, kind }) => ({ text, kind }));
  };
  if (!q.street.length) {
    if (q.number.length < 3) return [];
    for (const s of all) for (const n of s.numbers) if (n.startsWith(q.number)) add(s, n, "house", 0);
    return best();
  }
  if (!q.number && q.street.join("").length < 2) return [];
  const finished = !/[a-z0-9]$/i.test(String(typed)) || !!q.town || !!q.zip;
  for (const loose of [false, true]) {
    for (const s of all) {
      if (!inTown(s, q, true)) continue;
      const cost = fit(s, q.street, !finished, loose);
      if (cost === null) continue;
      if (!q.number) { add(s, "", "street", cost); continue; }
      let listed = false;
      for (const n of s.numbers) {
        if (n === q.number) { add(s, n, "house", cost); listed = true; }
        else if (n.startsWith(q.number)) add(s, n, "house", cost + 1.5);
      }
      // Not on the list: only once the street is plain
      if (!listed && q.street.join("").length >= 3) fresh.push({ s, cost, odd: !inRange(s, q.number) });
    }
    if (out.length || fresh.length) break;
  }
  const house = Math.min(...out.filter((x) => x.kind === "house").map((x) => x.rank));
  const plausible = fresh.filter((f) => f.cost < house).sort((a, b) => a.cost - b.cost || a.odd - b.odd || a.s.near - b.s.near);
  for (const f of plausible.filter((x) => !x.odd || !plausible.some((y) => !y.odd && y.cost <= x.cost)).slice(0, 3)) add(f.s, q.number, "new", f.cost + 5);
  return best();
}

/** Is it an address in a town on the list? (then a street that isn't on it is most likely a slip) */
export function isAroundHere(text) {
  const q = readTyped(text);
  addressList();
  return q.zip ? Object.values(TOWNS).includes(q.zip) : Object.hasOwn(TOWNS, q.town);
}

/** The whole address, once what's typed can only be one house ("209 green st"); otherwise null */
export function wholeAddress(typed) {
  if (/#|\b(apt|apartment|unit|ste|suite|spc|space|lot|bldg)\b/i.test(typed)) return null; // it would be lost
  const q = readTyped(typed);
  if (!q.number || q.street.join("").length < 3) return null;
  const same = suggestAddresses(typed).filter((x) => x.kind === "house" && x.text.toLowerCase().startsWith(q.number.toLowerCase() + " "));
  return same.length === 1 && findAddress(typed)?.house >= 0 ? same[0].text : null;
}

/**
 * Where a whole address is on the list: { street (its place on the list), house (its place among
 * the street's numbers, or -1: the number isn't on it), nearest (the closest that is) } or null when it isn't around here.
 */
export function findAddress(text) {
  const q = readTyped(text);
  if (!q.street.length) return null;
  let best = null;
  addressList().forEach((s, street) => {
    if (!inTown(s, q, false)) return;
    const cost = fit(s, q.street, false, false);
    if (cost === null) return;
    let house = s.numbers.indexOf(q.number);
    // "20020 A" when only 20020 is on the list
    if (house < 0) house = s.numbers.indexOf(q.number.split(" ")[0]);
    // No town typed: Tehachapi's streets first
    const rank = cost + (house < 0 ? 5 : 0) + (q.zip || q.town || s.zip === "93561" ? 0 : 20) + s.near / 1000;
    if (best && best.rank <= rank) return;
    // The number closest to it; the middle of the street without one
    let nearest = q.number ? 0 : s.numbers.length >> 1;
    s.numbers.forEach((n, i) => { if (Math.abs(parseInt(n) - parseInt(q.number)) < Math.abs(parseInt(s.numbers[nearest]) - parseInt(q.number))) nearest = i; });
    best = { street, house, nearest, rank };
  });
  return best && { street: best.street, house: best.house, nearest: best.nearest };
}
