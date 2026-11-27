/* Jjim : colle un lien, l'article s'ajoute à tes listes. */
(() => {
"use strict";
const { supabaseUrl, supabaseKey } = window.ENVIES_CONFIG;
const sb = window.supabase.createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (n) => n == null ? "Prix ?" : Number(n).toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + " €";
const num = (s) => { if (s == null) return null; const t = String(s).replace(/\s|€/g, "").replace(",", "."); if (!t) return null; const n = parseFloat(t); return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.toString() : null; } catch { return null; } };

let user = null;
let cats = [];       // achats_categories
let items = [];      // achats_items
let budget = null;
let filter = store.get("jjim-filter") || "all";
let view = "todo";
let pendingShare = null;
let loaded = false; // vrai après un chargement réussi : évite de proposer l'import sur une liste qui n'a pas pu être lue

/* ---------- Toast ---------- */
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 3200); }
function fail(e, what = "Action impossible") { console.error(e); toast(`${what} : ${e?.message || "erreur réseau"}`); }

/* ---------- Partage Android (share_target) ---------- */
(function readShare() {
  const p = new URLSearchParams(location.search);
  const raw = [p.get("url"), p.get("text"), p.get("title")].filter(Boolean).join(" ");
  const m = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (m) pendingShare = m[0];
  if (p.has("url") || p.has("text") || p.has("title")) history.replaceState(null, "", location.pathname);
})();

/* ---------- Connexion par profil (prénom + code) ---------- */
// Chaque profil est un compte Supabase dont l'adresse est fabriquée à partir du prénom (aucun e-mail envoyé).
const slug = (name) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const profileEmail = (name) => `${slug(name)}@jjim.invalid`;
let signUpMode = false;
function showAuth() { $("#app").hidden = true; $("#auth").hidden = false; }
$("#auth-switch").addEventListener("click", () => {
  signUpMode = !signUpMode;
  $("#auth-submit").textContent = signUpMode ? "Créer mon profil" : "Me connecter";
  $("#auth-switch").textContent = signUpMode ? "J'ai déjà un profil : me connecter" : "Nouveau ? Créer mon profil";
  $("#auth-pass").autocomplete = signUpMode ? "new-password" : "current-password";
  $("#auth-pass").previousElementSibling.textContent = signUpMode ? "Choisis ton code" : "Ton code";
  setMsg("#auth-msg", "");
});
function setMsg(sel, text, kind = "") { const m = $(sel); m.textContent = text; m.className = "msg " + kind; }
$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#auth-name").value.trim().replace(/\s+/g, " "), code = $("#auth-pass").value;
  if (name.length < 2 || slug(name).length < 2) return setMsg("#auth-msg", "Indique ton prénom ou pseudo (au moins 2 lettres).", "err");
  if (code.length < 6) return setMsg("#auth-msg", "Le code doit faire au moins 6 caractères.", "err");
  const btn = $("#auth-submit"); btn.disabled = true;
  try {
    if (signUpMode) {
      const { data, error } = await sb.functions.invoke("achats-profile", { body: { name, code } });
      if (error) {
        let msg = error.message;
        try { msg = (await error.context.json()).error || msg; } catch {}
        throw new Error(msg);
      }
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
$("#logout").addEventListener("click", async () => { await sb.auth.signOut(); });

sb.auth.onAuthStateChange((_ev, session) => {
  const u = session?.user ?? null;
  if (u && u.id !== user?.id) { user = u; start(); }
  else if (!u) { user = null; cats = []; items = []; showAuth(); }
});

/* ---------- Données ---------- */
async function start() {
  $("#auth").hidden = true; $("#app").hidden = false;
  const nm = user.user_metadata?.jjim_name;
  $("#who").textContent = nm ? `Profil : ${nm}` : "";
  const cached = store.get("jjim-cache-" + user.id);
  if (cached) { try { ({ cats, items, budget } = JSON.parse(cached)); render(); } catch {} }
  await load();
  if (pendingShare) { const u = pendingShare; pendingShare = null; $("#add-url").value = u; addFromUrl(u); }
}
async function load() {
  const [c, i, s] = await Promise.all([
    sb.from("achats_categories").select("*").order("position").order("created_at"),
    sb.from("achats_items").select("*").order("created_at", { ascending: false }),
    sb.from("achats_settings").select("budget").maybeSingle(),
  ]);
  if (c.error || i.error) { render(); return fail(c.error || i.error, "Tes articles n'ont pas pu être chargés, réessaie dans un instant"); }
  loaded = true;
  cats = c.data; items = i.data; budget = s.data?.budget ?? null;
  if (filter !== "all" && filter !== "none" && !cats.some((x) => x.id === filter)) filter = "all";
  render();
}
function cache() { if (user) store.set("jjim-cache-" + user.id, JSON.stringify({ cats, items, budget })); }

/* ---------- Affichage ---------- */
function render() {
  cache();
  renderChips();
  const list = $("#lists");
  const visible = items.filter((it) => (view === "bought") === it.bought);
  const groups = [...cats.map((c) => ({ c, its: visible.filter((it) => it.category_id === c.id) })),
    { c: null, its: visible.filter((it) => !it.category_id || !cats.some((c) => c.id === it.category_id)) }]
    .filter((g) => filter === "all" ? g.its.length || (g.c && view === "todo") : filter === "none" ? !g.c : g.c?.id === filter);
  list.innerHTML = groups.map(groupHtml).join("");
  $("#empty").hidden = items.length > 0 || !loaded;
  $("#import-bf").hidden = items.length > 0 || cats.length > 0 || !loaded;
  renderTotal();
}
function renderChips() {
  const todo = items.filter((it) => !it.bought);
  const n = (id) => todo.filter((it) => id === "none" ? !it.category_id : it.category_id === id).length;
  const chip = (id, label, count) => `<button type="button" class="chip" data-filter="${esc(id)}" aria-pressed="${filter === id}">${esc(label)}<span class="n">${count}</span></button>`;
  $("#chips").innerHTML = chip("all", "Tout", todo.length) + cats.map((c) => chip(c.id, c.name, n(c.id))).join("")
    + (n("none") ? chip("none", "Sans catégorie", n("none")) : "")
    + `<button type="button" class="chip add-cat" id="chip-new">+ Catégorie</button>`;
}
function groupHtml({ c, its }) {
  const chosen = its.filter((it) => it.chosen && !it.bought);
  const sub = chosen.reduce((s, it) => s + (Number(it.price) || 0) * it.qty, 0);
  return `<section class="cat" aria-labelledby="h-${c ? c.id : "none"}">
    <div class="cat-head">
      <div><h2 id="h-${c ? c.id : "none"}">${esc(c ? c.name : "Sans catégorie")}</h2>
        ${c?.note ? `<p>${esc(c.note)}</p>` : ""}
        <span class="sum">${its.length} article${its.length > 1 ? "s" : ""}${chosen.length ? ` · ${eur(Math.round(sub * 100) / 100)} sélectionné${chosen.length > 1 ? "s" : ""}` : ""}</span></div>
      ${c ? `<button type="button" class="btn ghost small" data-editcat="${c.id}" aria-label="Modifier la catégorie ${esc(c.name)}">Modifier</button>` : ""}
    </div>
    <div class="items">${its.length ? its.map(itemHtml).join("") : `<p class="meta">Aucun article ${view === "bought" ? "acheté" : "pour l'instant"}.</p>`}</div>
  </section>`;
}
function itemHtml(it) {
  const pct = it.old_price && it.price && it.old_price > it.price ? Math.round((1 - it.price / it.old_price) * 100) : 0;
  const url = safeUrl(it.url), img = safeUrl(it.image_url);
  const initial = esc((it.title || "?").trim().charAt(0).toUpperCase());
  return `<article class="item${it.chosen && !it.bought ? " on" : ""}${it.bought ? " bought" : ""}" data-id="${it.id}">
    <div class="thumb" aria-hidden="true">${img ? `<img src="${esc(img)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-initial="${initial}">` : initial}</div>
    <div class="info">
      <h3>${esc(it.title)}</h3>
      <div class="price"><span class="now">${eur(it.price == null ? null : Number(it.price))}</span>${it.qty > 1 ? `<span class="meta">× ${it.qty}</span>` : ""}${pct ? `<span class="tag">−${pct} %</span><span class="was">${eur(Number(it.old_price))}</span>` : ""}</div>
      <div class="meta">${esc(it.vendor || "")}</div>
      ${it.note ? `<p class="note">${esc(it.note)}</p>` : ""}
    </div>
    <div class="acts">
      ${it.bought ? "" : `<button type="button" class="btn ghost toggle" data-act="chosen" aria-pressed="${it.chosen}">${it.chosen ? "✓ Dans mon budget" : "Ajouter au budget"}</button>`}
      ${url ? `<a class="btn ghost" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Voir le site</a>` : ""}
      <button type="button" class="btn ghost" data-act="edit">Modifier</button>
      <button type="button" class="btn ghost" data-act="bought">${it.bought ? "Remettre à acheter" : "Acheté"}</button>
    </div>
  </article>`;
}
function renderTotal() {
  const sel = items.filter((it) => it.chosen && !it.bought);
  const total = Math.round(sel.reduce((s, it) => s + (Number(it.price) || 0) * it.qty, 0) * 100) / 100;
  const unknown = sel.some((it) => it.price == null);
  $("#total").textContent = eur(total) + (unknown ? " +" : "");
  $("#count").textContent = sel.length ? `${sel.length} article${sel.length > 1 ? "s" : ""}${unknown ? ", prix manquant" : ""}` : "Rien de sélectionné";
  const bIn = $("#budget");
  if (document.activeElement !== bIn) bIn.value = budget != null ? String(budget).replace(".", ",") : "";
  const left = $("#left");
  if (budget > 0) { const d = Math.round((budget - total) * 100) / 100; left.className = "sub " + (d >= 0 ? "ok" : "over"); left.textContent = d >= 0 ? `Il reste ${eur(d)}` : `Dépassement de ${eur(-d)}`; }
  else { left.className = "sub"; left.textContent = ""; }
}
// Image cassée → initiale
document.addEventListener("error", (e) => { const img = e.target; if (img.tagName === "IMG" && img.dataset.initial) img.replaceWith(document.createTextNode(img.dataset.initial)); }, true);

/* ---------- Interactions liste ---------- */
$("#chips").addEventListener("click", (e) => {
  if (e.target.closest("#chip-new")) return openCat(null);
  const b = e.target.closest("[data-filter]"); if (!b) return;
  filter = b.dataset.filter; store.set("jjim-filter", filter); render();
});
document.querySelectorAll(".seg").forEach((b) => b.addEventListener("click", () => {
  view = b.dataset.view; document.querySelectorAll(".seg").forEach((x) => x.setAttribute("aria-pressed", x === b)); render();
}));
$("#lists").addEventListener("click", async (e) => {
  const ec = e.target.closest("[data-editcat]"); if (ec) return openCat(cats.find((c) => c.id === ec.dataset.editcat));
  const b = e.target.closest("[data-act]"); if (!b) return;
  const it = items.find((x) => x.id === b.closest(".item").dataset.id); if (!it) return;
  if (b.dataset.act === "edit") return openItem(it);
  const field = b.dataset.act, val = !it[field];
  it[field] = val; render();
  const { error } = await sb.from("achats_items").update({ [field]: val }).eq("id", it.id);
  if (error) { it[field] = !val; render(); fail(error, "Modification non enregistrée"); }
  else if (field === "bought") toast(val ? "Marqué comme acheté" : "Remis dans la liste");
});

let budgetT;
$("#budget").addEventListener("input", (e) => {
  budget = num(e.target.value); renderTotal(); cache();
  clearTimeout(budgetT);
  budgetT = setTimeout(async () => {
    const { error } = await sb.from("achats_settings").upsert({ user_id: user.id, budget });
    if (error) fail(error, "Budget non enregistré");
  }, 700);
});

/* ---------- Ajout par lien ---------- */
if (navigator.clipboard?.readText) {
  $("#paste").hidden = false;
  $("#paste").addEventListener("click", async () => {
    try { const t = await navigator.clipboard.readText(); const m = t.match(/https?:\/\/[^\s<>"']+/i); if (m) { $("#add-url").value = m[0]; addFromUrl(m[0]); } else toast("Pas de lien dans le presse-papiers"); }
    catch { toast("Autorise l'accès au presse-papiers, ou colle le lien dans le champ."); }
  });
}
$("#add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const raw = $("#add-url").value.trim();
  const m = raw.match(/https?:\/\/[^\s<>"']+/i) || (raw && !/\s/.test(raw) && raw.includes(".") ? ["https://" + raw] : null);
  if (!m) { toast("Colle un lien qui commence par https://"); $("#add-url").focus(); return; }
  addFromUrl(m[0]);
});
$("#add-manual").addEventListener("click", () => openItem(null, {}));

async function addFromUrl(url) {
  const go = $("#add-go"); go.disabled = true; go.textContent = "Lecture…";
  let data = { url };
  try {
    const { data: d, error } = await sb.functions.invoke("achats-extract", { body: { url } });
    if (error) throw error;
    data = { ...d, url: d.url || url };
  } catch (e) {
    console.warn(e);
    data.partial = true; data.reason = "lecture du lien impossible";
  } finally { go.disabled = false; go.textContent = "Ajouter"; }
  $("#add-url").value = "";
  openItem(null, data);
}

/* ---------- Fiche article ---------- */
const dlg = $("#item-dlg");
let editing = null;
function fillCatSelect(selected) {
  const s = $("#f-cat");
  s.innerHTML = `<option value="">Sans catégorie</option>` + cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("") + `<option value="__new">+ Nouvelle catégorie…</option>`;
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
  $("#item-title-h").textContent = it ? "Modifier l'article" : "Nouvel article";
  $("#f-title").value = d.title || "";
  $("#f-price").value = d.price != null ? String(d.price).replace(".", ",") : "";
  $("#f-old").value = d.old_price != null ? String(d.old_price).replace(".", ",") : "";
  $("#f-vendor").value = d.vendor || "";
  $("#f-qty").value = d.qty || 1;
  $("#f-url").value = d.url || "";
  $("#f-img").value = d.image_url || "";
  $("#f-note").value = d.note || "";
  $("#f-chosen").checked = it ? it.chosen : true;
  $("#f-newcat").value = "";
  const defCat = it ? it.category_id : (filter !== "all" && filter !== "none" ? filter : store.get("jjim-lastcat"));
  fillCatSelect(cats.length ? defCat : "__new");
  setPreview(d.image_url);
  $("#item-delete").hidden = !it;
  if (!it && prefill.url) {
    if (prefill.partial) setMsg("#item-status", `Infos incomplètes (${prefill.reason || "site peu bavard"}) : vérifie le nom et ajoute le prix.`, "err");
    else setMsg("#item-status", "Infos récupérées. Vérifie et choisis la catégorie.", "ok");
  } else setMsg("#item-status", "");
  dlg.showModal();
  (!$("#f-title").value ? $("#f-title") : !$("#f-price").value ? $("#f-price") : $("#f-cat")).focus();
}
dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
$("#cat-dlg").addEventListener("click", (e) => { if (e.target.id === "cat-dlg" || e.target.closest("[data-close]")) $("#cat-dlg").close(); });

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
    };
    if (editing) {
      const { data, error } = await sb.from("achats_items").update(row).eq("id", editing.id).select().single();
      if (error) throw error;
      Object.assign(editing, data);
    } else {
      const { data, error } = await sb.from("achats_items").insert(row).select().single();
      if (error) throw error;
      items.unshift(data);
      toast(`Ajouté à ${cats.find((c) => c.id === category_id)?.name ?? "ta liste"}`);
    }
    if (category_id) store.set("jjim-lastcat", category_id);
    dlg.close(); render();
  } catch (err) { setMsg("#item-status", "Pas enregistré : " + err.message, "err"); }
  finally { save.disabled = false; }
});
$("#item-delete").addEventListener("click", async () => {
  if (!editing || !confirm("Supprimer cet article ?")) return;
  const { error } = await sb.from("achats_items").delete().eq("id", editing.id);
  if (error) return setMsg("#item-status", error.message, "err");
  items = items.filter((x) => x.id !== editing.id); dlg.close(); render(); toast("Article supprimé");
});

/* ---------- Catégories ---------- */
let editingCat = null;
function openCat(c) {
  editingCat = c;
  $("#cat-h").textContent = c ? "Modifier la catégorie" : "Nouvelle catégorie";
  $("#c-name").value = c?.name || ""; $("#c-note").value = c?.note || "";
  $("#cat-delete").hidden = !c; setMsg("#cat-msg", "");
  $("#cat-dlg").showModal(); $("#c-name").focus();
}
$("#cat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#c-name").value.trim(), note = $("#c-note").value.trim() || null;
  if (!name) return setMsg("#cat-msg", "Donne un nom à la catégorie.", "err");
  const q = editingCat
    ? sb.from("achats_categories").update({ name, note }).eq("id", editingCat.id).select().single()
    : sb.from("achats_categories").insert({ name, note, position: cats.length }).select().single();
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
  const hide = standalone() || store.get("jjim-install-hidden") === "1";
  $("#install").hidden = hide;
  $("#install-show").hidden = standalone() || !hide;
  $("#install-go").hidden = !installEvt;
}
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; renderInstall(); });
addEventListener("appinstalled", () => { installEvt = null; toast("Jjim est installé sur ton téléphone"); renderInstall(); });
$("#install-go").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice.catch(() => {});
  installEvt = null; renderInstall();
});
$("#install-later").addEventListener("click", () => { store.set("jjim-install-hidden", "1"); renderInstall(); toast("Le bouton « Installer » en haut réaffiche les étapes."); });
$("#install-show").addEventListener("click", () => { store.set("jjim-install-hidden", "0"); renderInstall(); $("#install-steps").open = true; $("#install").scrollIntoView({ block: "nearest" }); });
renderInstall();

/* ---------- Démarrage ---------- */
sb.auth.getSession().then(({ data }) => { if (!data.session) showAuth(); });
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
})();
