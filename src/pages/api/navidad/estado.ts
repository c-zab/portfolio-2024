import type { APIRoute } from "astro";
import { adminRole, buildState, findByToken, json } from "../../../utils/navidad";

export const prerender = false;

/**
 * Live state for /navidad. Polled every few seconds.
 * Needs a personal token (?t=) or the organizer/owner key (x-navidad-key header).
 */
export const GET: APIRoute = async ({ request, url }) => {
  const role = adminRole(request.headers.get("x-navidad-key"));
  const admin = role !== null;
  const token = url.searchParams.get("t") ?? "";

  try {
    const me = token ? await findByToken(token) : null;
    if (!admin && !me) return json({ ok: false }, 401);
    const state = await buildState({ meToken: me?.token, admin });
    return json({ ok: true, admin, owner: role === "owner", state });
  } catch (err) {
    console.error("[navidad] estado:", err instanceof Error ? err.message : err);
    return json({ ok: false }, 500);
  }
};

export const ALL: APIRoute = () => json({ ok: false }, 405, { Allow: "GET" });
