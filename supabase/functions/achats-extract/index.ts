// achats-extract : reçoit { url } et renvoie { title, price, old_price, currency, image_url, vendor, url }
// lus dans la page du produit (JSON-LD Product, balises Open Graph / product:*, microdonnées).
// Appel réservé aux utilisateurs connectés (verify_jwt = true).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MAX_BYTES = 1_500_000;
const UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

// Refuse les adresses internes (protection SSRF basique).
function isPublicHost(host: string) {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".supabase.co")) return false;
  if (/^\[?[0-9a-f:]+\]?$/.test(h) && h.includes(":")) return false; // IPv6 littéral
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) return false;
  }
  return true;
}

const decode = (s: string) =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&euro;/g, "€").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

function metaContent(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const k = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re1 = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i");
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${k}["']`, "i");
    const m = html.match(re1) || html.match(re2);
    if (m && m[1].trim()) return decode(m[1]);
  }
  return null;
}

function parsePrice(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  let s = String(v).replace(/[^\d.,]/g, "");
  if (!s) return null;
  // "1.299,99" / "1 299,99" / "1299.99" / "1,299.99"
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = parseFloat(s);
  return isFinite(n) && n > 0 && n < 1_000_000 ? Math.round(n * 100) / 100 : null;
}

type Found = { title?: string; price?: number | null; old_price?: number | null; currency?: string; image_url?: string; vendor?: string };

function fromJsonLd(html: string): Found {
  const out: Found = {};
  const blocks = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  const nodes: any[] = [];
  const walk = (x: any) => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(walk);
    nodes.push(x);
    if (x["@graph"]) walk(x["@graph"]);
    if (x.mainEntity) walk(x.mainEntity);
  };
  for (const b of blocks) {
    try { walk(JSON.parse(b[1].trim())); } catch { /* JSON-LD invalide : on ignore */ }
  }
  const isType = (n: any, t: string) => [].concat(n["@type"] ?? []).some((x: string) => String(x).toLowerCase() === t);
  const product = nodes.find((n) => isType(n, "product")) ?? nodes.find((n) => isType(n, "productgroup"));
  if (!product) return out;
  if (product.name) out.title = decode(String(product.name));
  const img = [].concat(product.image ?? [])[0] as any;
  if (img) out.image_url = typeof img === "string" ? img : img.url ?? img.contentUrl;
  let offers: any[] = [].concat(product.offers ?? []);
  if (!offers.length && product.hasVariant) offers = [].concat(product.hasVariant).flatMap((v: any) => [].concat(v.offers ?? []));
  const prices: number[] = [];
  for (const o of offers) {
    const cand = [o.price, o.lowPrice, o.priceSpecification?.price, [].concat(o.priceSpecification ?? [])[0]?.price];
    for (const c of cand) { const p = parsePrice(c); if (p) { prices.push(p); break; } }
    if (!out.currency && (o.priceCurrency || o.priceSpecification?.priceCurrency)) out.currency = o.priceCurrency ?? o.priceSpecification.priceCurrency;
    if (!out.vendor && o.seller?.name) out.vendor = decode(String(o.seller.name));
  }
  if (prices.length) out.price = Math.min(...prices);
  return out;
}

function vendorFromHost(host: string) {
  const parts = host.replace(/^www\d?\./, "").replace(/^m\./, "").split(".");
  const core = parts.length > 2 && parts.at(-2)!.length <= 3 ? parts.at(-3)! : parts.at(-2) ?? parts[0];
  const known: Record<string, string> = {
    amazon: "Amazon", fnac: "Fnac", darty: "Darty", boulanger: "Boulanger", cdiscount: "Cdiscount", leroymerlin: "Leroy Merlin",
    ikea: "IKEA", zalando: "Zalando", decathlon: "Decathlon", sephora: "Sephora", but: "BUT", conforama: "Conforama",
    ldlc: "LDLC", grosbill: "Grosbill", bricodepot: "Brico Dépôt", laredoute: "La Redoute", aliexpress: "AliExpress",
    vinted: "Vinted", leboncoin: "leboncoin", rakuten: "Rakuten", carrefour: "Carrefour", auchan: "Auchan",
    castorama: "Castorama", maisonsdumonde: "Maisons du Monde", hm: "H&M", zara: "Zara", uniqlo: "Uniqlo",
    cybertek: "Cybertek", apple: "Apple", samsung: "Samsung", ebay: "eBay", temu: "Temu", shein: "Shein",
  };
  if (/materiel\.net/.test(host)) return { name: "Materiel.net", known: true };
  return known[core] ? { name: known[core], known: true } : { name: core.charAt(0).toUpperCase() + core.slice(1), known: false };
}

// Quand le site bloque la lecture, on devine un nom à partir de l'adresse (ex. « veste-impermeable-femme »).
function titleFromSlug(u: URL): string | null {
  const segs = u.pathname.split("/").map((x) => decodeURIComponent(x).replace(/\.(html?|aspx|php)$/i, ""));
  const best = segs.filter((x) => x.split("-").length >= 3).sort((a, b) => b.length - a.length)[0];
  if (!best) return null;
  const words = best.split(/[-_]+/).filter((w) => w && !/^\d{5,}$/.test(w) && !/^[a-z]?\d+[a-z]?$/i.test(w) || /^\d{1,4}(cm|mm|go|to|w|l|x\d+)?$/i.test(w));
  const t = words.join(" ").replace(/\s+x$/i, "").trim();
  return t.length > 5 ? t.charAt(0).toUpperCase() + t.slice(1) : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);

  let target: URL;
  try {
    const { url } = await req.json();
    // Le partage Android envoie parfois « Titre https://… » : on extrait le premier lien.
    const found = String(url ?? "").match(/https?:\/\/[^\s<>"']+/i);
    target = new URL(found ? found[0] : String(url));
  } catch {
    return json({ error: "Lien invalide" }, 400);
  }
  if (!/^https?:$/.test(target.protocol) || !isPublicHost(target.hostname)) return json({ error: "Lien non autorisé" }, 400);

  const vg = vendorFromHost(target.hostname);
  const vendorGuess = vg.name;
  const base = { url: target.toString(), vendor: vendorGuess, title: null, price: null, old_price: null, currency: "EUR", image_url: null };

  let html = "";
  let finalUrl = target;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch(target, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.6" },
    });
    finalUrl = new URL(res.url || target.toString());
    if (!isPublicHost(finalUrl.hostname)) { clearTimeout(t); return json({ ...base, partial: true, reason: "redirection refusée" }); }
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); size += value.length;
      if (size > MAX_BYTES) { await reader.cancel(); break; }
    }
    clearTimeout(t);
    const buf = new Uint8Array(size > MAX_BYTES ? MAX_BYTES : size);
    let off = 0;
    for (const c of chunks) { const n = Math.min(c.length, buf.length - off); buf.set(c.subarray(0, n), off); off += n; if (off >= buf.length) break; }
    html = new TextDecoder("utf-8").decode(buf);
    if (!res.ok && !html) return json({ ...base, title: titleFromSlug(target), partial: true, reason: `le site a répondu ${res.status}` });
  } catch (e) {
    return json({ ...base, title: titleFromSlug(target), partial: true, reason: "le site n'a pas répondu" });
  }

  const ld = fromJsonLd(html);
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = ld.title ?? metaContent(html, ["og:title", "twitter:title", "name"]) ?? (titleTag ? decode(titleTag) : null);
  const price = ld.price ?? parsePrice(metaContent(html, ["product:price:amount", "og:price:amount", "price", "twitter:data1"]))
    ?? parsePrice(html.match(/itemprop=["']price["'][^>]*content=["']([^"']+)["']/i)?.[1])
    ?? parsePrice(html.match(/"priceAmount"\s*:\s*"?([\d.]+)/)?.[1]) // Amazon
    ?? parsePrice(html.match(/<span class=["']a-offscreen["'][^>]*>([^<]+)<\/span>/i)?.[1])
    ?? parsePrice(html.match(/class=["'][^"']*a-price-whole[^"']*["'][^>]*>([\d\s.,\u202f\u00a0]+)/i)?.[1]);
  const old_price = parsePrice(metaContent(html, ["product:original_price:amount", "og:original_price:amount"]));
  let image = ld.image_url ?? metaContent(html, ["og:image:secure_url", "og:image", "twitter:image", "image"])
    ?? html.match(/id=["']landingImage["'][^>]*src=["']([^"']+)["']/i)?.[1]
    ?? html.match(/data-old-hires=["'](https[^"']+)["']/i)?.[1] ?? null;
  if (image) { try { image = new URL(decode(image), finalUrl).toString(); } catch { image = null; } }
  const site = metaContent(html, ["og:site_name", "application-name"]);
  const currency = ld.currency ?? metaContent(html, ["product:price:currency", "og:price:currency"]) ?? "EUR";

  let cleanTitle = title && site ? title.replace(new RegExp(`\\s*[-|–—:]\\s*${site.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*$`, "i"), "") : title;
  cleanTitle = cleanTitle?.replace(/^Amazon\.[a-z.]+\s*[:-]\s*/i, "").replace(/\s*:\s*Amazon\.[a-z.]+.*$/i, "") ?? null;
  const host = finalUrl.hostname.replace(/^www\./, "");
  const blocked = !title || title.toLowerCase().replace(/^www\./, "") === host ||
    /captcha|robot|access denied|attention required|just a moment|un instant|accès refusé/i.test(title);
  const slug = titleFromSlug(finalUrl) ?? titleFromSlug(target);

  return json({
    url: finalUrl.toString(),
    title: (blocked ? slug : cleanTitle?.slice(0, 300)) ?? null,
    price: blocked ? null : price,
    old_price: old_price && price && old_price > price ? old_price : null,
    currency: currency.toUpperCase().slice(0, 3),
    image_url: blocked ? null : image,
    vendor: vg.known ? vendorGuess : (site && site.length < 30 ? site : vendorGuess),
    partial: blocked || !price,
    reason: blocked ? "le site bloque la lecture automatique" : !price ? "prix introuvable" : undefined,
  });
});
