/*
 * Form drafts: the catering order and event inquiry forms keep what's been
 * filled in on the visitor's own device (localStorage), so a refresh or the
 * back button doesn't wipe it. Nothing is sent anywhere. A draft is removed
 * once the form is sent or the visitor starts over, and expires after 14 days.
 */
const MAX_AGE = 14 * 24 * 60 * 60 * 1000;
const VERSION = 1;

export function loadDraft<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d?.v !== VERSION || typeof d.at !== "number" || Date.now() - d.at > MAX_AGE || !d.data) {
      localStorage.removeItem(key);
      return null;
    }
    return d.data as T;
  } catch {
    return null;
  }
}

export function saveDraft(key: string, data: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify({ v: VERSION, at: Date.now(), data }));
  } catch {
    /* private mode or storage full: drafts are a convenience */
  }
}

export function clearDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}
