import type { APIRoute } from "astro";
import { adminKeyConfigured, buildState, findByToken, isAdminKey, json } from "../../../utils/navidad";

export const prerender = false;

/**
 * Live state for /navidad. Polled every few seconds.
 * Needs a personal token (?t=) or the admin key (x-navidad-key header).
 */
export const GET: APIRoute = async ({ request, url }) => {
  const sentKey = request.headers.get("x-navidad-key");
  if (sentKey && !adminKeyConfigured()) return json({ ok: false, error: "admin_key_missing" }, 503);
  const admin = isAdminKey(sentKey);
  const token = url.searchParams.get("t") ?? "";

  try {
    const me = token ? await findByToken(token) : null;
    if (!admin && !me) return json({ ok: false }, 401);
    const state = await buildState({ meToken: me?.token, admin });
    return json({ ok: true, admin, state });
  } catch (err) {
    console.error("[navidad] estado:", err instanceof Error ? err.message : err);
    return json({ ok: false }, 500);
  }
};

export const ALL: APIRoute = () => json({ ok: false }, 405, { Allow: "GET" });
