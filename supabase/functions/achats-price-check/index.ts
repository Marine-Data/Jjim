// achats-price-check : relit le prix des articles de l'utilisateur connecté (pas de tâche planifiée).
// Appelée par l'app à l'ouverture ({}) ou par « Actualiser les prix » ({ force: true }).
// Chaque article est relu au plus toutes les 6 h (sauf force), 15 articles par appel ;
// la lecture des pages passe par la fonction achats-extract. Un changement de prix est noté
// dans achats_price_history par le déclencheur achats_items_log_price.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const BATCH = 15, PARALLEL = 5, FRESH_MS = 6 * 3600 * 1000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return json({ error: "Connexion requise" }, 401);
  let force = false;
  try { force = !!(await req.json())?.force; } catch { /* corps vide */ }

  const { data: all, error } = await sb.from("achats_items")
    .select("id,title,url,price,image_url,price_checked_at")
    .eq("bought", false).not("url", "is", null)
    .order("price_checked_at", { ascending: true, nullsFirst: true });
  if (error) return json({ error: error.message }, 500);
  const now = Date.now();
  const due = all.filter((it) => force || !it.price_checked_at || now - Date.parse(it.price_checked_at) > FRESH_MS);
  const batch = due.slice(0, BATCH);

  const changed: { id: string; title: string; before: number | null; after: number }[] = [];
  let checked = 0, unread = 0; // unread : essais où la boutique n'a pas donné son prix
  const work = async (it: typeof batch[number]) => {
    let r: any = null;
    try {
      const res = await fetch(`${url}/functions/v1/achats-extract`, {
        method: "POST", headers: { Authorization: auth, apikey: anon, "Content-Type": "application/json" },
        body: JSON.stringify({ url: it.url }),
      });
      if (res.ok) r = await res.json();
    } catch { /* site injoignable : on réessaiera plus tard */ }
    // price_checked_at = dernier essai (fait tourner les articles) ; price_read_at = dernier prix vraiment lu.
    const essai = new Date().toISOString();
    const patch: Record<string, unknown> = { price_checked_at: essai };
    const p = r && !r.partial && typeof r.price === "number" ? r.price : null;
    if (p != null) patch.price_read_at = essai; else unread++;
    if (p != null && p !== (it.price == null ? null : Number(it.price))) {
      patch.price = p;
      changed.push({ id: it.id, title: it.title, before: it.price == null ? null : Number(it.price), after: p });
    }
    if (!it.image_url && r?.image_url) patch.image_url = r.image_url;
    await sb.from("achats_items").update(patch).eq("id", it.id);
    checked++;
  };
  const queue = [...batch];
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length) await work(queue.shift()!); }));

  return json({ checked, unread, remaining: due.length - batch.length, changed });
});
