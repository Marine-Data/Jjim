/* Jjim : colle un lien, l'article s'ajoute à tes listes. */
(() => {
"use strict";
const { supabaseUrl, supabaseKey } = window.ENVIES_CONFIG;
// Retour du lien « Code oublié ? » : on retire les jetons de l'adresse avant de créer le client,
// pour que ce lien n'ouvre jamais de session dans Jjim (il sert seulement à choisir un nouveau code).
const back = (() => {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.has("access_token") && !h.has("error_code") && !h.has("error")) return null;
  history.replaceState(null, "", location.pathname + location.search);
  return { token: h.get("access_token") };
})();
let recovering = !!back;   // tant que le nouveau code n'est pas choisi, un profil déjà ouvert ne prend pas l'écran
// Planya est sur la même adresse et la même base : sans clé à part, chaque connexion à l'une fermait l'autre.
const AUTH_KEY = "jjim-auth";
try {
  const old = localStorage.getItem("sb-iupghubmnibbdipingnj-auth-token");
  if (old && !localStorage.getItem(AUTH_KEY) && JSON.parse(old)?.user?.email?.endsWith("@jjim.invalid")) {
    localStorage.setItem(AUTH_KEY, old); localStorage.removeItem("sb-iupghubmnibbdipingnj-auth-token");
  }
} catch {}
const sb = window.supabase.createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_KEY },
});

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (n) => n == null ? "Prix ?" : Number(n).toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + " €";
const num = (s) => { if (s == null) return null; const t = String(s).replace(/\s|€/g, "").replace(",", "."); if (!t) return null; const n = parseFloat(t); return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.toString() : null; } catch { return null; } };
const firstLink = (t) => (String(t || "").match(/https?:\/\/[^\s<>"']+/i) || [])[0] || null;
const appUrl = location.origin + location.pathname;

let user = null;
let cats = [];       // achats_categories
let items = [];      // achats_items
let budget = null;
let filter = store.get("jjim-filter") || "all"; // "all" | "none" | "bought" | id de catégorie
let pendingShare = null;   // lien reçu par le menu Partager d'Android
let shareToken = null;     // jeton d'une liste partagée ouverte par lien
let sharedData = null;
let pendingCopy = null;    // article d'une liste partagée à copier après connexion
let loaded = false;        // vrai après un chargement réussi
let hist = {};             // historique des prix : { item_id: [{price, checked_at}] }
let query = "";
let sortBy = store.get("jjim-sort") || "date";
let queue = [];            // modifications faites hors ligne, envoyées au retour du réseau

/* ---------- Toast ---------- */
let toastT, toastUndo = null;
function toast(msg, undo = null, ms = 3200) {
  const t = $("#toast"); $("#toast-txt").textContent = msg; toastUndo = undo; $("#toast-undo").hidden = !undo;
  t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => { t.classList.remove("show"); toastUndo = null; }, undo ? 5000 : ms);
}
$("#toast-undo").addEventListener("click", () => { const u = toastUndo; toastUndo = null; $("#toast").classList.remove("show"); if (u) u(); });
function fail(e, what = "Action impossible") { console.error(e); toast(`${what} : ${e?.message || "erreur réseau"}`); }
function setMsg(sel, text, kind = "") { const m = $(sel); m.textContent = text; m.className = "msg " + kind; }

/* ---------- Paramètres d'adresse : partage Android (url/text) ou liste partagée (s) ---------- */
(function readParams() {
  const p = new URLSearchParams(location.search);
  pendingShare = firstLink([p.get("url"), p.get("text"), p.get("title")].filter(Boolean).join(" "));
  if (/^[0-9a-f-]{36}$/i.test(p.get("s") || "")) shareToken = p.get("s");
  if (p.has("url") || p.has("text") || p.has("title")) history.replaceState(null, "", location.pathname + (shareToken ? "?s=" + shareToken : ""));
})();

/* ---------- Envoyer un lien (menu Partager du téléphone, sinon copie) ---------- */
async function sendLink({ title, text, url }) {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(url ? `${text ? text + "\n" : ""}${url}` : text); toast("Lien copié : colle-le dans un message"); }
  catch { prompt("Copie ce lien :", url || text); }
}

/* ---------- Connexion par profil (prénom + code) ---------- */
// Chaque profil est un compte Supabase dont l'adresse est fabriquée à partir du prénom (aucun e-mail envoyé).
const slug = (name) => name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const profileEmail = (name) => `${slug(name)}@jjim.invalid`;
let signUpMode = false;
function show(id) { for (const s of ["#auth", "#app", "#shared"]) $(s).hidden = s !== id; }
function showAuth(fromShare = false) {
  show("#auth");
  $("#auth-back").hidden = !fromShare;
  $("#auth-lede").textContent = fromShare ? "Connecte-toi (ou crée ton profil) pour ajouter cet article à ton Jjim."
    : "Colle le lien d'un article vu en ligne : il s'ajoute à tes listes avec sa photo, son prix et le vendeur.";
}
$("#auth-switch").addEventListener("click", () => {
  signUpMode = !signUpMode;
  $("#auth-submit").textContent = signUpMode ? "Créer mon profil" : "Me connecter";
  $("#auth-switch").textContent = signUpMode ? "J'ai déjà un profil : me connecter" : "Nouveau ? Créer mon profil";
  $("#auth-pass").autocomplete = signUpMode ? "new-password" : "current-password";
  $("#auth-pass").previousElementSibling.textContent = signUpMode ? "Choisis ton code" : "Ton code";
  setMsg("#auth-msg", "");
});

/* ---------- Code oublié : lien par e-mail, puis nouveau code ---------- */
const FORMS = ["#auth-form", "#forgot-form", "#reset-form"];
function showForm(id) { for (const f of FORMS) $(f).hidden = f !== id; }
// Client à part, sans mémoire : la session du lien ne se mélange pas à celle du profil.
const mailClient = (token) => window.supabase.createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "jjim-recover" },
  ...(token ? { global: { headers: { Authorization: "Bearer " + token } } } : {}),
});
async function recover(body) {
  const { data, error } = await mailClient(back.token).functions.invoke("achats-recover", { body });
  if (error) { let msg = "Pas de réseau : réessaie dans un instant."; try { msg = (await error.context.json()).error || msg; } catch {} throw new Error(msg); }
  return data;
}
function openForgot(msg = "") {
  showAuth(); showForm("#forgot-form");
  const n = $("#auth-name").value.trim(); if (n.includes("@")) $("#forgot-mail").value = n;
  setMsg("#forgot-msg", msg, msg ? "err" : "");
}
$("#auth-forgot").addEventListener("click", () => openForgot());
$("#forgot-back").addEventListener("click", () => showForm("#auth-form"));
$("#forgot-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("#forgot-mail").value.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return setMsg("#forgot-msg", "Indique ton adresse e-mail.", "err");
  const btn = $("#forgot-submit"); btn.disabled = true; setMsg("#forgot-msg", "");
  try {
    const { error } = await mailClient().auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: appUrl } });
    // Même réponse pour une adresse inconnue : on ne révèle pas qui a un compte.
    if (error && !/signups not allowed|not found/i.test(error.message)) throw error;
    setMsg("#forgot-msg", "Si un profil est relié à cette adresse, le lien arrive. Regarde aussi dans les indésirables.", "ok");
  } catch (err) {
    setMsg("#forgot-msg", /rate limit|security purposes|too many/i.test(err.message) ? "Un lien vient déjà d'être demandé : attends un peu avant de réessayer."
      : "L'envoi n'a pas marché : réessaie dans un instant.", "err");
  } finally { btn.disabled = false; }
});
let resetName = "";
async function openReset() {
  if (!back.token) return openForgot("Ce lien n'est plus valable. Demande-en un nouveau.");
  showAuth(); showForm("");
  $("#auth-lede").textContent = "Vérification du lien…";
  try { resetName = (await recover({})).name; }
  catch (err) { return openForgot(err.message); }
  $("#auth-lede").textContent = "";
  $("#reset-who").textContent = resetName; $("#reset-user").value = resetName;
  showForm("#reset-form"); $("#reset-pass").focus();
}
$("#reset-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("#reset-pass").value;
  if (code.length < 6) return setMsg("#reset-msg", "Le code doit faire au moins 6 caractères.", "err");
  const btn = $("#reset-submit"); btn.disabled = true; setMsg("#reset-msg", "");
  try {
    await recover({ code });
    recovering = false;
    const { error } = await sb.auth.signInWithPassword({ email: profileEmail(resetName), password: code });
    if (error) throw error;
    showForm("#auth-form"); toast("Nouveau code enregistré");
  } catch (err) { setMsg("#reset-msg", err.message, "err"); }
  finally { btn.disabled = false; $("#reset-pass").value = ""; }
});

$("#auth-back").addEventListener("click", () => { pendingCopy = null; show("#shared"); });
$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#auth-name").value.trim().replace(/\s+/g, " "), code = $("#auth-pass").value;
  if (name.length < 2 || slug(name).length < 2) return setMsg("#auth-msg", "Indique ton prénom ou pseudo (au moins 2 lettres).", "err");
  if (code.length < 6) return setMsg("#auth-msg", "Le code doit faire au moins 6 caractères.", "err");
  const btn = $("#auth-submit"); btn.disabled = true;
  try {
    if (signUpMode) {
      const { data, error } = await sb.functions.invoke("achats-profile", { body: { name, code } });
      if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch {} throw new Error(msg); }
      if (!data?.ok) throw new Error(data?.error || "Création impossible");
    }
    const { error } = await sb.auth.signInWithPassword({ email: profileEmail(name), password: code });
    if (error) throw error;
  } catch (err) {
    const t = /invalid login|invalid credentials/i.test(err.message) ? "Prénom ou code incorrect. Nouveau ici ? Crée d'abord ton profil."
      : /rate limit|too many/i.test(err.message) ? "Trop d'essais : attends quelques minutes."
      : err.message;
    setMsg("#auth-msg", t, "err");
  } finally { btn.disabled = false; }
});

sb.auth.onAuthStateChange((_ev, session) => {
  if (recovering) return;
  const u = session?.user ?? null;
  if (u && u.id !== user?.id) { user = u; afterLogin(); }
  else if (!u && user) { user = null; cats = []; items = []; loaded = false; shareToken ? show("#shared") : showAuth(); }
});
async function afterLogin() {
  if (pendingCopy) { const it = pendingCopy; pendingCopy = null; await copyToMine(it); }
  if (shareToken) { if (sharedData) renderShared(); return; }
  start();
}

/* ---------- Écritures : directes si possible, sinon gardées pour le retour du réseau ---------- */
const qKey = () => "jjim-queue-" + user.id;
const isNetErr = (e) => !navigator.onLine || /fetch|network|load failed|timeout/i.test(e?.message || "");
async function run(op) {
  const t = sb.from(op.table); let r;
  if (op.kind === "insert") r = await t.insert(op.row);
  else if (op.kind === "update") r = await t.update(op.row).eq("id", op.id);
  else if (op.kind === "delete") r = await t.delete().eq("id", op.id);
  else r = await t.upsert(op.row);
  return r.error;
}
function saveQueue() { store.set(qKey(), JSON.stringify(queue)); renderNet(); }
async function write(op) {
  if (queue.length || !navigator.onLine) { queue.push(op); saveQueue(); return {}; }
  let err; try { err = await run(op); } catch (e) { err = e; }
  if (!err) return {};
  if (isNetErr(err)) { queue.push(op); saveQueue(); return {}; }
  return { error: err };
}
let flushing = false;
async function flush() {
  if (flushing || !user) return; flushing = true;
  try {
    while (queue.length && navigator.onLine) {
      let err; try { err = await run(queue[0]); } catch (e) { err = e; }
      if (err && isNetErr(err)) break;
      queue.shift(); saveQueue();
      if (err) fail(err, "Une modification faite hors ligne n'a pas pu être envoyée");
    }
  } finally { flushing = false; }
  if (!queue.length) { renderNet(); load(); }
}
function renderNet() {
  const n = $("#net");
  if (!navigator.onLine) { n.hidden = false; n.textContent = queue.length ? `Hors ligne · ${queue.length} en attente` : "Hors ligne"; }
  else if (queue.length) { n.hidden = false; n.textContent = `Envoi de ${queue.length} modif${queue.length > 1 ? "s" : ""}…`; }
  else n.hidden = true;
}
addEventListener("online", flush);
addEventListener("offline", renderNet);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));

/* ---------- Données ---------- */
async function start() {
  show("#app");
  $("#who").textContent = user.user_metadata?.jjim_name || "Profil";
  try { queue = JSON.parse(store.get(qKey()) || "[]"); } catch { queue = []; }
  renderNet();
  const cached = store.get("jjim-cache-" + user.id);
  if (cached) { try { ({ cats, items, budget, hist = {} } = JSON.parse(cached)); loaded = true; render(); } catch {} }
  if (queue.length && navigator.onLine) await flush(); else await load();
  checkPrices(false);
  if (pendingShare) { const u = pendingShare; pendingShare = null; addFromUrl(u); }
}
async function load() {
  if (!navigator.onLine || queue.length) return; // on garde l'affichage local tant que tout n'est pas envoyé
  const [c, i, s, h] = await Promise.all([
    sb.from("achats_categories").select("*").order("position").order("created_at"),
    sb.from("achats_items").select("*").order("created_at", { ascending: false }),
    sb.from("achats_settings").select("budget").maybeSingle(),
    sb.from("achats_price_history").select("item_id,price,checked_at").order("checked_at"),
  ]);
  if (c.error || i.error) { render(); return fail(c.error || i.error, "Tes articles n'ont pas pu être chargés, réessaie dans un instant"); }
  loaded = true;
  cats = c.data; items = i.data; budget = s.data?.budget ?? null;
  hist = {}; for (const r of h.data || []) (hist[r.item_id] ||= []).push({ price: Number(r.price), at: r.checked_at });
  if (!["all", "none", "bought"].includes(filter) && !cats.some((x) => x.id === filter)) filter = "all";
  render();
}
function cache() { if (user) store.set("jjim-cache-" + user.id, JSON.stringify({ cats, items, budget, hist })); }
// Baisse de prix : écart entre le prix le plus haut relevé et le prix actuel.
function dropOf(it) {
  const h = hist[it.id]; if (!h || h.length < 2 || it.price == null) return 0;
  const max = Math.max(...h.map((x) => x.price));
  return max > Number(it.price) ? Math.round((max - Number(it.price)) * 100) / 100 : 0;
}

/* ---------- Affichage ---------- */
const initialOf = (t) => esc((t || "?").trim().charAt(0).toUpperCase());
const thumbHtml = (it) => {
  const img = safeUrl(it.image_url), ini = initialOf(it.title);
  return `<div class="thumb" aria-hidden="true">${img ? `<img src="${esc(img)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-initial="${ini}">` : ini}</div>`;
};
const line2Html = (it) => {
  const pct = it.old_price && it.price && Number(it.old_price) > Number(it.price) ? Math.round((1 - it.price / it.old_price) * 100) : 0;
  const drop = it.id && hist ? dropOf(it) : 0;
  return `<span class="line2"><span class="now">${eur(it.price == null ? null : Number(it.price))}${it.qty > 1 ? ` × ${it.qty}` : ""}</span>${pct ? `<span class="tag">−${pct} %</span>` : ""}${drop ? `<span class="drop">↓ ${eur(drop)}</span>` : ""}${it.vendor ? `<span>${esc(it.vendor)}</span>` : ""}</span>`;
};

function render() {
  cache();
  renderChips();
  const bought = filter === "bought";
  const q = query.trim().toLowerCase();
  const visible = items.filter((it) => bought === !!it.bought && (!q || [it.title, it.vendor, it.note].some((x) => (x || "").toLowerCase().includes(q))));
  const P = { coeur: 0, besoin: 1, plus_tard: 3 };
  const cmp = {
    date: (a, b) => (b.created_at || "").localeCompare(a.created_at || ""),
    "price-asc": (a, b) => (a.price ?? 1e9) - (b.price ?? 1e9),
    "price-desc": (a, b) => (b.price ?? -1) - (a.price ?? -1),
    vendor: (a, b) => (a.vendor || "~").localeCompare(b.vendor || "~", "fr"),
    priority: (a, b) => (P[a.priority] ?? 2) - (P[b.priority] ?? 2),
    drop: (a, b) => dropOf(b) - dropOf(a),
  }[sortBy] || (() => 0);
  visible.sort(cmp);
  let groups = [...cats.map((c) => ({ c, its: visible.filter((it) => it.category_id === c.id) })),
    { c: null, its: visible.filter((it) => !it.category_id || !cats.some((c) => c.id === it.category_id)) }];
  if (filter === "none") groups = groups.filter((g) => !g.c);
  else if (filter !== "all" && !bought) groups = groups.filter((g) => g.c?.id === filter);
  else groups = groups.filter((g) => g.its.length);
  if (q) groups = groups.filter((g) => g.its.length);
  $("#lists").innerHTML = groups.map(groupHtml).join("") || (q ? `<p class="empty">Aucun article ne correspond à « ${esc(query)} ».</p>` : bought && items.length ? `<p class="empty">Aucun article acheté pour l'instant.</p>` : "");
  $("#hint-swipe").hidden = !items.length || store.get("jjim-swiped") === "1";
  $("#empty").hidden = items.length > 0 || !loaded;
  $("#import-bf").hidden = items.length > 0 || cats.length > 0 || !loaded;
  renderTotal();
}
function renderChips() {
  const todo = items.filter((it) => !it.bought);
  const n = (id) => todo.filter((it) => id === "none" ? !it.category_id : it.category_id === id).length;
  const nb = items.length - todo.length;
  const chip = (id, label, count) => `<button type="button" class="chip" data-filter="${esc(id)}" aria-pressed="${filter === id}">${esc(label)}<span class="n">${count}</span></button>`;
  $("#chips").innerHTML = chip("all", "Tout", todo.length) + cats.map((c) => chip(c.id, c.name, n(c.id))).join("")
    + (n("none") ? chip("none", "Sans catégorie", n("none")) : "")
    + (nb ? chip("bought", "Achetés", nb) : "")
    + `<button type="button" class="chip add-cat" id="chip-new" aria-label="Nouvelle catégorie">+</button>`;
}
function groupHtml({ c, its }) {
  const chosen = its.filter((it) => it.chosen && !it.bought);
  const sub = Math.round(chosen.reduce((s, it) => s + (Number(it.price) || 0) * it.qty, 0) * 100) / 100;
  return `<section class="cat" aria-labelledby="h-${c ? c.id : "none"}">
    <div class="cat-head">
      <h2 id="h-${c ? c.id : "none"}">${esc(c ? c.name : "Sans catégorie")}</h2>
      <span class="sum">${its.length}${chosen.length ? ` · ${eur(sub)}` : ""}</span>
      ${c ? `<button type="button" class="btn icon" data-editcat="${c.id}" aria-label="Options de ${esc(c.name)} : partager, renommer">⋯</button>` : ""}
    </div>
    ${c?.budget ? (() => { const b = Number(c.budget), pc = Math.min(100, Math.round(sub / b * 100)), over = sub > b;
      return `<div class="cat-bar${over ? " over" : ""}" role="img" aria-label="${eur(sub)} sur ${eur(b)}"><i style="width:${pc}%"></i></div>
      <p class="cat-budget${over ? " over" : ""}">${over ? `${eur(Math.round((sub - b) * 100) / 100)} au-dessus du budget de ${eur(b)}` : `${eur(sub)} sur ${eur(b)} · reste ${eur(Math.round((b - sub) * 100) / 100)}`}</p>`; })() : ""}
    <div class="list">${its.length ? its.map(rowHtml).join("") : `<p class="meta" style="padding:12px">Aucun article pour l'instant.</p>`}</div>
  </section>`;
}
const PRIO = { coeur: ["♥", "Coup de cœur"], besoin: ["!", "Besoin"], plus_tard: ["⏳", "Plus tard"] };
const prioHtml = (p) => PRIO[p] ? `<span class="prio-mark ${p}" title="${PRIO[p][1]}" aria-label="${PRIO[p][1]}">${PRIO[p][0]}</span> ` : "";
function rowHtml(it) {
  const on = it.chosen && !it.bought;
  return `<div class="swipe-wrap"><div class="swipe-bg" aria-hidden="true"><span class="b">${it.bought ? "↺ À acheter" : "✓ Acheté"}</span><span class="d">Supprimer ✕</span></div><div class="row${on ? " on" : ""}${it.bought ? " bought" : ""}" data-id="${it.id}">
    ${it.bought ? `<span aria-hidden="true"></span>` : `<button type="button" class="tick" data-act="chosen" aria-pressed="${on}" aria-label="${on ? "Retirer du budget" : "Compter dans le budget"} : ${esc(it.title)}"><span>✓</span></button>`}
    ${thumbHtml(it)}
    <button type="button" class="open" data-act="open"><h3>${prioHtml(it.priority)}${esc(it.title)}</h3>${line2Html(it)}</button>
  </div></div>`;
}
function renderTotal() {
  const sel = items.filter((it) => it.chosen && !it.bought);
  const total = Math.round(sel.reduce((s, it) => s + (Number(it.price) || 0) * it.qty, 0) * 100) / 100;
  const unknown = sel.some((it) => it.price == null);
  $("#total").textContent = eur(total) + (unknown ? " +" : "");
  $("#count").textContent = sel.length ? `Total · ${sel.length} article${sel.length > 1 ? "s" : ""}` : "Total";
  const bIn = $("#budget");
  if (document.activeElement !== bIn) bIn.value = budget != null ? String(budget).replace(".", ",") : "";
  const left = $("#left");
  if (budget > 0) { const d = Math.round((budget - total) * 100) / 100; left.className = "left " + (d >= 0 ? "ok" : "over"); left.textContent = d >= 0 ? `Reste ${eur(d)}` : `${eur(-d)} de trop`; }
  else { left.className = "left"; left.textContent = ""; }
}
// Image cassée → initiale
document.addEventListener("error", (e) => { const img = e.target; if (img.tagName === "IMG" && img.dataset.initial) img.replaceWith(document.createTextNode(img.dataset.initial)); }, true);

/* ---------- Interactions liste ---------- */
let searchT;
$("#search").addEventListener("input", (e) => { clearTimeout(searchT); searchT = setTimeout(() => { query = e.target.value; render(); }, 150); });
$("#sort").value = sortBy;
$("#sort").addEventListener("change", (e) => { sortBy = e.target.value; store.set("jjim-sort", sortBy); render(); });
$("#chips").addEventListener("click", (e) => {
  if (e.target.closest("#chip-new")) return openCat(null);
  const b = e.target.closest("[data-filter]"); if (!b) return;
  filter = b.dataset.filter; store.set("jjim-filter", filter); render();
});
$("#lists").addEventListener("click", async (e) => {
  const ec = e.target.closest("[data-editcat]"); if (ec) return openCat(cats.find((c) => c.id === ec.dataset.editcat));
  const b = e.target.closest("[data-act]"); if (!b) return;
  const it = items.find((x) => x.id === b.closest(".row").dataset.id); if (!it) return;
  if (b.dataset.act === "open") return openItem(it);
  setField(it, "chosen", !it.chosen);
});
async function setField(it, field, val) {
  const old = it[field]; it[field] = val; render();
  const { error } = await write({ table: "achats_items", kind: "update", id: it.id, row: { [field]: val } });
  if (error) { it[field] = old; render(); fail(error, "Modification non enregistrée"); return false; }
  return true;
}

/* Glisser une ligne : droite = acheté (ou remis à acheter), gauche = supprimer avec Annuler */
let drag = null, swallowClick = false;
$("#lists").addEventListener("pointerdown", (e) => {
  const row = e.target.closest(".row"); if (!row || e.pointerType === "mouse" && e.button !== 0) return;
  drag = { row, x: e.clientX, y: e.clientY, dx: 0, on: false, id: e.pointerId };
});
$("#lists").addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.on) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
    if (Math.abs(dx) < 12) return;
    drag.on = true; drag.row.classList.add("dragging"); drag.row.setPointerCapture?.(e.pointerId);
  }
  drag.dx = dx; drag.row.style.transform = `translateX(${dx}px)`;
});
function endDrag() {
  if (!drag) return; const { row, dx, on } = drag; drag = null;
  row.classList.remove("dragging");
  if (!on) return;
  swallowClick = true; setTimeout(() => { swallowClick = false; }, 50);
  const it = items.find((x) => x.id === row.dataset.id);
  const w = row.offsetWidth * 0.3;
  if (!it || Math.abs(dx) < Math.min(110, w)) { row.style.transform = ""; return; }
  store.set("jjim-swiped", "1");
  row.style.transform = `translateX(${dx > 0 ? "100%" : "-100%"})`;
  setTimeout(() => (dx > 0 ? toggleBought(it) : removeItem(it)), 160);
}
$("#lists").addEventListener("pointerup", endDrag);
$("#lists").addEventListener("pointercancel", () => { if (drag) { drag.row.style.transform = ""; drag.row.classList.remove("dragging"); drag = null; } });
$("#lists").addEventListener("click", (e) => { if (swallowClick) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);

async function toggleBought(it) {
  const val = !it.bought;
  if (await setField(it, "bought", val)) toast(val ? "Rangé dans « Achetés »" : "Remis dans la liste", () => setField(it, "bought", !val));
}
// Suppression différée de 5 s pour laisser le temps d'annuler.
function removeItem(it) {
  const idx = items.indexOf(it); if (idx < 0) return;
  items.splice(idx, 1); render();
  let undone = false;
  const t = setTimeout(async () => {
    if (undone) return;
    const { error } = await write({ table: "achats_items", kind: "delete", id: it.id });
    if (error) { items.splice(Math.min(idx, items.length), 0, it); render(); fail(error, "Suppression impossible"); }
  }, 5000);
  toast("Article supprimé", () => { undone = true; clearTimeout(t); items.splice(Math.min(idx, items.length), 0, it); render(); });
}

let budgetT;
$("#budget").addEventListener("input", (e) => {
  budget = num(e.target.value); renderTotal(); cache();
  clearTimeout(budgetT);
  budgetT = setTimeout(async () => {
    const { error } = await write({ table: "achats_settings", kind: "upsert", row: { user_id: user.id, budget } });
    if (error) fail(error, "Budget non enregistré");
  }, 700);
});

/* ---------- Ajout : lien collé, sinon presse-papiers, sinon fiche vide ---------- */
$("#add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const raw = $("#add-url").value.trim();
  let link = firstLink(raw) || (raw && !/\s/.test(raw) && raw.includes(".") ? "https://" + raw : null);
  if (!raw && navigator.clipboard?.readText) { try { link = firstLink(await navigator.clipboard.readText()); } catch {} }
  if (link) return addFromUrl(link);
  if (raw) { toast("Colle un lien qui commence par https://"); $("#add-url").focus(); return; }
  openItem(null, {});
});
async function addFromUrl(url) {
  if (!navigator.onLine) { $("#add-url").value = ""; return openItem(null, { url, partial: true, reason: "hors ligne : ajoute le nom et le prix toi-même" }); }
  const go = $("#add-go"); go.disabled = true; go.textContent = "Lecture…";
  let data = { url };
  try {
    const { data: d, error } = await sb.functions.invoke("achats-extract", { body: { url } });
    if (error) throw error;
    data = { ...d, url: d.url || url };
  } catch (e) { console.warn(e); data.partial = true; data.reason = "lecture du lien impossible"; }
  finally { go.disabled = false; go.textContent = "Ajouter"; }
  $("#add-url").value = "";
  openItem(null, data);
}

/* ---------- Fiche article ---------- */
const dlg = $("#item-dlg");
let editing = null;
function fillCatSelect(selected) {
  const s = $("#f-cat");
  s.innerHTML = `<option value="">Sans catégorie</option>` + cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("") + `<option value="__new">+ Nouvelle…</option>`;
  s.value = selected && (selected === "__new" || cats.some((c) => c.id === selected)) ? selected : "";
  $("#f-newcat-wrap").hidden = s.value !== "__new";
}
$("#f-cat").addEventListener("change", (e) => { $("#f-newcat-wrap").hidden = e.target.value !== "__new"; if (e.target.value === "__new") $("#f-newcat").focus(); });
function setPreview(src) {
  const ok = safeUrl(src); $("#item-preview").hidden = !ok;
  if (ok) { const img = $("#item-img"); img.onerror = () => { $("#item-preview").hidden = true; }; img.src = ok; }
}
$("#f-img").addEventListener("change", (e) => setPreview(e.target.value));

function openItem(it, prefill = {}) {
  editing = it;
  const d = it || prefill;
  $("#item-title-h").textContent = it ? "Article" : "Nouvel article";
  $("#f-title").value = d.title || "";
  $("#f-price").value = d.price != null ? String(d.price).replace(".", ",") : "";
  $("#f-old").value = d.old_price != null ? String(d.old_price).replace(".", ",") : "";
  $("#f-vendor").value = d.vendor || "";
  $("#f-qty").value = d.qty || 1;
  $("#f-url").value = d.url || "";
  $("#f-img").value = d.image_url || "";
  $("#f-note").value = d.note || "";
  $("#f-chosen").checked = it ? it.chosen : true;
  for (const r of document.querySelectorAll("[name=prio]")) r.checked = r.value === ((it && it.priority) || "");
  renderHist(it);
  $("#f-newcat").value = "";
  const defCat = it ? it.category_id : (cats.some((c) => c.id === filter) ? filter : store.get("jjim-lastcat"));
  fillCatSelect(cats.length ? defCat : "__new");
  setPreview(d.image_url);
  $("#item-delete").hidden = !it;
  $("#item-quick").hidden = !it;
  if (it) {
    const url = safeUrl(it.url);
    $("#q-open").hidden = !url; if (url) $("#q-open").href = url;
    $("#q-bought").textContent = it.bought ? "Pas acheté" : "Acheté";
  }
  $(".more").open = !!(it && it.note);
  if (!it && prefill.url) {
    if (prefill.partial) setMsg("#item-status", `Infos incomplètes (${prefill.reason || "site peu bavard"}) : vérifie le nom et ajoute le prix.`, "err");
    else setMsg("#item-status", "Infos récupérées. Choisis la catégorie et enregistre.", "ok");
  } else setMsg("#item-status", "");
  dlg.showModal();
  if (!it) (!$("#f-title").value ? $("#f-title") : !$("#f-price").value ? $("#f-price") : $("#f-cat")).focus();
}
for (const d of document.querySelectorAll("dialog")) d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); });

function renderHist(it) {
  const box = $("#hist"), h = it ? hist[it.id] || [] : [];
  const jour = (d) => new Date(d).toLocaleDateString("fr-FR");
  // Dernier essai sans prix lu : la boutique n'a pas donné son prix, on ne dit pas « vérifié ».
  const nonLu = !!(it && it.price_checked_at && (!it.price_read_at || Date.parse(it.price_read_at) < Date.parse(it.price_checked_at)));
  const nonLuTexte = nonLu ? `Prix non lu le ${jour(it.price_checked_at)} : la boutique n'a pas donné son prix.${it.price_read_at ? ` Dernière lecture le ${jour(it.price_read_at)}.` : ""}` : "";
  if (h.length < 2) {
    box.hidden = !(it && it.price_checked_at);
    if (it && it.price_checked_at) box.textContent = nonLu ? nonLuTexte : `Prix vérifié le ${jour(it.price_checked_at)}, pas de changement.`;
    return;
  }
  const ps = h.map((x) => x.price), min = Math.min(...ps), max = Math.max(...ps), low = h.find((x) => x.price === min);
  const W = 300, H = 44, pts = h.map((x, i) => `${(i / (h.length - 1) * W).toFixed(1)},${(max === min ? H / 2 : H - 4 - (x.price - min) / (max - min) * (H - 8)).toFixed(1)}`).join(" ");
  box.hidden = false;
  box.innerHTML = `Historique du prix : <strong>${eur(min)}</strong> au plus bas (le ${new Date(low.at).toLocaleDateString("fr-FR")}), ${eur(max)} au plus haut.
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Évolution du prix sur ${h.length} relevés"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>${nonLuTexte}`;
}
$("#q-share").addEventListener("click", () => shareItem(editing));
$("#q-bought").addEventListener("click", () => { const it = editing; if (!it) return; dlg.close(); toggleBought(it); });
function shareItem(it) {
  if (!it) return;
  const price = it.price != null ? eur(Number(it.price)) : "";
  const text = [it.title, [price, it.vendor && `chez ${it.vendor}`].filter(Boolean).join(" ")].filter(Boolean).join(" : ");
  sendLink({ title: it.title, text, url: safeUrl(it.url) || "" });
}

$("#item-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("#f-title").value.trim();
  if (!title) { setMsg("#item-status", "Donne un nom à l'article.", "err"); $("#f-title").focus(); return; }
  const save = $("#item-save"); save.disabled = true;
  try {
    let category_id = $("#f-cat").value || null;
    if (category_id === "__new") {
      const name = $("#f-newcat").value.trim();
      if (!name) { setMsg("#item-status", "Donne un nom à la nouvelle catégorie.", "err"); $("#f-newcat").focus(); return; }
      const { data, error } = await sb.from("achats_categories").insert({ name, position: cats.length }).select().single();
      if (error) throw error;
      cats.push(data); category_id = data.id;
    }
    const row = {
      title, category_id,
      price: num($("#f-price").value), old_price: num($("#f-old").value),
      vendor: $("#f-vendor").value.trim() || null,
      qty: Math.min(99, Math.max(1, parseInt($("#f-qty").value, 10) || 1)),
      url: safeUrl($("#f-url").value.trim()), image_url: safeUrl($("#f-img").value.trim()),
      note: $("#f-note").value.trim() || null, chosen: $("#f-chosen").checked,
      priority: document.querySelector("[name=prio]:checked")?.value || null,
    };
    if (editing) {
      const { error } = await write({ table: "achats_items", kind: "update", id: editing.id, row });
      if (error) throw error;
      Object.assign(editing, row);
    } else {
      const full = { ...row, id: newId(), user_id: user.id };
      const { error } = await write({ table: "achats_items", kind: "insert", row: full });
      if (error) throw error;
      items.unshift({ bought: false, created_at: new Date().toISOString(), ...full });
      toast(`Ajouté à ${cats.find((c) => c.id === category_id)?.name ?? "ta liste"}`);
    }
    if (category_id) store.set("jjim-lastcat", category_id);
    dlg.close(); render();
  } catch (err) { setMsg("#item-status", "Pas enregistré : " + err.message, "err"); }
  finally { save.disabled = false; }
});
$("#item-delete").addEventListener("click", () => { const it = editing; if (!it) return; dlg.close(); removeItem(it); });

/* ---------- Catégories ---------- */
let editingCat = null;
function openCat(c) {
  editingCat = c;
  $("#cat-h").textContent = c ? c.name : "Nouvelle catégorie";
  $("#c-name").value = c?.name || ""; $("#c-note").value = c?.note || "";
  $("#c-budget").value = c?.budget != null ? String(c.budget).replace(".", ",") : "";
  $("#cat-delete").hidden = !c; $("#cat-quick").hidden = !c; setMsg("#cat-msg", "");
  $("#cat-compare").hidden = !c || items.filter((it) => it.category_id === c.id).length < 2;
  $("#cat-dlg").showModal(); if (!c) $("#c-name").focus();
}
$("#cat-share").addEventListener("click", () => { const c = editingCat; $("#cat-dlg").close(); openShare(c); });
$("#cat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#c-name").value.trim(), note = $("#c-note").value.trim() || null, budget = num($("#c-budget").value);
  if (!name) return setMsg("#cat-msg", "Donne un nom à la catégorie.", "err");
  if (!navigator.onLine) return setMsg("#cat-msg", "Il faut du réseau pour modifier les catégories.", "err");
  const q = editingCat
    ? sb.from("achats_categories").update({ name, note, budget }).eq("id", editingCat.id).select().single()
    : sb.from("achats_categories").insert({ name, note, budget, position: cats.length }).select().single();
  const { data, error } = await q;
  if (error) return setMsg("#cat-msg", error.message, "err");
  if (editingCat) Object.assign(editingCat, data); else { cats.push(data); filter = data.id; store.set("jjim-filter", filter); }
  $("#cat-dlg").close(); render();
});
$("#cat-delete").addEventListener("click", async () => {
  const c = editingCat; if (!c) return;
  const n = items.filter((it) => it.category_id === c.id).length;
  if (!confirm(n ? `Supprimer « ${c.name} » ? Ses ${n} article(s) seront gardés dans « Sans catégorie ».` : `Supprimer « ${c.name} » ?`)) return;
  const { error } = await sb.from("achats_categories").delete().eq("id", c.id);
  if (error) return setMsg("#cat-msg", error.message, "err");
  cats = cats.filter((x) => x.id !== c.id); items.forEach((it) => { if (it.category_id === c.id) it.category_id = null; });
  if (filter === c.id) filter = "all";
  $("#cat-dlg").close(); render();
});

/* ---------- Comparer deux articles d'une catégorie ---------- */
let cmpItems = [];
$("#cat-compare").addEventListener("click", () => {
  const c = editingCat; $("#cat-dlg").close();
  cmpItems = items.filter((it) => it.category_id === c.id && !it.bought);
  if (cmpItems.length < 2) return toast("Il faut au moins deux articles à acheter dans cette catégorie");
  $("#cmp-h").textContent = `Comparer · ${c.name}`;
  const opts = cmpItems.map((it, i) => `<option value="${i}">${esc(it.title.slice(0, 60))}</option>`).join("");
  $("#cmp-a").innerHTML = opts; $("#cmp-b").innerHTML = opts;
  const chosen = cmpItems.findIndex((it) => it.chosen);
  $("#cmp-a").value = String(Math.max(0, chosen)); $("#cmp-b").value = String(chosen === 0 || chosen < 0 ? 1 : 0);
  renderCompare(); $("#cmp-dlg").showModal();
});
$("#cmp-a").addEventListener("change", renderCompare);
$("#cmp-b").addEventListener("change", renderCompare);
function renderCompare() {
  const a = cmpItems[+$("#cmp-a").value], b = cmpItems[+$("#cmp-b").value];
  const pa = a.price == null ? null : Number(a.price), pb = b.price == null ? null : Number(b.price);
  const best = (x, y) => x != null && y != null && x < y ? " best" : "";
  const pct = (it) => it.old_price && it.price && Number(it.old_price) > Number(it.price) ? `−${Math.round((1 - it.price / it.old_price) * 100)} %` : "—";
  const img = (it) => safeUrl(it.image_url) ? `<img src="${esc(safeUrl(it.image_url))}" alt="" referrerpolicy="no-referrer">` : "—";
  const rowsC = [
    ["Photo", img(a), img(b)],
    ["Nom", esc(a.title), esc(b.title)],
    ["Prix", `<span class="${best(pa, pb)}">${eur(pa)}</span>`, `<span class="${best(pb, pa)}">${eur(pb)}</span>`],
    ["Remise", pct(a), pct(b)],
    ["Baisse suivie", dropOf(a) ? `↓ ${eur(dropOf(a))}` : "—", dropOf(b) ? `↓ ${eur(dropOf(b))}` : "—"],
    ["Boutique", esc(a.vendor || "—"), esc(b.vendor || "—")],
    ["Priorité", PRIO[a.priority]?.[1] || "—", PRIO[b.priority]?.[1] || "—"],
    ["Dans le budget", a.chosen ? "Oui" : "Non", b.chosen ? "Oui" : "Non"],
    ["Note", esc(a.note || "—"), esc(b.note || "—")],
  ];
  if (pa != null && pb != null && pa !== pb) rowsC.splice(3, 0, ["Écart", pa < pb ? `${eur(Math.round((pb - pa) * 100) / 100)} de moins` : "", pb < pa ? `${eur(Math.round((pa - pb) * 100) / 100)} de moins` : ""]);
  $("#cmp-table").innerHTML = rowsC.map(([k, x, y]) => `<div class="k">${k}</div><div>${x}</div><div>${y}</div>`).join("");
}

/* ---------- Partager une liste (une catégorie, ou tout le profil) ---------- */
let shareCat = null, shareRow = null;
async function openShare(cat) {
  shareCat = cat; shareRow = null;
  let q = sb.from("achats_shares").select("token");
  q = cat ? q.eq("category_id", cat.id) : q.is("category_id", null);
  let { data, error } = await q.maybeSingle();
  if (!error && !data) ({ data, error } = await sb.from("achats_shares").insert({ category_id: cat ? cat.id : null }).select("token").single());
  if (error) return fail(error, "Partage impossible");
  shareRow = data;
  $("#share-h").textContent = cat ? `Partager « ${cat.name} »` : "Partager toutes mes listes";
  $("#share-url").value = `${appUrl}?s=${data.token}`;
  $("#share-dlg").showModal();
}
$("#share-send").addEventListener("click", () => {
  const who = user.user_metadata?.jjim_name || "moi";
  sendLink({ title: "Jjim", text: shareCat ? `La liste « ${shareCat.name} » de ${who} sur Jjim` : `Les listes de ${who} sur Jjim`, url: $("#share-url").value });
});
$("#share-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#share-url").value); toast("Lien copié"); }
  catch { $("#share-url").select(); toast("Sélectionne le lien et copie-le"); }
});
$("#share-stop").addEventListener("click", async () => {
  if (!shareRow || !confirm("Arrêter le partage ? Le lien ne marchera plus.")) return;
  const { error } = await sb.from("achats_shares").delete().eq("token", shareRow.token);
  if (error) return fail(error, "Impossible d'arrêter le partage");
  $("#share-dlg").close(); toast("Partage arrêté : l'ancien lien ne marche plus");
});

/* ---------- Ouvrir une liste partagée ---------- */
async function openShared() {
  show("#shared");
  $("#shared-list").innerHTML = `<p class="meta" style="padding:12px">Chargement…</p>`;
  const { data, error } = await sb.rpc("achats_shared", { p_token: shareToken });
  if (error || !data) {
    $("#shared-h").textContent = "Lien expiré";
    $("#shared-sub").textContent = "Cette liste n'est plus partagée.";
    $("#shared-list").innerHTML = "";
    return;
  }
  sharedData = data; renderShared();
}
function renderShared() {
  const d = sharedData; if (!d) return;
  show("#shared");
  document.title = `Jjim · ${d.category || "listes"} de ${d.owner}`;
  $("#shared-h").textContent = d.category ? `${d.category}` : `Les listes de ${d.owner}`;
  $("#shared-sub").textContent = d.category ? `Liste de ${d.owner} · ${d.items.length} article${d.items.length > 1 ? "s" : ""}` : `${d.items.length} article${d.items.length > 1 ? "s" : ""}`;
  $("#shared-open").textContent = user ? "Mon Jjim" : "Créer mon Jjim";
  const byCat = d.categories.map((c) => ({ c, its: d.items.filter((it) => it.category_id === c.id) }));
  const rest = d.items.filter((it) => !d.categories.some((c) => c.id === it.category_id));
  if (rest.length) byCat.push({ c: { name: "Autres" }, its: rest });
  $("#shared-list").innerHTML = byCat.filter((g) => g.its.length).map((g) => `
    <section class="cat">${d.category ? "" : `<div class="cat-head"><h2>${esc(g.c.name)}</h2><span class="sum">${g.its.length}</span></div>`}
      <div class="list">${g.its.map((it) => {
        const url = safeUrl(it.url);
        return `<div class="row shared" data-sid="${it.id}">${thumbHtml(it)}
          ${url ? `<a class="open" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><h3>${esc(it.title)}</h3>${line2Html(it)}</a>` : `<div class="open"><h3>${esc(it.title)}</h3>${line2Html(it)}</div>`}
          <button type="button" class="btn icon" data-copy="${it.id}" aria-label="Ajouter « ${esc(it.title)} » à mon Jjim">＋</button></div>`;
      }).join("")}</div></section>`).join("") || `<p class="empty">Cette liste est vide pour l'instant.</p>`;
}
$("#shared-list").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-copy]"); if (!b) return;
  const it = sharedData.items.find((x) => x.id === b.dataset.copy); if (!it) return;
  if (!user) { pendingCopy = it; showAuth(true); return; }
  b.disabled = true; await copyToMine(it); b.disabled = false;
});
async function copyToMine(it) {
  const { error } = await sb.from("achats_items").insert({
    title: it.title, price: it.price, old_price: it.old_price, url: it.url, image_url: it.image_url, vendor: it.vendor,
    qty: it.qty || 1, chosen: false, note: `Vu dans la liste de ${sharedData?.owner || "quelqu'un"}`,
  });
  if (error) return fail(error, "Ajout impossible");
  loaded = false; toast("Ajouté à ton Jjim (Sans catégorie)");
}

/* ---------- Menu du profil ---------- */
$("#menu-btn").addEventListener("click", () => $("#menu-dlg").showModal());
$("#menu-dlg").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-menu]"); if (!b) return;
  $("#menu-dlg").close();
  const m = b.dataset.menu;
  if (m === "share-all") openShare(null);
  else if (m === "manual") openItem(null, {});
  else if (m === "prices") checkPrices(true);
  else if (m === "install") openInstall();
  else if (m === "logout") await sb.auth.signOut();
});

/* ---------- Vérification des prix (à l'ouverture, et « Actualiser les prix ») ---------- */
let checking = false;
async function checkPrices(force) {
  if (checking || !user || !navigator.onLine) { if (force && !navigator.onLine) toast("Il faut du réseau pour actualiser les prix"); return; }
  checking = true; const drops = [], ups = []; let checked = 0, unread = 0;
  if (force) toast("Vérification des prix…", null, 60000);
  try {
    for (let i = 0; i < (force ? 4 : 1); i++) {
      const { data, error } = await sb.functions.invoke("achats-price-check", { body: { force: force && i === 0 } });
      if (error || !data) break;
      checked += data.checked; unread += data.unread || 0;
      for (const c of data.changed) (c.before != null && c.after < c.before ? drops : ups).push(c);
      if (!data.remaining) break;
    }
  } catch {} finally { checking = false; }
  if (checked) await load();
  if (drops.length === 1) toast(`Baisse : ${drops[0].title.slice(0, 40)} passe à ${eur(drops[0].after)} (−${eur(Math.round((drops[0].before - drops[0].after) * 100) / 100)})`, null, 7000);
  else if (drops.length > 1) toast(`${drops.length} prix ont baissé. Trie par « Plus grosse baisse » pour les voir.`, null, 7000);
  else if (force) toast(checked ? `${checked - unread} prix lu${checked - unread > 1 ? "s" : ""}${unread ? `, ${unread} non lu${unread > 1 ? "s" : ""}` : ""}${ups.length ? `, ${ups.length} en hausse` : ", pas de baisse"}.` : "Rien à vérifier : ajoute des liens à tes articles.");
}

/* ---------- Import de la sélection Black Friday ---------- */
$("#import-bf").addEventListener("click", async (e) => {
  const b = e.currentTarget; b.disabled = true; b.textContent = "Import en cours…";
  try {
    const data = await (await fetch("data/import-black-friday.json")).json();
    const { data: newCats, error } = await sb.from("achats_categories")
      .insert(data.map((c, i) => ({ name: c.name, note: c.note, position: cats.length + i }))).select();
    if (error) throw error;
    const byName = Object.fromEntries(newCats.map((c) => [c.name, c.id]));
    const rows = data.flatMap((c) => c.items.map((it) => ({ ...it, category_id: byName[c.name] })));
    const { error: e2 } = await sb.from("achats_items").insert(rows);
    if (e2) throw e2;
    await load(); toast(`${rows.length} articles importés`);
  } catch (err) { fail(err, "Import impossible"); b.disabled = false; b.textContent = "Reprendre ma sélection Black Friday"; }
});

/* ---------- Installation (Chrome Android) ---------- */
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let installEvt = null;
function renderInstall() {
  $("#install").hidden = standalone() || store.get("jjim-install-hidden") === "1";
  $("#install-prompt").hidden = !installEvt;
  $("[data-menu=install]").hidden = standalone();
}
function openInstall() { renderInstall(); $("#install-dlg").showModal(); }
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; renderInstall(); });
addEventListener("appinstalled", () => { installEvt = null; toast("Jjim est installé sur ton téléphone"); renderInstall(); });
$("#install-go").addEventListener("click", openInstall);
$("#install-prompt").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt(); await installEvt.userChoice.catch(() => {});
  installEvt = null; $("#install-dlg").close(); renderInstall();
});
$("#install-later").addEventListener("click", () => { store.set("jjim-install-hidden", "1"); renderInstall(); toast("Les étapes restent dans le menu du profil."); });
renderInstall();

/* ---------- Démarrage ---------- */
if (back) openReset();
else {
  if (shareToken) openShared();
  sb.auth.getSession().then(({ data }) => { if (!data.session && !shareToken) showAuth(); });
}
$("#shared-open").addEventListener("click", (e) => {
  e.preventDefault(); shareToken = null; history.replaceState(null, "", location.pathname);
  user ? start() : showAuth();
});
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
})();
