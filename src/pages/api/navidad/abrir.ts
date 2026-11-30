import type { APIRoute } from "astro";
import { buildState, findByToken, json, markOpened, readJson } from "../../../utils/navidad";

export const prerender = false;

/** The person opened their gift on their personal page. */
export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request);
  if (!body) return json({ ok: false }, 400);

  try {
    const me = await findByToken(String(body.token ?? ""));
    if (!me) return json({ ok: false }, 401);
    const state = await buildState({ meToken: me.token });
    if (!state.drawn) return json({ ok: false, error: "not_drawn" }, 409);
    await markOpened(me);
    return json({ ok: true, state: await buildState({ meToken: me.token }) });
  } catch (err) {
    console.error("[navidad] abrir:", err instanceof Error ? err.message : err);
    return json({ ok: false }, 500);
  }
};

export const ALL: APIRoute = () => json({ ok: false }, 405, { Allow: "POST" });
