// achats-recover : « Code oublié ? ». Le navigateur arrive avec la session ouverte par le lien reçu par e-mail.
// Cette session prouve que la personne lit cette boîte ; on ne touche qu'au profil Jjim relié à cette adresse.
// Sans « code » dans la requête : renvoie le pseudo. Avec « code » : enregistre le nouveau code.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const MAX_AGE_S = 30 * 60;

// À n'appeler qu'une fois le jeton vérifié par auth.getUser().
function openedByRecentLink(token: string) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const amr = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))).amr;
    return Array.isArray(amr) && amr.some((a) =>
      (a?.method === "otp" || a?.method === "magiclink") && Date.now() / 1000 - Number(a.timestamp) < MAX_AGE_S);
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: u } = await admin.auth.getUser(token);
  // Un mot de passe ne suffit pas : il faut être passé par le lien, et récemment.
  if (!u?.user?.email || !u.user.email_confirmed_at || !openedByRecentLink(token)) {
    return json({ error: "Ce lien n'est plus valable. Demande-en un nouveau." }, 401);
  }

  const { data: link, error } = await admin.from("achats_recovery")
    .select("user_id").eq("email", u.user.email.toLowerCase()).maybeSingle();
  if (error) { console.error(error); return json({ error: "Récupération impossible pour le moment." }, 500); }
  if (!link) return json({ error: "Aucun profil Jjim n'est relié à cet e-mail." }, 404);
  const { data: p, error: e2 } = await admin.auth.admin.getUserById(link.user_id);
  if (e2 || !p?.user) { console.error(e2); return json({ error: "Récupération impossible pour le moment." }, 500); }
  const name = p.user.user_metadata?.jjim_name ?? "";

  let code: unknown;
  try { code = (await req.json())?.code; } catch { /* corps vide */ }
  if (code == null) return json({ ok: true, name });
  if (typeof code !== "string" || code.length < 6 || code.length > 72) return json({ error: "Le code doit faire au moins 6 caractères." }, 400);
  const { error: e3 } = await admin.auth.admin.updateUserById(link.user_id, { password: code });
  if (e3) {
    if (/password/i.test(e3.message)) return json({ error: "Ce code est trop simple, choisis-en un autre." }, 400);
    console.error(e3); return json({ error: "Changement impossible pour le moment." }, 500);
  }
  return json({ ok: true, name });
});
