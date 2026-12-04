import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RUN_SECRET = Deno.env.get("REPORT_RUN_SECRET") || "";
const PUBLISHABLE_KEY = "sb_publishable_JrPJQVLLpcDxjte5OSCnvg_ocvpBqqT";
const SMTP_HOST = Deno.env.get("SMTP_HOST") || "smtp.yandex.ru";
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") || "465");
const SMTP_USER = Deno.env.get("SMTP_USER")!;
const SMTP_PASSWORD = Deno.env.get("SMTP_PASSWORD")!;
const LOGIN_FROM_EMAIL = Deno.env.get("REPORT_FROM_EMAIL") ||
  "SweetGift <no-reply@sweetgift.ru>";
const ADMIN_URL =
  "https://app.sweetgift.ru/sg-admin";
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
const loginCodeRequests = new Map<string, number>();

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization,content-type",
      "access-control-allow-methods": "GET,POST,OPTIONS",
    },
  });

async function adminUser(req: Request) {
  const authorization = req.headers.get("authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;

  const { data, error } = await supabase.auth.getUser(token);
  return !error && data.user?.app_metadata?.role === "admin" ? data.user : null;
}

function encodeBase64Utf8(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).match(/.{1,76}/g)?.join("\r\n") || "";
}

async function sendLoginCode(email: string, code: string) {
  const client = new SMTPClient({
    connection: {
      hostname: SMTP_HOST,
      port: SMTP_PORT,
      tls: true,
      auth: { username: SMTP_USER, password: SMTP_PASSWORD },
    },
  });
  try {
    await client.send({
      from: LOGIN_FROM_EMAIL,
      to: email,
      subject: `${code} — код входа в SweetGift Admin`,
      mimeContent: [{
        mimeType: 'text/html; charset="utf-8"',
        transferEncoding: "base64",
        content: encodeBase64Utf8(
          `<div style="font:16px/1.5 Arial,sans-serif;color:#261d1f;max-width:560px;margin:auto;padding:28px"><h2>Вход в SweetGift Admin</h2><p>Ваш одноразовый код:</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;color:#a9284d">${code}</p><p>Введите код на странице администратора. Никому его не сообщайте.</p><p style="color:#786b6e;font-size:13px">Если вы не запрашивали вход, просто проигнорируйте письмо.</p></div>`,
        ),
      }],
    });
  } finally {
    try {
      await client.close();
    } catch {
      // The transport can already be closed after an SMTP failure.
    }
  }
}

async function requestLoginCode(email: string, ip: string) {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) throw new Error("Введите email администратора");
  const rateKey = `${ip}:${normalizedEmail}`;
  const lastRequest = loginCodeRequests.get(rateKey) || 0;
  if (Date.now() - lastRequest < 60000) {
    throw new Error("Новый код можно запросить через минуту");
  }

  const { data: users, error: usersError } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (usersError) throw usersError;
  const admin = users.users.find((user) =>
    user.email?.toLowerCase() === normalizedEmail &&
    user.app_metadata?.role === "admin"
  );
  if (!admin) return;

  const { data, error } = await supabase.auth.admin.generateLink({
    type: "magiclink",
    email: normalizedEmail,
  });
  if (error) throw error;
  const properties = (data.properties || {}) as unknown as Record<
    string,
    unknown
  >;
  const code = String(properties.email_otp || properties.emailOtp || "").trim();
  if (!code) throw new Error("Supabase не сформировал одноразовый код");
  await sendLoginCode(normalizedEmail, code);
  loginCodeRequests.set(rateKey, Date.now());
}

function num(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function increment(map: Map<string, number>, key: unknown, amount = 1) {
  const name = String(key || "Не указано").trim() || "Не указано";
  map.set(name, (map.get(name) || 0) + amount);
}

function ranked(map: Map<string, number>, limit = 10) {
  return Array.from(map, ([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

async function getDashboard(days: number) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const [
    orderResult,
    jobResult,
    productResult,
    articleResult,
    reportResult,
    articleProductCacheResult,
  ] =
    await Promise.all([
      supabase.from("product_orders").select(
        "order_id,product_key,product_title,category_slug,quantity,item_total,order_total,discount,is_gift,has_message,delivery_type,payment_system,promocode,created_at",
      ).gte("created_at", since).order("created_at", { ascending: false }).limit(
        10000,
      ),
      supabase.from("system_job_logs").select(
        "job_name,started_at,finished_at,status,processed_count,duration_ms,error_message,details",
      ).order("started_at", { ascending: false }).limit(40),
      supabase.from("products_catalog").select("product_key", {
        count: "exact",
        head: true,
      }).eq("available", true),
      supabase.from("articles_index").select("article_key", {
        count: "exact",
        head: true,
      }).eq("is_active", true),
      supabase.rpc("get_daily_report_text"),
      supabase.rpc("get_article_product_cache_status"),
    ]);

  const errors = [
    orderResult.error,
    jobResult.error,
    productResult.error,
    articleResult.error,
    reportResult.error,
    articleProductCacheResult.error,
  ].filter(Boolean);
  if (errors.length) {
    throw new Error(errors.map((error) => error!.message).join("; "));
  }

  const orders = new Map<string, {
    order_id: string;
    created_at: string;
    total: number;
    has_order_total: boolean;
    items: number;
    is_gift: boolean;
    has_message: boolean;
    promocode: string | null;
  }>();
  const products = new Map<string, number>();
  const categories = new Map<string, number>();
  const daily = new Map<string, number>();

  for (const row of orderResult.data || []) {
    const quantity = Math.max(1, num(row.quantity));
    const existing = orders.get(row.order_id);
    if (existing) {
      existing.items += quantity;
      if (!existing.has_order_total) existing.total += num(row.item_total);
    } else {
      orders.set(row.order_id, {
        order_id: row.order_id,
        created_at: row.created_at,
        total: num(row.order_total) || num(row.item_total),
        has_order_total: num(row.order_total) > 0,
        items: quantity,
        is_gift: row.is_gift === true,
        has_message: row.has_message === true,
        promocode: row.promocode,
      });
      increment(daily, String(row.created_at).slice(0, 10));
    }
    increment(products, row.product_title || row.product_key, quantity);
    increment(categories, row.category_slug, quantity);
  }

  const orderList = Array.from(orders.values()).sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
  const revenue = orderList.reduce((sum, order) => sum + order.total, 0);
  const latestJobs = new Map<string, unknown>();
  for (const job of jobResult.data || []) {
    if (!latestJobs.has(job.job_name)) latestJobs.set(job.job_name, job);
  }

  return {
    ok: true,
    period_days: days,
    catalog: {
      products: productResult.count || 0,
      articles: articleResult.count || 0,
    },
    article_product_cache: articleProductCacheResult.data || {
      active_filters: 0,
      cached_aliases: 0,
      cached_products: 0,
      refreshed_at: null,
    },
    orders: {
      total: orderList.length,
      revenue,
      average_check: orderList.length ? revenue / orderList.length : 0,
      items: orderList.reduce((sum, order) => sum + order.items, 0),
      gifts: orderList.filter((order) => order.is_gift).length,
      messages: orderList.filter((order) => order.has_message).length,
      promocodes: orderList.filter((order) => order.promocode).length,
      daily: Array.from(daily, ([date, value]) => ({ date, value })).sort((
        a,
        b,
      ) => a.date.localeCompare(b.date)),
      top_products: ranked(products),
      top_categories: ranked(categories),
      recent: orderList.slice(0, 20).map((order) => ({
        ...order,
        has_order_total: undefined,
        order_id: order.order_id.slice(-12),
      })),
    },
    pipeline: Array.from(latestJobs.values()),
    report: String(reportResult.data || "Отчет пустой"),
  };
}

const actions: Record<string, { name?: string; query?: string; rpc?: string; secretEnv?: string }> = {
  products: { name: "import-yml-products", secretEnv: "PRODUCT_IMPORT_RUN_SECRET" },
  articles: { name: "import-articles-index", query: "?mode=daily&limit=100" },
  classify: { name: "classify-articles" },
  articleProducts: { rpc: "request_article_product_cache_refresh" },
  report: { name: "send-daily-report" },
};

async function runAction(action: string) {
  const target = actions[action];
  if (!target) return json({ ok: false, error: "Unknown action" }, 400);

  if (target.rpc) {
    const { data, error } = await supabase.rpc(target.rpc);
    if (error) return json({ ok: false, action, error: error.message }, 502);
    if (data?.ok === false) {
      return json({
        ok: false,
        action,
        error: data.error || "RPC action failed",
        result: data,
      }, 502);
    }
    return json({ ok: true, action, status: 200, result: data });
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (target.secretEnv) {
    const secret = Deno.env.get(target.secretEnv);
    if (!secret) {
      return json({
        ok: false,
        action,
        error: "Не настроен серверный ключ запуска импорта товаров",
      }, 503);
    }
    headers["x-sweetgift-run-secret"] = secret;
  } else {
    headers["x-report-secret"] = RUN_SECRET;
  }

  const response = await fetch(
    `${SUPABASE_URL}/functions/v1/${target.name!}${target.query || ""}`,
    {
      method: "POST",
      headers,
      body: "{}",
    },
  );
  const text = await response.text();
  let result: unknown = text;
  try {
    result = JSON.parse(text);
  } catch {
    // Return plain response text when a target does not return JSON.
  }
  const error = !response.ok
    ? (
      result && typeof result === "object" && "error" in result
        ? String((result as { error?: unknown }).error || "")
        : String(text || `HTTP ${response.status}`)
    )
    : undefined;
  return json(
    { ok: response.ok, action, status: response.status, error, result },
    response.ok ? 200 : 502,
  );
}

function parseCsv(source: string) {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ';') { row.push(cell); cell = ""; }
    else if (char === '\n') { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += char;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  return rows;
}

const decimal = (value: unknown) => {
  const raw = String(value || "").trim().replace(/\s/g, "").replace(",", ".");
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

const batches = <T>(items: T[], size = 200) => {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
};

async function importTildaCsv(file: File, importedBy: string) {
  if (!/\.csv$/i.test(file.name)) throw new Error("Нужен CSV-файл из каталога Tilda");
  if (file.size > 50 * 1024 * 1024) throw new Error("CSV больше 50 МБ");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const source = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
  const parsed = parseCsv(source);
  const headers = parsed.shift() || [];
  for (const required of ["Tilda UID", "Title", "Quantity", "Editions", "Modifications", "Url"]) {
    if (!headers.includes(required)) throw new Error(`В CSV нет обязательной колонки «${required}»`);
  }
  const records = parsed.filter(row => row.some(Boolean)).map(row => Object.fromEntries(headers.map((key, index) => [key, row[index] || ""])));
  const rows = records.filter(record => String(record["Tilda UID"] || "").trim()).map(record => {
    const quantityRaw = String(record.Quantity || "").trim();
    return {
      tilda_uid:String(record["Tilda UID"]).trim(), parent_uid:String(record["Parent UID"] || "").trim() || null,
      external_id:String(record["External ID"] || "").trim() || null, sku:String(record.SKU || "").trim() || null,
      brand:String(record.Brand || "").trim() || null, category:String(record.Category || "").trim() || null,
      title:String(record.Title || "").trim(), description:String(record.Description || "").trim() || null,
      product_text:String(record.Text || "").trim() || null,
      photos:String(record.Photo || "").trim().split(/\s+/).filter(Boolean), price:decimal(record.Price), old_price:decimal(record["Price Old"]),
      quantity:decimal(quantityRaw), unlimited:quantityRaw === "", editions:String(record.Editions || "").trim() || null,
      modifications:String(record.Modifications || "").replace(/С Праздником \+200=\+\d+/gi, "С Праздником +200=+200").trim() || null,
      weight:decimal(record.Weight), length:decimal(record.Length), width:decimal(record.Width), height:decimal(record.Height),
      url:String(record.Url || "").trim() || null, raw:record, active:true, imported_at:new Date().toISOString(),
    };
  });
  if (!rows.length) throw new Error("CSV не содержит товаров");
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map(value => value.toString(16).padStart(2, "0")).join("");
  const { data: importRow, error: importError } = await supabase.from("tilda_catalog_csv_imports").insert({filename:file.name,file_sha256:digest,row_count:rows.length,imported_by:importedBy,details:{base_products:rows.filter(row=>!row.parent_uid).length,variants:rows.filter(row=>row.parent_uid).length,unlimited:rows.filter(row=>row.unlimited).length,with_modifications:rows.filter(row=>row.modifications).length}}).select("id").single();
  if (importError) throw importError;
  const importId = importRow.id;
  for (const batch of batches(rows.map(row => ({...row,import_id:importId})))) {
    const { error } = await supabase.from("tilda_catalog_csv_rows").upsert(batch,{onConflict:"tilda_uid"});
    if (error) throw error;
  }
  const { data: existing, error: existingError } = await supabase.from("tilda_catalog_csv_rows").select("tilda_uid,active");
  if (existingError) throw existingError;
  const current = new Set(rows.map(row => row.tilda_uid));
  const removed = (existing || []).filter(row => row.active !== false && !current.has(String(row.tilda_uid))).map(row => String(row.tilda_uid));
  for (const batch of batches(removed)) {
    const { error } = await supabase.from("tilda_catalog_csv_rows").update({active:false,import_id:importId,imported_at:new Date().toISOString()}).in("tilda_uid",batch);
    if (error) throw error;
  }
  await supabase.from("system_job_logs").insert({job_name:"import-tilda-csv",started_at:new Date().toISOString(),finished_at:new Date().toISOString(),status:"success",processed_count:rows.length,details:{import_id:importId,filename:file.name,removed,base_products:rows.filter(row=>!row.parent_uid).length,variants:rows.filter(row=>row.parent_uid).length,unlimited:rows.filter(row=>row.unlimited).length,with_modifications:rows.filter(row=>row.modifications).length}});
  return {ok:true,importId,filename:file.name,rows:rows.length,baseProducts:rows.filter(row=>!row.parent_uid).length,variants:rows.filter(row=>row.parent_uid).length,unlimited:rows.filter(row=>row.unlimited).length,withModifications:rows.filter(row=>row.modifications).length,removed:removed.length};
}

const HTML = `<!doctype html><html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>SweetGift Admin</title>
<style>
:root{--ink:#261d1f;--muted:#786b6e;--line:#eadfdd;--red:#a9284d;--red2:#d85c7b;--ok:#24835d;--bad:#c04444;--shadow:0 14px 40px #43202914}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:linear-gradient(145deg,#fff8f3,#f5eff1 55%,#f7eee9);color:var(--ink);font:15px/1.45 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}button,input,select{font:inherit}.wrap{max-width:1240px;margin:auto;padding:28px 20px 60px}.top,.brand,.toolbar{display:flex;align-items:center}.top{justify-content:space-between;gap:16px;margin-bottom:22px}.brand{gap:12px}.logo{width:44px;height:44px;border-radius:15px;display:grid;place-items:center;color:#fff;font-size:21px;font-weight:800;background:linear-gradient(135deg,var(--red),var(--red2));box-shadow:var(--shadow)}h1,h2{margin:0}h1{font-size:25px}.sub{color:var(--muted);font-size:13px}.card,.login{background:#fffffff0;border:1px solid var(--line);border-radius:19px;box-shadow:var(--shadow)}.login{max-width:440px;margin:12vh auto;padding:30px}.field,.toolbar{gap:9px}.field{display:flex;margin-top:18px}.field input{min-width:0;flex:1;border:1px solid var(--line);border-radius:12px;padding:12px}.btn{border:0;border-radius:12px;padding:11px 14px;background:var(--red);color:white;font-weight:650;cursor:pointer}.btn:disabled{opacity:.55;cursor:wait}.btn.alt{background:#f1e7e6;color:var(--ink)}.btn.warn{background:#852e43}.toolbar{flex-wrap:wrap}.toolbar select{border:1px solid var(--line);border-radius:12px;background:white;padding:10px}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:13px}.metric,.card{padding:18px}.metric b{display:block;font-size:27px;margin-top:4px}.section{margin-top:18px}.section h2{font-size:18px;margin-bottom:11px}.actions{display:grid;grid-template-columns:repeat(4,1fr);gap:9px}.action{text-align:left}.action small{display:block;font-weight:400;opacity:.82;margin-top:3px}.upload{display:flex;gap:9px;align-items:center;flex-wrap:wrap}.upload input{flex:1;min-width:240px;border:1px dashed var(--line);border-radius:12px;padding:10px;background:white}.cols{display:grid;grid-template-columns:1.2fr .8fr;gap:15px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px 7px;border-bottom:1px solid var(--line);font-size:13px}th{color:var(--muted)}.status{display:inline-flex;align-items:center;gap:6px}.dot{width:8px;height:8px;border-radius:50%;background:var(--bad)}.success .dot{background:var(--ok)}.barrow{display:grid;grid-template-columns:minmax(95px,1fr) 2fr 42px;gap:9px;align-items:center;margin:9px 0}.barname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bar{height:9px;background:#f1e7e6;border-radius:10px;overflow:hidden}.bar i{display:block;height:100%;background:linear-gradient(90deg,var(--red),var(--red2))}.report,.result{white-space:pre-wrap;overflow:auto;border-radius:14px;padding:15px;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}.report{max-height:410px;background:#2c2426;color:#fff8f5}.result{margin-top:11px;max-height:210px;background:#f7efed}.error{color:var(--bad);margin-top:12px}.hidden{display:none!important}@media(max-width:880px){.grid{grid-template-columns:repeat(2,1fr)}.cols{grid-template-columns:1fr}.actions{grid-template-columns:repeat(2,1fr)}}@media(max-width:560px){.wrap{padding:16px 11px 40px}.top{align-items:flex-start;flex-direction:column}.actions{grid-template-columns:1fr}.field{flex-direction:column}.metric b{font-size:22px}}
</style></head><body>
<div id="login" class="login"><div class="brand"><div class="logo">S</div><div><h2>SweetGift Admin</h2><div class="sub">Аналитика и управление обработкой</div></div></div><p>Введите email администратора и нажмите «Отправить код». Одноразовый код придёт на почту — введите его ниже для входа.</p><form id="emailForm"><div class="field"><input id="email" type="email" autocomplete="email" placeholder="Email администратора" required><button id="sendCode" class="btn">Отправить код</button></div></form><form id="codeForm" class="hidden"><div class="field"><input id="otpCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" pattern="[0-9]{6,8}" placeholder="Одноразовый код" required><button id="verifyCode" class="btn">Войти</button></div><button id="changeEmail" type="button" class="btn alt" style="width:100%;margin-top:10px">Изменить email</button></form><div id="loginError" class="error"></div><button id="retryLoad" type="button" class="btn hidden">Повторить загрузку</button></div>
<main id="app" class="wrap hidden"><header class="top"><div class="brand"><div class="logo">S</div><div><h1>SweetGift</h1><div class="sub">Заказы и ночная обработка</div></div></div><div class="toolbar"><select id="period"><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option></select><button id="refresh" class="btn alt">Обновить</button><button id="logout" class="btn alt">Выйти</button></div></header>
<section id="metrics" class="grid"></section>
<section class="section"><h2>Управление pipeline</h2><div class="card"><div class="actions"><button class="btn action" data-action="products">Импорт товаров<small>YML, сущности и подборки</small></button><button class="btn action" data-action="articles">Импорт статей<small>Sitemap и индекс</small></button><button class="btn action" data-action="classify">Классификация<small>Темы и сущности</small></button><button class="btn action" data-action="articleProducts">Пересчитать подборки<small>Запустить в фоне без таймаута</small></button><button class="btn warn action" data-action="report">Отправить отчёт<small>Письмо прямо сейчас</small></button></div><div id="actionResult" class="result hidden"></div></div></section>
<section class="section"><h2>Полный каталог Tilda</h2><div class="card"><form id="csvForm" class="upload"><input id="csvFile" type="file" accept=".csv,text/csv" required><button id="csvButton" class="btn">Загрузить CSV</button></form><div class="sub" style="margin-top:8px">Пустой Quantity считается неограниченным остатком (∞). Файл доступен только администратору.</div><div id="csvResult" class="result hidden"></div></div></section>
<section class="section cols"><div><h2>Состояние обработки</h2><div class="card"><table><thead><tr><th>Этап</th><th>Статус</th><th>Обработано</th><th>Завершён</th></tr></thead><tbody id="jobs"></tbody></table></div></div><div><h2>Заказы по дням</h2><div id="daily" class="card"></div></div></section>
<section class="section cols"><div><h2>Популярные товары</h2><div id="products" class="card"></div></div><div><h2>Категории</h2><div id="categories" class="card"></div></div></section>
<section class="section cols"><div><h2>Последние заказы</h2><div class="card"><table><thead><tr><th>Заказ</th><th>Дата</th><th>Позиций</th><th>Сумма</th></tr></thead><tbody id="orders"></tbody></table></div></div><div><h2>Ежедневный отчёт</h2><div id="report" class="report"></div></div></section>
</main><script>
const AUTH_URL="${ADMIN_URL}/auth",AUTH_KEY="${PUBLISHABLE_KEY}",ADMIN_URL="${ADMIN_URL}",state={session:readSession()},el=id=>document.getElementById(id),esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),money=v=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:0}).format(Number(v)||0),date=v=>v?new Date(v).toLocaleString("ru-RU",{dateStyle:"short",timeStyle:"short"}):"—";
function readSession(){try{return JSON.parse(localStorage.getItem("sg_admin_session")||"null")}catch{return null}}
async function requestJson(url,options={},timeout=25000){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);try{const r=await fetch(url,{...options,signal:controller.signal,cache:"no-store"}),data=await r.json().catch(error=>{if(error.name==="AbortError")throw error;return {}});if(!r.ok){const error=new Error(data.error_description||data.msg||data.error||"Ошибка запроса (HTTP "+r.status+")");error.status=r.status;throw error}return data}catch(error){if(error.name==="AbortError")throw new Error("Сервер не ответил вовремя. Повторите загрузку.");if(error instanceof TypeError)throw new Error("Не удалось связаться с сервером. Проверьте соединение и повторите загрузку.");throw error}finally{clearTimeout(timer)}}
function saveSession(value){state.session=value;if(value)localStorage.setItem("sg_admin_session",JSON.stringify(value));else localStorage.removeItem("sg_admin_session")}
function pageLocation(){try{return window.parent&&window.parent!==window?window.parent.location:window.location}catch{return window.location}}
function consumeMagicLink(){const page=pageLocation(),hash=new URLSearchParams(String(page.hash||"").replace(/^#/,"")),access_token=hash.get("access_token"),refresh_token=hash.get("refresh_token");if(!access_token||!refresh_token)return false;saveSession({access_token,refresh_token,token_type:hash.get("token_type")||"bearer",expires_in:Number(hash.get("expires_in"))||3600,expires_at:Math.floor(Date.now()/1000)+(Number(hash.get("expires_in"))||3600)});try{page.history.replaceState(null,"",page.pathname+page.search)}catch{}return true}
async function authRequest(grant,body){const data=await requestJson(AUTH_URL+"/token?grant_type="+grant,{method:"POST",headers:{"apikey":AUTH_KEY,"content-type":"application/json"},body:JSON.stringify(body)});data.expires_at=Math.floor(Date.now()/1000)+(data.expires_in||3600);saveSession(data);return data}
async function sendOtpCode(){const email=el("email").value.trim();if(!email)throw new Error("Введите email администратора");await requestJson(ADMIN_URL+"/api/send-login-code",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email})},30000);return email}
async function verifyOtpCode(){const email=el("email").value.trim(),token=el("otpCode").value.replace(/\\s/g,"");if(!email||!token)throw new Error("Введите email и одноразовый код");const data=await requestJson(AUTH_URL+"/verify",{method:"POST",headers:{"apikey":AUTH_KEY,"content-type":"application/json"},body:JSON.stringify({email,token,type:"email"})});const session=data.session||data;if(!session.access_token||!session.refresh_token)throw new Error("Supabase не вернул сессию");session.expires_at=Math.floor(Date.now()/1000)+(session.expires_in||3600);saveSession(session);return session}
let sessionRefresh=null;
async function ensureSession(){if(!state.session)throw new Error("Требуется вход");if((state.session.expires_at||0)>Math.floor(Date.now()/1000)+60)return state.session;if(!sessionRefresh)sessionRefresh=authRequest("refresh_token",{refresh_token:state.session.refresh_token}).catch(error=>{if([400,401,403].includes(error.status))saveSession(null);throw error}).finally(()=>{sessionRefresh=null});return sessionRefresh}
async function api(path,options={}){const session=await ensureSession(),headers={...(options.headers||{}),"authorization":"Bearer "+session.access_token};if(!(options.body instanceof FormData))headers["content-type"]="application/json";try{return await requestJson(ADMIN_URL+"/"+path,{...options,headers},path==="api/catalog-csv"?120000:path==="api/run"?70000:25000)}catch(error){if(error.status===401)saveSession(null);throw error}}
function showLoadError(error){el("login").classList.remove("hidden");el("loginError").textContent=error.message+(state.session?" Вход сохранён. Повторно вводить код не нужно.":"");el("retryLoad").classList.toggle("hidden",!state.session);el("emailForm").classList.toggle("hidden",Boolean(state.session));el("codeForm").classList.add("hidden")}
function bars(id,rows,key="name"){const max=Math.max(1,...rows.map(x=>+x.value||0));el(id).innerHTML=rows.length?rows.map(x=>'<div class="barrow"><div class="barname" title="'+esc(x[key])+'">'+esc(x[key])+'</div><div class="bar"><i style="width:'+Math.max(3,(+x.value||0)/max*100)+'%"></i></div><b>'+esc(x.value)+'</b></div>').join(""):'<div class="sub">Пока нет данных</div>'}
function render(d){const o=d.orders,c=d.article_product_cache||{};el("metrics").innerHTML=[["Заказы",o.total],["Выручка",money(o.revenue)],["Средний чек",money(o.average_check)],["Товаров продано",o.items],["Подарки",o.gifts],["С поздравлением",o.messages],["С промокодом",o.promocodes],["Каталог",d.catalog.products+" / "+d.catalog.articles],["Подборки статей",(c.cached_aliases||0)+" / "+(c.cached_products||0)]].map(x=>'<div class="metric card"><div class="sub">'+esc(x[0])+'</div><b>'+esc(x[1])+'</b></div>').join("");el("jobs").innerHTML=d.pipeline.map(j=>'<tr><td>'+esc(j.job_name)+'</td><td><span class="status '+(j.status==="success"?"success":"")+'"><i class="dot"></i>'+esc(j.status)+'</span></td><td>'+esc(j.processed_count)+'</td><td>'+date(j.finished_at||j.started_at)+'</td></tr>').join("");bars("daily",o.daily,"date");bars("products",o.top_products);bars("categories",o.top_categories);el("orders").innerHTML=o.recent.length?o.recent.map(x=>'<tr><td>…'+esc(x.order_id)+'</td><td>'+date(x.created_at)+'</td><td>'+esc(x.items)+'</td><td>'+money(x.total)+'</td></tr>').join(""):'<tr><td colspan="4" class="sub">Заказов за период нет</td></tr>';el("report").textContent=d.report}
async function load(){el("refresh").disabled=true;try{render(await api("api/dashboard?days="+el("period").value));el("login").classList.add("hidden");el("app").classList.remove("hidden")}finally{el("refresh").disabled=false}}
el("emailForm").addEventListener("submit",async e=>{e.preventDefault();const button=el("sendCode");button.disabled=true;el("loginError").textContent="Отправляю одноразовый код…";try{await sendOtpCode();el("email").readOnly=true;el("emailForm").classList.add("hidden");el("codeForm").classList.remove("hidden");el("loginError").textContent="Код отправлен на почту. Введите его ниже.";el("otpCode").focus()}catch(x){el("loginError").textContent=x.message}finally{button.disabled=false}});
el("codeForm").addEventListener("submit",async e=>{e.preventDefault();const button=el("verifyCode");button.disabled=true;el("loginError").textContent="Проверяю код…";try{await verifyOtpCode();try{await load()}catch(x){showLoadError(x)}}catch(x){el("loginError").textContent=x.message}finally{button.disabled=false}});
el("retryLoad").onclick=async()=>{const button=el("retryLoad");button.disabled=true;try{await load()}catch(x){showLoadError(x)}finally{button.disabled=false}};el("changeEmail").onclick=()=>{el("email").readOnly=false;el("otpCode").value="";el("codeForm").classList.add("hidden");el("emailForm").classList.remove("hidden");el("loginError").textContent="";el("email").focus()};el("refresh").onclick=()=>load().catch(x=>alert(x.message));el("period").onchange=()=>load().catch(x=>alert(x.message));el("logout").onclick=()=>{saveSession(null);location.reload()};
document.querySelectorAll("[data-action]").forEach(b=>b.onclick=async()=>{const action=b.dataset.action;if(action==="report"&&!confirm("Отправить отчёт на почту сейчас?"))return;if(!confirm("Запустить «"+b.firstChild.textContent.trim()+"»?"))return;b.disabled=true;const box=el("actionResult");box.classList.remove("hidden");box.textContent="Выполняется…";try{const r=await api("api/run",{method:"POST",body:JSON.stringify({action})});box.textContent=JSON.stringify(r,null,2);await load()}catch(x){box.textContent="Ошибка: "+x.message}finally{b.disabled=false}});
el("csvForm").addEventListener("submit",async e=>{e.preventDefault();const file=el("csvFile").files[0];if(!file)return;const button=el("csvButton"),box=el("csvResult"),form=new FormData();form.append("file",file);button.disabled=true;box.classList.remove("hidden");box.textContent="Загружаю и проверяю CSV…";try{box.textContent=JSON.stringify(await api("api/catalog-csv",{method:"POST",body:form}),null,2);await load()}catch(x){box.textContent="Ошибка: "+x.message}finally{button.disabled=false}});consumeMagicLink();if(state.session){el("emailForm").classList.add("hidden");el("loginError").textContent="Загружаю панель…";load().catch(showLoadError);}
</script></body></html>`;

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization,content-type",
        "access-control-allow-methods": "GET,POST,OPTIONS",
      },
    });
  }
  if (url.pathname.endsWith("/api/send-login-code") && req.method === "POST") {
    try {
      const body = await req.json();
      const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
        "unknown";
      await requestLoginCode(String(body?.email || ""), ip);
      return json({ ok: true });
    } catch (error) {
      return json({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }, 429);
    }
  }
  if (url.pathname.endsWith("/api/dashboard")) {
    if (!await adminUser(req)) {
      return json({ ok: false, error: "Нет доступа администратора" }, 401);
    }
    const days = Math.min(
      90,
      Math.max(1, Number(url.searchParams.get("days")) || 30),
    );
    try {
      return json(await getDashboard(days));
    } catch (error) {
      return json({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }, 500);
    }
  }
  if (url.pathname.endsWith("/api/run") && req.method === "POST") {
    if (!await adminUser(req)) {
      return json({ ok: false, error: "Нет доступа администратора" }, 401);
    }
    try {
      const body = await req.json();
      return await runAction(String(body?.action || ""));
    } catch (error) {
      return json({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }, 500);
    }
  }
  if (url.pathname.endsWith("/api/catalog-csv") && req.method === "POST") {
    const user = await adminUser(req);
    if (!user) return json({ok:false,error:"Нет доступа администратора"},401);
    try {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return json({ok:false,error:"CSV-файл не выбран"},400);
      return json(await importTildaCsv(file,user.id));
    } catch (error) {
      return json({ok:false,error:error instanceof Error?error.message:String(error)},400);
    }
  }
  return new Response(HTML, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "content-security-policy":
        "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' https://app.sweetgift.ru; frame-ancestors https://sweetgift.ru https://www.sweetgift.ru",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
});
