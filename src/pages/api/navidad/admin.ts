import type { APIRoute } from "astro";
import {
  adminKeyConfigured,
  buildState,
  isAdminKey,
  isOwnerKey,
  json,
  ownerKeyConfigured,
  readJson,
  resetDraw,
  revealNext,
  runDraw,
} from "../../../utils/navidad";

export const prerender = false;

/**
 * Organizer actions for /navidad/admin. Needs the x-navidad-key header (NAVIDAD_ADMIN_KEY).
 *   sortear   → runs the draw (only once)
 *   revelar   → party reveal, one more pair
 *   reiniciar → deletes the draw and the reveal progress (links and letters stay).
 *               Owner only: also needs x-navidad-owner-key (NAVIDAD_OWNER_KEY), which the host does not have.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!adminKeyConfigured()) return json({ ok: false, error: "admin_key_missing" }, 503);
  if (!isAdminKey(request.headers.get("x-navidad-key"))) return json({ ok: false }, 401);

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
      if (!ownerKeyConfigured()) return json({ ok: false, error: "owner_key_missing" }, 503);
      if (!isOwnerKey(request.headers.get("x-navidad-owner-key"))) return json({ ok: false, error: "owner_only" }, 403);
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
