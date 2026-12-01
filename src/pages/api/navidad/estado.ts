import type { APIRoute } from "astro";
import { adminRole, buildState, findByToken, json } from "../../../utils/navidad";

export const prerender = false;

/**
 * Live state for /navidad. Polled every few seconds.
 *   - organizer/owner key (x-navidad-key header) → everything for /navidad/admin
 *   - personal token (?t=) → that person's page
 *   - neither → the public /navidad screen: names, the draw and the pairs already revealed at the party
 */
export const GET: APIRoute = async ({ request, url }) => {
  const key = request.headers.get("x-navidad-key");
  const role = adminRole(key);
  const admin = role !== null;
  const token = url.searchParams.get("t") ?? "";

  try {
    const me = token ? await findByToken(token) : null;
    if ((key && !admin) || (token && !me)) return json({ ok: false }, 401);
    const state = await buildState({ meToken: me?.token, admin, watch: !admin && !me });
    return json({ ok: true, admin, owner: role === "owner", state });
  } catch (err) {
    console.error("[navidad] estado:", err instanceof Error ? err.message : err);
    return json({ ok: false }, 500);
  }
};

export const ALL: APIRoute = () => json({ ok: false }, 405, { Allow: "GET" });
