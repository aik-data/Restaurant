/*
 * A photo of each soup on the kitchen's soup list, so the soups are easy to tell apart in the
 * kitchen app's Soup of the day card. Taken or picked on the tablet, made smaller in the
 * browser (a JPEG about 800 pixels across), and kept in the database (soup_photos, store.js),
 * one per soup: the soup's name in lower case is the key. A soup taken off the list loses its photo.
 *
 *   POST /kitchen/soup-photo { soup, photo }  -> add or change a soup's photo ("data:image/jpeg;base64,…"),
 *                                                or take it off (photo null); either view
 *   GET  /soup-photo?soup=minestrone&v=…      -> the picture itself (no sign-in: an <img> can't send one,
 *                                                and a photo of soup is no secret); v changes with each
 *                                                new photo, so a browser keeps a copy for good
 */
import { addLog, database, getSettings } from "./store.js";
import { soupsFrom } from "./live.js";

/** The biggest photo kept, in bytes (the app sends about 100 KB) */
export const MAX_PHOTO_BYTES = 600_000;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

export const soupKey = (name) => String(name || "").trim().toLowerCase();

/** { soup key: version } for every soup with a photo (the version goes in the picture's address) */
export async function soupPhotoVersions(env) {
  const d = await database(env);
  if (!d) return {};
  const { results } = await d.prepare("SELECT soup, v FROM soup_photos").all();
  return Object.fromEntries(results.map((r) => [r.soup, r.v]));
}

/** Photos of soups that aren't on the list anymore go */
export async function pruneSoupPhotos(env, list) {
  const d = await database(env);
  if (!d) return;
  await d.prepare("DELETE FROM soup_photos WHERE soup NOT IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(list.map(soupKey))).run();
}

// Is it really a picture? The first bytes of a JPEG, PNG or WebP file
function looksLike(type, base64) {
  let head;
  try { head = atob(base64.slice(0, 16)); } catch { return false; }
  if (type === "image/jpeg") return head.startsWith("\xFF\xD8\xFF");
  if (type === "image/png") return head.startsWith("\x89PNG");
  return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
}

/** Add, change or take off a soup's photo. Returns what happened, in words. */
export async function soupPhotoAction(env, { who }, a, refuse, now) {
  const { list } = soupsFrom(await getSettings(env), "");
  const name = list.find((x) => soupKey(x) === soupKey(a.soup));
  if (!name) refuse("That soup isn't on the list.");
  const d = await database(env);
  const key = soupKey(name);
  if (a.photo == null || a.photo === "") {
    const r = await d.prepare("DELETE FROM soup_photos WHERE soup = ?1").bind(key).run();
    if (!r.meta?.changes) refuse(`${name} has no photo.`);
    const done = `Took the photo off ${name}`;
    await addLog(env, who, done);
    return done;
  }
  const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(a.photo));
  if (!m || !TYPES.includes(m[1]) || !looksLike(m[1], m[2])) refuse("That photo didn't come through. Try another one.");
  if (Math.floor((m[2].length * 3) / 4) > MAX_PHOTO_BYTES) refuse("That photo is too big. Try another one.");
  const had = await d.prepare("SELECT 1 FROM soup_photos WHERE soup = ?1").bind(key).first();
  // A new version each time, so the new photo's address is new and no old copy is shown
  const v = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  await d.prepare(
    "INSERT INTO soup_photos (soup, type, data, v, set_at, set_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6) " +
    "ON CONFLICT (soup) DO UPDATE SET type = excluded.type, data = excluded.data, v = excluded.v, set_at = excluded.set_at, set_by = excluded.set_by"
  ).bind(key, m[1], m[2], v, now.toISOString(), who).run();
  const done = had ? `Changed the photo of ${name}` : `Added a photo of ${name}`;
  await addLog(env, who, done);
  return done;
}

/** The picture itself (GET /soup-photo) */
export async function serveSoupPhoto(env, url) {
  const key = soupKey(url.searchParams.get("soup")).slice(0, 60);
  const d = await database(env);
  const row = key && d ? await d.prepare("SELECT type, data FROM soup_photos WHERE soup = ?1").bind(key).first() : null;
  if (!row) return new Response("No photo of that soup.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const bin = atob(row.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: {
      "Content-Type": row.type,
      // The address changes with each new photo (v), so a copy can be kept for good
      "Cache-Control": url.searchParams.get("v") ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
