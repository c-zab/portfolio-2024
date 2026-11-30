import type { APIRoute } from "astro";
import { cleanWishlist, findByToken, json, readJson, saveWishlist } from "../../../utils/navidad";

export const prerender = false;

/** Saves the person's own "carta a Papá Noel" (what they would like to receive). */
export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request, 4000);
  if (!body) return json({ ok: false }, 400);

  try {
    const me = await findByToken(String(body.token ?? ""));
    if (!me) return json({ ok: false }, 401);
    const wishlist = cleanWishlist(body.wishlist);
    await saveWishlist(me, wishlist);
    return json({ ok: true, wishlist: wishlist ?? "" });
  } catch (err) {
    console.error("[navidad] carta:", err instanceof Error ? err.message : err);
    return json({ ok: false }, 500);
  }
};

export const ALL: APIRoute = () => json({ ok: false }, 405, { Allow: "POST" });
