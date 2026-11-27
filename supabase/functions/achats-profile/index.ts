// achats-profile : crée un profil Jjim à partir d'un prénom (ou pseudo) et d'un code choisi.
// Chaque profil est un compte Supabase Auth dont l'adresse est fabriquée à partir du prénom
// (personne ne reçoit d'e-mail). Le client se connecte ensuite avec signInWithPassword.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Même règle que dans app.js : « Mima », « mima » et « Mîma » donnent le même profil.
const slug = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);

  let name = "", code = "";
  try { ({ name, code } = await req.json()); } catch { return json({ error: "Requête invalide" }, 400); }
  name = String(name ?? "").trim().replace(/\s+/g, " ");
  code = String(code ?? "");
  const s = slug(name);
  if (name.length < 2 || name.length > 30 || s.length < 2) return json({ error: "Le prénom doit faire entre 2 et 30 caractères." }, 400);
  if (code.length < 6 || code.length > 72) return json({ error: "Le code doit faire au moins 6 caractères." }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await admin.auth.admin.createUser({
    email: `${s}@jjim.invalid`,
    password: code,
    email_confirm: true,
    user_metadata: { jjim_name: name, app: "jjim" },
  });
  if (error) {
    if (/already|exists|registered/i.test(error.message)) return json({ error: "Ce prénom est déjà pris : connecte-toi, ou choisis un autre nom." }, 409);
    if (/password/i.test(error.message)) return json({ error: "Ce code est trop simple, choisis-en un autre." }, 400);
    console.error(error);
    return json({ error: "Création du profil impossible pour le moment." }, 500);
  }
  return json({ ok: true, name });
});
