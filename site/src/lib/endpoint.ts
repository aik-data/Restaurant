/*
 * The email backend's address (the Cloudflare Worker in worker/), from
 * cateringEndpoint in menu-data.js. A test build can point it somewhere else
 * with PUBLIC_CATERING_ENDPOINT, or set it to "none": the forms then show a
 * preview instead of sending, and nothing loads live settings.
 */
import { D } from "./data";

const override = import.meta.env.PUBLIC_CATERING_ENDPOINT as string | undefined;
export const BACKEND: string = override === "none" ? "" : override || D.info.cateringEndpoint;

/** "status" -> "/api/status" (or "https://…/status" for a full address; "" without a backend) */
export function backendUrl(path: string) {
  if (!BACKEND) return "";
  const base = BACKEND.endsWith("/") ? BACKEND : BACKEND + "/";
  return /^https?:\/\//.test(base) ? new URL(path, base).href : base + path.replace(/^\//, "");
}
