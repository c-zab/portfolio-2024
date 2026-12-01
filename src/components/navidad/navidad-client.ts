/**
 * Browser side of /navidad. Polls /api/navidad/estado and animates what changed:
 * the live draw, opened gifts and the party reveal. The admin page also drives the actions.
 * The public /navidad page (mode "watch") only shows the party reveal, following the admin live.
 */

type Pair = { from: string; to: string };
type State = {
  total: number;
  drawn: boolean;
  openedCount: number;
  people: { name: string; opened: boolean }[];
  revealedCount: number;
  revealed: Pair[];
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

const SUSPENSE_SEC = 3.5;
const PARTY_DATE = new Date(2026, 11, 26, 19, 0, 0);
const PALETTE = ["#e63946", "#2a9d5c", "#f2c14e", "#3a86ff", "#ff6fb5", "#f4a261", "#8ac926", "#00b4d8"];
const KEY_STORAGE = "navidad-admin-key";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isAdmin = document.body.dataset.mode === "admin";
const isWatch = document.body.dataset.mode === "watch";
const isPerson = !isAdmin && !isWatch;
// /navidad checks every second so each reveal starts there almost at the same time as on the admin screen.
const POLL_MS = isWatch ? 1000 : 3000;
const token = document.body.dataset.token ?? "";
let adminKey = isAdmin ? (sessionStorage.getItem(KEY_STORAGE) ?? "") : "";
let isOwner = false; // logged in with the owner key: can delete the draw without typing it again

let state: State | null = null;
let busy = false; // an animation is running; polling waits
let activeTab = "";
let adminNextStage = false; // admin pressed "Ahora X entrega su regalo"
const colorOf = new Map<string, string>();
const chipOf = new Map<string, HTMLElement>();

export function start() {
  startSnow();
  startCountdown();
  // A personal link is one simple page (participants + "Mi regalo"): no tabs, globe, feed or party.
  // The public /navidad page: just the party reveal, with its sound.
  if (isAdmin) {
    fillGlobe();
    bindTabs();
    bindSound();
    bindAdmin();
  } else if (isWatch) bindSound();
  else bindPerson();

  if (isAdmin && !adminKey) {
    showLogin();
    return;
  }
  boot();
}

async function boot() {
  const first = await fetchState();
  if (!first) return;
  $("app")!.hidden = false;
  apply(first, true);
  setInterval(poll, POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") poll();
  });
}

async function poll() {
  if (busy) return;
  const next = await fetchState();
  if (next && !busy) apply(next, false);
}

async function fetchState(): Promise<State | null> {
  try {
    const url = isPerson ? `/api/navidad/estado?t=${encodeURIComponent(token)}` : "/api/navidad/estado";
    const res = await fetch(url, { cache: "no-store", headers: isAdmin ? { "x-navidad-key": adminKey } : {} });
    if (res.status === 401) {
      if (isAdmin) showLogin(Boolean(adminKey));
      else if (isWatch) showError();
      else showError("Este enlace no es válido. Escríbele a los organizadores del intercambio de regalos 2026.");
      return null;
    }
    if (!res.ok) throw new Error(String(res.status));
    $("loadError")!.hidden = true;
    const data = await res.json();
    if (isAdmin) setOwner(Boolean(data.owner));
    return data.state as State;
  } catch {
    showError();
    return null;
  }
}

function showError(text?: string) {
  const el = $("loadError")!;
  if (text) el.textContent = text;
  el.hidden = false;
}

// ---------------------------------------------------------------------------
// Apply a new state: render everything, animate what changed since the last one.
// ---------------------------------------------------------------------------
function apply(next: State, initial: boolean) {
  const prev = state;
  state = next;

  if (initial || !colorOf.size || prev?.people.length !== next.people.length) buildRoster(next);

  // /navidad follows the party: each pair the admin reveals gets the same suspense and sound here.
  if (isWatch && !initial && prev && next.drawn && next.revealedCount > prev.revealedCount) {
    playReveal(next).then(() => renderAll(next));
    return;
  }
  if (!isAdmin) {
    renderAll(next);
    return;
  }

  // Feed + live events (organizer/owner page)
  if (initial) {
    log(next.drawn ? "El sorteo ya se hizo. ¡Cada uno tiene a quién regalarle!" : "Esperando el sorteo…");
  } else if (prev) {
    for (const p of next.people) {
      const before = prev.people.find((x) => x.name === p.name);
      if (p.opened && before && !before.opened) log(`${p.name} abrió su regalo`);
    }
    if (prev.drawn && !next.drawn) log("Se reinició el sorteo");
  }

  const startsDraw = !initial && prev && !prev.drawn && next.drawn;

  if (startsDraw) {
    playDraw(next).then(() => renderAll(next));
    return;
  }

  renderAll(next);
  if (initial) switchTab(next.drawn ? "s3" : "s1");
}

function renderAll(s: State) {
  if (isWatch) {
    renderParty(s);
    syncTags(s.revealed, false);
    return;
  }
  renderDraw(s);
  if (!isAdmin) {
    renderPersonal(s);
    return;
  }
  renderMeters(s);
  renderParty(s);
  syncTags(s.revealed, false);
  renderLinks(s);
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------
function bindTabs() {
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => {
    b.addEventListener("click", () => switchTab(b.dataset.tab!));
  });
}

function switchTab(id: string) {
  activeTab = id;
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => {
    b.classList.toggle("on", b.dataset.tab === id);
  });
  document.querySelectorAll<HTMLElement>(".screen").forEach((s) => s.classList.toggle("on", s.id === id));
}

// ---------------------------------------------------------------------------
// 1 · El sorteo
// ---------------------------------------------------------------------------
function buildRoster(s: State) {
  // /navidad has no roster on screen, but the result tags still use each person's color.
  const roster = $("roster") ?? document.createElement("div");
  roster.innerHTML = "";
  colorOf.clear();
  chipOf.clear();
  s.people.forEach((p, i) => {
    const color = PALETTE[i % PALETTE.length];
    colorOf.set(p.name, color);
    const chip = document.createElement("span");
    chip.className = "person";
    chip.style.setProperty("--c", color);
    const ball = document.createElement("span");
    ball.className = "ball";
    chip.append(ball, document.createTextNode(p.name));
    if (s.me && p.name === s.me.name) chip.classList.add("me");
    roster.appendChild(chip);
    chipOf.set(p.name, chip);
  });
}

function renderDraw(s: State) {
  for (const p of s.people) {
    const chip = chipOf.get(p.name);
    if (!chip) continue;
    chip.classList.toggle("done", s.drawn);
    chip.classList.toggle("opened", p.opened);
  }
  const drawBtn = $<HTMLButtonElement>("drawBtn");
  if (drawBtn) {
    drawBtn.disabled = s.drawn;
    drawBtn.textContent = s.drawn ? "Sorteo hecho" : "Clic aquí para sortear";
  }
  const resetDrawBtn = $("resetDrawBtn");
  if (resetDrawBtn) resetDrawBtn.hidden = !s.drawn;
}

function renderMeters(s: State) {
  setMeter("assigned", s.drawn ? s.total : 0, s.total);
  setMeter("opened", s.openedCount, s.total);
}

function setMeter(id: string, n: number, total: number) {
  $(`${id}Txt`)!.textContent = `${n} / ${total}`;
  $(`${id}Bar`)!.style.width = `${total ? (n / total) * 100 : 0}%`;
}

function fillGlobe() {
  const globe = $("globe")!;
  ["🎁", "🎄", "🎁", "🎄", "🎁", "🎄", "🎁", "🎄"].forEach((e, i) => {
    const t = document.createElement("span");
    t.className = "tag";
    t.textContent = e;
    t.style.left = `${20 + ((i * 37) % 110)}px`;
    t.style.top = `${25 + ((i * 53) % 100)}px`;
    t.style.animationDelay = `${i * -0.13}s`;
    globe.appendChild(t);
  });
}

function log(msg: string) {
  const feed = $("feed")!;
  const li = document.createElement("li");
  li.textContent = msg;
  feed.prepend(li);
  while (feed.children.length > 60) feed.lastElementChild?.remove();
}

/** The draw everybody watches: names light up one by one and get a gift. */
async function playDraw(s: State) {
  busy = true;
  try {
    if (activeTab !== "s1") switchTab("s1");
    const drawBtn = $<HTMLButtonElement>("drawBtn");
    if (drawBtn) {
      drawBtn.disabled = true;
      drawBtn.textContent = "Mezclando…";
    }
    chipOf.forEach((c) => c.classList.remove("done"));
    setMeter("assigned", 0, s.total);
    log("¡Empezó el sorteo! Mezclando los nombres…");
    $("globe")!.classList.add("spin");
    await sleep(1400);
    const order = shuffle(s.people.map((p) => p.name));
    for (let i = 0; i < order.length; i++) {
      const chip = chipOf.get(order[i]);
      chip?.classList.add("picking");
      await sleep(160);
      chip?.classList.remove("picking");
      chip?.classList.add("done");
      log(`${order[i]} ya tiene a quién regalarle`);
      setMeter("assigned", i + 1, s.total);
    }
    $("globe")!.classList.remove("spin");
    log(
      isAdmin
        ? "¡Sorteo listo! Ve a La fiesta para revelar las parejas en vivo."
        : "¡Sorteo listo! Abre tu regalo para ver a quién le regalas."
    );
    confetti(50);
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------------------
// 2 · Mi regalo (personal link)
// ---------------------------------------------------------------------------
let wishDirty = false;
let editingWish = false; // the person pressed "Editar mi carta"

function bindPerson() {
  const box = $("giftbox")!;
  box.addEventListener("click", openGift);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openGift();
    }
  });
  const wish = $<HTMLTextAreaElement>("myWish")!;
  wish.addEventListener("input", () => {
    wishDirty = true;
    $("myWishStatus")!.textContent = "Sin guardar";
  });
  $("myWishForm")!.addEventListener("submit", saveWish);
  $("myWishEdit")!.addEventListener("click", () => {
    if (!state?.me) return;
    editingWish = true;
    wishDirty = false;
    wish.value = state.me.wishlist;
    renderMyWish(state.me);
    wish.focus();
  });
  $("myWishCancel")!.addEventListener("click", () => {
    if (!state?.me) return;
    editingWish = false;
    wishDirty = false;
    renderMyWish(state.me);
  });
}

function renderPersonal(s: State) {
  const me = s.me;
  if (!me) return;
  const receiver = me.receiver;
  $("notDrawn")!.hidden = s.drawn;
  const opened = Boolean(receiver && me.opened);
  $("giftbox")!.hidden = !receiver || opened;
  $("tapTxt")!.hidden = !receiver || opened;
  $("reveal")!.classList.toggle("on", opened);
  if (receiver) fillReceiver(receiver);
  renderMyWish(me);
}

/** One wish per line, without bullets or numbers. */
function wishLines(text: string) {
  return text
    .split("\n")
    .map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter(Boolean);
}

/**
 * The person's own letter: a form while it is empty or being edited (until 20 Dec),
 * otherwise the saved letter, read-only, with "Editar" while that is still allowed.
 */
function renderMyWish(me: NonNullable<State["me"]>) {
  const saved = me.wishlist.trim();
  const editing = me.canEditWishlist && (editingWish || !saved);
  $("myWishForm")!.hidden = !editing;
  $("myWishView")!.hidden = editing;

  if (editing) {
    const wish = $<HTMLTextAreaElement>("myWish")!;
    if (!wishDirty && document.activeElement !== wish) wish.value = me.wishlist;
    $("myWishCancel")!.hidden = !saved;
    const status = $("myWishStatus")!;
    if (!wishDirty && !status.textContent) status.textContent = "Puedes escribirla hasta el 20 de diciembre.";
    return;
  }

  const list = $("myWishList")!;
  const lines = wishLines(saved);
  list.innerHTML = "";
  for (const line of lines) {
    const li = document.createElement("li");
    li.textContent = line;
    list.appendChild(li);
  }
  list.hidden = !lines.length;
  $("myWishNote")!.textContent = me.canEditWishlist
    ? "✅ Carta guardada. Puedes cambiarla hasta el 20 de diciembre."
    : lines.length
      ? "🎄 Tu carta ya es final."
      : "Ya pasó el 20 de diciembre: no escribiste tu carta.";
  $("myWishEdit")!.hidden = !me.canEditWishlist;
}

function fillReceiver(receiver: { name: string; wishlist: string }) {
  $("toName")!.textContent = receiver.name;
  const lines = wishLines(receiver.wishlist);
  const list = $("toWishes")!;
  list.innerHTML = "";
  for (const line of lines) {
    const li = document.createElement("li");
    li.textContent = line;
    list.appendChild(li);
  }
  list.hidden = !lines.length;
  $("toWishesEmpty")!.hidden = lines.length > 0;
}

async function openGift() {
  const box = $("giftbox")!;
  if (box.classList.contains("open") || !state?.me?.receiver) return;
  box.classList.add("open");
  $("tapTxt")!.hidden = true;
  try {
    const res = await fetch("/api/navidad/abrir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const data = await res.json();
    if (data.ok) state = data.state;
  } catch {
    // The gift still opens on this screen even if saving "opened" failed.
  }
  if (state?.me) state.me.opened = true;
  await sleep(550);
  box.hidden = true;
  if (state?.me?.receiver) fillReceiver(state.me.receiver);
  $("reveal")!.classList.add("on");
  confetti(60);
  if (state) renderAll(state);
}

async function saveWish(e: Event) {
  e.preventDefault();
  const wish = $<HTMLTextAreaElement>("myWish")!;
  const status = $("myWishStatus")!;
  if (!wish.value.trim()) {
    status.textContent = "Escribe al menos una cosa que te gustaría recibir.";
    wish.focus();
    return;
  }
  status.textContent = "Guardando…";
  try {
    const res = await fetch("/api/navidad/carta", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, wishlist: wish.value }),
    });
    const data = await res.json();
    if (res.status === 403 && data.error === "closed") {
      // Past 20 Dec: the letter can no longer change.
      if (state?.me) state.me.canEditWishlist = false;
      editingWish = false;
      wishDirty = false;
      if (state?.me) renderMyWish(state.me);
      return;
    }
    if (!data.ok) throw new Error();
    wishDirty = false;
    editingWish = false;
    status.textContent = "";
    if (state?.me) {
      state.me.wishlist = data.wishlist;
      renderMyWish(state.me);
    }
  } catch {
    status.textContent = "No se pudo guardar. Inténtalo de nuevo.";
  }
}

// ---------------------------------------------------------------------------
// 3 · La fiesta
// ---------------------------------------------------------------------------
function renderParty(s: State) {
  $("revCount")!.textContent = `${s.revealedCount} / ${s.total}`;
  const note = $("partyNote")!;
  const duel = $("duel")!;
  const revealBtn = $<HTMLButtonElement>("revealBtn");
  const nextBtn = $<HTMLButtonElement>("nextBtn");

  if (!s.drawn) {
    note.textContent = isAdmin ? "Primero hay que hacer el sorteo." : "Las parejas se van a revelar aquí en vivo.";
    note.hidden = false;
    duel.hidden = true;
    if (revealBtn) revealBtn.hidden = true;
    if (nextBtn) nextBtn.hidden = true;
    return;
  }
  duel.hidden = false;
  note.hidden = true;
  if (!isAdmin && s.revealedCount === 0) {
    note.textContent = "Las parejas se van revelando en vivo.";
    note.hidden = false;
  }

  const last = s.revealed[s.revealedCount - 1];
  const done = s.revealedCount >= s.total;
  const showNext = s.revealedCount === 0 || (isAdmin && adminNextStage && !done);

  if (showNext) setDuel(s.nextGiver ?? "", null);
  else setDuel(last.from, last.to);

  if (revealBtn) {
    revealBtn.hidden = !showNext || done;
    revealBtn.disabled = false;
  }
  if (nextBtn) {
    nextBtn.hidden = showNext;
    nextBtn.textContent = done
      ? "¡Se cerró el círculo! Todos recibieron su regalo"
      : `Ahora ${last?.to} entrega su regalo`;
    nextBtn.disabled = done;
  }
}

/** /navidad: the admin just revealed a pair. Same suspense, bells and "¡ta-da!" as on the admin screen. */
async function playReveal(s: State) {
  busy = true;
  try {
    $("revCount")!.textContent = `${s.revealedCount - 1} / ${s.total}`;
    $("partyNote")!.hidden = true;
    $("duel")!.hidden = false;
    // Pairs revealed between two polls go straight to the results; only the newest one gets the suspense.
    syncTags(s.revealed.slice(0, -1), false);
    const last = s.revealed[s.revealedCount - 1];
    await rollTo(last.from, Promise.resolve(last.to));
    syncTags(s.revealed, true);
  } finally {
    busy = false;
  }
}

function setDuel(giver: string, receiver: string | null) {
  $("giverName")!.textContent = giver || "…";
  const mystery = $("mystery")!;
  mystery.classList.remove("rolling");
  mystery.classList.toggle("revealed", Boolean(receiver));
  $("slot")!.textContent = receiver ?? "?";
}

/** Names spin, slow down, a pause… and the receiver appears. */
async function rollTo(giver: string, receiver: Promise<string | null>) {
  const mystery = $("mystery")!;
  const slot = $("slot")!;
  setDuel(giver, null);
  mystery.classList.add("rolling");
  suspenseSound(SUSPENSE_SEC);
  const decoys = (state?.people ?? []).map((p) => p.name).filter((n) => n !== giver);
  let delay = 55;
  while (delay < 380) {
    slot.textContent = decoys[Math.floor(Math.random() * decoys.length)] ?? "?";
    await sleep(delay);
    delay *= 1.11;
  }
  slot.textContent = "…";
  await sleep(500);
  const name = await receiver;
  mystery.classList.remove("rolling");
  if (!name) {
    stopSound();
    setDuel(giver, null);
    return false;
  }
  mystery.classList.add("revealed");
  slot.textContent = name;
  tada();
  confetti(70);
  return true;
}

function syncTags(pairs: Pair[], animateLast: boolean) {
  const list = $("gtags")!;
  $("tagsEmpty")!.hidden = pairs.length > 0;
  if (list.children.length > pairs.length) list.innerHTML = "";
  for (let i = list.children.length; i < pairs.length; i++) {
    list.querySelectorAll(".gtag-wrap.latest").forEach((t) => t.classList.remove("latest"));
    list.prepend(tagElement(pairs[i], i + 1, animateLast && i === pairs.length - 1));
  }
  const first = list.firstElementChild;
  if (first && !list.querySelector(".latest")) first.classList.add("latest");
}

function tagElement(pair: Pair, n: number, fresh: boolean) {
  const wrap = document.createElement("div");
  wrap.className = "gtag-wrap";
  if (fresh) wrap.classList.add("latest");
  wrap.style.setProperty("--r", `${((n * 37) % 5) - 2}deg`);
  if (!fresh) wrap.style.animation = "none";
  const tag = document.createElement("div");
  tag.className = "gtag";
  tag.style.setProperty("--c", colorOf.get(pair.to) ?? "#f2c14e");
  const num = document.createElement("span");
  num.className = "num";
  num.textContent = `#${n}`;
  const from = document.createElement("div");
  from.className = "row";
  from.innerHTML = "<small>De</small>";
  const fromName = document.createElement("span");
  fromName.textContent = pair.from;
  from.appendChild(fromName);
  const to = document.createElement("div");
  to.className = "row to";
  to.innerHTML = "<small>Para</small>";
  const toName = document.createElement("b");
  toName.textContent = pair.to;
  to.appendChild(toName);
  tag.append(num, from, to);
  wrap.appendChild(tag);
  return wrap;
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
const ROLE_BADGE_MS = 10_000;
let roleBadgeShown = false;

/** Called on every poll. "Entraste como dueño" shows once after logging in, then goes away by itself. */
function setOwner(owner: boolean) {
  isOwner = owner;
  const badge = $("roleBadge")!;
  if (!owner) {
    badge.hidden = true;
    return;
  }
  if (roleBadgeShown) return;
  roleBadgeShown = true;
  badge.hidden = false;
  setTimeout(() => (badge.hidden = true), ROLE_BADGE_MS);
}

function showLogin(wrong = false) {
  $("app")!.hidden = true;
  $("login")!.hidden = false;
  $("loginError")!.hidden = !wrong;
  $<HTMLInputElement>("keyInput")!.focus();
}

function bindAdmin() {
  $("login")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    adminKey = $<HTMLInputElement>("keyInput")!.value.trim();
    const first = await fetchState();
    if (!first) return;
    sessionStorage.setItem(KEY_STORAGE, adminKey);
    $("login")!.hidden = true;
    $("app")!.hidden = false;
    if (!state) {
      apply(first, true);
      setInterval(poll, POLL_MS);
    } else apply(first, false);
  });

  // Asks in an in-page dialog, not confirm(): some browsers (and embedded previews) block native dialogs.
  const drawDialog = $<HTMLDialogElement>("drawDialog")!;
  $("drawBtn")!.addEventListener("click", () => {
    if (!state || state.drawn || busy) return;
    drawDialog.showModal();
  });
  $("drawCancel")!.addEventListener("click", () => drawDialog.close());
  $("drawForm")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    drawDialog.close();
    if (!state || state.drawn || busy) return;
    const request = adminAction("sortear");
    const animation = playDraw(state);
    const result = await request;
    await animation;
    if (result) {
      state = result;
      renderAll(result);
    } else {
      alert("No se pudo hacer el sorteo. Inténtalo de nuevo.");
      if (state) renderAll(state);
    }
  });

  $("revealBtn")!.addEventListener("click", async () => {
    if (!state || busy) return;
    const giver = state.nextGiver;
    if (!giver) return;
    busy = true;
    const btn = $<HTMLButtonElement>("revealBtn")!;
    btn.disabled = true;
    try {
      const request = adminAction("revelar");
      const receiver = request.then((s) => (s ? (s.revealed[s.revealedCount - 1]?.to ?? null) : null));
      const ok = await rollTo(giver, receiver);
      const next = await request;
      if (ok && next) {
        adminNextStage = false;
        state = next;
        syncTags(next.revealed, true);
        renderAll(next);
      } else {
        alert("No se pudo revelar. Inténtalo de nuevo.");
        if (state) renderAll(state);
      }
    } finally {
      busy = false;
    }
  });

  $("nextBtn")!.addEventListener("click", () => {
    if (!state) return;
    adminNextStage = true;
    renderParty(state);
  });

  // Two buttons do the same: "Enlaces" tab and, once drawn, under the draw button.
  // Deleting the draw asks for the owner key every time (never stored); the host's admin key is not enough.
  const dialog = $<HTMLDialogElement>("ownerDialog")!;
  const ownerInput = $<HTMLInputElement>("ownerKey")!;
  const ownerError = $("ownerError")!;
  const ownerField = $("ownerField")!;
  const reset = () => {
    if (busy) return;
    // The owner is already logged in with their key: the dialog only asks to confirm.
    ownerInput.value = isOwner ? adminKey : "";
    ownerField.hidden = isOwner;
    ownerError.hidden = true;
    dialog.showModal();
    if (!isOwner) ownerInput.focus();
  };
  $("ownerCancel")!.addEventListener("click", () => dialog.close());
  $("ownerForm")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ownerKey = ownerInput.value;
    if (!ownerKey) return;
    try {
      const res = await fetch("/api/navidad/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-navidad-key": adminKey, "x-navidad-owner-key": ownerKey },
        body: JSON.stringify({ action: "reiniciar" }),
      });
      if (res.status === 403) {
        ownerError.hidden = false;
        ownerInput.select();
        return;
      }
      if (res.status === 401) {
        dialog.close();
        showLogin(true);
        return;
      }
      const data = await res.json();
      if (!data.ok) throw new Error();
      ownerInput.value = "";
      dialog.close();
      adminNextStage = false;
      $("gtags")!.innerHTML = "";
      apply(data.state as State, false);
      switchTab("s1");
    } catch {
      alert("No se pudo borrar el sorteo. Inténtalo de nuevo.");
    }
  });
  $("resetBtn")!.addEventListener("click", reset);
  $("resetDrawBtn")!.addEventListener("click", reset);
}

async function adminAction(action: "sortear" | "revelar"): Promise<State | null> {
  try {
    const res = await fetch("/api/navidad/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-navidad-key": adminKey },
      body: JSON.stringify({ action }),
    });
    if (res.status === 401) {
      showLogin(true);
      return null;
    }
    const data = await res.json();
    return data.ok ? (data.state as State) : null;
  } catch {
    return null;
  }
}

let linksSignature = "";
function renderLinks(s: State) {
  const rows = s.admin?.participants ?? [];
  const signature = JSON.stringify(rows);
  if (signature === linksSignature) return;
  linksSignature = signature;
  const table = $("linksTable")!;
  table.innerHTML = "";
  for (const p of rows) {
    const url = `${location.origin}/navidad/${p.token}`;
    const message =
      `¡Hola ${p.name}! 🎄 Este es tu enlace personal para el intercambio de regalos de la Familia Zabaleta:\n${url}\n\n` +
      "Ahí ves a quién le regalas y puedes escribir tu carta a Papá Noel con lo que te gustaría recibir. Es solo tuyo, no lo compartas 🎁";

    const row = document.createElement("div");
    row.className = "link-row";
    const name = document.createElement("b");
    name.textContent = p.name;
    const visits = badge(p.visits ? `Entró ${p.visits}×` : "No entró", p.visits > 0, p.lastVisitAt);
    const opened = badge(p.opened ? "Abrió su regalo" : "Sin abrir", p.opened);
    const letter = badge(p.hasWishlist ? "Escribió carta" : "Sin carta", p.hasWishlist);
    const actions = document.createElement("span");
    actions.style.display = "inline-flex";
    actions.style.gap = "6px";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copiar mensaje";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(message);
      copy.textContent = "¡Copiado!";
      setTimeout(() => (copy.textContent = "Copiar mensaje"), 1500);
    });
    const wa = document.createElement("a");
    wa.href = `https://wa.me/?text=${encodeURIComponent(message)}`;
    wa.target = "_blank";
    wa.rel = "noopener";
    wa.textContent = "WhatsApp";
    actions.append(copy, wa);
    row.append(name, visits, opened, letter, actions);
    table.appendChild(row);
  }
}

function badge(text: string, yes: boolean, when?: string | null) {
  const el = document.createElement("span");
  el.className = `badge${yes ? " yes" : ""}`;
  el.textContent = text;
  if (when) el.title = `Última vez: ${new Date(when).toLocaleString("es-BO")}`;
  return el;
}

// ---------------------------------------------------------------------------
// Sound: real sleigh bells during the suspense + a bell chord "¡ta-da!"
// ---------------------------------------------------------------------------
let soundOn = true;
let audio: AudioContext | null = null;
let master: GainNode | null = null;
let bells: Promise<AudioBuffer> | null = null;
let playing: AudioBufferSourceNode | null = null;

function bindSound() {
  const btn = $("soundBtn")!;
  btn.addEventListener("click", () => {
    soundOn = !soundOn;
    btn.setAttribute("aria-pressed", String(soundOn));
    btn.textContent = soundOn ? "🔊" : "🔇";
    btn.setAttribute("aria-label", soundOn ? "Sonido activado" : "Sonido apagado");
    if (soundOn) ac();
  });
  // Browsers only allow sound after a tap: unlock it on the first one and load the bells.
  const unlock = () => {
    ac();
    loadBells().catch(() => {});
    document.removeEventListener("pointerdown", unlock);
  };
  document.addEventListener("pointerdown", unlock);
}

function ac() {
  if (!audio) {
    const Ctx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audio = new Ctx();
    const comp = audio.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    master = audio.createGain();
    master.gain.value = 0.9;
    master.connect(comp).connect(audio.destination);
  }
  if (audio.state === "suspended") audio.resume();
  return audio;
}

function loadBells() {
  if (!bells) {
    bells = fetch("/navidad/cascabeles.mp3")
      .then((r) => r.arrayBuffer())
      .then((b) => ac().decodeAudioData(b));
  }
  return bells;
}

async function suspenseSound(sec: number) {
  if (!soundOn) return;
  try {
    const a = ac();
    const buf = await loadBells();
    stopSound();
    const s = a.createBufferSource();
    const g = a.createGain();
    const t0 = a.currentTime;
    s.buffer = buf;
    s.loop = buf.duration < sec + 0.3;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.7, t0 + 0.08);
    g.gain.linearRampToValueAtTime(1, t0 + Math.max(0.2, sec - 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + sec + 0.2);
    s.connect(g).connect(master!);
    s.start(t0);
    s.stop(t0 + sec + 0.25);
    playing = s;
  } catch {
    // No sound is fine; the reveal still works.
  }
}

function stopSound() {
  try {
    playing?.stop();
  } catch {
    // already stopped
  }
  playing = null;
}

function chime(t: number, freq: number, vol: number, decay: number) {
  const a = audio!;
  for (const [p, amp] of [
    [1, 1],
    [2, 0.35],
    [3.01, 0.12],
    [4.2, 0.08],
  ]) {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = "sine";
    o.frequency.value = freq * p;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * amp, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.004 + decay / p);
    o.connect(g).connect(master!);
    o.start(t);
    o.stop(t + decay + 0.1);
  }
}

function tada() {
  if (!soundOn || !audio) return;
  const t0 = audio.currentTime + 0.02;
  [1047, 1319, 1568, 2093].forEach((f, i) => chime(t0 + i * 0.07, f, 0.22, 1.6));
}

// ---------------------------------------------------------------------------
// Decoration: countdown, confetti, snow
// ---------------------------------------------------------------------------
function startCountdown() {
  const el = $("countdown")!;
  const tick = () => {
    const ms = Math.max(0, PARTY_DATE.getTime() - Date.now());
    const d = Math.floor(ms / 864e5);
    const h = Math.floor(ms / 36e5) % 24;
    const m = Math.floor(ms / 6e4) % 60;
    const s = Math.floor(ms / 1e3) % 60;
    el.innerHTML = (
      [
        [d, "días"],
        [h, "horas"],
        [m, "min"],
        [s, "seg"],
      ] as const
    )
      .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`)
      .join("");
  };
  tick();
  setInterval(tick, 1000);
}

function confetti(n: number) {
  const colors = ["#e63946", "#f2c14e", "#2a9d5c", "#fff8ec", "#c8102e"];
  for (let i = 0; i < n; i++) {
    const c = document.createElement("span");
    c.className = "confetti";
    c.style.background = colors[i % colors.length];
    c.style.width = `${6 + Math.random() * 6}px`;
    c.style.left = `${Math.random() * 100}vw`;
    c.style.animationDuration = `${2 + Math.random() * 2}s`;
    c.style.animationDelay = `${Math.random() * 0.6}s`;
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 5000);
  }
}

function startSnow() {
  const cv = $<HTMLCanvasElement>("snow")!;
  const ctx = cv.getContext("2d");
  if (!ctx || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const resize = () => {
    cv.width = innerWidth;
    cv.height = innerHeight;
  };
  resize();
  addEventListener("resize", resize);
  const flakes = Array.from({ length: 120 }, () => ({
    x: Math.random() * innerWidth,
    y: Math.random() * innerHeight,
    r: 1 + Math.random() * 3,
    s: 0.4 + Math.random() * 1.2,
    w: Math.random() * 6,
  }));
  const frame = () => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "rgba(255,255,255,.8)";
    for (const f of flakes) {
      f.y += f.s;
      f.w += 0.01;
      f.x += Math.sin(f.w) * 0.4;
      if (f.y > cv.height) {
        f.y = -5;
        f.x = Math.random() * cv.width;
      }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, 7);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  };
  frame();
}

function shuffle<T>(items: T[]) {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
