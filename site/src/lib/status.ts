/** Live open / closed text from the restaurant's schedule, in Tehachapi time. */
export type OpenState = "open" | "soon" | "closed";

type Schedule = {
  days: number[]; // 0 = Sunday ... 6 = Saturday
  open: string; // "16:30"
  close: string; // "20:00"
  timeZone: string;
  closed?: string[]; // extra closed dates, "YYYY-MM-DD" (holidays, vacations)
  hours?: Record<string, { open: string; close: string }>; // special hours by date (kitchen app)
};

const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function openStatus(s: Schedule, now = new Date()) {
  const parts: Record<string, string> = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone: s.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23",
  }).formatToParts(now).forEach((p) => { parts[p.type] = p.value; });

  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  const mins = parseInt(parts.hour, 10) * 60 + parseInt(parts.minute, 10);
  const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const label = (m: number) => { const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + (mm ? ":" + String(mm).padStart(2, "0") : "") + (h < 12 ? " am" : " pm"); };

  // the restaurant's calendar date, i days from today
  const today = Date.UTC(+parts.year, +parts.month - 1, +parts.day);
  const dateAt = (i: number) => new Date(today + i * 864e5).toISOString().slice(0, 10);
  const closed = new Set(s.closed ?? []);
  // opening hours i days from today, or null when closed (special hours can open a normally closed day)
  const hoursOn = (i: number) => {
    const d = dateAt(i);
    if (closed.has(d)) return null;
    const special = s.hours?.[d];
    if (special) return { open: toMin(special.open), close: toMin(special.close) };
    return s.days.includes((day + i) % 7) ? { open: toMin(s.open), close: toMin(s.close) } : null;
  };

  const nextOpen = () => {
    for (let i = 1; i <= 60; i++) {
      const h = hoursOn(i);
      if (!h) continue;
      const when = i === 1 ? "tomorrow" : i < 7 ? NAMES[(day + i) % 7] : new Date(today + i * 864e5).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
      return when + " at " + label(h.open);
    }
    return "soon";
  };

  const h = hoursOn(0);
  if (h && mins < h.open) return { state: "soon" as OpenState, text: "Opening tonight at " + label(h.open) };
  if (h && mins < h.close) return { state: "open" as OpenState, text: "Open now · until " + label(h.close) };
  if (h) return { state: "closed" as OpenState, text: "Closed for tonight · back " + nextOpen() };
  return { state: "closed" as OpenState, text: "Closed today · back " + nextOpen() };
}
