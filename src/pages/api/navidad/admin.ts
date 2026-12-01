import type { APIRoute } from "astro";
import {
  adminRole,
  buildState,
  isOwnerKey,
  json,
  readJson,
  resetDraw,
  revealNext,
  runDraw,
} from "../../../utils/navidad";

export const prerender = false;

/**
 * Organizer actions for /navidad/admin. Needs the x-navidad-key header (NAVIDAD_ADMIN_KEY or NAVIDAD_OWNER_KEY).
 *   sortear   → runs the draw (only once)
 *   revelar   → party reveal, one more pair
 *   reiniciar → starts over: deletes the draw, the reveal, the letters and the visit counts (links stay).
 *               Owner only: logged in with NAVIDAD_OWNER_KEY, or the organizer also sends it in x-navidad-owner-key.
 */
export const POST: APIRoute = async ({ request }) => {
  const role = adminRole(request.headers.get("x-navidad-key"));
  if (!role) return json({ ok: false }, 401);

  const body = await readJson(request);
  const action = body?.action;

  try {
    if (action === "sortear") {
      const done = await runDraw();
      return json({ ok: true, alreadyDrawn: !done, state: await buildState({ admin: true }) });
    }
    if (action === "revelar") {
      await revealNext();
      return json({ ok: true, state: await buildState({ admin: true }) });
    }
    if (action === "reiniciar") {
      const owner = role === "owner" || isOwnerKey(request.headers.get("x-navidad-owner-key"));
      if (!owner) return json({ ok: false, error: "owner_only" }, 403);
      await resetDraw();
      return json({ ok: true, state: await buildState({ admin: true }) });
    }
    return json({ ok: false }, 400);
  } catch (err) {
    console.error("[navidad] admin:", err instanceof Error ? err.message : err);
    return json({ ok: false }, 500);
  }
};

export const ALL: APIRoute = () => json({ ok: false }, 405, { Allow: "POST" });
