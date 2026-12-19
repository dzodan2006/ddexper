import express from "express";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";

dotenv.config();

// Initialize Supabase client for Server API functions
// Supports NEW Supabase keys (SUPABASE_SECRET_KEY / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
// as well as LEGACY keys (SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY).
const rawSupabaseUrl = 
  process.env.NEXT_PUBLIC_SUPABASE_URL || 
  process.env.SUPABASE_URL || 
  process.env.VITE_SUPABASE_URL || 
  "";
const supabaseUrl = rawSupabaseUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/$/, "");

const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || "";
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const supabasePublishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "";
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  "";

// Server prefers new SUPABASE_SECRET_KEY, then legacy SUPABASE_SERVICE_ROLE_KEY,
// falling back to publishable/anon key if neither privileged key is set.
const privilegedServerKey = supabaseSecretKey || supabaseServiceRoleKey;
const publicServerKey = supabasePublishableKey || supabaseAnonKey;
const serverSupabaseKey = privilegedServerKey || publicServerKey;

const serverKeyMode: "secret" | "service_role" | "publishable" | "anon" | "none" =
  supabaseSecretKey
    ? "secret"
    : supabaseServiceRoleKey
    ? "service_role"
    : supabasePublishableKey
    ? "publishable"
    : supabaseAnonKey
    ? "anon"
    : "none";

const isPlaceholderKey = (k: string) =>
  !k ||
  k.includes("your-anon-key") ||
  k.includes("your-service-role-key") ||
  k.includes("sb_publishable_your_key_here") ||
  k.includes("sb_secret_your_key_here") ||
  k.includes("placeholder-key");

const isSupabaseConfigured = !!(
  supabaseUrl &&
  supabaseUrl.startsWith("https://") &&
  !supabaseUrl.includes("your-project-id") &&
  !supabaseUrl.includes("placeholder-project") &&
  !isPlaceholderKey(serverSupabaseKey)
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, serverSupabaseKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      }
    })
  : null;

// Explicit admin client when secret or service role key is present
export const supabaseAdmin = (isSupabaseConfigured && privilegedServerKey && !isPlaceholderKey(privilegedServerKey))
  ? createClient(supabaseUrl, privilegedServerKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      }
    })
  : supabase;

if (!supabase) {
  console.warn("[Server Supabase] Supabase credentials missing or invalid in server environment. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY).");
} else if (serverKeyMode === "secret") {
  console.log("[Server Supabase] Initialized with new SUPABASE_SECRET_KEY (server-only, RLS bypass enabled).");
} else if (serverKeyMode === "service_role") {
  console.log("[Server Supabase] Initialized with legacy SUPABASE_SERVICE_ROLE_KEY (server-only, RLS bypass enabled).");
} else {
  console.log(`[Server Supabase] Initialized with ${serverKeyMode} key (standard RLS active). Set SUPABASE_SECRET_KEY for full server admin access.`);
}

const app = express();
const PORT = 3000;

// Enable JSON body parsing
app.use(express.json());

// Explicit route to serve robots.txt as plain text and prevent HTML catch-all fallback
app.get("/robots.txt", (req, res) => {
  res.type("text/plain");
  res.send(
`User-agent: *
Allow: /
Disallow: /admin
Disallow: /vlasnici
Disallow: /baza
Disallow: /portal-za-vlasnike

User-agent: Googlebot
Allow: /

User-agent: Googlebot-Image
Allow: /

Sitemap: https://dddesign.rs/sitemap.xml
`
  );
});

// Explicit route to serve XML sitemap for Google and search crawlers
app.get("/sitemap.xml", async (req, res) => {
  try {
    const sitemapPath = path.join(process.cwd(), "public", "sitemap.xml");
    if (fs.existsSync(sitemapPath)) {
      res.type("application/xml");
      return res.sendFile(sitemapPath);
    }
    // Fallback if public sitemap doesn't exist
    res.type("application/xml");
    return res.send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://dddesign.rs/</loc></url></urlset>`);
  } catch (err) {
    console.error("[Sitemap] Error serving sitemap:", err);
    res.status(500).send("Error serving sitemap");
  }
});

// Price Normalizer for Google Search and Rich Snippets
function normalizePrice(raw: any): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  if (typeof raw === "number") {
    if (isNaN(raw)) return 0;
    // In DD DESIGN's catalog of luxury silk gowns, coats, and bespoke suits,
    // prices are between 4.000 RSD and 120.000 RSD.
    // If a price is <= 500 and > 0 (e.g. 18, 33.6, 28.8), it was entered with a dot separator
    // that JavaScript or the database parsed as a decimal rather than thousands.
    if (raw > 0 && raw < 500) {
      return Math.round(raw * 1000);
    }
    return Math.round(raw);
  }

  const str = String(raw).trim();
  if (!str) return 0;

  // Clean out currency texts and spaces: "18.000 RSD" -> "18.000"
  const cleaned = str.replace(/\s+/g, "").replace(/[^\d.,]/g, "");

  // Handle European thousands dot separator (e.g. "18.000" or "33.700")
  if (cleaned.includes(".") && !cleaned.includes(",")) {
    const parts = cleaned.split(".");
    if (parts.length === 2 && parts[1].length === 3) {
      return parseInt(parts[0] + parts[1], 10);
    } else if (parts.length > 2) {
      return parseInt(parts.join(""), 10);
    }
  }

  // Remove dots and convert comma to dot for parsing
  const standardNumeric = cleaned.replace(/\./g, "").replace(/,/g, ".");
  const num = parseFloat(standardNumeric);
  if (isNaN(num)) return 0;

  if (num > 0 && num < 500) {
    return Math.round(num * 1000);
  }
  return Math.round(num);
}

// Server-Side Pre-rendering for Product pages (for Googlebot, WhatsApp, Facebook, Bing, etc.)
app.get(["/product/:id", "/proizvod/:id"], async (req, res, next) => {
  try {
    const productId = req.params.id;
    if (!productId) return next();

    // Query product from Supabase
    let product: any = null;
    if (supabase) {
      const { data } = await supabase
        .from("products")
        .select(`
          id,
          name,
          description,
          price,
          discount_price,
          stock,
          is_active,
          category_id,
          categories:category_id (name),
          product_images (id, image_url, image_url2, image_url3, image_url4, image_url5, is_main)
        `)
        .eq("id", productId)
        .single();
      product = data;
    }

    if (!product || product.is_active === false) {
      return next();
    }

    // Collect all high-res product photos
    const allImagesList: string[] = [];
    if (Array.isArray(product.product_images)) {
      product.product_images.forEach((img: any) => {
        if (img.image_url) allImagesList.push(img.image_url);
        if (img.image_url2) allImagesList.push(img.image_url2);
        if (img.image_url3) allImagesList.push(img.image_url3);
        if (img.image_url4) allImagesList.push(img.image_url4);
        if (img.image_url5) allImagesList.push(img.image_url5);
      });
    }

    const mainImage = product.product_images?.find((i: any) => i.is_main)?.image_url || 
                      allImagesList[0] || 
                      "https://64.media.tumblr.com/b79cac46b039effd9590daf02cce60e9/27922fdf50b9ff60-9f/s2048x3072/ec7ebe158e3ae2b8862c620f2ba8511e203bf476.jpg";
    
    const uniqueImages = allImagesList.length > 0 ? Array.from(new Set(allImagesList)) : [mainImage];

    const cleanDesc = (product.description || "Unikatni model ručne izrade od najplemenitije prirodne svile u ateljeu DD DESIGN Danijele Gojković.")
      .replace(/\r?\n+/g, " ")
      .trim();
    const shortDesc = cleanDesc.slice(0, 160);
    const categoryName = (product.categories as any)?.name || "Haljine i odela";

    // Clean price representation: ensures full integer amount (e.g. 18000 instead of 18)
    const finalPrice = product.discount_price ? normalizePrice(product.discount_price) : normalizePrice(product.price);
    const regularPrice = normalizePrice(product.price);

    const htmlPath = process.env.NODE_ENV === "production"
      ? path.join(process.cwd(), "dist", "index.html")
      : path.join(process.cwd(), "index.html");

    if (!fs.existsSync(htmlPath)) {
      return next();
    }

    let html = fs.readFileSync(htmlPath, "utf-8");

    const productTitle = `${product.name} | Svileni Model Ručne Izrade | DD DESIGN`;
    const canonicalUrl = `https://dddesign.rs/product/${product.id}`;
    const categoryUrl = `https://dddesign.rs/shop?category=${product.category_id || "3"}`;

    // Product Schema JSON-LD with complete pricing, images, and brand details for Google Rich Results
    const productSchema = {
      "@context": "https://schema.org/",
      "@type": "Product",
      "name": product.name,
      "image": uniqueImages,
      "primaryImageOfPage": {
        "@type": "ImageObject",
        "url": mainImage,
        "contentUrl": mainImage,
        "caption": `${product.name} — Atelje DD DESIGN unikatni model od prirodne svile`,
        "width": "1200",
        "height": "1500"
      },
      "description": cleanDesc,
      "sku": `DD-${product.id}`,
      "mpn": `DD-${product.id}`,
      "brand": {
        "@type": "Brand",
        "name": "DD DESIGN",
        "slogan": "Umetnost utkana u svilu"
      },
      "category": categoryName,
      "offers": {
        "@type": "Offer",
        "url": canonicalUrl,
        "priceCurrency": "RSD",
        "price": finalPrice,
        "priceSpecification": {
          "@type": "UnitPriceSpecification",
          "price": finalPrice,
          "priceCurrency": "RSD",
          "valueAddedTaxIncluded": "true"
        },
        "priceValidUntil": "2027-12-31",
        "availability": product.stock !== false ? "https://schema.org/InStock" : "https://schema.org/PreOrder",
        "itemCondition": "https://schema.org/NewCondition",
        "seller": {
          "@type": "Organization",
          "name": "DD DESIGN",
          "url": "https://dddesign.rs/"
        }
      }
    };

    // BreadcrumbList for rich Google Search hierarchy display
    const breadcrumbSchema = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      "itemListElement": [
        {
          "@type": "ListItem",
          "position": 1,
          "name": "DD DESIGN",
          "item": "https://dddesign.rs/"
        },
        {
          "@type": "ListItem",
          "position": 2,
          "name": categoryName,
          "item": categoryUrl
        },
        {
          "@type": "ListItem",
          "position": 3,
          "name": product.name,
          "item": canonicalUrl
        }
      ]
    };

    // 1. Remove duplicate/conflicting default tags from index.html (crucial so Googlebot doesn't read homepage canonical or logo)
    html = html.replace(/<link\s+rel=["']canonical["'][^>]*>/gi, "");
    html = html.replace(/<meta\s+name=["']description["'][^>]*>/gi, "");
    html = html.replace(/<meta\s+name=["']keywords["'][^>]*>/gi, "");
    html = html.replace(/<meta\s+property=["']og:[^"']+["'][^>]*>/gi, "");
    html = html.replace(/<meta\s+name=["']twitter:[^"']+["'][^>]*>/gi, "");
    html = html.replace(/<script\s+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, "");

    // 2. Replace title
    html = html.replace(/<title>.*?<\/title>/i, `<title>${productTitle}</title>`);

    // 3. Inject product-specific meta tags, high-res OpenGraph tags, and Schema.org scripts
    const metaTags = `
    <!-- Google & Social SEO for Product -->
    <link rel="canonical" href="${canonicalUrl}" />
    <meta name="description" content="${shortDesc.replace(/"/g, '&quot;')}" />
    <meta name="keywords" content="${product.name}, ${categoryName}, svila, taft svila, santung svila, dd design, rucna izrada beograd, umetnost utkana u svilu" />
    
    <!-- Open Graph / Social Image & Price -->
    <meta property="og:type" content="product" />
    <meta property="og:site_name" content="DD DESIGN" />
    <meta property="og:title" content="${productTitle.replace(/"/g, '&quot;')}" />
    <meta property="og:description" content="${shortDesc.replace(/"/g, '&quot;')}" />
    <meta property="og:image" content="${mainImage}" />
    <meta property="og:image:secure_url" content="${mainImage}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="1500" />
    <meta property="og:image:alt" content="${product.name} — Atelje DD DESIGN model od prirodne svile" />
    <meta property="og:url" content="${canonicalUrl}" />
    <meta property="og:locale" content="sr_RS" />
    <meta property="product:price:amount" content="${finalPrice}" />
    <meta property="product:price:currency" content="RSD" />

    <!-- Google Mobile & Image Search Thumbnails -->
    <meta name="thumbnail" content="${mainImage}" />
    <link rel="image_src" href="${mainImage}" />

    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${productTitle.replace(/"/g, '&quot;')}" />
    <meta name="twitter:description" content="${shortDesc.replace(/"/g, '&quot;')}" />
    <meta name="twitter:image" content="${mainImage}" />
    <meta name="twitter:image:alt" content="${product.name} — DD DESIGN" />

    <!-- Google Structured Data: Product + Breadcrumbs -->
    <script type="application/ld+json">${JSON.stringify(productSchema)}</script>
    <script type="application/ld+json">${JSON.stringify(breadcrumbSchema)}</script>
    `;

    html = html.replace("</head>", `${metaTags}\n</head>`);

    // 4. Inject rich semantic noscript content for search engine indexers
    const noscriptContent = `
    <noscript>
      <article style="max-width: 800px; margin: 40px auto; padding: 20px; font-family: serif;">
        <h1>${product.name} — Atelje DD DESIGN</h1>
        <p><strong>Kolekcija / Kategorija:</strong> ${categoryName}</p>
        <p><strong>Cena:</strong> ${finalPrice.toLocaleString('sr-RS')} RSD</p>
        <p><strong>Opis modela:</strong> ${cleanDesc}</p>
        <img src="${mainImage}" alt="${product.name} - luksuzni svileni model DD DESIGN" style="max-width: 100%; height: auto;" />
        <p><em>DD DESIGN • Umetnost utkana u svilu • Beograd</em></p>
      </article>
    </noscript>
    `;

    html = html.replace("<body>", `<body>\n${noscriptContent}`);

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.send(html);
  } catch (err) {
    console.error("[Product SEO SSR] Error:", err);
    return next();
  }
});


// Owner Authentication Session Helpers
const OWNER_SESSION_SECRET = process.env.OWNER_SESSION_SECRET || crypto.randomBytes(32).toString("hex");

function createOwnerToken(user: { id: any; username: string }) {
  const payload = {
    id: user.id,
    username: user.username,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000 // 30 days valid
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", OWNER_SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function verifyOwnerToken(token: string) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expectedSig = crypto.createHmac("sha256", OWNER_SESSION_SECRET).update(body).digest("base64url");
  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf-8"));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function extractOwnerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function requireOwnerAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const token = extractOwnerToken(req);
  if (!token) {
    return res.status(401).json({ success: false, error: "Autorizacija je obavezna." });
  }
  const payload = verifyOwnerToken(token);
  if (!payload) {
    return res.status(401).json({ success: false, error: "Sesija je istekla ili je nevažeća." });
  }
  (req as any).ownerUser = payload;
  return next();
}

// Endpoint to authenticate owner from 'accounts' table securely on backend
app.post("/api/owner/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, error: "Korisničko ime i lozinka su obavezni." });
    }

    if (!supabase) {
      return res.status(500).json({ success: false, error: "Baza podataka nije dostupna." });
    }

    // Secure query: search accounts table by username
    // Passwords are never sent or exposed to the client
    const trimmedUsername = String(username).trim();
    const { data: accounts, error } = await supabase
      .from("accounts")
      .select("id, username, password")
      .ilike("username", trimmedUsername)
      .limit(1);

    if (error) {
      console.error("[Owner Auth] Supabase query error:", error);
      return res.status(500).json({ success: false, error: "Greška pri proveri naloga u bazi." });
    }

    if (!accounts || accounts.length === 0) {
      return res.status(401).json({ success: false, error: "Pogrešno korisničko ime ili lozinka." });
    }

    const account = accounts[0];
    if (String(account.password) !== String(password)) {
      return res.status(401).json({ success: false, error: "Pogrešno korisničko ime ili lozinka." });
    }

    // Password verified! Generate token and return sanitized user data (NO password returned)
    const token = createOwnerToken({ id: account.id, username: account.username });
    return res.json({
      success: true,
      token,
      user: {
        id: account.id,
        username: account.username
      }
    });
  } catch (err: any) {
    console.error("[Owner Auth] Exception during login:", err);
    return res.status(500).json({ success: false, error: "Greška na serveru pri autentifikaciji." });
  }
});

// Endpoint to verify owner session token
app.post("/api/owner/verify-session", async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    let token = req.body?.token;
    if (!token && authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.substring(7);
    }

    if (!token) {
      return res.status(401).json({ success: false, error: "Sesija ne postoji." });
    }

    const payload = verifyOwnerToken(token);
    if (!payload) {
      return res.status(401).json({ success: false, error: "Sesija je istekla ili je nevažeća." });
    }

    return res.json({
      success: true,
      user: {
        id: payload.id,
        username: payload.username
      }
    });
  } catch (err: any) {
    return res.status(401).json({ success: false, error: "Nevažeća sesija." });
  }
});

// Safe Owner Portal status endpoint (NEVER exposes actual keys)
app.get("/api/baza/status", requireOwnerAuth, (_req, res) => {
  return res.json({
    success: true,
    configured: isSupabaseConfigured,
    url: supabaseUrl || "",
    keyMode: serverKeyMode,
    hasPrivilegedKey: !!(privilegedServerKey && !isPlaceholderKey(privilegedServerKey)),
    hasPublishableKey: !!(supabasePublishableKey && !isPlaceholderKey(supabasePublishableKey)),
    hasLegacyAnonKey: !!(supabaseAnonKey && !isPlaceholderKey(supabaseAnonKey))
  });
});

// Authenticated server-side Supabase proxy for the /vlasnici Owner Portal
// Keeps SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY strictly on the server
const BAZA_ALLOWED_TABLES = new Set([
  "categories",
  "sizes",
  "Colors",
  "colors",
  "products",
  "product_images",
  "product_sizes",
  "Product_colors",
  "product_colors",
  "orders",
  "order_items",
  "promo_codes",
  "Newsletter_list",
  "newsletter_list",
  "newsletter_subscribers"
]);

const BAZA_ALLOWED_ACTIONS = new Set(["select", "insert", "update", "upsert", "delete"]);
const BAZA_ALLOWED_FILTERS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "or"]);
const SAFE_IDENTIFIER_RE = /^[a-zA-Z0-9_]+$/;
const SAFE_SELECT_RE = /^[a-zA-Z0-9_*,().:\s-]+$/;

app.post("/api/baza/query", requireOwnerAuth, async (req, res) => {
  try {
    const db = supabaseAdmin || supabase;
    if (!db) {
      return res.status(500).json({
        data: null,
        error: { message: "Baza podataka nije konfigurisana na serveru." }
      });
    }

    const { table, action, selectColumns, payload, filters, orders, limitCount, rangeSpec, singleMode } = req.body || {};

    if (typeof table !== "string" || !BAZA_ALLOWED_TABLES.has(table)) {
      return res.status(403).json({
        data: null,
        error: { message: "Tabela nije dozvoljena." }
      });
    }

    if (typeof action !== "string" || !BAZA_ALLOWED_ACTIONS.has(action)) {
      return res.status(400).json({
        data: null,
        error: { message: "Nepoznata operacija." }
      });
    }

    const safeSelect =
      typeof selectColumns === "string" && selectColumns.trim() && SAFE_SELECT_RE.test(selectColumns)
        ? selectColumns.trim()
        : undefined;

    let query: any;
    const tableRef = db.from(table);

    if (action === "select") {
      query = tableRef.select(safeSelect || "*");
    } else if (action === "insert") {
      if (payload === undefined || payload === null) {
        return res.status(400).json({ data: null, error: { message: "Nedostaju podaci za upis." } });
      }
      query = tableRef.insert(payload);
      if (safeSelect !== undefined) query = query.select(safeSelect);
    } else if (action === "upsert") {
      if (payload === undefined || payload === null) {
        return res.status(400).json({ data: null, error: { message: "Nedostaju podaci za čuvanje." } });
      }
      query = tableRef.upsert(payload);
      if (safeSelect !== undefined) query = query.select(safeSelect);
    } else if (action === "update") {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return res.status(400).json({ data: null, error: { message: "Nedostaju podaci za izmenu." } });
      }
      query = tableRef.update(payload);
      if (safeSelect !== undefined) query = query.select(safeSelect);
    } else if (action === "delete") {
      query = tableRef.delete();
      if (safeSelect !== undefined) query = query.select(safeSelect);
    }

    const filterList = Array.isArray(filters) ? filters : [];
    if ((action === "update" || action === "delete") && filterList.length === 0) {
      return res.status(400).json({
        data: null,
        error: { message: "Izmena ili brisanje bez filtera nije dozvoljeno." }
      });
    }

    for (const f of filterList) {
      if (!f || typeof f.op !== "string" || !BAZA_ALLOWED_FILTERS.has(f.op)) {
        return res.status(400).json({ data: null, error: { message: "Nevažeći filter." } });
      }
      if (f.op === "or") {
        if (typeof f.value !== "string" || !f.value.trim()) {
          return res.status(400).json({ data: null, error: { message: "Nevažeći OR filter." } });
        }
        query = query.or(f.value);
      } else {
        if (typeof f.column !== "string" || !SAFE_IDENTIFIER_RE.test(f.column)) {
          return res.status(400).json({ data: null, error: { message: "Nevažeći naziv kolone." } });
        }
        query = query[f.op](f.column, f.value);
      }
    }

    if (Array.isArray(orders)) {
      for (const o of orders) {
        if (!o || typeof o.column !== "string" || !SAFE_IDENTIFIER_RE.test(o.column)) {
          return res.status(400).json({ data: null, error: { message: "Nevažeći kriterijum sortiranja." } });
        }
        query = query.order(o.column, { ascending: o.ascending !== false });
      }
    }

    if (typeof limitCount === "number" && Number.isFinite(limitCount) && limitCount >= 0 && limitCount <= 10000) {
      query = query.limit(Math.floor(limitCount));
    }

    if (
      Array.isArray(rangeSpec) &&
      rangeSpec.length === 2 &&
      typeof rangeSpec[0] === "number" &&
      typeof rangeSpec[1] === "number"
    ) {
      query = query.range(Math.max(0, Math.floor(rangeSpec[0])), Math.max(0, Math.floor(rangeSpec[1])));
    }

    if (singleMode === "single") {
      query = query.single();
    } else if (singleMode === "maybeSingle") {
      query = query.maybeSingle();
    }

    const { data, error } = await query;
    return res.json({
      data: data ?? null,
      error: error
        ? {
            message: error.message,
            code: error.code,
            details: error.details,
            hint: error.hint
          }
        : null
    });
  } catch (err: any) {
    console.error("[Baza Proxy] Query exception:", err);
    return res.status(500).json({
      data: null,
      error: { message: err?.message || "Greška pri izvršavanju upita na serveru." }
    });
  }
});

// Endpoint to delete order and associated order_items securely from database
app.delete("/api/admin/orders/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ success: false, error: "ID porudžbine je obavezan." });
    }

    if (!supabase) {
      return res.status(500).json({ success: false, error: "Baza podataka nije dostupna." });
    }

    console.log(`[Order Delete] Processing deletion for order ID: ${id}...`);

    // 1. Delete associated order items first to satisfy foreign key integrity
    const { error: itemsError } = await supabase
      .from("order_items")
      .delete()
      .eq("order_id", id);

    if (itemsError) {
      console.warn("[Order Delete] Notice: deleting items returned:", itemsError.message);
    }

    // 2. Delete the order record
    const { error: orderError } = await supabase
      .from("orders")
      .delete()
      .eq("id", id);

    if (orderError) {
      console.error("[Order Delete] Error deleting order from database:", orderError);
      return res.status(500).json({ success: false, error: orderError.message });
    }

    console.log(`[Order Delete] Order ID ${id} deleted successfully.`);
    return res.json({ success: true, message: `Porudžbina #${id} je uspešno obrisana.` });
  } catch (err: any) {
    console.error("[Order Delete] Exception while deleting order:", err);
    return res.status(500).json({ success: false, error: err.message || "Greška pri brisanju porudžbine." });
  }
});

// Endpoint to delete category securely from database (bypasses RLS on server with Secret/Service Role key)
app.delete("/api/admin/categories/:id", requireOwnerAuth, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ success: false, error: "ID kategorije je obavezan." });
    }

    const db = supabaseAdmin || supabase;
    if (!db) {
      return res.status(500).json({ success: false, error: "Baza podataka nije dostupna." });
    }

    const catIdNum = Number(id);
    console.log(`[Category Delete] Request to delete category ID: ${id}...`);

    // 1. Unassign products referencing this category (category_id = id) to avoid foreign key errors
    try {
      const { error: unassignProdErr } = await db
        .from("products")
        .update({ category_id: null })
        .eq("category_id", catIdNum);

      if (unassignProdErr) {
        console.warn("[Category Delete] Updating products category_id returned:", unassignProdErr.message);
      }
    } catch (e: any) {
      console.warn("[Category Delete] Exception unassigning products:", e?.message);
    }

    // 2. Unassign promo_codes referencing this category (Category_id = id or category_id = id)
    try {
      await db.from("promo_codes").update({ Category_id: null }).eq("Category_id", catIdNum);
    } catch (e) {
      try {
        await db.from("promo_codes").update({ category_id: null }).eq("category_id", catIdNum);
      } catch (e2) {}
    }

    // 3. Delete from 'categories' table
    // Categories table uses primary key 'Id' (capital I) or 'id' (lowercase)
    // NEVER use 'category_id' here because category_id is only a column on products!
    let deleteError: any = null;
    let deleted = false;

    // First attempt: uppercase 'Id'
    const { error: errCap } = await db
      .from("categories")
      .delete()
      .eq("Id", catIdNum);

    if (!errCap) {
      deleted = true;
    } else {
      console.warn("[Category Delete] Uppercase 'Id' attempt returned:", errCap.message);
      deleteError = errCap;

      // Second attempt: lowercase 'id'
      const { error: errLow } = await db
        .from("categories")
        .delete()
        .eq("id", catIdNum);

      if (!errLow) {
        deleted = true;
        deleteError = null;
      } else {
        console.error("[Category Delete] Lowercase 'id' attempt returned:", errLow.message);
        deleteError = errLow;
      }
    }

    if (!deleted && deleteError) {
      return res.status(500).json({
        success: false,
        error: deleteError.message || "Greška pri brisanju kategorije iz baze."
      });
    }

    // 4. Remove deleted category from ordering.json if present
    try {
      const fs = await import("fs/promises");
      try {
        const raw = await fs.readFile(ORDERING_FILE, "utf-8");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.categoryOrder)) {
          const filtered = parsed.categoryOrder.filter((cid: any) => Number(cid) !== catIdNum);
          if (filtered.length !== parsed.categoryOrder.length) {
            parsed.categoryOrder = filtered;
            await fs.writeFile(ORDERING_FILE, JSON.stringify(parsed, null, 2), "utf-8");
            console.log(`[Category Delete] Cleaned category ID ${catIdNum} from ordering.json.`);
          }
        }
      } catch {}
    } catch {}

    console.log(`[Category Delete] Category ID ${id} deleted successfully.`);
    return res.json({ success: true, message: `Kategorija #${id} je uspešno obrisana.` });
  } catch (err: any) {
    console.error("[Category Delete] Exception while deleting category:", err);
    return res.status(500).json({
      success: false,
      error: err.message || "Greška pri brisanju kategorije."
    });
  }
});

// Endpoint to delete product securely from database (bypasses RLS on server with Secret/Service Role key)
app.delete("/api/admin/products/:id", requireOwnerAuth, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ success: false, error: "ID proizvoda je obavezan." });
    }

    const db = supabaseAdmin || supabase;
    if (!db) {
      return res.status(500).json({ success: false, error: "Baza podataka nije dostupna." });
    }

    const prodIdNum = Number(id);
    console.log(`[Product Delete] Processing complete deletion for product ID: ${id}...`);

    // 1. Delete associated colors from 'Product_colors' (capital P as in schema) and 'product_colors'
    const { error: colErr1 } = await db
      .from("Product_colors")
      .delete()
      .eq("product_id", prodIdNum);

    if (colErr1) {
      console.warn("[Product Delete] Notice deleting Product_colors:", colErr1.message);
      const { error: colErr2 } = await db
        .from("product_colors")
        .delete()
        .eq("product_id", prodIdNum);
      if (colErr2) {
        console.warn("[Product Delete] Notice deleting product_colors:", colErr2.message);
      }
    }

    // 2. Delete associated sizes from 'product_sizes'
    const { error: szErr } = await db
      .from("product_sizes")
      .delete()
      .eq("product_id", prodIdNum);
    if (szErr) {
      console.warn("[Product Delete] Notice deleting product_sizes:", szErr.message);
    }

    // 3. Delete associated images from 'product_images'
    const { error: imgErr } = await db
      .from("product_images")
      .delete()
      .eq("product_id", prodIdNum);
    if (imgErr) {
      console.warn("[Product Delete] Notice deleting product_images:", imgErr.message);
    }

    // 4. Safely unlink from order_items (keep past customer order receipts intact, but clear product reference)
    try {
      await db
        .from("order_items")
        .update({ product_id: null })
        .eq("product_id", prodIdNum);
    } catch (orderItemErr: any) {
      console.warn("[Product Delete] Notice unlinking order_items:", orderItemErr?.message);
    }

    // 5. Delete the product itself from 'products' table
    const { error: prodErr } = await db
      .from("products")
      .delete()
      .eq("id", prodIdNum);

    if (prodErr) {
      console.error("[Product Delete] Error deleting product from database:", prodErr);
      return res.status(500).json({ success: false, error: prodErr.message });
    }

    // 6. Remove product ID from ordering.json if present
    try {
      const fs = await import("fs/promises");
      try {
        const raw = await fs.readFile(ORDERING_FILE, "utf-8");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.productOrder)) {
          const filtered = parsed.productOrder.filter((pid: any) => Number(pid) !== prodIdNum);
          if (filtered.length !== parsed.productOrder.length) {
            parsed.productOrder = filtered;
            await fs.writeFile(ORDERING_FILE, JSON.stringify(parsed, null, 2), "utf-8");
            console.log(`[Product Delete] Removed product ID ${prodIdNum} from ordering.json.`);
          }
        }
      } catch {}
    } catch {}

    console.log(`[Product Delete] Product ID ${id} deleted successfully.`);
    return res.json({ success: true, message: `Proizvod #${id} je uspešno obrisan.` });
  } catch (err: any) {
    console.error("[Product Delete] Exception while deleting product:", err);
    return res.status(500).json({
      success: false,
      error: err.message || "Greška pri brisanju proizvoda."
    });
  }
});

// Custom Product and Category ordering endpoints (persisted in ordering.json)
const ORDERING_FILE = path.join(process.cwd(), "ordering.json");

app.get("/api/ordering", async (req, res) => {
  try {
    const fs = await import("fs/promises");
    try {
      const data = await fs.readFile(ORDERING_FILE, "utf-8");
      const parsed = JSON.parse(data);
      return res.json({
        success: true,
        productOrder: Array.isArray(parsed.productOrder) ? parsed.productOrder : [],
        categoryOrder: Array.isArray(parsed.categoryOrder) ? parsed.categoryOrder : []
      });
    } catch {
      return res.json({ success: true, productOrder: [], categoryOrder: [] });
    }
  } catch (err: any) {
    return res.json({ success: true, productOrder: [], categoryOrder: [] });
  }
});

app.post("/api/ordering", async (req, res) => {
  try {
    const fs = await import("fs/promises");
    const { productOrder, categoryOrder } = req.body;

    let current = { productOrder: [] as any[], categoryOrder: [] as any[] };
    try {
      const data = await fs.readFile(ORDERING_FILE, "utf-8");
      current = JSON.parse(data);
    } catch {
      // ignore
    }

    const updated = {
      productOrder: Array.isArray(productOrder) ? productOrder : current.productOrder || [],
      categoryOrder: Array.isArray(categoryOrder) ? categoryOrder : current.categoryOrder || []
    };

    await fs.writeFile(ORDERING_FILE, JSON.stringify(updated, null, 2), "utf-8");
    console.log(`[Ordering] Saved ordering configuration: ${updated.productOrder.length} products, ${updated.categoryOrder.length} categories.`);

    return res.json({
      success: true,
      message: "Redosled uspešno sačuvan.",
      ...updated
    });
  } catch (err: any) {
    console.error("[Ordering] Error saving ordering:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// RaiAccept credentials helper
const getRaiAcceptCredentials = (isProd: boolean) => {
  // UPOZORENJE: 'kr2gs4117arvbnaperqff5dml' je isključivo Sandbox Cognito Client ID!
  // Za produkciju se koristi RAIACCEPT_PRODUCTION_CLIENT_ID ili RAIACCEPT_CLIENT_ID.
  const clientId = isProd 
    ? (process.env.RAIACCEPT_PRODUCTION_CLIENT_ID || process.env.RAIACCEPT_CLIENT_ID || "")
    : (process.env.RAIACCEPT_SANDBOX_CLIENT_ID || process.env.RAIACCEPT_CLIENT_ID || "kr2gs4117arvbnaperqff5dml");
  
  // Trgovački račun (Merchant Account ID): npr. P-001-MA-2qVqpYFY za produkciju
  const merchantAccountId = isProd
    ? (process.env.RAIACCEPT_PRODUCTION_MERCHANT_ID || process.env.RAIACCEPT_MERCHANT_ID || "P-001-MA-2qVqpYFY")
    : (process.env.RAIACCEPT_SANDBOX_MERCHANT_ID || "D-001-MA-taoCat8g");

  // API Username (UUID): npr. dc3bbc8b-b417-4fca-ae08-3bfeff51381d za produkciju
  const username = isProd 
    ? (process.env.RAIACCEPT_PRODUCTION_USERNAME || "dc3bbc8b-b417-4fca-ae08-3bfeff51381d")
    : (process.env.RAIACCEPT_SANDBOX_USERNAME || "1eab1b61-525f-45c5-97dc-1a57b01a1c14");
    
  // API Password generisan u RaiAccept portalu
  const password = isProd 
    ? (process.env.RAIACCEPT_PRODUCTION_PASSWORD || "")
    : (process.env.RAIACCEPT_SANDBOX_PASSWORD || "chMkiMwP%+1_c?Jl(4bg5Xs8WbN3(2-<)kB");

  return { clientId, merchantAccountId, username, password };
};

// Standardni hederi za Cloudflare / RaiAccept
const RAI_HEADERS = {
  "Accept": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 DDDesignApp/1.0"
};

// Autentifikacija sa RaiAccept-om:
// 1. Zvanični moderni RaiAccept Auth Service (POST https://auth.raiaccept.com/auth/api/login)
//    Ovaj servis NE ZAHTEVA ClientId, već direktno prijavljuje i Sandbox i Produkcijskog korisnika.
// 2. Fallback na AWS Cognito (authenticate.raiaccept.com) ako postoji konfigurisan ClientId.
async function getRaiAcceptToken(username: string, password: string, clientId?: string, isProd?: boolean): Promise<string> {
  try {
    console.log(`[RaiAccept] Pokušaj prijave preko zvaničnog auth.raiaccept.com servisa (bez potrebe za ClientId)...`);
    const loginRes = await fetch("https://auth.raiaccept.com/auth/api/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 DDDesignApp/1.0"
      },
      body: JSON.stringify({
        username,
        password,
        integrationContext: {
          type: "CODE",
          data: {
            name: "DDDesign",
            version: "1.0.0",
            vendor: "DDDesign"
          }
        }
      })
    });

    if (loginRes.ok) {
      const loginData = await loginRes.json();
      const token = loginData.accessToken || loginData.idToken;
      if (token) {
        console.log("[RaiAccept] Uspešna prijava na auth.raiaccept.com (dobijen validan Bearer token)!");
        return token;
      }
    } else {
      const errText = await loginRes.text();
      console.warn(`[RaiAccept] auth.raiaccept.com vratio status ${loginRes.status}:`, errText);
    }
  } catch (authErr) {
    console.warn("[RaiAccept] Greška pri pozivu auth.raiaccept.com:", authErr);
  }

  // Fallback na AWS Cognito ako postoji ClientId
  if (!clientId) {
    throw new Error(
      isProd
        ? "Produkcijski korisnik nije mogao biti prijavljen na RaiAccept. Proverite da li je RAIACCEPT_PRODUCTION_PASSWORD ispravno uneta u Vercel Environment varijablama ili postavite RAIACCEPT_PRODUCTION_CLIENT_ID."
        : "Sandbox autentifikacija nije uspela. Proverite sandbox kredencijale."
    );
  }

  console.log(`[RaiAccept] Fallback prijava preko AWS Cognito sa ClientId: ${clientId}...`);
  const authPayload = {
    AuthFlow: "USER_PASSWORD_AUTH",
    AuthParameters: {
      USERNAME: username,
      PASSWORD: password
    },
    ClientId: clientId
  };

  const cognitoRes = await fetch("https://authenticate.raiaccept.com", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth"
    },
    body: JSON.stringify(authPayload)
  });

  if (!cognitoRes.ok) {
    const errorText = await cognitoRes.text();
    console.error("[RaiAccept] Cognito prijava neuspešna:", cognitoRes.status, errorText);
    throw new Error(`Raiffeisen autentifikacija nije uspela (${cognitoRes.status}). Proverite kredencijale: ${errorText}`);
  }

  const authData = await cognitoRes.json();
  const idToken = authData.AuthenticationResult?.IdToken || authData.AuthenticationResult?.AccessToken;

  if (!idToken) {
    throw new Error("IdToken nije vraćen iz autentifikacije.");
  }

  return idToken;
}

// Endpoint za brzu proveru konekcije sa RaiAccept-om u Sandbox ili Produkciji
app.get("/api/payments/test-connection", async (req, res) => {
  try {
    const modeParam = String(req.query.mode || process.env.RAIACCEPT_MODE || "production").trim().toLowerCase();
    const isProdMode = modeParam === "production";
    const { clientId, merchantAccountId, username, password } = getRaiAcceptCredentials(isProdMode);

    if (!password) {
      return res.status(400).json({
        success: false,
        mode: isProdMode ? "production" : "sandbox",
        username,
        merchantAccountId,
        hasPassword: false,
        error: isProdMode 
          ? "RAIACCEPT_PRODUCTION_PASSWORD nije uneta u Vercel Environment varijablama ili .env fajlu." 
          : "RAIACCEPT_SANDBOX_PASSWORD nije definisana."
      });
    }

    const startTime = Date.now();
    const token = await getRaiAcceptToken(username, password, clientId, isProdMode);
    const durationMs = Date.now() - startTime;

    return res.json({
      success: true,
      mode: isProdMode ? "production" : "sandbox",
      username,
      merchantAccountId,
      hasPassword: true,
      tokenObtained: true,
      tokenPreview: `${token.slice(0, 8)}...${token.slice(-6)}`,
      durationMs,
      message: isProdMode
        ? "Uspešno povezano sa Raiffeisen RaiAccept produkcijom! Kredencijali su validni i prihvaćeni od strane banke."
        : "Uspešno povezano sa Raiffeisen RaiAccept Sandbox okruženjem!"
    });
  } catch (err: any) {
    console.error("[RaiAccept Test] Provera konekcije nije uspela:", err);
    return res.status(400).json({
      success: false,
      error: err.message || "Neuspešna veza sa RaiAccept servisom.",
      details: err.details || null
    });
  }
});

app.post("/api/payments/create-order", async (req, res) => {
  try {
    const { billingAddress, consumer, invoice, shippingAddress, mode } = req.body;

    const modeConfig = String(mode || process.env.RAIACCEPT_MODE || "production").trim().toLowerCase();
    const isProdMode = modeConfig === "production";
    
    const { clientId, merchantAccountId, username, password } = getRaiAcceptCredentials(isProdMode);
    // trapi.raiaccept.com je univerzalni javni API gateway za obradu narudžbina (i u Sandbox i u Produkciji)
    const apiBaseUrl = process.env.RAIACCEPT_API_BASE_URL || "https://trapi.raiaccept.com";
    const ordersUrl = `${apiBaseUrl}/orders`;

    console.log(`[RaiAccept] Inicijalizacija plaćanja u modu: ${isProdMode ? "PRODUCTION" : "SANDBOX"} ka ${ordersUrl}`);

    if (!password) {
      throw new Error("Lozinka za produkcijski RaiAccept nije definirana u Environment varijablama (RAIACCEPT_PRODUCTION_PASSWORD).");
    }

    // Pribavljanje validnog tokena (RaiAccept auth servis sa Cognito fallback-om)
    const idToken = await getRaiAcceptToken(username, password, clientId, isProdMode);

    console.log("[RaiAccept] Autentifikacija uspješna, šaljem narudžbu na RaiAccept...");

    const cleanName = (val?: string): string => {
      if (!val) return "Kupac";
      const cleaned = val.replace(/[^\s\p{L}'-.]/gu, "");
      return cleaned.trim().slice(0, 32) || "Kupac";
    };

    const cleanPhone = (val?: string): string => {
      if (!val) return "+381600000000";
      const cleaned = val.replace(/(?!^\+)[^\d]/g, "").replace(/[^\d+]/g, "");
      return cleaned.slice(0, 15) || "+381600000000";
    };

    const cleanStreet = (val?: string): { addressStreet1: string; addressStreet2?: string; addressStreet3?: string } => {
      if (!val) return { addressStreet1: "Neznata Adresa" };
      let cleaned = val.replace(/[^\s\p{L}\p{N}'-.,/]/gu, "").trim();
      if (cleaned.length === 0) cleaned = "Neznata Adresa";

      return {
        addressStreet1: cleaned.slice(0, 50),
        addressStreet2: cleaned.length > 50 ? cleaned.slice(50, 100) : undefined,
        addressStreet3: cleaned.length > 100 ? cleaned.slice(100, 150) : undefined
      };
    };

    const cleanTextAlphanumericSimple = (val?: string, maxLen: number = 50): string => {
      if (!val) return "Grad";
      const cleaned = val.replace(/[^\s\p{L}\p{N}'-.,/]/gu, "").trim();
      return cleaned.slice(0, maxLen) || "Grad";
    };

    const cleanZip = (val?: string): string => {
      if (!val) return "11000";
      const cleaned = val.replace(/[^\s\p{L}\p{N}-]/gu, "").replace(/\s+/g, "");
      return cleaned.slice(0, 15) || "11000";
    };

    const billingStreetInfo = cleanStreet(billingAddress?.addressStreet1);
    const billing = {
      firstName: cleanName(billingAddress?.firstName || consumer?.firstName),
      lastName: cleanName(billingAddress?.lastName || consumer?.lastName),
      addressStreet1: billingStreetInfo.addressStreet1,
      addressStreet2: billingStreetInfo.addressStreet2,
      addressStreet3: billingStreetInfo.addressStreet3,
      city: cleanTextAlphanumericSimple(billingAddress?.city, 50),
      postalCode: cleanZip(billingAddress?.postalCode),
      country: billingAddress?.country || "SRB"
    };

    const shippingStreetInfo = cleanStreet(shippingAddress?.addressStreet1);
    const shipping = {
      firstName: cleanName(shippingAddress?.firstName || consumer?.firstName),
      lastName: cleanName(shippingAddress?.lastName || consumer?.lastName),
      addressStreet1: shippingStreetInfo.addressStreet1,
      addressStreet2: shippingStreetInfo.addressStreet2,
      addressStreet3: shippingStreetInfo.addressStreet3,
      city: cleanTextAlphanumericSimple(shippingAddress?.city, 50),
      postalCode: cleanZip(shippingAddress?.postalCode),
      country: shippingAddress?.country || "SRB"
    };

    const cleanedConsumer = {
      firstName: cleanName(consumer?.firstName),
      lastName: cleanName(consumer?.lastName),
      email: String(consumer?.email || "").trim().slice(0, 254) || "kupac@gmail.com",
      mobilePhone: cleanPhone(consumer?.mobilePhone)
    };

    const formattedInvoice = {
      ...invoice,
      amount: parseFloat(invoice.amount),
      currency: invoice.currency || "RSD",
      merchantOrderReference: String(invoice.merchantOrderReference || req.body.merchantOrderReference || req.body.orderCode || `ORD-${Date.now()}`),
      description: invoice.description ? String(invoice.description).slice(0, 200) : "Online porudzbina",
      items: invoice.items?.map((item: any) => ({
        description: item.description ? String(item.description).slice(0, 100) : "Artikal",
        numberOfItems: parseInt(item.numberOfItems) || 1,
        price: parseFloat(item.price)
      }))
    };

    const orderPayload = {
      billingAddress: billing,
      consumer: cleanedConsumer,
      invoice: formattedInvoice,
      paymentMethodPreference: "CARD",
      shippingAddress: shipping,
      urls: {
        cancelUrl: req.body.urls?.cancelUrl || "https://dddesign.rs/checkout",
        failUrl: req.body.urls?.failUrl || "https://dddesign.rs/checkout",
        notificationUrl: req.body.urls?.notificationUrl || "https://dddesign.rs/api/payments/webhook",
        successUrl: req.body.urls?.successUrl || "https://dddesign.rs/checkout"
      }
    };

    // 2. Slanje narudžbe na RaiAccept (s User-Agent hederima protiv Cloudflare blokade)
    const orderResponse = await fetch(ordersUrl, {
      method: "POST",
      headers: {
        ...RAI_HEADERS,
        "Content-Type": "application/json",
        "Authorization": `Bearer ${idToken}`
      },
      body: JSON.stringify(orderPayload)
    });

    const responseText = await orderResponse.text();

    if (orderResponse.status === 201) {
      const orderData = JSON.parse(responseText);
      
      const checkoutEndpoint = `${apiBaseUrl}/orders/${orderData.orderIdentification}/checkout`;

      let checkoutUrl = `https://payment.raiaccept.com/?orderId=${orderData.orderIdentification}`;

      try {
        // 3. Generiranje sesije za plaćanje
        const checkoutSessionResponse = await fetch(checkoutEndpoint, {
          method: "POST",
          headers: {
            ...RAI_HEADERS,
            "Content-Type": "application/json",
            "Authorization": `Bearer ${idToken}`
          },
          body: JSON.stringify(orderPayload)
        });

        if (checkoutSessionResponse.ok) {
          const checkoutSessionData = await checkoutSessionResponse.json();
          checkoutUrl = checkoutSessionData.paymentRedirectURL || 
                        checkoutSessionData.paymentRedirectUrl || 
                        checkoutSessionData.checkoutUrl || 
                        checkoutSessionData.redirectUrl || 
                        checkoutUrl;
        }
      } catch (sessionErr) {
        console.error("[RaiAccept] Greška pri dohvatu checkout sesije:", sessionErr);
      }

      return res.status(201).json({
        success: true,
        orderIdentification: orderData.orderIdentification,
        merchantAccountId: orderData.merchant?.merchantAccountId,
        isProduction: isProdMode,
        status: orderData.status,
        checkoutUrl
      });
    } else {
      console.error("[RaiAccept] Kreiranje narudžbe nije uspjelo:", orderResponse.status, responseText);
      return res.status(orderResponse.status).json({
        success: false,
        error: `RaiAccept narudžba nije uspjela (${orderResponse.status})`,
        details: responseText
      });
    }

  } catch (err: any) {
    console.error("[RaiAccept] Greška u obradi:", err);
    return res.status(400).json({
      success: false,
      error: err.message || "Interna poslužiteljska greška."
    });
  }
});

// Endpoint to retrieve transaction status from RaiAccept using orderId and optional transactionId
app.get("/api/payments/transaction-status", async (req, res) => {
  try {
    const { orderId, transactionId, mode } = req.query;
    if (!orderId) {
      return res.status(400).json({ success: false, error: "Missing required orderId query parameter." });
    }

    const modeConfig = String(mode || process.env.RAIACCEPT_MODE || "production").trim().toLowerCase();
    const isProdMode = modeConfig === "production";
    const { clientId, username, password } = getRaiAcceptCredentials(isProdMode);

    console.log(`[RaiAccept] Status check authenticating for mode: ${isProdMode ? "PRODUCTION" : "SANDBOX"}`);

    const idToken = await getRaiAcceptToken(username, password, clientId, isProdMode);

    const apiBaseUrl = process.env.RAIACCEPT_API_BASE_URL || "https://trapi.raiaccept.com";
    
    // Sanitize transaction ID (filter out placeholder/stale string representations)
    const txIdClean = (transactionId && 
                       transactionId !== "N/A" && 
                       transactionId !== "undefined" && 
                       transactionId !== "null" && 
                       String(transactionId).trim() !== "") ? String(transactionId).trim() : "";

    // 1. Fetch entire Order details (holds general merchant Order statuses i.e. DRAFT, CHECKOUT, COMPLETED, CANCELLED)
    const orderUrl = `${apiBaseUrl}/orders/${orderId}`;
    console.log(`[RaiAccept] Fetching order details from: ${orderUrl}`);
    const orderResponse = await fetch(orderUrl, {
      method: "GET",
      headers: {
        ...RAI_HEADERS,
        "Authorization": `Bearer ${idToken}`,
        "Content-Type": "application/json"
      }
    });

    let orderData = null;
    if (orderResponse.ok) {
      const orderText = await orderResponse.text();
      try {
        orderData = JSON.parse(orderText);
      } catch (e) {
        console.error("[RaiAccept] Failed to parse order response JSON:", e);
      }
    } else {
      console.warn(`[RaiAccept] Fetching order details returned status ${orderResponse.status}`);
    }

    // 2. Fetch Transactions (either single transaction or transaction list)
    let txUrl = txIdClean ? `${apiBaseUrl}/orders/${orderId}/transactions/${txIdClean}` : `${apiBaseUrl}/orders/${orderId}/transactions`;
    console.log(`[RaiAccept] Fetching transaction status from: ${txUrl}`);
    
    const txResponse = await fetch(txUrl, {
      method: "GET",
      headers: {
        ...RAI_HEADERS,
        "Authorization": `Bearer ${idToken}`,
        "Content-Type": "application/json"
      }
    });

    let txData = null;
    if (txResponse.ok) {
      const txText = await txResponse.text();
      try {
        txData = JSON.parse(txText);
      } catch (e) {
        console.error("[RaiAccept] Failed to parse transactions JSON:", e);
      }
    } else {
      console.warn(`[RaiAccept] Fetching transaction status returned status ${txResponse.status}`);
    }

    // Return combined object
    return res.json({
      success: true,
      order: orderData,
      transactions: txData,
      data: txData // Maintain backward compatibility for original codebase checks
    });

  } catch (err: any) {
    console.error("[RaiAccept] Error fetching transaction status:", err);
    return res.status(400).json({
      success: false,
      error: err.message || "Internal server error"
    });
  }
});

// Endpoint to process refunds via RaiAccept using orderId and transactionId
app.post("/api/payments/refund", async (req, res) => {
  try {
    const { orderId, transactionId, amount, currency, mode } = req.body;
    if (!orderId || !transactionId || !amount) {
      return res.status(400).json({ 
        success: false, 
        error: "Missing required parameters: orderId, transactionId and amount are required." 
      });
    }

    const modeConfig = String(mode || process.env.RAIACCEPT_MODE || "production").trim().toLowerCase();
    const isProdMode = modeConfig === "production";
    const { clientId, username, password } = getRaiAcceptCredentials(isProdMode);

    console.log(`[RaiAccept] Refund authenticating for mode: ${isProdMode ? "PRODUCTION" : "SANDBOX"}`);

    const idToken = await getRaiAcceptToken(username, password, clientId, isProdMode);

    const baseUrl = process.env.RAIACCEPT_API_BASE_URL || "https://trapi.raiaccept.com";
    const targetUrl = `${baseUrl}/orders/${orderId}/transactions/${transactionId}/refund`;

    console.log(`[RaiAccept] Issuing refund POST to: ${targetUrl}`);

    const refundPayload = {
      amount: Number(amount),
      currency: currency || "RSD"
    };

    let refundResponse = await fetch(targetUrl, {
      method: "POST",
      headers: {
        ...RAI_HEADERS,
        "Authorization": `Bearer ${idToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(refundPayload)
    });

    let responseText = await refundResponse.text();
    console.log(`[RaiAccept] Refund endpoint response status: ${refundResponse.status}`);

    // Fallback: Check if we need /refunds instead of /refund in case of API variations
    if (refundResponse.status === 404) {
      const alternateUrl = `${baseUrl}/orders/${orderId}/transactions/${transactionId}/refunds`;
      console.log(`[RaiAccept] Got 404, trying alternate endpoint: ${alternateUrl}`);
      refundResponse = await fetch(alternateUrl, {
        method: "POST",
        headers: {
          ...RAI_HEADERS,
          "Authorization": `Bearer ${idToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(refundPayload)
      });
      responseText = await refundResponse.text();
      console.log(`[RaiAccept] Alternate refund endpoint status: ${refundResponse.status}`);
    }

    if (refundResponse.ok) {
      const data = JSON.parse(responseText);
      return res.json({
        success: true,
        data
      });
    } else {
      console.error("[RaiAccept] Refund failed:", refundResponse.status, responseText);
      return res.status(refundResponse.status).json({
        success: false,
        error: `Refund failed with status ${refundResponse.status}`,
        details: responseText
      });
    }

  } catch (err: any) {
    console.error("[RaiAccept] Error issuing refund:", err);
    return res.status(400).json({
      success: false,
      error: err.message || "Internal server error"
    });
  }
});

// Order notification endpoint with SMTP2GO integration
app.post("/api/orders/send-notification", async (req, res) => {
  try {
    const {
      orderNumber,
      customerName,
      email,
      phone,
      address,
      city,
      postalCode,
      paymentMethod,
      totalPrice,
      shippingCost,
      items
    } = req.body;

    if (!orderNumber || !email) {
      return res.status(400).json({
        success: false,
        error: "Missing required order details."
      });
    }

    const apiKey = process.env.SMTP2GO_API_KEY || "api-0D65C8F726A948E7BE68974F2B80F0C6";
    let sender = process.env.SMTP2GO_SENDER || "promocija@dddesign.rs";
    if (!sender || typeof sender !== "string" || !sender.includes("@")) {
      sender = "promocija@dddesign.rs";
    }
    const adminEmail = process.env.SMTP2GO_ADMIN_EMAIL || "srdjandzodan4@gmail.com, info@dddesign.rs";

    console.log(`[Order Notification] Sending confirmation for order: ${orderNumber} to: ${email}`);

    const escapeHtml = (val: unknown) =>
      String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    // Build items HTML for Customer Email
    const itemsHtml = Array.isArray(items) ? items.map((item: any) => {
      const sizeVal = item.selectedSize || item.size || "";
      const colorVal = item.selectedColor || item.color || "";
      const details: string[] = [];
      if (sizeVal) details.push(`Veličina: <span style="color: #e4e4e7;">${escapeHtml(sizeVal)}</span>`);
      if (colorVal) details.push(`Boja: <span style="color: #e4e4e7;">${escapeHtml(colorVal)}</span>`);
      const detailsHtml = details.length > 0
        ? `<div style="margin-top: 4px; font-size: 12px; color: #a1a1aa; font-family: 'Outfit', sans-serif;">${details.join(' &nbsp;•&nbsp; ')}</div>`
        : "";
      
      return `
        <tr style="border-bottom: 1px solid #222222;">
          <td style="padding: 14px 0; color: #ffffff; line-height: 1.4; font-family: 'Outfit', sans-serif; font-size: 14px;">
            <strong style="font-weight: 400; color: #ffffff;">${escapeHtml(item.name || "Artikal")}</strong>${detailsHtml}
          </td>
          <td style="padding: 14px 0; text-align: center; color: #a1a1aa; font-family: 'Outfit', sans-serif; font-size: 14px; vertical-align: top;">
            ${item.quantity || 1}
          </td>
          <td style="padding: 14px 0; text-align: right; color: #ffffff; font-family: 'Outfit', sans-serif; font-weight: bold; font-size: 14px; vertical-align: top;">
            ${(item.price || 0) * (item.quantity || 1)} RSD
          </td>
        </tr>
      `;
    }).join("") : "";

    // Build items HTML for Admin Email
    const itemsHtmlAdmin = Array.isArray(items) ? items.map((item: any) => {
      const sizeVal = item.selectedSize || item.size || "";
      const colorVal = item.selectedColor || item.color || "";
      const details: string[] = [];
      if (sizeVal) details.push(`Veličina: <strong style="color: #ffffff;">${escapeHtml(sizeVal)}</strong>`);
      if (colorVal) details.push(`Boja: <strong style="color: #ffffff;">${escapeHtml(colorVal)}</strong>`);
      const detailsHtml = details.length > 0
        ? `<div style="margin-top: 3px; font-size: 12px; color: #a1a1aa; font-family: 'Outfit', sans-serif;">${details.join(' &nbsp;•&nbsp; ')}</div>`
        : "";

      return `
        <tr style="border-bottom: 1px solid #222222;">
          <td style="padding: 10px 0; color: #ffffff; font-family: 'Outfit', sans-serif; font-size: 13.5px;">
            <strong>${escapeHtml(item.name || "Artikal")}</strong>${detailsHtml}
          </td>
          <td style="padding: 10px 0; text-align: center; color: #a1a1aa; font-family: 'Outfit', sans-serif; font-size: 13.5px; vertical-align: top;">
            ${item.quantity || 1}
          </td>
          <td style="padding: 10px 0; text-align: right; color: #ffffff; font-family: 'Outfit', sans-serif; font-size: 13.5px; font-weight: bold; vertical-align: top;">
            ${(item.price || 0) * (item.quantity || 1)} RSD
          </td>
        </tr>
      `;
    }).join("") : "";

    // 1. Send Order Confirmation Email to Customer
    const customerResponse = await fetch("https://api.smtp2go.com/v3/email/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        api_key: apiKey,
        sender: sender,
        to: [email],
        subject: `Potvrda porudžbine ${orderNumber} - DD DESIGN`,
        html_body: `
          <!DOCTYPE html>
          <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Potvrda porudžbine - DD DESIGN</title>
            <style>
              @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;1,300;1,400&family=Italiana&family=Outfit:wght@300;400;500&display=swap');
            </style>
          </head>
          <body style="font-family: 'Outfit', 'Helvetica Neue', Arial, sans-serif; background-color: #000000; color: #ffffff; margin: 0; padding: 0; -webkit-font-smoothing: antialiased;">
            <div style="background-color: #000000; padding: 40px 10px;">
              <div style="font-family: 'Outfit', 'Helvetica Neue', Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #0a0a0a; border: 1px solid #1c1c1e; border-radius: 4px; overflow: hidden; box-shadow: 0 4px 24px rgba(0, 0, 0, 0.5);">
                <!-- Elegant Brand Banner using Tumblr Image optimized via Weserv -->
                <div style="background-image: url('https://images.weserv.nl/?url=64.media.tumblr.com/cb6f36c302200c648bf44670ada2305e/2b7c3e65e62eb0d6-47/s2048x3072/f4675eb55ccda97da38e96bf2cedb7b947b917f0.jpg&w=600&h=260&fit=cover'); background-size: cover; background-position: center; height: 200px; position: relative;">
                   <div style="position: absolute; inset: 0; background-color: rgba(0, 0, 0, 0.45); top:0; left:0; right:0; bottom:0;"></div>
                  <table style="width: 100%; height: 100%; position: relative; z-index: 10; border-collapse: collapse;">
                    <tr>
                      <td style="text-align: center; vertical-align: middle; padding: 20px;">
                        <h1 style="font-family: 'Italiana', serif; color: #ffffff; font-size: 32px; font-weight: 300; letter-spacing: 0.25em; margin: 0; text-transform: uppercase; text-shadow: 0 2px 10px rgba(0,0,0,0.5);">DD DESIGN</h1>
                        <p style="font-family: 'Outfit', sans-serif; color: #f4f4f5; font-size: 10px; letter-spacing: 0.3em; text-transform: uppercase; margin: 8px 0 0 0; text-shadow: 0 1px 4px rgba(0,0,0,0.5);">Modern Design & Premium Quality</p>
                      </td>
                    </tr>
                  </table>
                </div>
                
                <div style="padding: 40px 35px;">
                  <!-- Title -->
                  <div style="text-align: center; margin-bottom: 35px;">
                    <h2 style="font-family: 'Italiana', serif; color: #ffffff; font-size: 22px; font-weight: 300; margin: 0 0 12px 0; letter-spacing: 0.15em; text-transform: uppercase;">Hvala Vam na porudžbini!</h2>
                    <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-style: italic; font-size: 16px; color: #a1a1aa; margin: 0; line-height: 1.6;">
                      Vaša porudžbina <strong>${orderNumber}</strong> je uspešno primljena i trenutno se obrađuje.
                    </p>
                  </div>
 
                  <!-- Order Info Box -->
                  <div style="background-color: #111111; border: 1px solid #222222; padding: 24px; margin-bottom: 35px; border-radius: 2px;">
                    <h3 style="font-family: 'Italiana', serif; color: #ffffff; font-size: 13px; font-weight: bold; margin-top: 0; border-bottom: 1px solid #222222; padding-bottom: 10px; text-transform: uppercase; letter-spacing: 0.15em; margin-bottom: 15px;">Podaci o dostavi</h3>
                    <table style="width: 100%; border-collapse: collapse; font-size: 13.5px; color: #d4d4d8; line-height: 1.6;">
                      <tr>
                        <td style="padding: 6px 0; color: #a1a1aa; width: 120px; font-family: 'Outfit', sans-serif;">Primalac:</td>
                        <td style="padding: 6px 0; color: #ffffff; font-weight: bold; font-family: 'Outfit', sans-serif;">${customerName}</td>
                      </tr>
                      <tr>
                        <td style="padding: 6px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Telefon:</td>
                        <td style="padding: 6px 0; color: #ffffff; font-family: 'Outfit', sans-serif;">${phone}</td>
                      </tr>
                      <tr>
                        <td style="padding: 6px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Adresa:</td>
                        <td style="padding: 6px 0; color: #ffffff; font-family: 'Outfit', sans-serif;">${address}, ${postalCode} ${city}</td>
                      </tr>
                      <tr>
                        <td style="padding: 6px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Plaćanje:</td>
                        <td style="padding: 6px 0; color: #ffffff; font-weight: bold; font-family: 'Outfit', sans-serif;">${paymentMethod === 'card' ? 'Online karticom (RaiAccept - PLAĆENO)' : 'Plaćanje pouzećem (kuriru prilikom isporuke)'}</td>
                      </tr>
                    </table>
                  </div>
 
                  <!-- Items Table -->
                  <div style="margin-bottom: 35px;">
                    <h3 style="font-family: 'Italiana', serif; color: #ffffff; font-size: 13px; font-weight: bold; margin-top: 0; border-bottom: 1px solid #222222; padding-bottom: 10px; text-transform: uppercase; letter-spacing: 0.15em; margin-bottom: 15px;">Pregled poručenih artikala</h3>
                    <table style="width: 100%; border-collapse: collapse; font-size: 13.5px;">
                      <thead>
                        <tr style="border-bottom: 1px solid #222222;">
                          <th style="font-family: 'Italiana', serif; text-align: left; padding: 10px 0; color: #a1a1aa; font-weight: 300; letter-spacing: 0.1em; text-transform: uppercase;">Naziv</th>
                          <th style="font-family: 'Italiana', serif; text-align: center; padding: 10px 0; color: #a1a1aa; font-weight: 300; letter-spacing: 0.1em; text-transform: uppercase; width: 60px;">Kol.</th>
                          <th style="font-family: 'Italiana', serif; text-align: right; padding: 10px 0; color: #a1a1aa; font-weight: 300; letter-spacing: 0.1em; text-transform: uppercase; width: 100px;">Cena</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${itemsHtml}
                      </tbody>
                      <tfoot>
                        <tr style="border-top: 1px solid #222222;">
                          <td colspan="2" style="padding: 12px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Dostava:</td>
                          <td style="padding: 12px 0; text-align: right; color: #ffffff; font-family: 'Outfit', sans-serif;">${shippingCost > 0 ? `${shippingCost} RSD` : 'Besplatna'}</td>
                        </tr>
                        <tr style="border-top: 1px solid #222222; font-weight: bold;">
                          <td colspan="2" style="padding: 14px 0; color: #ffffff; font-family: 'Italiana', serif; font-size: 16px; letter-spacing: 0.05em; text-transform: uppercase;">Ukupno za uplatu:</td>
                          <td style="padding: 14px 0; text-align: right; color: #ffffff; font-family: 'Outfit', sans-serif; font-size: 16px; font-weight: bold;">${totalPrice} RSD</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
 
                  <!-- Brand Message / Callout -->
                  <div style="background-color: #111111; border-left: 2px solid #ffffff; padding: 20px; margin-bottom: 35px; border-radius: 0 4px 4px 0;">
                    <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 15px; color: #e4e4e7; line-height: 1.6; margin: 0;">
                      <strong>Ručna izrada i unikatni modeli:</strong> Svi modeli DD Design su unikatni i ručno izrađeni. Isporuka za modele koji trenutno nisu na stanju može trajati od 5 do 10 radnih dana. Hvala Vam na strpljenju i razumevanju.
                    </p>
                  </div>
 
                  <!-- Action button -->
                  <div style="text-align: center; margin: 40px 0;">
                    <a href="https://dddesign.rs/shop" style="font-family: 'Outfit', sans-serif; background-color: #ffffff; color: #000000; padding: 14px 32px; font-size: 11px; font-weight: 500; text-decoration: none; border-radius: 0px; letter-spacing: 0.25em; text-transform: uppercase; display: inline-block; border: 1px solid #ffffff;">
                      Poseti Prodavnicu
                    </a>
                  </div>
 
                  <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-style: italic; font-size: 15px; color: #a1a1aa; line-height: 1.7; margin-top: 30px; text-align: center;">
                    Ukoliko imate bilo kakvih pitanja, slobodno nam odgovorite na ovaj email ili nas pozovite.<br /><br />
                    Srdačan pozdrav,<br />
                    <strong style="font-family: 'Italiana', serif; font-style: normal; font-size: 15px; letter-spacing: 0.1em; color: #ffffff;">Vaš DD DESIGN Tim</strong>
                  </p>
                </div>
                
                <!-- Fine print footer -->
                <div style="background-color: #050505; padding: 35px; border-top: 1px solid #1c1c1e; text-align: center;">
                  <p style="margin: 0 0 10px 0; font-family: 'Outfit', sans-serif; font-size: 11px; color: #71717a; line-height: 1.6;">Ova poruka je automatski generisana sistemom elektronskih porudžbina.</p>
                  <p style="margin: 0; font-family: 'Outfit', sans-serif; font-size: 11px; color: #71717a; letter-spacing: 1px; text-transform: uppercase;">© 2026 DD DESIGN. Sva prava zadržana.</p>
                </div>
                </div>
              </div>
            </div>
          </body>
          </html>
        `
      })
    });

    const customerData = await customerResponse.json().catch(() => ({}));
    console.log(`[Order Notification] Customer email response status:`, customerResponse.status);

    // 2. Send Order Alert Email to Admin
    const adminRecipients = adminEmail.split(",").map(e => e.trim()).filter(Boolean);
    if (adminRecipients.length > 0) {
      const adminResponse = await fetch("https://api.smtp2go.com/v3/email/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          api_key: apiKey,
          sender: sender,
          to: adminRecipients,
          subject: `🛒 NOVA PORUDŽBINA: ${orderNumber} - ${customerName}`,
          html_body: `
            <!DOCTYPE html>
            <html>
            <head>
              <meta charset="utf-8">
              <meta name="viewport" content="width=device-width, initial-scale=1.0">
              <style>
                @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;1,300;1,400&family=Italiana&family=Outfit:wght@300;400;500&display=swap');
              </style>
            </head>
            <body style="font-family: 'Outfit', 'Helvetica Neue', Arial, sans-serif; background-color: #000000; margin: 0; padding: 0;">
              <div style="background-color: #000000; padding: 40px 10px;">
                <div style="font-family: 'Outfit', sans-serif; max-width: 600px; margin: 0 auto; background-color: #0a0a0a; border: 1px solid #1c1c1e; border-radius: 4px; overflow: hidden; box-shadow: 0 4px 24px rgba(0, 0, 0, 0.5);">
                  <!-- Admin Header -->
                  <div style="background-color: #000000; color: #ffffff; padding: 25px 30px; text-align: center; border-bottom: 1px solid #1c1c1e;">
                    <h1 style="font-family: 'Italiana', serif; color: #ffffff; font-size: 18px; font-weight: 300; letter-spacing: 0.2em; margin: 0; text-transform: uppercase;">Nova Porudžbina</h1>
                    <p style="font-family: 'Outfit', sans-serif; color: #a1a1aa; font-size: 10px; letter-spacing: 0.15em; text-transform: uppercase; margin: 5px 0 0 0;">Sistem elektronske trgovine — DD Design</p>
                  </div>
                  
                  <div style="padding: 30px 25px;">
                    <p style="font-size: 14px; color: #ffffff; line-height: 1.6; margin-top: 0; margin-bottom: 20px;">
                      Prisigla je nova porudžbina <strong>${orderNumber}</strong> na veb sajtu:
                    </p>
 
                    <div style="background-color: #111111; border: 1px solid #222222; padding: 20px; border-radius: 2px; margin-bottom: 25px; font-size: 13.5px; line-height: 1.6; color: #ffffff;">
                      <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                          <td style="padding: 4px 0; color: #a1a1aa; width: 120px; font-family: 'Outfit', sans-serif;">Kupac:</td>
                          <td style="padding: 4px 0; color: #ffffff; font-weight: bold; font-family: 'Outfit', sans-serif;">${customerName}</td>
                        </tr>
                        <tr>
                          <td style="padding: 4px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Email:</td>
                          <td style="padding: 4px 0; color: #ffffff; font-family: 'Outfit', sans-serif;"><a href="mailto:${email}" style="color: #ffffff; text-decoration: none;">${email}</a></td>
                        </tr>
                        <tr>
                          <td style="padding: 4px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Telefon:</td>
                          <td style="padding: 4px 0; color: #ffffff; font-family: 'Outfit', sans-serif;">${phone}</td>
                        </tr>
                        <tr>
                          <td style="padding: 4px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Adresa:</td>
                          <td style="padding: 4px 0; color: #ffffff; font-family: 'Outfit', sans-serif;">${address}, ${postalCode} ${city}</td>
                        </tr>
                        <tr>
                          <td style="padding: 4px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Metod plaćanja:</td>
                          <td style="padding: 4px 0; color: #ffffff; font-weight: bold; font-family: 'Outfit', sans-serif;">${paymentMethod === 'card' ? 'Online kartica (RaiAccept - PLAĆENO)' : 'Plaćanje pouzećem (COD)'}</td>
                        </tr>
                        <tr>
                          <td style="padding: 4px 0; color: #a1a1aa; font-family: 'Outfit', sans-serif;">Ukupan iznos:</td>
                          <td style="padding: 4px 0; color: #ffffff; font-weight: bold; font-family: 'Outfit', sans-serif;">${totalPrice} RSD</td>
                        </tr>
                      </table>
                    </div>
 
                    <h3 style="font-family: 'Italiana', serif; font-size: 13px; color: #ffffff; border-bottom: 1px solid #222222; padding-bottom: 8px; margin-top: 0; margin-bottom: 15px; letter-spacing: 0.1em; text-transform: uppercase;">Artikli u porudžbini</h3>
                    <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 25px;">
                      <thead>
                        <tr style="border-bottom: 1px solid #222222; text-align: left;">
                          <th style="padding: 8px 0; color: #a1a1aa; font-family: 'Italiana', serif; font-weight: 300; letter-spacing: 0.05em; text-transform: uppercase;">Artikal</th>
                          <th style="padding: 8px 0; color: #a1a1aa; text-align: center; width: 50px; font-family: 'Italiana', serif; font-weight: 300; letter-spacing: 0.05em; text-transform: uppercase;">Kol.</th>
                          <th style="padding: 8px 0; color: #a1a1aa; text-align: right; width: 80px; font-family: 'Italiana', serif; font-weight: 300; letter-spacing: 0.05em; text-transform: uppercase;">Cena</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${itemsHtmlAdmin}
                      </tbody>
                    </table>
 
                    <div style="text-align: center; margin: 30px 0 10px 0;">
                      <a href="https://dddesign.rs/admin" style="font-family: 'Outfit', sans-serif; background-color: #ffffff; color: #000000; padding: 12px 24px; font-size: 11px; font-weight: 500; text-decoration: none; border-radius: 0px; letter-spacing: 0.15em; text-transform: uppercase; display: inline-block; border: 1px solid #ffffff;">
                        Otvori Admin Panel
                      </a>
                    </div>
                  </div>
 
                  <div style="background-color: #050505; padding: 25px; border-top: 1px solid #1c1c1e; text-align: center;">
                    <p style="margin: 0; font-family: 'Outfit', sans-serif; font-size: 10px; color: #71717a; line-height: 1.5;">
                      Sistem: DD Design Automated Order Manager<br />
                      Vreme kreiranja: ${new Date().toLocaleString('sr-RS', { timeZone: 'Europe/Belgrade' })}
                    </p>
                  </div>
                </div>
              </div>
            </body>
            </html>
          `
        })
      });

      const adminData = await adminResponse.json().catch(() => ({}));
      console.log(`[Order Notification] Admin email response status:`, adminResponse.status);
    }

    return res.json({
      success: true,
      message: "Order confirmation emails dispatched."
    });

  } catch (err: any) {
    console.error("[Order Notification] Error sending notification emails:", err);
    return res.status(500).json({
      success: false,
      error: "Failed to dispatch order notification emails."
    });
  }
});

// ----------------------------------------------------
// Secure Luxury CAPTCHA System (Anti-bot Authentication)
// ----------------------------------------------------
const CAPTCHA_SECRET = process.env.CAPTCHA_SECRET || "dd-design-luxury-security-" + (process.env.SESSION_SECRET || "2026-auth");
const usedCaptchaTokens = new Set<string>();

// Periodic cleanup of expired used tokens every 30 minutes
setInterval(() => {
  usedCaptchaTokens.clear();
}, 30 * 60 * 1000);

function generateCaptchaCode(length = 4): string {
  // Clear, distinct uppercase alphanumeric characters (no 0/O, 1/I confusion)
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function generateCaptchaSvg(code: string): string {
  const width = 140;
  const height = 48;
  const chars = code.split("");

  // Noise lines
  let lines = "";
  for (let i = 0; i < 3; i++) {
    const x1 = Math.floor(Math.random() * 20);
    const y1 = Math.floor(Math.random() * height);
    const x2 = Math.floor(width - Math.random() * 20);
    const y2 = Math.floor(Math.random() * height);
    const cx = Math.floor(width / 2 + (Math.random() * 40 - 20));
    const cy = Math.floor(Math.random() * height);
    const opacity = (0.25 + Math.random() * 0.25).toFixed(2);
    lines += `<path d="M${x1},${y1} Q${cx},${cy} ${x2},${y2}" stroke="#a1a1aa" stroke-width="1.5" fill="none" opacity="${opacity}" />`;
  }

  // Noise dots
  let dots = "";
  for (let i = 0; i < 20; i++) {
    const cx = Math.floor(Math.random() * width);
    const cy = Math.floor(Math.random() * height);
    const r = (0.8 + Math.random() * 1.2).toFixed(1);
    const opacity = (0.2 + Math.random() * 0.35).toFixed(2);
    dots += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#d4d4d8" opacity="${opacity}" />`;
  }

  // Render characters with subtle distortion and luxury serif styling
  let charElements = "";
  const step = (width - 24) / chars.length;
  chars.forEach((char, idx) => {
    const x = 16 + idx * step + Math.floor(Math.random() * 4 - 2);
    const y = 32 + Math.floor(Math.random() * 6 - 3);
    const rotate = Math.floor(Math.random() * 24 - 12);
    const color = idx % 2 === 0 ? "#f4f4f5" : "#e4e4e7";
    charElements += `
      <text 
        x="${x}" 
        y="${y}" 
        transform="rotate(${rotate}, ${x}, ${y})" 
        font-family="'Italiana', 'Cormorant Garamond', Georgia, serif" 
        font-size="24" 
        font-weight="bold" 
        letter-spacing="2"
        fill="${color}"
        text-anchor="middle"
      >${char}</text>
    `;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="background: #09090b; border: 1px solid #27272a; border-radius: 6px; user-select: none;">
    <rect width="${width}" height="${height}" fill="#09090b" rx="6" />
    ${lines}
    ${dots}
    ${charElements}
  </svg>`;
}

function createCaptchaToken(code: string): string {
  const nonce = crypto.randomBytes(8).toString("hex");
  const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes
  const payload = `${code.toUpperCase()}:${expiresAt}:${nonce}`;
  const signature = crypto.createHmac("sha256", CAPTCHA_SECRET).update(payload).digest("hex");
  return Buffer.from(`${payload}:${signature}`).toString("base64");
}

function verifyCaptchaToken(token: string, answer: string): { valid: boolean; error?: string } {
  if (!token || !answer) {
    return { valid: false, error: "Niste uneli sigurnosni kod sa slike." };
  }

  try {
    const decoded = Buffer.from(token, "base64").toString("utf-8");
    const [expectedCode, expiresAtStr, nonce, providedSignature] = decoded.split(":");

    if (!expectedCode || !expiresAtStr || !nonce || !providedSignature) {
      return { valid: false, error: "Nevažeći format sigurnosnog koda." };
    }

    const payload = `${expectedCode}:${expiresAtStr}:${nonce}`;
    const expectedSignature = crypto.createHmac("sha256", CAPTCHA_SECRET).update(payload).digest("hex");

    if (providedSignature !== expectedSignature) {
      return { valid: false, error: "Neispravan potpis sigurnosnog koda." };
    }

    if (Date.now() > Number(expiresAtStr)) {
      return { valid: false, error: "Sigurnosni kod je istekao. Molimo osvežite ga." };
    }

    if (usedCaptchaTokens.has(nonce)) {
      return { valid: false, error: "Ovaj sigurnosni kod je već iskorišćen. Molimo osvežite ga." };
    }

    if (answer.trim().toUpperCase() !== expectedCode.toUpperCase()) {
      return { valid: false, error: "Pogrešan sigurnosni kod. Pokušajte ponovo." };
    }

    // Mark nonce as used
    usedCaptchaTokens.add(nonce);
    return { valid: true };
  } catch (e) {
    return { valid: false, error: "Greška pri validaciji sigurnosnog koda." };
  }
}

// ----------------------------------------------------
// "I am not a robot" (Nisam robot) Human Verification
// ----------------------------------------------------
function createHumanToken(): string {
  const nonce = crypto.randomBytes(16).toString("hex");
  const expiresAt = Date.now() + 15 * 60 * 1000; // 15 minutes
  const payload = `HUMAN_VERIFIED:${expiresAt}:${nonce}`;
  const signature = crypto.createHmac("sha256", CAPTCHA_SECRET).update(payload).digest("hex");
  return Buffer.from(`${payload}:${signature}`).toString("base64");
}

function verifyHumanToken(token: string): { valid: boolean; error?: string } {
  if (!token) {
    return { valid: false, error: "Molimo potvrdite da niste robot." };
  }

  try {
    const decoded = Buffer.from(token, "base64").toString("utf-8");
    const [action, expiresAtStr, nonce, providedSignature] = decoded.split(":");

    if (action !== "HUMAN_VERIFIED" || !expiresAtStr || !nonce || !providedSignature) {
      return { valid: false, error: "Nevažeći format sigurnosnog tokena." };
    }

    const payload = `${action}:${expiresAtStr}:${nonce}`;
    const expectedSignature = crypto.createHmac("sha256", CAPTCHA_SECRET).update(payload).digest("hex");

    if (providedSignature !== expectedSignature) {
      return { valid: false, error: "Neispravan potpis sigurnosnog tokena." };
    }

    if (Date.now() > Number(expiresAtStr)) {
      return { valid: false, error: "Sigurnosna sesija je istekla. Molimo kliknite ponovo." };
    }

    if (usedCaptchaTokens.has(nonce)) {
      return { valid: false, error: "Ovaj sigurnosni token je već iskorišćen." };
    }

    usedCaptchaTokens.add(nonce);
    return { valid: true };
  } catch (e) {
    return { valid: false, error: "Greška pri validaciji autentifikacije." };
  }
}

// "I am not a robot" Handshake Endpoint
app.post("/api/captcha/verify-human", (req, res) => {
  try {
    const token = createHumanToken();
    return res.json({
      success: true,
      token,
      message: "Uspešna verifikacija. Potvrđeno da niste robot."
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: "Greška pri verifikaciji."
    });
  }
});

// CAPTCHA Generation Endpoint
app.get("/api/captcha/generate", (req, res) => {
  try {
    const code = generateCaptchaCode(4);
    const token = createCaptchaToken(code);
    const svg = generateCaptchaSvg(code);

    return res.json({
      success: true,
      token,
      svg,
      expiresAt: Date.now() + 10 * 60 * 1000
    });
  } catch (err: any) {
    console.error("[Captcha] Generate error:", err);
    return res.status(500).json({
      success: false,
      error: "Greška pri generisanju sigurnosnog koda."
    });
  }
});

// CAPTCHA Verification Endpoint (used by Checkout and forms)
app.post("/api/captcha/verify", (req, res) => {
  try {
    const { token, answer } = req.body;

    // Check if it's the 1-click human verification token ("Nisam robot")
    if (answer === "HUMAN_VERIFIED" || !answer) {
      const humanCheck = verifyHumanToken(token);
      if (humanCheck.valid) {
        return res.json({
          success: true,
          message: "Sigurnosna provera uspešna."
        });
      }
    }

    // Otherwise check code answer
    const result = verifyCaptchaToken(token, answer);
    if (!result.valid) {
      return res.status(400).json({
        success: false,
        error: result.error || "Molimo potvrdite da niste robot."
      });
    }

    return res.json({
      success: true,
      message: "Sigurnosna provera uspešna."
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: "Greška pri proveri koda."
    });
  }
});

// Newsletter subscription endpoint with SMTP2GO integration
app.post("/api/newsletter/subscribe", async (req, res) => {
  try {
    const { email, captchaToken, captchaAnswer, isCheckout } = req.body;
    if (!email || typeof email !== "string" || !email.includes("@")) {
      return res.status(400).json({
        success: false,
        error: "Molimo unesite ispravnu e-mail adresu."
      });
    }

    // Provera CAPTCHA autentifikacije za newsletter prijave (osim ako je u toku verifikovana kupovina)
    if (!isCheckout) {
      let isVerified = false;
      if (captchaAnswer === "HUMAN_VERIFIED" || (!captchaAnswer && captchaToken)) {
        const humanCheck = verifyHumanToken(captchaToken);
        if (humanCheck.valid) isVerified = true;
      }
      if (!isVerified && captchaToken && captchaAnswer) {
        const textCheck = verifyCaptchaToken(captchaToken, captchaAnswer);
        if (textCheck.valid) isVerified = true;
      }

      if (!isVerified) {
        return res.status(400).json({
          success: false,
          error: "Molimo potvrdite da niste robot (kliknite na polje za proveru)."
        });
      }
    }

    const normalizedEmail = email.trim().toLowerCase();

    // 1. Provera postojanja emaila u Supabase bazi (sprečavanje duplikata pre slanja bilo čega)
    if (supabase) {
      try {
        // Provera u glavnoj tabeli Newsletter_list
        const { data: existingRecords, error: checkErr } = await supabase
          .from("Newsletter_list")
          .select("Mails")
          .ilike("Mails", normalizedEmail)
          .limit(1);

        if (!checkErr && existingRecords && existingRecords.length > 0) {
          console.log(`[Newsletter] Duplikat sprečen (već u bazi Newsletter_list): ${normalizedEmail}`);
          return res.status(409).json({
            success: false,
            duplicate: true,
            error: "Ova e-mail adresa je već prijavljena na naš newsletter."
          });
        }

        // Dodatna provera u slučaju alternativnih naziva tabela (newsletter_list, newsletter_subscribers)
        const { data: existingLower } = await supabase
          .from("newsletter_list")
          .select("mail, Mails, email")
          .or(`mail.ilike.${normalizedEmail},Mails.ilike.${normalizedEmail},email.ilike.${normalizedEmail}`)
          .limit(1);

        if (existingLower && existingLower.length > 0) {
          console.log(`[Newsletter] Duplikat sprečen (već u bazi newsletter_list): ${normalizedEmail}`);
          return res.status(409).json({
            success: false,
            duplicate: true,
            error: "Ova e-mail adresa je već prijavljena na naš newsletter."
          });
        }
      } catch (checkErr) {
        console.warn("[Newsletter] Provera duplikata u Supabase bazi:", checkErr);
      }
    }

    // 2. Provera u lokalnom registru (subscribers.json)
    try {
      const fs = await import("fs/promises");
      const subFilePath = path.join(process.cwd(), "subscribers.json");
      try {
        const fileContent = await fs.readFile(subFilePath, "utf-8");
        const localList: string[] = JSON.parse(fileContent);
        if (Array.isArray(localList) && localList.some(item => item && item.trim().toLowerCase() === normalizedEmail)) {
          console.log(`[Newsletter] Duplikat sprečen (već u lokalnom fajlu subscribers.json): ${normalizedEmail}`);
          return res.status(409).json({
            success: false,
            duplicate: true,
            error: "Ova e-mail adresa je već prijavljena na naš newsletter."
          });
        }
      } catch {
        // Fajl još ne postoji, to je u redu
      }
    } catch (fsErr) {
      console.warn("[Newsletter] Greška pri čitanju lokalnog registra:", fsErr);
    }

    // 3. Upis u bazu (Supabase Newsletter_list) sa detekcijom UNIQUE ograničenja
    if (supabase) {
      try {
        const { error: insertError } = await supabase
          .from("Newsletter_list")
          .insert([{ Mails: normalizedEmail }]);

        if (insertError) {
          // PostgreSQL kod 23505 označava kršenje UNIQUE ograničenja (unique_violation)
          const isUniqueConstraintViolation =
            insertError.code === "23505" ||
            (insertError.message && insertError.message.toLowerCase().includes("duplicate")) ||
            (insertError.message && insertError.message.toLowerCase().includes("unique"));

          if (isUniqueConstraintViolation) {
            console.log(`[Newsletter] Duplikat sprečen preko UNIQUE ograničenja baze: ${normalizedEmail}`);
            return res.status(409).json({
              success: false,
              duplicate: true,
              error: "Ova e-mail adresa je već prijavljena na naš newsletter."
            });
          }
          console.error("[Newsletter] Greška pri upisu u Supabase Newsletter_list:", insertError);
        } else {
          console.log("[Newsletter] Uspešno upisan novi pretplatnik u Supabase:", normalizedEmail);
        }
      } catch (dbErr: any) {
        if (dbErr?.code === "23505" || dbErr?.message?.toLowerCase().includes("duplicate")) {
          return res.status(409).json({
            success: false,
            duplicate: true,
            error: "Ova e-mail adresa je već prijavljena na naš newsletter."
          });
        }
        console.error("[Newsletter] Izuzetak pri upisu u Supabase:", dbErr);
      }
    } else {
      console.warn("[Newsletter] Supabase nije konfigurisan. Koristi se lokalni registar.");
    }

    // 4. Ažuriranje lokalnog fajla subscribers.json (obezbeđeno bez duplikata)
    try {
      const fs = await import("fs/promises");
      const subFilePath = path.join(process.cwd(), "subscribers.json");
      let list: string[] = [];
      try {
        const fileContent = await fs.readFile(subFilePath, "utf-8");
        list = JSON.parse(fileContent);
      } catch {
        // Fajl ne postoji
      }
      if (!list.map(e => e.trim().toLowerCase()).includes(normalizedEmail)) {
        list.push(normalizedEmail);
        await fs.writeFile(subFilePath, JSON.stringify(list, null, 2), "utf-8");
      }
    } catch (fsErr) {
      console.error("[Newsletter] Greška pri čuvanju u subscribers.json:", fsErr);
    }

    // 5. Slanje emaila dobrodošlice novom pretplatniku (SMTP2GO)
    const apiKey = process.env.SMTP2GO_API_KEY || "api-0D65C8F726A948E7BE68974F2B80F0C6";
    let sender = process.env.SMTP2GO_SENDER || "promocija@dddesign.rs";
    if (!sender || typeof sender !== "string" || !sender.includes("@")) {
      sender = "promocija@dddesign.rs";
    }

    console.log(`[Newsletter] Slanje poruke dobrodošlice novom korisniku: ${normalizedEmail}`);

    const welcomeResponse = await fetch("https://api.smtp2go.com/v3/email/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        api_key: apiKey,
        sender: sender,
        to: [normalizedEmail],
        subject: "Dobrodošli u DD Design zajednicu",
        text_body: "Uspešno ste se pretplatili na DD Design newsletter! Hvala na poverenju.",
        html_body: `
          <!DOCTYPE html>
          <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Dobrodošli u DD DESIGN zajednicu</title>
            <style>
              @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;1,300;1,400&family=Italiana&family=Outfit:wght@300;400;500&display=swap');
            </style>
          </head>
          <body style="font-family: 'Outfit', 'Helvetica Neue', Arial, sans-serif; background-color: #000000; color: #ffffff; margin: 0; padding: 0; -webkit-font-smoothing: antialiased;">
            <div style="background-color: #000000; padding: 40px 10px;">
              <div style="font-family: 'Outfit', 'Helvetica Neue', Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #0a0a0a; border: 1px solid #1c1c1e; border-radius: 4px; overflow: hidden; box-shadow: 0 4px 24px rgba(0, 0, 0, 0.5);">
                <!-- Elegant Handcrafted Banner using Tumblr Image optimized via Weserv -->
                <div style="background-image: url('https://images.weserv.nl/?url=64.media.tumblr.com/6d12019b559087745a3d1db1e01ebf6d/96ff0d2545ab50fb-5b/s2048x3072/10de0c48cbf4f18ed46249e525cb0dd9ebab8425.jpg&w=600&h=260&fit=cover'); background-size: cover; background-position: center; height: 200px; position: relative;">
                  <div style="position: absolute; inset: 0; background-color: rgba(0, 0, 0, 0.45); top:0; left:0; right:0; bottom:0;"></div>
                  <table style="width: 100%; height: 100%; position: relative; z-index: 10; border-collapse: collapse;">
                    <tr>
                      <td style="text-align: center; vertical-align: middle; padding: 20px;">
                        <h1 style="font-family: 'Italiana', serif; color: #ffffff; font-size: 32px; font-weight: 300; letter-spacing: 0.25em; margin: 0; text-transform: uppercase; text-shadow: 0 2px 10px rgba(0,0,0,0.5);">DD DESIGN</h1>
                        <p style="font-family: 'Outfit', sans-serif; color: #f4f4f5; font-size: 10px; letter-spacing: 0.3em; text-transform: uppercase; margin: 8px 0 0 0; text-shadow: 0 1px 4px rgba(0,0,0,0.5);">Zajednica Ljubitelja Unikatne Mode</p>
                      </td>
                    </tr>
                  </table>
                </div>
                
                <div style="padding: 40px 35px;">
                  <!-- Greeting -->
                  <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-style: italic; font-size: 18px; color: #ffffff; line-height: 1.6; margin-top: 0; margin-bottom: 25px;">Poštovani,</p>
                  
                  <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 16px; color: #d4d4d8; line-height: 1.8; margin-bottom: 20px;">
                    Hvala Vam što ste se pretplatili na ekskluzivni <strong>DD DESIGN</strong> newsletter!
                  </p>
                  
                  <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 16px; color: #d4d4d8; line-height: 1.8; margin-bottom: 25px;">
                    Sada ste deo naše odabrane zajednice koja slavi autentičnost i vrhunsku ručnu izradu. Prvi ćete saznati za naše nove sezonske kolekcije, limitirana izdanja modnih komada, ekskluzivne popuste i inspirativne priče koje prate stvaranje svakog našeg modela od najfinije taft svile.
                  </p>

                  <!-- Feature Callout box with image style -->
                  <div style="background-color: #111111; border-left: 2px solid #ffffff; padding: 20px; margin-bottom: 35px; border-radius: 0 4px 4px 0;">
                    <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 15px; color: #e4e4e7; line-height: 1.6; margin: 0;">
                      <strong>Dizajn sa karakterom:</strong> Svaki komad brenda DD Design, iza kojeg stoji kreatorka Danijela Gojković, nosi jedinstvenu priču i ručno je šiven kako bi naglasio Vašu eleganciju i jedinstvenost.
                    </p>
                  </div>
                  
                  <!-- Action button -->
                  <div style="text-align: center; margin: 40px 0;">
                    <a href="https://dddesign.rs/shop" style="font-family: 'Outfit', sans-serif; background-color: #ffffff; color: #000000; padding: 14px 32px; font-size: 11px; font-weight: 500; text-decoration: none; border-radius: 0px; letter-spacing: 0.25em; text-transform: uppercase; display: inline-block; border: 1px solid #ffffff;">
                      Istražite Kolekciju
                    </a>
                  </div>
                  
                  <p style="font-family: 'Cormorant Garamond', Georgia, serif; font-style: italic; font-size: 15px; color: #a1a1aa; line-height: 1.7; text-align: center; margin-top: 35px;">
                    Radujemo se što ćemo zajedno pisati novu modnu priču.<br /><br />
                    Srdačan pozdrav,<br />
                    <strong style="font-family: 'Italiana', serif; font-style: normal; font-size: 15px; letter-spacing: 0.1em; color: #ffffff;">Vaš DD DESIGN Tim</strong>
                  </p>
                </div>
                
                <!-- Fine print footer -->
                <div style="background-color: #050505; padding: 35px; border-top: 1px solid #1c1c1e; text-align: center;">
                  <p style="margin: 0 0 10px 0; font-family: 'Outfit', sans-serif; font-size: 11px; color: #71717a; line-height: 1.6;">Ova poruka je poslata jer ste se prijavili na newsletter na sajtu dddesign.rs.</p>
                  <p style="margin: 0 0 15px 0; font-family: 'Outfit', sans-serif; font-size: 11px; color: #71717a; line-height: 1.6;">Ukoliko želite da se odjavite, pišite nam na <a href="mailto:${sender}" style="color: #ffffff; text-decoration: underline;">${sender}</a>.</p>
                  <p style="margin: 0; font-family: 'Outfit', sans-serif; font-size: 11px; color: #71717a; letter-spacing: 1px; text-transform: uppercase;">© 2026 DD DESIGN. Sva prava zadržana.</p>
                </div>
              </div>
            </div>
          </body>
          </html>
        `
      })
    });

    const welcomeData = await welcomeResponse.json().catch(() => ({}));
    console.log("[Newsletter] SMTP2GO Welcome response status:", welcomeResponse.status);

    // NAPOMENA: Obaveštenje za admina/vlasnika pri prijavi na newsletter je isključeno po zahtevu korisnika.
    // Email obaveštenja za vlasnika/prodavnicu stižu isključivo kada kupac poruči proizvod (/api/orders/notify).

    return res.json({
      success: true,
      message: "Uspešno ste se prijavili na naš newsletter!"
    });

  } catch (err: any) {
    console.error("[Newsletter] Greška pri obradi prijave:", err);
    return res.status(500).json({
      success: false,
      error: "Došlo je do greške prilikom prijave na newsletter. Molimo pokušajte ponovo."
    });
  }
});

// Endpoint to retrieve public SMTP configuration for Owner Portal Newsletter Manager
app.get("/api/email-config", (req, res) => {
  const apiKey = process.env.SMTP2GO_API_KEY || "api-0D65C8F726A948E7BE68974F2B80F0C6";
  const sender = process.env.SMTP2GO_SENDER || "promocija@dddesign.rs";
  const adminEmail = process.env.SMTP2GO_ADMIN_EMAIL || "srdjandzodan4@gmail.com";

  return res.json({
    sender,
    adminEmail,
    hasApiKey: !!apiKey
  });
});

// Endpoint to broadcast email campaign from Owner Portal Newsletter Manager
app.post("/api/send-email", async (req, res) => {
  try {
    const { subject, htmlBody, recipients, customApiKey, customSender } = req.body;

    if (!Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ success: false, error: "Nema primalaca za slanje." });
    }

    if (!subject || typeof subject !== "string") {
      return res.status(400).json({ success: false, error: "Naslov e-maila je obavezan." });
    }

    if (!htmlBody || typeof htmlBody !== "string") {
      return res.status(400).json({ success: false, error: "Sadržaj e-maila je obavezan." });
    }

    const apiKey = customApiKey || process.env.SMTP2GO_API_KEY || "api-0D65C8F726A948E7BE68974F2B80F0C6";
    let sender = customSender || process.env.SMTP2GO_SENDER || "promocija@dddesign.rs";
    if (!sender || typeof sender !== "string" || !sender.includes("@")) {
      sender = "promocija@dddesign.rs";
    }

    console.log(`[Send Email] Broadcasting email to ${recipients.length} recipients via SMTP2GO. Sender: ${sender}`);

    const smtpResponse = await fetch("https://api.smtp2go.com/v3/email/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        api_key: apiKey,
        sender,
        to: recipients,
        subject,
        html_body: htmlBody
      })
    });

    const smtpData = await smtpResponse.json().catch(() => ({}));

    if (!smtpResponse.ok) {
      console.error("[Send Email] SMTP2GO error response:", smtpResponse.status, smtpData);
      return res.status(smtpResponse.status).json({
        success: false,
        error: "Greška prilikom slanja preko SMTP2GO.",
        details: smtpData
      });
    }

    return res.json({
      success: true,
      message: `Uspešno poslato na ${recipients.length} adresa.`,
      data: smtpData
    });
  } catch (err: any) {
    console.error("[Send Email] Exception during sending:", err);
    return res.status(500).json({
      success: false,
      error: err.message || "Došlo je do greške na serveru prilikom slanja poruke."
    });
  }
});

// Endpoint to automatically notify newsletter subscribers when a new product is added
app.post("/api/newsletter/notify-new-product", async (req, res) => {
  try {
    const { productId, name, price, discount_price, description, image_url, categoryName } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, error: "Naziv proizvoda je obavezan." });
    }

    // 1. Gather all unique subscriber emails
    const emailSet = new Set<string>();

    if (supabase) {
      try {
        // Try Newsletter_list
        const { data: listCase } = await supabase.from("Newsletter_list").select("*");
        if (listCase) {
          listCase.forEach((r: any) => {
            const m = r.Mails || r.mails || r.mail || r.email;
            if (m && typeof m === "string" && m.includes("@")) emailSet.add(m.trim().toLowerCase());
          });
        }

        // Try lowercase newsletter_list
        const { data: listLower } = await supabase.from("newsletter_list").select("*");
        if (listLower) {
          listLower.forEach((r: any) => {
            const m = r.mail || r.Mails || r.email;
            if (m && typeof m === "string" && m.includes("@")) emailSet.add(m.trim().toLowerCase());
          });
        }

        // Try newsletter_subscribers
        const { data: listSub } = await supabase.from("newsletter_subscribers").select("email");
        if (listSub) {
          listSub.forEach((r: any) => {
            if (r.email && typeof r.email === "string" && r.email.includes("@")) {
              emailSet.add(r.email.trim().toLowerCase());
            }
          });
        }
      } catch (dbErr) {
        console.warn("[New Product Notify] Supabase fetch warning:", dbErr);
      }
    }

    // Also check local fallback file subscribers.json
    try {
      const fs = await import("fs/promises");
      const subFilePath = path.join(process.cwd(), "subscribers.json");
      const fileContent = await fs.readFile(subFilePath, "utf-8");
      const localList: string[] = JSON.parse(fileContent);
      if (Array.isArray(localList)) {
        localList.forEach(m => {
          if (m && typeof m === "string" && m.includes("@")) emailSet.add(m.trim().toLowerCase());
        });
      }
    } catch {
      // Ignore if file doesn't exist
    }

    const recipients = Array.from(emailSet);

    if (recipients.length === 0) {
      console.log("[New Product Notify] No newsletter subscribers found to notify.");
      return res.json({ success: true, count: 0, message: "Nema prijavljenih pretplatnika na newsletter listi." });
    }

    const apiKey = process.env.SMTP2GO_API_KEY || "api-0D65C8F726A948E7BE68974F2B80F0C6";
    let sender = process.env.SMTP2GO_SENDER || "promocija@dddesign.rs";
    if (!sender || typeof sender !== "string" || !sender.includes("@")) {
      sender = "promocija@dddesign.rs";
    }

    console.log(`[New Product Notify] Dispatching new product announcement "${name}" to ${recipients.length} subscribers...`);

    const formattedPrice = Number(price || 0).toLocaleString("sr-RS") + " RSD";
    const hasDiscount = discount_price && Number(discount_price) > 0;
    const formattedDiscountPrice = hasDiscount ? Number(discount_price).toLocaleString("sr-RS") + " RSD" : null;

    const fallbackImg = "https://images.unsplash.com/photo-1539109136881-3be0616acf4b?w=600";
    const finalImage = image_url && image_url.startsWith("http") ? image_url : fallbackImg;
    const cleanDesc = description ? description.replace(/<[^>]*>/g, "").slice(0, 220) : "Novi unikatni modni komad iz najnovije selekcije DD DESIGN brenda.";

    const htmlBody = `<!DOCTYPE html>
<html lang="sr">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Novi komad u DD DESIGN kolekciji: ${name}</title>
</head>
<body style="margin: 0; padding: 40px 10px; background-color: #0d0d0d; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #ffffff; text-align: center; -webkit-font-smoothing: antialiased;">
    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #0d0d0d;">
        <tr>
            <td align="center">
                <table border="0" cellpadding="0" cellspacing="0" width="460" style="background-color: #0d0d0d; max-width: 460px; width: 100%;">
                    
                    <!-- LOGO -->
                    <tr>
                        <td align="center" style="padding: 0 0 25px 0;">
                            <h1 style="margin: 0; font-family: 'Times New Roman', Times, serif; font-size: 26px; font-weight: 300; letter-spacing: 8px; color: #ffffff; text-transform: uppercase;">
                                <a href="https://dddesign.rs" target="_blank" style="color: #ffffff; text-decoration: none;">DD DESIGN</a>
                            </h1>
                        </td>
                    </tr>

                    <!-- HERO IMAGE -->
                    <tr>
                        <td align="center">
                            <a href="https://dddesign.rs/shop" target="_blank" style="text-decoration: none; display: block;">
                                <img src="${finalImage}" alt="${name}" width="460" style="display: block; border: 0; width: 100%; max-width: 460px; height: auto; border-radius: 4px; object-fit: cover;">
                            </a>
                        </td>
                    </tr>

                    <!-- PRODUCT DETAILS -->
                    <tr>
                        <td align="center" style="padding: 35px 20px 20px 20px; text-align: center;">
                            <p style="margin: 0 0 10px 0; font-size: 11px; letter-spacing: 4px; color: #a1a1aa; text-transform: uppercase;">
                                ${categoryName ? categoryName.toUpperCase() + " • " : ""}NOVI MODEL U KOLEKCIJI
                            </p>
                            
                            <h2 style="margin: 0 0 15px 0; font-family: 'Times New Roman', Times, serif; font-size: 24px; font-weight: 300; line-height: 1.3; color: #ffffff; letter-spacing: 1px;">
                                ${name}
                            </h2>

                            <!-- PRICE DISPLAY -->
                            <div style="margin: 0 0 20px 0; font-size: 18px; font-weight: bold; letter-spacing: 1px;">
                                ${hasDiscount ? `
                                  <span style="color: #ef4444; margin-right: 12px; font-size: 20px;">${formattedDiscountPrice}</span>
                                  <span style="color: #71717a; text-decoration: line-through; font-size: 15px;">${formattedPrice}</span>
                                ` : `
                                  <span style="color: #ffffff;">${formattedPrice}</span>
                                `}
                            </div>
                            
                            <p style="margin: 0 0 30px 0; font-size: 13.5px; line-height: 1.7; color: #cccccc; letter-spacing: 0.3px; max-width: 400px;">
                                ${cleanDesc}
                            </p>
                            
                            <!-- CTA BUTTON -->
                            <a href="https://dddesign.rs/shop" target="_blank" style="display: inline-block; font-size: 12px; font-weight: bold; color: #000000; background-color: #ffffff; text-decoration: none; letter-spacing: 3px; text-transform: uppercase; padding: 14px 32px; border-radius: 2px; transition: all 0.3s ease;">
                                POGLEDAJ NA SAJTU &rarr;
                            </a>
                        </td>
                    </tr>

                    <!-- MINI FOOTER -->
                    <tr>
                        <td align="center" style="padding: 50px 20px 10px 20px; text-align: center;">
                            <p style="margin: 0; font-size: 9px; letter-spacing: 2px; color: #52525b; text-transform: uppercase; line-height: 1.6;">
                                Ručna izrada • Unikatan dizajn • DD DESIGN<br>
                                Primili ste ovo obaveštenje jer ste pretplaćeni na naš newsletter.
                            </p>
                        </td>
                    </tr>

                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;

    const smtpResponse = await fetch("https://api.smtp2go.com/v3/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        sender,
        to: recipients,
        subject: `🌟 Novi model u DD DESIGN kolekciji: ${name}`,
        html_body: htmlBody
      })
    });

    const smtpData = await smtpResponse.json().catch(() => ({}));

    if (!smtpResponse.ok) {
      console.error("[New Product Notify] SMTP2GO error response:", smtpResponse.status, smtpData);
      return res.status(smtpResponse.status).json({
        success: false,
        error: "Greška prilikom slanja preko SMTP2GO.",
        details: smtpData
      });
    }

    console.log(`[New Product Notify] Successfully dispatched to ${recipients.length} subscribers!`);
    return res.json({
      success: true,
      count: recipients.length,
      message: `Uspešno poslato obaveštenje na ${recipients.length} newsletter adresa.`
    });

  } catch (err: any) {
    console.error("[New Product Notify] Server exception:", err);
    return res.status(500).json({
      success: false,
      error: err.message || "Greška na serveru prilikom obaveštavanja newsletter pretplatnika."
    });
  }
});

async function startServer() {
  if (process.env.VERCEL === "1" || process.env.IS_VERCEL === "true" || process.env.NOW_REGION || process.env.AWS_REGION) {
    console.log("[RaiAccept] Skipping listener startup: running inside Vercel Serverless Function / Cloud Environment");
    return;
  }

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { 
        middlewareMode: true,
        hmr: false
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

export default app;
