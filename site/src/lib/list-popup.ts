/*
 * The email list pop-up on the home page (components/site/ListPopup.tsx): may it show?
 * Remembered in this browser only:
 *   "joined"        signed up with any of the site's sign-up forms: it doesn't show again
 *   "closed:<time>" closed with its X or Escape: it stays away for QUIET_DAYS
 */
const KEY = "pf-list-pop";
export const QUIET_DAYS = 14;

export function listPopupAllowed(now = Date.now()) {
  try {
    const v = localStorage.getItem(KEY);
    if (!v) return true;
    if (v === "joined") return false;
    const at = Number(v.split(":")[1]);
    return !(at > 0 && now - at < QUIET_DAYS * 86_400_000);
  } catch {
    return true; // storage blocked: it can show, and its X still closes it for this visit
  }
}

export function rememberJoined() {
  try { localStorage.setItem(KEY, "joined"); } catch { /* storage blocked */ }
}

export function rememberClosed(now = Date.now()) {
  try { localStorage.setItem(KEY, `closed:${now}`); } catch { /* storage blocked */ }
}
