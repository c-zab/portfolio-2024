import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "../db/supabase-admin";

/**
 * Intercambio de regalos · Familia Zabaleta 2026 (/navidad).
 * Server-only — uses the service-role client. Tables live in supabase/navidad.sql.
 *
 * Everyone enters with a personal link (/navidad/<token>), so every read is tied to a person.
 * Nothing here ever sends who gives to whom, except:
 *   - `me.receiver` to that person only, after the draw;
 *   - the pairs already revealed live (revealed_count), to the organizer/owner page and the public /navidad screen.
 */

/** Who opens the party reveal. The draw is rotated so this person is position 1. */
const FIRST_GIVER = "Mami Nelly";

const TOKEN_RE = /^[0-9a-f]{12}$/;
const WISHLIST_MAX = 600;

/** Letters to Papá Noel can be written or changed through 20 Dec 2026 (Bolivia time); after that they are final. */
const WISHLIST_DEADLINE = new Date("2026-12-21T00:00:00-04:00");

export function wishlistOpen(now = new Date()) {
  return now < WISHLIST_DEADLINE;
}

export type Participant = {
  id: string;
  name: string;
  house: number;
  token: string;
  wishlist: string | null;
  visits: number;
  first_visit_at: string | null;
  last_visit_at: string | null;
  opened_at: string | null;
};

type Assignment = { position: number; giver_id: string; receiver_id: string };

export type NavidadState = {
  total: number;
  drawn: boolean;
  openedCount: number;
  people: { name: string; opened: boolean }[];
  revealedCount: number;
  revealed: { from: string; to: string }[];
  nextGiver: string | null;
  me?: {
    name: string;
    opened: boolean;
    wishlist: string;
    canEditWishlist: boolean;
    receiver: { name: string; wishlist: string } | null;
  };
  admin?: {
    participants: {
      name: string;
      token: string;
      visits: number;
      lastVisitAt: string | null;
      opened: boolean;
      hasWishlist: boolean;
    }[];
  };
};

const PARTICIPANT_COLUMNS = "id, name, house, token, wishlist, visits, first_visit_at, last_visit_at, opened_at";

export function isValidToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}

function sameSecret(key: string | null | undefined, expected: string | undefined) {
  if (!expected || !key) return false;
  const a = Buffer.from(key);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Organizer key (owner and host): draw and party reveal. */
export function isAdminKey(key: string | null | undefined) {
  return sameSecret(key, import.meta.env.NAVIDAD_ADMIN_KEY);
}

/** Owner-only key (Carlos): the only one that can delete the draw. Not shared with the host. */
export function isOwnerKey(key: string | null | undefined) {
  return sameSecret(key, import.meta.env.NAVIDAD_OWNER_KEY);
}

/**
 * Who is behind an admin key: the owner (can do everything, including deleting the draw),
 * the organizer (draw, reveal, links), or nobody.
 */
export function adminRole(key: string | null | undefined): "owner" | "admin" | null {
  if (isOwnerKey(key)) return "owner";
  if (isAdminKey(key)) return "admin";
  return null;
}

export function cleanWishlist(value: unknown) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n/g, "\n").trim().slice(0, WISHLIST_MAX);
  return text.length ? text : null;
}

async function listParticipants(): Promise<Participant[]> {
  const { data, error } = await supabaseAdmin.from("navidad_participants").select(PARTICIPANT_COLUMNS);
  if (error) throw new Error(`navidad participants: ${error.message}`);
  return (data ?? []) as Participant[];
}

/** Names only, sorted, for the public /navidad entry page. Never tokens, houses or the draw. */
export async function listParticipantNames(): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from("navidad_participants").select("name");
  if (error) throw new Error(`navidad names: ${error.message}`);
  return ((data ?? []) as { name: string }[]).map((p) => p.name).sort((a, b) => a.localeCompare(b, "es"));
}

export async function findByToken(token: string): Promise<Participant | null> {
  if (!isValidToken(token)) return null;
  const { data, error } = await supabaseAdmin
    .from("navidad_participants")
    .select(PARTICIPANT_COLUMNS)
    .eq("token", token)
    .maybeSingle();
  if (error) throw new Error(`navidad participant: ${error.message}`);
  return (data as Participant) ?? null;
}

async function readState() {
  const { data, error } = await supabaseAdmin
    .from("navidad_state")
    .select("drawn_at, revealed_count")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new Error(`navidad state: ${error.message}`);
  return { drawnAt: data?.drawn_at ?? null, revealedCount: data?.revealed_count ?? 0 };
}

async function listAssignments(): Promise<Assignment[]> {
  const { data, error } = await supabaseAdmin
    .from("navidad_assignments")
    .select("position, giver_id, receiver_id")
    .order("position", { ascending: true });
  if (error) throw new Error(`navidad assignments: ${error.message}`);
  return (data ?? []) as Assignment[];
}

/** Counts a visit to a personal link (who entered, how often, when). */
export async function recordVisit(person: Participant) {
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from("navidad_participants")
    .update({
      visits: person.visits + 1,
      last_visit_at: now,
      first_visit_at: person.first_visit_at ?? now,
    })
    .eq("id", person.id);
  if (error) console.error("[navidad] visit failed:", error.message);
}

export async function markOpened(person: Participant) {
  if (person.opened_at) return;
  const { error } = await supabaseAdmin
    .from("navidad_participants")
    .update({ opened_at: new Date().toISOString() })
    .eq("id", person.id)
    .is("opened_at", null);
  if (error) throw new Error(`navidad open: ${error.message}`);
}

export async function saveWishlist(person: Participant, wishlist: string | null) {
  const { error } = await supabaseAdmin.from("navidad_participants").update({ wishlist }).eq("id", person.id);
  if (error) throw new Error(`navidad wishlist: ${error.message}`);
}

function shuffle<T>(items: T[]) {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** One closed chain where nobody gives to someone from their own house. */
function drawChain(people: Participant[]) {
  for (let attempt = 0; attempt < 50000; attempt++) {
    const order = shuffle(people);
    const ok = order.every((p, i) => p.house !== order[(i + 1) % order.length].house);
    if (!ok) continue;
    const start = Math.max(
      0,
      order.findIndex((p) => p.name === FIRST_GIVER)
    );
    return [...order.slice(start), ...order.slice(0, start)];
  }
  throw new Error("navidad draw: no valid chain found");
}

/** Runs the draw once. Returns false if it was already done. */
export async function runDraw() {
  const people = await listParticipants();
  const order = drawChain(people);
  const { data, error } = await supabaseAdmin.rpc("navidad_save_draw", { p_order: order.map((p) => p.id) });
  if (error) throw new Error(`navidad draw: ${error.message}`);
  return data === true;
}

export async function revealNext() {
  const { error } = await supabaseAdmin.rpc("navidad_reveal_next");
  if (error) throw new Error(`navidad reveal: ${error.message}`);
}

/**
 * Owner only: starts everything over. Deletes the draw and the reveal (navidad_reset), and also
 * every letter to Papá Noel and the visit counts. The people and their personal links stay the same.
 */
export async function resetDraw() {
  const { error } = await supabaseAdmin.rpc("navidad_reset");
  if (error) throw new Error(`navidad reset: ${error.message}`);
  const { error: clearError } = await supabaseAdmin
    .from("navidad_participants")
    .update({ wishlist: null, visits: 0, first_visit_at: null, last_visit_at: null })
    .not("id", "is", null);
  if (clearError) throw new Error(`navidad reset letters/visits: ${clearError.message}`);
}

export async function buildState({
  meToken,
  admin,
  watch,
}: {
  meToken?: string;
  admin?: boolean;
  /** Public /navidad screen: follows the draw and the party reveal, but gets no personal data. */
  watch?: boolean;
}): Promise<NavidadState> {
  const [people, state, assignments] = await Promise.all([listParticipants(), readState(), listAssignments()]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const drawn = Boolean(state.drawnAt) && assignments.length === people.length;
  const revealedCount = drawn ? Math.min(state.revealedCount, assignments.length) : 0;

  const sorted = people.slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
  const result: NavidadState = {
    total: people.length,
    drawn,
    openedCount: people.filter((p) => p.opened_at).length,
    people: sorted.map((p) => ({ name: p.name, opened: Boolean(p.opened_at) })),
    // The pairs already revealed at the party go to the organizer/owner and to the public /navidad screen.
    // Pairs not revealed yet never leave the server. A personal link only gets its own pair (`me`).
    revealedCount: admin || watch ? revealedCount : 0,
    revealed:
      admin || watch
        ? assignments.slice(0, revealedCount).map((a) => ({
            from: byId.get(a.giver_id)?.name ?? "",
            to: byId.get(a.receiver_id)?.name ?? "",
          }))
        : [],
    nextGiver:
      admin && drawn && revealedCount < assignments.length
        ? (byId.get(assignments[revealedCount].giver_id)?.name ?? null)
        : null,
  };

  const me = meToken ? people.find((p) => p.token === meToken) : undefined;
  if (me) {
    const mine = drawn ? assignments.find((a) => a.giver_id === me.id) : undefined;
    const receiver = mine ? byId.get(mine.receiver_id) : undefined;
    result.me = {
      name: me.name,
      opened: Boolean(me.opened_at),
      wishlist: me.wishlist ?? "",
      canEditWishlist: wishlistOpen(),
      receiver: receiver ? { name: receiver.name, wishlist: receiver.wishlist ?? "" } : null,
    };
  }

  if (admin) {
    result.admin = {
      participants: sorted.map((p) => ({
        name: p.name,
        token: p.token,
        visits: p.visits,
        lastVisitAt: p.last_visit_at,
        opened: Boolean(p.opened_at),
        hasWishlist: Boolean(p.wishlist),
      })),
    };
  }

  return result;
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export async function readJson(request: Request, maxLength = 2000): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (text.length > maxLength) return null;
    const value = JSON.parse(text);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
