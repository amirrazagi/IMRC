// IMRC panel — Cloudflare Worker (single file) — Telegram login + stats

const TEHRAN = 12600000; // UTC+3:30
const SESSION_MS = 30 * 86400000;
const CONFIG_FILE_MS = 30 * 86400000; // فایل کامل کانفیگ ۳۰ روز نگه داشته می‌شه، بعد حذف
const TOKEN_MS = 10 * 60000;
const CHANNEL = "@IMRC_Panel";           // کانال اجباری
const FREE_DNS = ["10.202.10.10, 78.157.42.101", "1.1.1.1, 1.0.0.1"];
const MTU_PRESETS = ["1280", "1350", "1400", "1420", "1450"];

/* ---------------- helpers ---------------- */
const json = (o, s = 200, headers = {}) =>
  new Response(JSON.stringify(o), {
    status: s,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
const IMRC_NAME_MAX = 15;
// هر اسم کانفیگ با IMRC شروع می‌شه؛ بعدش هر چی کاربر بخواد
function imrcName(v) {
  let rest = String(v ?? "").replace(/[\u0000-\u001f<>\/\\:*?"|]/g, "").trim().replace(/^imrc/i, "");
  const sep = /^[-_]/.test(rest) ? rest[0] : "-";
  rest = rest.replace(/^[\s_-]+/, "").trim();
  return (rest ? "IMRC" + sep + rest : "IMRC").slice(0, IMRC_NAME_MAX);
}
const clean = (v, n = 40) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
const randHex = (bytes) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
function safeEq(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function sha(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].slice(0, 6).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function device(ua) {
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS"
    : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "?";
  const br = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox"
    : /Safari\//.test(ua) ? "Safari" : "?";
  return os + " / " + br;
}
function cookie(request, name) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : "";
}

/* ---------------- database ---------------- */
let ready;
function getDB(env) {
  if (!env.DB) throw new Error("D1 binding با نام DB تنظیم نشده");
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS visitors(
          vid TEXT PRIMARY KEY, first_seen INTEGER, last_seen INTEGER,
          country TEXT, city TEXT, device TEXT, ip_hash TEXT,
          visits INTEGER DEFAULT 0, configs INTEGER DEFAULT 0, actions INTEGER DEFAULT 0,
          last_name TEXT)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS events(
          id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, vid TEXT, type TEXT,
          name TEXT, region TEXT, mode TEXT, role TEXT, detail TEXT)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_events_type ON events(type, ts)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS login_tokens(
          token TEXT PRIMARY KEY, created INTEGER, verified INTEGER DEFAULT 0,
          tg_id TEXT, name TEXT, username TEXT)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS sessions(
          sid TEXT PRIMARY KEY, tg_id TEXT, name TEXT, username TEXT, created INTEGER)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS config_log(
          id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id TEXT, ts INTEGER, region TEXT)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_cfglog ON config_log(tg_id, ts)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS subs(tg_id TEXT PRIMARY KEY, until INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS user_limits(tg_id TEXT PRIMARY KEY, lim INTEGER, period TEXT, unlock INTEGER DEFAULT 0, until INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS bans(tg_id TEXT PRIMARY KEY, reason TEXT, ts INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS members(tg_id TEXT PRIMARY KEY, ok INTEGER, checked INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS users(tg_id TEXT PRIMARY KEY, created INTEGER, logged INTEGER DEFAULT 0)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS receipts(
          id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id TEXT, ts INTEGER, file_id TEXT,
          plan TEXT, amount INTEGER, code TEXT, status TEXT DEFAULT 'pending', decided INTEGER, decided_by TEXT)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_receipts_tg ON receipts(tg_id, status)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS pending_buy(tg_id TEXT PRIMARY KEY, plan TEXT, code TEXT, ts INTEGER)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS server_drafts(
          tg_id TEXT PRIMARY KEY, token TEXT NOT NULL, product TEXT NOT NULL, stage TEXT NOT NULL,
          volume INTEGER, days INTEGER, users INTEGER, amount INTEGER, created INTEGER NOT NULL)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS server_orders(
          id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id TEXT NOT NULL, product TEXT NOT NULL,
          volume INTEGER, days INTEGER NOT NULL, users INTEGER, amount INTEGER NOT NULL,
          file_id TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL,
          admin_msg_id INTEGER, decided INTEGER, decided_by TEXT)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_server_orders_admin_msg ON server_orders(admin_msg_id)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS server_deliveries(
          order_id INTEGER NOT NULL, source_chat TEXT NOT NULL, source_message INTEGER NOT NULL,
          created INTEGER NOT NULL, PRIMARY KEY(source_chat, source_message))`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS discount_codes(
          code TEXT PRIMARY KEY, percent INTEGER, max_uses INTEGER DEFAULT 0, used INTEGER DEFAULT 0,
          expires INTEGER, active INTEGER DEFAULT 1, created INTEGER)`),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS refs(invitee TEXT PRIMARY KEY, referrer TEXT, ts INTEGER, rewarded INTEGER DEFAULT 0)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS admin_tokens(token TEXT PRIMARY KEY, created INTEGER, verified INTEGER DEFAULT 0)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS admin_sessions(sid TEXT PRIMARY KEY, created INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS auth_fails(k TEXT PRIMARY KEY, fails INTEGER, first INTEGER, locked_until INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS reminders(tg_id TEXT PRIMARY KEY, until INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS cap_alerts(tg_id TEXT, period_start INTEGER, PRIMARY KEY(tg_id, period_start))"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS tickets(
          id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id TEXT, name TEXT, username TEXT,
          status TEXT DEFAULT 'open', created INTEGER, updated INTEGER)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_tickets_tg ON tickets(tg_id, status)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS ticket_msgs(
          id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER, sender TEXT, text TEXT, ts INTEGER, admin_msg_id INTEGER)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_ticket_msgs_t ON ticket_msgs(ticket_id)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_ticket_msgs_admin ON ticket_msgs(admin_msg_id)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, actor TEXT, action TEXT, target TEXT, detail TEXT)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS rate_limits(k TEXT PRIMARY KEY, n INTEGER, win INTEGER)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS broadcasts(
          id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT, target TEXT, status TEXT,
          total INTEGER, sent INTEGER DEFAULT 0, failed INTEGER DEFAULT 0, cursor TEXT DEFAULT '',
          created INTEGER, finished INTEGER)`),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS uptime_samples(ts INTEGER PRIMARY KEY, ok INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS bot_state(tg_id TEXT PRIMARY KEY, draft TEXT, awaiting TEXT DEFAULT '', mid INTEGER DEFAULT 0, ts INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS incidents(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, level TEXT, body TEXT, started INTEGER, resolved INTEGER)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS location_status(code TEXT PRIMARY KEY, level TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS mini_config_presets(tg_id TEXT PRIMARY KEY, config TEXT NOT NULL, updated INTEGER NOT NULL)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS game_profiles(tg_id TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(tg_id,name))"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS occasion_quota(id INTEGER PRIMARY KEY CHECK(id=1), bonus INTEGER NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS reminder_settings(tg_id TEXT PRIMARY KEY, days INTEGER NOT NULL)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS notification_preferences(tg_id TEXT PRIMARY KEY, ticket INTEGER NOT NULL DEFAULT 1, orders INTEGER NOT NULL DEFAULT 1)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS mini_notices(id INTEGER PRIMARY KEY AUTOINCREMENT,tg_id TEXT NOT NULL,ts INTEGER NOT NULL,kind TEXT NOT NULL,text TEXT NOT NULL)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_mini_notices_tg ON mini_notices(tg_id,id)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS points(tg_id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS points_log(id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id TEXT NOT NULL, ts INTEGER NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS points_redeems(token TEXT PRIMARY KEY, tg_id TEXT NOT NULL, points INTEGER NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS personal_codes(
          code TEXT PRIMARY KEY, tg_id TEXT NOT NULL, percent INTEGER NOT NULL, max_uses INTEGER DEFAULT 0,
          used INTEGER DEFAULT 0, expires INTEGER, min_amount INTEGER DEFAULT 0, active INTEGER DEFAULT 1, created INTEGER NOT NULL)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_personal_codes_tg ON personal_codes(tg_id)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS gift_drafts(token TEXT PRIMARY KEY,buyer TEXT NOT NULL,recipient TEXT NOT NULL,created INTEGER NOT NULL)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS gift_quotes(token TEXT PRIMARY KEY,draft_token TEXT NOT NULL,buyer TEXT NOT NULL,recipient TEXT NOT NULL,plan TEXT NOT NULL,plan_name TEXT NOT NULL,days INTEGER NOT NULL,amount INTEGER NOT NULL,created INTEGER NOT NULL)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS gifts(token TEXT PRIMARY KEY,draft_token TEXT NOT NULL UNIQUE,buyer TEXT NOT NULL,recipient TEXT NOT NULL,plan TEXT NOT NULL,plan_name TEXT NOT NULL,days INTEGER NOT NULL,amount INTEGER NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,decided INTEGER)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_gifts_recipient ON gifts(recipient,status,created)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_gifts_buyer ON gifts(buyer,created)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet(tg_id TEXT PRIMARY KEY, balance INTEGER DEFAULT 0)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS wallet_quotes(
          token TEXT PRIMARY KEY, tg_id TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL,
          plan TEXT, days INTEGER, code TEXT, percent INTEGER, pending_ts INTEGER, created INTEGER NOT NULL)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS wallet_payments(
          token TEXT PRIMARY KEY, tg_id TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL,
          status TEXT NOT NULL, created INTEGER NOT NULL)`),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_log(id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id TEXT, ts INTEGER, delta INTEGER, reason TEXT)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY, tg_id TEXT, p256dh TEXT, auth TEXT, created INTEGER)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_push_tg ON push_subs(tg_id)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS config_files(id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER, tg_id TEXT, ts INTEGER, expires INTEGER, name TEXT, region TEXT, body TEXT)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_cfgfiles_exp ON config_files(expires)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_cfgfiles_ev ON config_files(event_id)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_cfgfiles_tg ON config_files(tg_id, expires)"),
        env.DB.prepare("CREATE TABLE IF NOT EXISTS file_alerts(file_id INTEGER PRIMARY KEY, ts INTEGER)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS chat_msgs(
          id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id TEXT, sender TEXT, name TEXT, text TEXT,
          ts INTEGER, read_user INTEGER DEFAULT 0, read_admin INTEGER DEFAULT 0)`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_chat_tg ON chat_msgs(tg_id, id)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_chat_unread ON chat_msgs(sender, read_admin)"),
      ]);
      // ستون‌های جدید روی جدول‌های قبلی (اگه از قبل باشن خطا می‌ده و نادیده گرفته می‌شه)
      for (const sql of ["ALTER TABLE pending_buy ADD COLUMN use_wallet INTEGER DEFAULT 0", "ALTER TABLE receipts ADD COLUMN wallet_used INTEGER DEFAULT 0", "ALTER TABLE pending_buy ADD COLUMN topup INTEGER DEFAULT 0", "ALTER TABLE receipts ADD COLUMN kind TEXT DEFAULT 'sub'", "ALTER TABLE server_orders ADD COLUMN payment_token TEXT", "ALTER TABLE server_deliveries ADD COLUMN kind TEXT", "ALTER TABLE server_deliveries ADD COLUMN file_id TEXT", "ALTER TABLE server_deliveries ADD COLUMN file_name TEXT", "ALTER TABLE tickets ADD COLUMN category TEXT DEFAULT 'general'", "ALTER TABLE server_orders ADD COLUMN delivered_at INTEGER"]) {
        try { await env.DB.prepare(sql).run(); } catch (e) { /* already exists */ }
      }
      for (const col of ["tg_id", "tg_name", "tg_username"]) {
        try { await env.DB.prepare(`ALTER TABLE visitors ADD COLUMN ${col} TEXT`).run(); } catch (e) { /* already exists */ }
      }
      // یک‌بار: کاربرهای قبلی رو به جدول users منتقل کن (قبلاً واردشده حساب می‌شن → برای دعوت جایزه نمی‌گیرن)
      const bf = await env.DB.prepare("SELECT v FROM settings WHERE k='users_backfill'").first();
      if (!bf) {
        await env.DB.batch([
          env.DB.prepare("INSERT OR IGNORE INTO users(tg_id,created,logged) SELECT tg_id, first_seen, 1 FROM visitors WHERE tg_id IS NOT NULL AND tg_id<>''"),
          env.DB.prepare("INSERT OR IGNORE INTO users(tg_id,created,logged) SELECT tg_id, created, 1 FROM sessions WHERE tg_id IS NOT NULL"),
          env.DB.prepare("INSERT OR IGNORE INTO settings(k,v) VALUES('users_backfill','1')"),
        ]);
      }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready.then(() => env.DB);
}

/* ---------------- telegram ---------------- */
async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}),
  });
  return r.json();
}
let botName;
async function botUsername(env) {
  if (botName) return botName;
  const d = await tg(env, "getMe");
  if (!d.ok) throw new Error("BOT_TOKEN نامعتبر است");
  botName = d.result.username;
  return botName;
}

/* ---------------- sessions ---------------- */
async function getSession(env, request) {
  const sid = cookie(request, "imrc_sess");
  if (!/^[a-f0-9]{32}$/.test(sid)) return null;
  const db = await getDB(env);
  const row = await db.prepare("SELECT tg_id,name,username,created FROM sessions WHERE sid=?").bind(sid).first();
  if (!row || Date.now() - row.created > SESSION_MS) return null;
  if (await db.prepare("SELECT 1 x FROM bans WHERE tg_id=?").bind(String(row.tg_id)).first()) return null;
  return row;
}

async function isBanned(db, tgId) {
  return !!(await db.prepare("SELECT 1 x FROM bans WHERE tg_id=?").bind(String(tgId)).first());
}

/* ---------------- channel membership ---------------- */
async function isMember(env, db, tgId, force = false) {
  tgId = String(tgId);
  const now = Date.now();
  if (!force) {
    const c = await db.prepare("SELECT ok,checked FROM members WHERE tg_id=?").bind(tgId).first();
    if (c && now - c.checked < (c.ok ? 600000 : 30000)) return !!c.ok;
  }
  let ok;
  try {
    const d = await tg(env, "getChatMember", { chat_id: CHANNEL, user_id: Number(tgId) });
    if (d.ok) {
      const st = d.result.status;
      ok = ["creator", "administrator", "member"].includes(st) || (st === "restricted" && d.result.is_member === true);
    } else if (/user not found|PARTICIPANT_ID_INVALID/i.test(d.description || "")) {
      ok = false;
    } else {
      return true; // خطای تنظیمات (مثلاً ربات ادمین نیست) → کاربرها قفل نشن
    }
  } catch (e) { return true; }
  await db.prepare("INSERT INTO members(tg_id,ok,checked) VALUES(?,?,?) ON CONFLICT(tg_id) DO UPDATE SET ok=excluded.ok, checked=excluded.checked")
    .bind(tgId, ok ? 1 : 0, now).run();
  return ok;
}
const JOIN_KB = (token) => ({
  inline_keyboard: [
    [{ text: "📢 عضویت در کانال", url: "https://t.me/" + CHANNEL.slice(1) }],
    ...(token ? [[{ text: "✅ عضو شدم", callback_data: "chk:" + token }]] : []),
  ],
});

/* ---------------- Telegram Mini App ---------------- */
// Only Telegram-signed initData is trusted; initDataUnsafe is never accepted.
async function verifyMiniInitData(raw, token, now = Date.now()) {
  if (typeof raw !== "string" || raw.length > 8192 || !token) return null;
  const params = new URLSearchParams(raw), seen = new Set();
  for (const [key] of params) { if (seen.has(key)) return null; seen.add(key); }
  const hash = params.get("hash"), ts = params.get("auth_date");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash) || !ts || !/^\d{1,12}$/.test(ts)) return null;
  const age = Math.floor(now / 1000) - Number(ts);
  if (age < -30 || age > 86400) return null;
  params.delete("hash");
  const check = [...params.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join("\n");
  const encoder = new TextEncoder();
  const root = await crypto.subtle.importKey("raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const secret = await crypto.subtle.sign("HMAC", root, encoder.encode(token));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signature = Uint8Array.from(hash.match(/../g), h => parseInt(h, 16));
  if (!(await crypto.subtle.verify("HMAC", key, signature, encoder.encode(check)))) return null;
  try {
    const user = JSON.parse(params.get("user") || "null");
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 || user.is_bot) return null;
    return user;
  } catch { return null; }
}
async function miniApi(request, env) {
  if (!env.BOT_TOKEN) return json({ error: "unavailable" }, 503);
  if (Number(request.headers.get("content-length") || 0) > 10000) return json({ error: "invalid" }, 400);
  let body;
  try { const text = await request.text(); if (text.length > 10000) return json({ error: "invalid" }, 400); body = JSON.parse(text); } catch { return json({ error: "invalid" }, 400); }
  if (!body || typeof body !== "object") return json({ error: "invalid" }, 400);
  const user = await verifyMiniInitData(body.initData, env.BOT_TOKEN);
  if (!user) return json({ error: "auth" }, 401, { "Cache-Control": "no-store" });
  const db = await getDB(env), id = String(user.id);
  if (await isBanned(db, id)) return json({ error: "banned" }, 403);
  if (!(await rateOk(db, "mini:" + id, 60, 60000))) return json({ error: "rate" }, 429);
  if (body.action === "summary") {
    const q = await quotaInfo(db, id);
    return json({ name: String(user.first_name || "کاربر").slice(0, 80), username: String(user.username || "").slice(0, 32),
      balance: await walletBalance(db, id), sub: q.sub, sub_until: q.sub_until, remaining: q.remaining, limit: q.limit, bonus: q.bonus || 0, period: q.period }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "locations") {
    const rows = (await db.prepare("SELECT code,level,note,updated FROM location_status ORDER BY code").all()).results || [];
    return json({ locations: rows.map(r => ({ ...r, name: BOT_COUNTRIES.find(c => c.code === r.code)?.name || r.code })) }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "reminder_get") {
    const row = await db.prepare("SELECT days FROM reminder_settings WHERE tg_id=?").bind(id).first();
    const st = await getSettings(db);
    return json({ days: row ? row.days : st.remind_days }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "notification_preferences_get") {
    const row = await db.prepare("SELECT ticket,orders FROM notification_preferences WHERE tg_id=?").bind(id).first();
    return json({ ticket: row ? !!row.ticket : true, orders: row ? !!row.orders : true }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "notification_preferences_save") {
    if (typeof body.ticket !== "boolean" || typeof body.orders !== "boolean") return json({ error: "تنظیم اعلان نامعتبر است" }, 400);
    await db.prepare("INSERT INTO notification_preferences(tg_id,ticket,orders) VALUES(?,?,?) ON CONFLICT(tg_id) DO UPDATE SET ticket=excluded.ticket,orders=excluded.orders").bind(id, Number(body.ticket), Number(body.orders)).run();
    return json({ ok: true }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "reminder_save") {
    if (!Number.isInteger(body.days) || body.days < 0 || body.days > 30) return json({ error: "روز یادآوری باید از ۰ تا ۳۰ باشد" }, 400);
    await db.prepare("INSERT INTO reminder_settings(tg_id,days) VALUES(?,?) ON CONFLICT(tg_id) DO UPDATE SET days=excluded.days").bind(id, body.days).run();
    return json({ ok: true }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "notifications") {
    const notices = (await db.prepare("SELECT id,ts,kind,text FROM mini_notices WHERE tg_id=? ORDER BY id DESC LIMIT 100").bind(id).all()).results || [];
    return json({ notices }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "orders") {
    const orders = (await db.prepare(`SELECT id,product,volume,days,users,amount,status,created,decided,delivered_at,payment_token FROM server_orders WHERE tg_id=? ORDER BY id DESC LIMIT 50`).bind(id).all()).results || [];
    const deliveries = (await db.prepare(`SELECT d.order_id,d.source_message,d.created,d.kind,d.file_name,CASE WHEN d.file_id IS NOT NULL THEN 1 ELSE 0 END downloadable
      FROM server_deliveries d JOIN server_orders o ON o.id=d.order_id WHERE o.tg_id=? ORDER BY d.created DESC LIMIT 200`).bind(id).all()).results || [];
    return json({ orders: orders.map(o => ({ ...o, payment_method: o.payment_token ? "wallet" : "receipt", payment_token: undefined, product_name: SERVER_PRODUCTS[o.product]?.name || o.product, files: deliveries.filter(d => d.order_id === o.id) })) }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "wallet_history") {
    const transactions = (await db.prepare("SELECT id,ts,delta,reason FROM wallet_log WHERE tg_id=? ORDER BY id DESC LIMIT 100").bind(id).all()).results || [];
    return json({ balance: await walletBalance(db, id), transactions }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "tickets") {
    const messages = (await db.prepare(`SELECT t.id ticket_id,t.status,t.category,m.sender,m.text,m.ts FROM tickets t JOIN ticket_msgs m ON m.ticket_id=t.id
      WHERE t.tg_id=? ORDER BY m.id DESC LIMIT 100`).bind(id).all()).results || [];
    return json({ messages: messages.reverse() }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "ticket_send") return miniTicketSend(env, db, user, id, body.text, body.category);
  if (body.action === "config_options") {
    const q = await quotaInfo(db, id);
    return json({ countries: BOT_COUNTRIES.map(c => ({ code: c.code, name: c.name, flag: c.flag, locked: botLocked(q, "r", c.code) })),
      modes: BOT_MODES, roles: BOT_ROLES, dns: BOT_DNS.map(d => ({ label: d.label, value: d.v, locked: botLocked(q, "d", d.v) })),
      mtu: BOT_MTU, unlock: q.unlock, remaining: q.remaining }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "game_profiles") {
    const profiles = (await db.prepare("SELECT name,config,updated FROM game_profiles WHERE tg_id=? ORDER BY updated DESC LIMIT 10").bind(id).all()).results || [];
    return json({ profiles: profiles.flatMap(p => { try { return [{ name: p.name, config: JSON.parse(p.config), updated: p.updated }]; } catch { return []; } }) }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "game_profile_save" || body.action === "game_profile_delete") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 40 || /[\u0000-\u001f]/.test(name)) return json({ error: "نام پروفایل نامعتبر است" }, 400);
    if (body.action === "game_profile_delete") {
      await db.prepare("DELETE FROM game_profiles WHERE tg_id=? AND name=?").bind(id, name).run();
      return json({ ok: true }, 200, { "Cache-Control": "no-store" });
    }
    if (!validMiniConfig(body.config)) return json({ error: "تنظیمات کانفیگ نامعتبر است" }, 400);
    const b = body.config, config = { region: b.region, mode: b.mode, role: b.role, dns: b.dns, mtu: String(b.mtu || ""), name: String(b.name || "").slice(0, 15) };
    const result = await db.prepare(`INSERT INTO game_profiles(tg_id,name,config,updated) SELECT ?,?,?,? WHERE
      (SELECT COUNT(*) FROM game_profiles WHERE tg_id=?) < 10 OR EXISTS(SELECT 1 FROM game_profiles WHERE tg_id=? AND name=?)
      ON CONFLICT(tg_id,name) DO UPDATE SET config=excluded.config,updated=excluded.updated`).bind(id,name,JSON.stringify(config),Date.now(),id,id,name).run();
    if (!result.meta.changes) return json({ error: "حداکثر ۱۰ پروفایل قابل ذخیره است" }, 400);
    return json({ ok: true }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "config_preset_get") {
    const row = await db.prepare("SELECT config FROM mini_config_presets WHERE tg_id=?").bind(id).first();
    let config = null; try { if (row) config = JSON.parse(row.config); } catch {}
    return json({ config }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "config_preset_save") {
    const b = body.config;
    if (!validMiniConfig(b)) return json({ error: "تنظیمات کانفیگ نامعتبر است" }, 400);
    const saved = { region: b.region, mode: b.mode, role: b.role, dns: b.dns, mtu: String(b.mtu || ""), name: String(b.name || "").slice(0, 15) };
    await db.prepare("INSERT INTO mini_config_presets(tg_id,config,updated) VALUES(?,?,?) ON CONFLICT(tg_id) DO UPDATE SET config=excluded.config,updated=excluded.updated").bind(id, JSON.stringify(saved), Date.now()).run();
    return json({ ok: true }, 200, { "Cache-Control": "no-store" });
  }
  if (body.action === "config_create") {
    const b = body.config;
    if (!validMiniConfig(b)) return json({ error: "تنظیمات کانفیگ نامعتبر است" }, 400);
    const r = await issueConfig(env, { tg_id: id, name: String(user.first_name || "").slice(0, 80), username: String(user.username || "").slice(0, 32) }, b,
      { cf: request.cf, ua: request.headers.get("User-Agent") || "telegram-mini", ip: request.headers.get("CF-Connecting-IP") || "" });
    return json(r.body, r.status, { "Cache-Control": "no-store" });
  }
  if (body.action === "delivery_file" || body.action === "delivery_resend") {
    if (!Number.isSafeInteger(body.order_id) || !Number.isSafeInteger(body.message_id) || body.order_id < 1 || body.message_id < 1) return json({ error: "invalid" }, 400);
    const file = await db.prepare(`SELECT d.source_chat,d.source_message,d.kind,d.file_id,d.file_name FROM server_deliveries d JOIN server_orders o ON o.id=d.order_id
      WHERE o.id=? AND o.tg_id=? AND d.source_message=? AND o.status IN ('approved','delivered')`).bind(body.order_id, id, body.message_id).first();
    if (!file) return json({ error: "not_found" }, 404);
    if (!(await rateOk(db, "mini_file:" + id, 20, 60000))) return json({ error: "rate" }, 429);
    if (body.action === "delivery_resend") {
      const sent = await tg(env, "copyMessage", { chat_id: id, from_chat_id: file.source_chat, message_id: file.source_message }).catch(() => null);
      return sent && sent.ok ? json({ ok: true }, 200, { "Cache-Control": "no-store" }) : json({ error: "delivery" }, 502);
    }
    if (!file.file_id || !["document", "photo"].includes(file.kind)) return json({ error: "not_available" }, 404);
    const info = await tg(env, "getFile", { file_id: file.file_id }).catch(() => null);
    const path = info?.result?.file_path;
    if (!info?.ok || !path || !/^[A-Za-z0-9_./-]+$/.test(path) || path.includes("..") || Number(info.result.file_size || 0) > 20 * 1024 * 1024) return json({ error: "not_available" }, 502);
    let remote;
    try { remote = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${path}`, { redirect: "error" }); } catch { return json({ error: "not_available" }, 502); }
    if (!remote.ok) return json({ error: "not_available" }, 502);
    const name = String(file.file_name || "file").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100) || "file";
    return new Response(remote.body, { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
  const allowed = new Set(["config", "configs", "server", "plans", "wallet", "invite", "support"]);
  if (!allowed.has(body.action)) return json({ error: "invalid" }, 400);
  if (!(await rateOk(db, "mini_action:" + id, 12, 60000))) return json({ error: "rate" }, 429);
  // Bot messages, not payments, are initiated here. Existing bot handlers own the purchasing flow.
  await db.prepare("UPDATE bot_state SET awaiting='' WHERE tg_id=? AND awaiting!=''").bind(id).run();
  await db.prepare("DELETE FROM server_drafts WHERE tg_id=? AND stage IN ('volume','days','users')").bind(id).run();
  let result;
  if (body.action === "config") result = await cfgStart(env, db, id, id);
  else if (body.action === "configs") result = await sendMyConfigs(env, db, id, id);
  else if (body.action === "server") result = await sendServerShop(env, id);
  else if (body.action === "plans") result = await sendPlans(env, db, id);
  else if (body.action === "wallet") result = await sendWallet(env, db, id, id, "");
  else if (body.action === "invite") result = await sendInvite(env, db, id, id);
  else result = await tg(env, "sendMessage", { chat_id: id, text: SUPPORT_HELP }).catch(() => null);
  if (!(result === true || (result && result.ok))) return json({ error: "delivery" }, 502);
  return json({ ok: true }, 200, { "Cache-Control": "no-store" });
}

function validMiniConfig(b) {
  return !!b && typeof b === "object" && BOT_COUNTRIES.some(c => c.code === b.region) && Object.hasOwn(BOT_MODES, b.mode) && Object.hasOwn(BOT_ROLES, b.role) && BOT_DNS.some(d => d.v === b.dns) && (b.mtu === "" || (/^[0-9]{3,4}$/.test(String(b.mtu)) && Number(b.mtu) >= 576 && Number(b.mtu) <= 1500));
}
async function notificationEnabled(db, id, kind) {
  const row = await db.prepare("SELECT ticket,orders FROM notification_preferences WHERE tg_id=?").bind(String(id)).first().catch(() => null);
  return !row || !!row[kind];
}
async function recordMiniNotice(db, id, kind, text) {
  await db.prepare("INSERT INTO mini_notices(tg_id,ts,kind,text) VALUES(?,?,?,?)").bind(String(id), Date.now(), kind, String(text).slice(0, 500)).run();
}
async function miniTicketSend(env, db, user, id, raw, rawCategory) {
  const categories = { general: "عمومی", payment: "پرداخت", connection: "اتصال", delivery: "تحویل" };
  const category = rawCategory == null ? "general" : String(rawCategory);
  if (!Object.hasOwn(categories, category)) return json({ error: "موضوع تیکت نامعتبر است" }, 400);
  const text = String(raw || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (!text || text.length > 1000) return json({ error: "متن باید بین ۱ تا ۱۰۰۰ کاراکتر باشد" }, 400);
  if (!adminTgId(env)) return json({ error: "پشتیبانی در دسترس نیست" }, 503);
  const recent = await db.prepare("SELECT COUNT(*) n FROM ticket_msgs m JOIN tickets t ON t.id=m.ticket_id WHERE t.tg_id=? AND m.sender='user' AND m.ts>?").bind(id, Date.now() - TICKET_RATE.win).first();
  if (recent.n >= TICKET_RATE.max) return json({ error: "rate" }, 429);
  const now = Date.now(), name = [user.first_name, user.last_name].filter(Boolean).join(" ").slice(0, 100);
  let ticket = await db.prepare("SELECT id FROM tickets WHERE tg_id=? AND status='open' AND COALESCE(category,'general')=? ORDER BY id DESC LIMIT 1").bind(id, category).first();
  if (!ticket) { const r = await db.prepare("INSERT INTO tickets(tg_id,name,username,status,created,updated,category) VALUES(?,?,?,'open',?,?,?)").bind(id, name, String(user.username || "").slice(0, 32), now, now, category).run(); ticket = { id: r.meta.last_row_id }; }
  const m = await db.prepare("INSERT INTO ticket_msgs(ticket_id,sender,text,ts) VALUES(?,?,?,?)").bind(ticket.id, "user", text, now).run();
  await db.prepare("UPDATE tickets SET updated=? WHERE id=?").bind(now, ticket.id).run();
  const sent = await tg(env, "sendMessage", { chat_id: adminTgId(env), text: `🎫 تیکت #${ticket.id} — ${name || "-"}\n📌 موضوع: ${categories[category]}\n🆔 ${id}\n\n${text}\n\nبرای پاسخ، روی همین پیام Reply کنید یا از پنل پاسخ دهید.` }).catch(() => null);
  if (sent?.ok && sent.result?.message_id) await db.prepare("UPDATE ticket_msgs SET admin_msg_id=? WHERE id=?").bind(sent.result.message_id, m.meta.last_row_id).run();
  return json({ ok: true, notified: !!sent?.ok }, 200, { "Cache-Control": "no-store" });
}

/* ---------------- /api/auth/* ---------------- */
async function authStart(env, request) {
  if (!env.BOT_TOKEN) return json({ error: "BOT_TOKEN تنظیم نشده" }, 500);
  const db = await getDB(env);
  const now = Date.now();
  const ipKey = "auth:" + (await sha(request.headers.get("CF-Connecting-IP") || "none"));
  if (!(await rateOk(db, ipKey, 20, 60000))) return json({ error: "rate", message: "درخواست ورود زیاد شد؛ یک دقیقه صبر کن." }, 429);
  const token = randHex(12);
  await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE created<?").bind(now - 3600000),
    db.prepare("INSERT INTO login_tokens(token,created,verified) VALUES(?,?,0)").bind(token, now),
  ]);
  const bot = await botUsername(env);
  return json({ token, bot, url: `https://t.me/${bot}?start=${token}` });
}

async function authCheck(env, url) {
  const token = url.searchParams.get("token") || "";
  if (!/^[a-f0-9]{24}$/.test(token)) return json({ status: "expired" });
  const db = await getDB(env);
  const now = Date.now();
  const row = await db.prepare("SELECT created,verified,tg_id,name,username FROM login_tokens WHERE token=?").bind(token).first();
  if (!row || now - row.created > TOKEN_MS) return json({ status: "expired" });
  if (!row.verified) return json({ status: "pending" });
  if (row.verified === 2 || (await isBanned(db, row.tg_id))) {
    await db.prepare("DELETE FROM login_tokens WHERE token=?").bind(token).run();
    return json({ status: "banned" });
  }
  const sid = randHex(16);
  await db.batch([
    db.prepare("INSERT INTO sessions(sid,tg_id,name,username,created) VALUES(?,?,?,?,?)").bind(sid, row.tg_id, row.name, row.username, now),
    db.prepare("DELETE FROM login_tokens WHERE token=?").bind(token),
  ]);
  return json({ status: "ok" }, 200, {
    "Set-Cookie": `imrc_sess=${sid}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Lax`,
  });
}

async function verifyLogin(env, db, token, from, chatId) {
  const reply = (t, extra = {}) => tg(env, "sendMessage", { chat_id: chatId, text: t, ...extra }).catch(() => {});
  const tgId = String(from.id);
  if (await isBanned(db, tgId)) {
    await db.prepare("UPDATE login_tokens SET verified=2 WHERE token=?").bind(token).run();
    await reply("⛔ حساب تو مسدود شده و امکان ورود نداری.");
    return;
  }
  if (!(await isMember(env, db, tgId, true))) {
    await reply(`برای ورود باید عضو کانال ${CHANNEL} باشی.\nعضو شو و بعد دکمه‌ی «عضو شدم» رو بزن.`, { reply_markup: JOIN_KB(token) });
    return;
  }
  const name = clean([from.first_name, from.last_name].filter(Boolean).join(" "), 40);
  const username = clean(from.username, 32);
  const res = await db.prepare(
    "UPDATE login_tokens SET verified=1,tg_id=?,name=?,username=? WHERE token=? AND verified=0 AND created>?"
  ).bind(tgId, name, username, token, Date.now() - TOKEN_MS).run();
  const changed = res && res.meta ? res.meta.changes : 1;
  if (changed) await onFirstLogin(env, db, tgId);
  await reply(changed ? "✅ وارد شدی! برگرد به مرورگر." : "⌛ این لینک ورود منقضی شده. دوباره از سایت امتحان کن.");
}

const PENDING_MS = 86400000; // انتخاب پلن/کد تا ۲۴ ساعت معتبره
const fa = (n) => Number(n || 0).toLocaleString("fa-IR");
// ADMIN_TG_ID را trim می‌کنیم: فاصله یا خط جدید بعد از paste در secret باعث می‌شد ادمین شناخته نشه
const adminTgId = (env) => String(env.ADMIN_TG_ID ?? "").trim();
const isAdmin = (env, id) => !!adminTgId(env) && String(id) === adminTgId(env);
// جمع کردن کیبورد ثابت قدیمی؛ منوی اصلی از دکمه‌های داخل پیام استفاده می‌کند.
const HIDE_KB = { remove_keyboard: true };
// متن دکمه‌ها → دستور متناظر (همان مسیر دستورها اجرا می‌شه)
const BUTTON_CMDS = {
  "💳 خرید اشتراک": "/plans",
  "👤 حساب من": "/me",
  "⚡ ساخت کانفیگ": "/config",
  "📂 کانفیگ‌های من": "/configs",
  "🎁 دعوت دوستان": "/invite",
  "🎫 پشتیبانی": "/support",
  "🛠 پنل مدیریت": "/panel",
  "🎫 تیکت‌های باز": "/tickets",
};
// فقط شروع در فهرست کنار کادر پیام؛ دستورهای قبلی همچنان قابل تایپ هستند.
const USER_COMMANDS = [{ command: "start", description: "شروع مجدد و نمایش منو" }];
const SUPPORT_HELP = "🎫 پیامت رو همین‌جا بنویس تا برای پشتیبانی فرستاده بشه. جوابت رو همین‌جا می‌گیری.";
const WELCOME = "🌆 IMRC — NEON MIAMI · GAMING · DNS · VPN\n\nسلام 👋 به پنل IMRC خوش اومدی!\n\n⚡ ساخت کانفیگ رایگان\n💳 خرید اشتراک VIP\n🖥 خرید سرور حجمی و نامحدود\n💼 کیف پول، شارژ و امتیاز\n🎁 خرید هدیه برای دوستان\n🎫 پشتیبانی و تیکت\n\nاز دکمه‌های زیر شروع کن 👇";

async function tgWebhook(request, env) {
  if (!env.TG_WEBHOOK_SECRET || !safeEq(request.headers.get("X-Telegram-Bot-Api-Secret-Token"), env.TG_WEBHOOK_SECRET))
    return new Response("forbidden", { status: 403 });
  let upd;
  try { upd = await request.json(); } catch { return new Response("ok"); }
  const db = await getDB(env);
  // آدرس سایت برای دکمه‌های لینک (PUBLIC_URL اختیاری است؛ وگرنه همون آدرس درخواست تلگرام)
  const origin = (env.PUBLIC_URL || new URL(request.url).origin).replace(/\/$/, "");

  const cq = upd && upd.callback_query;
  if (cq && cq.from) {
    await touchUser(env, db, cq.from).catch(() => {});
    await handleCallback(env, db, cq, origin).catch((e) => console.error("callback", e));
    return new Response("ok");
  }

  const msg = upd && upd.message;
  if (!msg || !msg.from || !msg.chat) return new Response("ok");
  if (msg.chat.type !== "private") return new Response("ok");
  await touchUser(env, db, msg.from).catch(() => {});
  try {
    if (isAdmin(env, msg.from.id) && msg.reply_to_message && await serverDelivery(env, db, msg)) return new Response("ok");
    if (msg.photo) { if (!(await serverReceipt(env, db, msg))) await handleReceipt(env, db, msg); }
    else await handleText(env, db, msg, String(msg.text || "").trim(), origin);
  } catch (e) { console.error("message", e); }
  return new Response("ok");
}

async function touchUser(env, db, from) {
  const r = await db.prepare("INSERT OR IGNORE INTO users(tg_id,created,logged) VALUES(?,?,0)").bind(String(from.id), Date.now()).run();
  if (r.meta && r.meta.changes && !isAdmin(env, from.id)) {
    const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
    await notifyAdmin(env, db, `👤 کاربر جدید در ربات: ${name || "-"}${from.username ? " (@" + from.username + ")" : ""}\n🆔 ${from.id}`);
  }
}

// اعلان به ادمین (اگه تو تنظیمات روشن باشه)
async function notifyAdmin(env, db, text) {
  if (!env.ADMIN_TG_ID) return;
  const st = await getSettings(db);
  if (!st.admin_notify) return;
  await tg(env, "sendMessage", { chat_id: env.ADMIN_TG_ID, text }).catch(() => {});
}

// منوی اصلی داخل چت؛ آدرس پنل با PUBLIC_URL قابل تغییر است.
const PANEL_URL = "https://imrc.adgjl1113337u79.workers.dev";
const UNKNOWN_CMD = "این دستور رو نمی‌شناسم. برای نمایش منو /start رو بزن.";
async function sendMainMenu(env, db, chatId, isAdminUser, text) {
  const panelUrl = (env.PUBLIC_URL || PANEL_URL).replace(/\/$/, "");
  const keyboard = [
    [{ text: "🖥 خرید سرور", callback_data: "menu:server" }],
    [{ text: "⚡ ساخت کانفیگ رایگان", callback_data: "menu:config" }, { text: "💳 خرید اشتراک VIP", callback_data: "menu:plans" }],
    [{ text: "🌐 ورود به پنل", url: panelUrl }, { text: "💼 کیف پول و شارژ", callback_data: "menu:wallet" }],
    [{ text: "👤 حساب من", callback_data: "menu:me" }, { text: "📂 کانفیگ‌های من", callback_data: "menu:configs" }],
    [{ text: "🎁 دعوت دوستان", callback_data: "menu:invite" }, { text: "🎫 پشتیبانی", callback_data: "menu:support" }],
    [{ text: "🎟 کد تخفیف", callback_data: "menu:code" }, { text: "🎁 خرید اشتراک هدیه", callback_data: "menu:gift" }],
    [{ text: "⭐ امتیاز من", callback_data: "menu:points" }],
    [{ text: "✨ مینی‌اپ IMRC", web_app: { url: panelUrl + "/mini" } }],
  ];
  if (isAdminUser) keyboard.push([{ text: "🛠 پنل مدیریت", callback_data: "menu:admin" }, { text: "🎫 تیکت‌های باز", callback_data: "menu:tickets" }]);
  // تلگرام اجازه نمی‌دهد حذف کیبورد و دکمه‌های inline در یک پیام باشند.
  await tg(env, "sendMessage", { chat_id: chatId, text: "🌴 IMRC · یکی از گزینه‌ها رو انتخاب کن 👇", reply_markup: HIDE_KB }).catch(() => {});
  return tg(env, "sendMessage", { chat_id: chatId, text: text || WELCOME, reply_markup: { inline_keyboard: keyboard } }).catch(() => {});
}

// scope ادمین را هم بازنویسی می‌کنیم تا منوی قدیمی باقی نماند.
async function syncBotCommands(env) {
  const a = await tg(env, "setMyCommands", { commands: USER_COMMANDS, scope: { type: "default" } }).catch(() => ({ ok: false }));
  let b = { ok: true };
  if (env.ADMIN_TG_ID) {
    b = await tg(env, "setMyCommands", { commands: USER_COMMANDS, scope: { type: "chat", chat_id: adminTgId(env) } }).catch(() => ({ ok: false }));
  }
  return !!(a.ok && b.ok);
}

// پروفایل ربات: توضیح کامل (قبل از /start نمایش داده می‌شه، ≤۵۱۲ کاراکتر) و توضیح کوتاه (در پروفایل، ≤۱۲۰ کاراکتر)
const BOT_DESCRIPTION = "🌆 IMRC — NEON MIAMI · GAMING · DNS · VPN\n\n⚡ ساخت کانفیگ رایگان\n💳 خرید اشتراک VIP\n🖥 خرید سرور حجمی و نامحدود\n💼 کیف پول، امتیاز و هدیه\n🎫 پشتیبانی آنلاین\n\nبرای شروع /start رو بزن 👇";
const BOT_SHORT_DESCRIPTION = "🌴 IMRC · کانفیگ رایگان، اشتراک VIP، سرور و کیف پول";
async function syncBotProfile(env) {
  const a = await tg(env, "setMyDescription", { description: BOT_DESCRIPTION }).catch(() => ({ ok: false }));
  const b = await tg(env, "setMyShortDescription", { short_description: BOT_SHORT_DESCRIPTION }).catch(() => ({ ok: false }));
  return !!(a.ok && b.ok);
}

/* ---------------- ربات: ساخت کانفیگ (همون امکانات و محدودیت‌های پنل) ---------------- */
// لیست کشورها و پینگ پایه‌ی پنل (Public/index.html → allCountries)
const BOT_COUNTRIES = [
  { code: "tr", name: "ترکیه", flag: "🇹🇷", ping: 38, codm: true },
  { code: "de", name: "آلمان", flag: "🇩🇪", ping: 52, codm: true },
  { code: "ae", name: "امارات", flag: "🇦🇪", ping: 58, codm: true },
  { code: "fr", name: "فرانسه", flag: "🇫🇷", ping: 64, codm: true },
  { code: "jp", name: "ژاپن", flag: "🇯🇵", ping: 45, codm: false },
  { code: "sa", name: "عربستان", flag: "🇸🇦", ping: 68, codm: true },
  { code: "gb", name: "انگلیس", flag: "🇬🇧", ping: 61, codm: true },
  { code: "om", name: "عمان", flag: "🇴🇲", ping: 55, codm: true },
  { code: "kr", name: "کره", flag: "🇰🇷", ping: 48, codm: false },
  { code: "us", name: "آمریکا", flag: "🇺🇸", ping: 130, codm: false },
];
const BOT_MODES = { ranked: "رنکد", br: "بتل‌رویال", mp: "مالتی‌پلیر" };
const BOT_ROLES = { attacker: "Attacker", defender: "Defender", support: "Support" };
// همون گزینه‌های DNS پنل؛ مقدار "" یعنی بدون DNS
const BOT_DNS = [
  { label: "الکترو (پیشنهادی CODM)", v: "10.202.10.10, 78.157.42.101" },
  { label: "Cloudflare Gaming", v: "1.1.1.1, 1.0.0.1" },
  { label: "Google", v: "8.8.8.8, 8.8.4.4" },
  { label: "AdGuard", v: "94.140.14.14, 94.140.15.15" },
  { label: "Quad9", v: "9.9.9.9, 149.112.112.112" },
  { label: "بدون DNS", v: "" },
];
// MTU پنل؛ "" یعنی بدون MTU
const BOT_MTU = [...MTU_PRESETS, ""];
const PERIOD_TXT = { day: "امروز", week: "این هفته", month: "این ماه" };
const CFG_DEFAULT = { r: "", m: "ranked", o: "attacker", d: 0, t: 2, c: "", n: "" };
const CFG_TTL = 86400000;
const KB_TEXTS = new Set([...Object.keys(BUTTON_CMDS), "🎟 کد تخفیف"]);
const SHAMSI_MD = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", { month: "numeric", day: "numeric", timeZone: "Asia/Tehran" });
// نام خودکار همون قالب پنل: IMRC-ماه-روز (شمسی)
function autoName() {
  const p = SHAMSI_MD.formatToParts(new Date());
  return `IMRC-${p.find((x) => x.type === "month").value}-${p.find((x) => x.type === "day").value}`;
}
// همون قاعده‌ی createConfig: کاربر بدون اشتراک فقط کشور و DNS رایگان داره
function botLocked(q, kind, value) {
  if (q.unlock) return false;
  if (kind === "r") return !q.free_countries.split(",").includes(value);
  if (kind === "d") return !!value && !FREE_DNS.includes(value);
  return false;
}
const premiumNote = (what, q) => `${what} مخصوص کاربران اشتراکه.\n\n${q.buy_text}`;

async function cfgLoad(db, tgId) {
  const row = await db.prepare("SELECT draft,awaiting,mid,ts FROM bot_state WHERE tg_id=?").bind(tgId).first();
  if (!row || Date.now() - row.ts > CFG_TTL) return null;
  return { d: JSON.parse(row.draft), awaiting: row.awaiting || "", mid: row.mid || 0 };
}
async function cfgSave(db, tgId, st) {
  await db.prepare("INSERT INTO bot_state(tg_id,draft,awaiting,mid,ts) VALUES(?,?,?,?,?) ON CONFLICT(tg_id) DO UPDATE SET draft=excluded.draft, awaiting=excluded.awaiting, mid=excluded.mid, ts=excluded.ts")
    .bind(tgId, JSON.stringify(st.d), st.awaiting || "", st.mid || 0, Date.now()).run();
}
async function cfgClear(db, tgId) {
  await db.prepare("DELETE FROM bot_state WHERE tg_id=?").bind(tgId).run();
}

function cfgSummary(d) {
  const c = BOT_COUNTRIES.find((x) => x.code === d.r);
  return "⚡ ساخت کانفیگ\n\n" +
    `🌍 کشور: ${c ? c.flag + " " + c.name : "انتخاب نشده"}\n` +
    `🎮 حالت: ${BOT_MODES[d.m]}\n` +
    `🎯 نقش: ${BOT_ROLES[d.o]}\n` +
    `🌐 DNS: ${BOT_DNS[d.d].label}\n` +
    `📶 MTU: ${d.c || BOT_MTU[d.t] || "بدون MTU"}\n` +
    `🏷 نام: ${d.n || "خودکار (IMRC-ماه-روز)"}`;
}

async function cfgView(db, tgId, st, screen) {
  const d = st.d;
  const q = await quotaInfo(db, tgId);
  const back = [{ text: "⬅️ برگشت", callback_data: "cf:b" }];
  const grid = (items) => { const rows = []; for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2)); return rows; };
  if (screen === "country") {
    const items = BOT_COUNTRIES.map((c) => ({
      text: `${c.flag} ${c.name} ~${c.ping}ms${c.codm ? " 🎯" : ""}${botLocked(q, "r", c.code) ? " 🔒" : ""}`,
      callback_data: "cf:r:" + c.code,
    }));
    return { text: "🌍 کشور رو انتخاب کن\n🎯 = مناسب کالاف · 🔒 = مخصوص اشتراک", reply_markup: { inline_keyboard: [...grid(items), back] } };
  }
  if (screen === "mode") {
    const items = Object.entries(BOT_MODES).map(([k, v]) => ({ text: (d.m === k ? "✅ " : "") + v, callback_data: "cf:m:" + k }));
    return { text: "🎮 حالت بازی رو انتخاب کن", reply_markup: { inline_keyboard: [...grid(items), back] } };
  }
  if (screen === "role") {
    const items = Object.entries(BOT_ROLES).map(([k, v]) => ({ text: (d.o === k ? "✅ " : "") + v, callback_data: "cf:o:" + k }));
    return { text: "🎯 نقش رو انتخاب کن", reply_markup: { inline_keyboard: [...grid(items), back] } };
  }
  if (screen === "dns") {
    const items = BOT_DNS.map((x, i) => ({
      text: (d.d === i ? "✅ " : "") + x.label + (botLocked(q, "d", x.v) ? " 🔒" : ""),
      callback_data: "cf:d:" + i,
    }));
    return { text: "🌐 DNS رو انتخاب کن", reply_markup: { inline_keyboard: [...grid(items), back] } };
  }
  if (screen === "mtu") {
    const items = BOT_MTU.map((v, i) => ({ text: (!d.c && d.t === i ? "✅ " : "") + (v || "بدون MTU"), callback_data: "cf:t:" + i }));
    items.push({ text: (d.c ? "✅ " : "") + (d.c ? "MTU " + d.c : "✏️ MTU دلخواه"), callback_data: "cf:s:u" });
    return { text: "📶 MTU رو انتخاب کن\nMTU دلخواه بین ۵۷۶ تا ۱۵۰۰ (برای کاربر بدون اشتراک فقط مقادیر آماده مجازه)", reply_markup: { inline_keyboard: [...grid(items), back] } };
  }
  if (screen === "mtuc") {
    return { text: "📶 عدد MTU دلخواهت رو بفرست (بین ۵۷۶ تا ۱۵۰۰، مثلاً 1300).", reply_markup: { inline_keyboard: [back] } };
  }
  if (screen === "name") {
    return {
      text: "🏷 اسم دلخواهت رو بفرست.\nهمیشه با IMRC شروع می‌شه و حداکثر ۱۵ کاراکتر داره (مثلاً bob → IMRC-bob).",
      reply_markup: { inline_keyboard: [[{ text: "🔄 نام خودکار", callback_data: "cf:n:a" }], back] },
    };
  }
  return {
    text: cfgSummary(d) + "\n\nهر گزینه رو می‌تونی عوض کنی و بعد ✅ بزن.",
    reply_markup: {
      inline_keyboard: [
        [{ text: "🌍 کشور", callback_data: "cf:s:c" }, { text: "🎮 حالت", callback_data: "cf:s:m" }],
        [{ text: "🎯 نقش", callback_data: "cf:s:o" }, { text: "🌐 DNS", callback_data: "cf:s:d" }],
        [{ text: "📶 MTU", callback_data: "cf:s:t" }, { text: "🏷 نام", callback_data: "cf:s:n" }],
        [{ text: "✅ ساخت کانفیگ", callback_data: "cf:go" }],
        [{ text: "❌ انصراف", callback_data: "cf:x" }],
      ],
    },
  };
}

// نمایش یک صفحه‌ی فرم: اگه پیام قبلی باشه ویرایشش می‌کنه، وگرنه پیام تازه می‌فرسته
async function cfgShow(env, db, tgId, chatId, st, screen) {
  const v = await cfgView(db, tgId, st, screen);
  let ok = false;
  if (st.mid) {
    const r = await tg(env, "editMessageText", { chat_id: chatId, message_id: st.mid, text: v.text, reply_markup: v.reply_markup }).catch(() => null);
    ok = !!r && (r.ok || /not modified/i.test(r.description || ""));
  }
  if (!ok) {
    const r = await tg(env, "sendMessage", { chat_id: chatId, text: v.text, reply_markup: v.reply_markup }).catch(() => null);
    st.mid = r && r.ok ? r.result.message_id : 0;
    ok = !!(r && r.ok);
  }
  await cfgSave(db, tgId, st);
  return ok;
}

async function cfgStart(env, db, chatId, tgId) {
  const st = { d: { ...CFG_DEFAULT }, awaiting: "", mid: 0 };
  return cfgShow(env, db, tgId, chatId, st, "country");
}

async function cfgCallback(env, db, cq, data, chatId, answer) {
  const tgId = String(cq.from.id);
  const mid = cq.message ? cq.message.message_id : 0;
  const say = (text) => tg(env, "sendMessage", { chat_id: chatId, text }).catch(() => {});
  if (data === "cf:x") {
    await cfgClear(db, tgId);
    await answer("لغو شد");
    if (mid) await tg(env, "editMessageText", { chat_id: chatId, message_id: mid, text: "❌ ساخت کانفیگ لغو شد." }).catch(() => {});
    return;
  }
  const st = await cfgLoad(db, tgId);
  if (!st) return answer("این فرم منقضی شده؛ دوباره /config رو بفرست.");
  st.mid = mid || st.mid;
  const [, kind, val = ""] = data.split(":");
  if (kind === "go") { await answer("در حال ساخت…"); return cfgCreate(env, db, cq, st, chatId); }
  if (kind === "b") { st.awaiting = ""; await answer(); return cfgShow(env, db, tgId, chatId, st, "settings"); }
  if (kind === "s") {
    const screen = { c: "country", m: "mode", o: "role", d: "dns", t: "mtu", n: "name", u: "mtuc" }[val];
    if (!screen) return answer();
    st.awaiting = screen === "name" ? "name" : screen === "mtuc" ? "mtu" : "";
    await answer();
    return cfgShow(env, db, tgId, chatId, st, screen);
  }
  const q = await quotaInfo(db, tgId);
  if (kind === "r") {
    const c = BOT_COUNTRIES.find((x) => x.code === val);
    if (!c) return answer("کشور نامعتبره");
    if (botLocked(q, "r", c.code)) { await answer("مخصوص اشتراکه"); return say(premiumNote("این کشور", q)); }
    st.d.r = c.code;
  } else if (kind === "m") {
    if (!BOT_MODES[val]) return answer();
    st.d.m = val;
  } else if (kind === "o") {
    if (!BOT_ROLES[val]) return answer();
    st.d.o = val;
  } else if (kind === "d") {
    const i = Number(val);
    if (!BOT_DNS[i]) return answer();
    if (botLocked(q, "d", BOT_DNS[i].v)) { await answer("مخصوص اشتراکه"); return say(premiumNote("این DNS", q)); }
    st.d.d = i;
  } else if (kind === "t") {
    const i = Number(val);
    if (!(i >= 0 && i < BOT_MTU.length)) return answer();
    st.d.t = i;
    st.d.c = "";
  } else if (kind === "n") {
    if (val !== "a") return answer();
    st.d.n = "";
  } else {
    return answer();
  }
  st.awaiting = "";
  await answer();
  return cfgShow(env, db, tgId, chatId, st, "settings");
}

// ارسال فایل .conf به‌صورت سند تلگرام (multipart)
async function tgDocument(env, chatId, filename, content, caption) {
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  if (caption) fd.append("caption", caption.slice(0, 1000));
  fd.append("document", new Blob([content], { type: "application/octet-stream" }), filename);
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: fd });
  return r.json();
}

async function cfgCreate(env, db, cq, st, chatId) {
  const from = cq.from, tgId = String(from.id), d = st.d;
  const say = (text) => tg(env, "sendMessage", { chat_id: chatId, text }).catch(() => {});
  if (!d.r) return say("اول کشور رو انتخاب کن.");
  const sess = { tg_id: tgId, name: [from.first_name, from.last_name].filter(Boolean).join(" "), username: from.username || "" };
  // همون مسیر و همون کنترل‌های پنل (عضویت، نرخ، سهمیه، پلن، ثبت اتمیک)
  const res = await issueConfig(env, sess, { region: d.r, dns: BOT_DNS[d.d].v, mtu: d.c || BOT_MTU[d.t] || "", mode: d.m, role: d.o, name: d.n || autoName() }, { cf: null, ua: "telegram-bot", ip: "tg:" + tgId });
  if (res.status !== 200) return say(res.body.message || "⚠️ " + (res.body.error || "خطا در ساخت کانفیگ"));
  const b = res.body;
  const c = BOT_COUNTRIES.find((x) => x.code === d.r);
  const caption = `✅ کانفیگ ساخته شد: ${b.name}\n🌍 ${c ? c.flag + " " + c.name : d.r.toUpperCase()} • 🎮 ${BOT_MODES[d.m]} • 🎯 ${BOT_ROLES[d.o]}\n🧮 ${fa(b.used)} از ${fa(b.limit)} کانفیگ ${PERIOD_TXT[b.period] || ""} • باقی‌مانده ${fa(b.remaining)}`;
  await tgDocument(env, chatId, `${b.name}_${d.r}.conf`, b.config, caption).catch(() => null);
  await cfgClear(db, tgId);
  if (st.mid) await tg(env, "editMessageText", { chat_id: chatId, message_id: st.mid, text: "✅ کانفیگ ساخته شد و فرستاده شد.\nبرای ساخت دوباره /config رو بفرست." }).catch(() => {});
}

// کانفیگ‌های اخیر همین کاربر (همون منبع تاریخچه‌ی پنل)
async function sendMyConfigs(env, db, chatId, tgId) {
  const vid = "tg" + tgId.replace(/[^0-9]/g, "");
  const rows = (await db.prepare(
    `SELECT e.id,e.ts,e.region,e.mode,e.name,f.id AS file_id FROM events e
     LEFT JOIN config_files f ON f.event_id=e.id AND f.expires>?
     WHERE e.vid=? AND e.type='config' ORDER BY e.ts DESC, e.id DESC LIMIT 10`
  ).bind(Date.now(), vid).all()).results || [];
  if (!rows.length) return tg(env, "sendMessage", { chat_id: chatId, text: "هنوز کانفیگی نساختی. برای ساخت، /config رو بفرست." }).catch(() => {});
  const lines = rows.map((r, i) => {
    const c = BOT_COUNTRIES.find((x) => x.code === r.region);
    const day = new Date(r.ts).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
    return `${fa(i + 1)}. ${r.name || "-"} — ${c ? c.flag + " " + c.name : String(r.region || "").toUpperCase()} — ${BOT_MODES[r.mode] || r.mode} — ${day}`;
  });
  // دکمه‌ی 📥 برای کانفیگ‌هایی که فایلشون هنوز ۳۰ روزه نشده
  const btns = [];
  rows.forEach((r, i) => { if (r.file_id) btns.push({ text: `📥 ${fa(i + 1)}`, callback_data: "cff:" + r.file_id }); });
  const kb = [];
  for (let i = 0; i < btns.length; i += 5) kb.push(btns.slice(i, i + 5));
  const note = btns.length ? "\n\n📥 = فایل کانفیگ تا ۳۰ روز بعد از ساخت در دسترسه؛ با زدن دکمه دوباره برات فرستاده می‌شه." : "";
  return tg(env, "sendMessage", { chat_id: chatId, text: `📂 کانفیگ‌های تو (آخرین ${fa(rows.length)}):\n\n${lines.join("\n")}${note}`, reply_markup: kb.length ? { inline_keyboard: kb } : undefined }).catch(() => {});
}

// ارسال دوباره‌ی فایل ذخیره‌شده؛ فقط برای صاحب فایل و تا ۳۰ روز
async function sendStoredConfig(env, db, cq, id, chatId, answer) {
  const row = await db.prepare("SELECT name,region,body FROM config_files WHERE id=? AND tg_id=? AND expires>?")
    .bind(id, String(cq.from.id), Date.now()).first();
  if (!row) return answer("این فایل دیگه موجود نیست (بیش از ۳۰ روز گذشته).");
  await answer("در حال ارسال فایل…");
  return tgDocument(env, chatId, safeFileName(row.name, row.region), row.body, "📥 فایل کانفیگ ذخیره‌شده").catch(() => null);
}

async function handleText(env, db, msg, text, origin) {
  const chatId = msg.chat.id, from = msg.from, tgId = String(from.id);
  const reply = (t, extra = {}) => tg(env, "sendMessage", { chat_id: chatId, text: t, ...extra }).catch(() => {});
  if (text && !text.startsWith("/") && !KB_TEXTS.has(text) && await serverInput(env, db, msg, text)) return;
  // فرم ساخت کانفیگ: اگه منتظر اسم باشیم و پیام عادی باشه، همون پیام اسمه؛ دستور یا دکمه یعنی فرم رو ول کرده
  if (text.startsWith("/") || KB_TEXTS.has(text)) {
    await db.prepare("DELETE FROM server_drafts WHERE tg_id=? AND stage IN ('volume','days','users')").bind(tgId).run();
    await db.prepare("UPDATE bot_state SET awaiting='' WHERE tg_id=? AND awaiting!=''").bind(tgId).run().catch(() => {});
  } else if (text) {
    const cst = await cfgLoad(db, tgId).catch(() => null);
    if (cst && cst.awaiting === "name") {
      const n = imrcName(text);
      cst.d.n = n === "IMRC" ? "" : n;
      cst.awaiting = "";
      return cfgShow(env, db, tgId, chatId, cst, "settings");
    }
    if (cst && cst.awaiting === "mtu") {
      const t = text.trim();
      const n = Number(t);
      if (!/^\d+$/.test(t) || n < 576 || n > 1500) return reply("⚠️ عدد MTU باید بین ۵۷۶ تا ۱۵۰۰ باشه. دوباره بفرست.");
      cst.awaiting = "";
      const q = await quotaInfo(db, tgId);
      if (!q.unlock && !MTU_PRESETS.includes(String(n))) {
        await reply(premiumNote("این MTU دلخواه", q));
        return cfgShow(env, db, tgId, chatId, cst, "settings");
      }
      cst.d.c = String(n);
      return cfgShow(env, db, tgId, chatId, cst, "settings");
    }
  }
  // دکمه‌های کیبورد ثابت → همان دستورها
  // دکمه‌ی کیبورد قدیمی: کیبورد جمع می‌شه و همون دستور اجرا می‌شه
  if (BUTTON_CMDS[text]) {
    await reply("⌨️ کیبورد قدیمی جمع شد. برای نمایش منو /start رو بزن.", { reply_markup: HIDE_KB });
    text = BUTTON_CMDS[text];
  }
  if (text === "🎟 کد تخفیف") return reply("برای ثبت کد تخفیف، این‌طور بفرست:\n/code کد_تخفیف");
  // ادمین روی اعلان یک تیکت Reply کنه → پاسخ به کاربر
  if (isAdmin(env, from.id) && msg.reply_to_message && text && await adminReplyFromTelegram(env, db, msg, text)) return;
  let m = text.match(/^\/start\s+([a-f0-9]{24})$/);
  if (m) return verifyLogin(env, db, m[1], from, chatId);
  m = text.match(/^\/start\s+adm_([a-f0-9]{24})$/);
  if (m) return verifyAdminLogin(env, db, m[1], from, chatId);
  m = text.match(/^\/start\s+ref_(\d{3,20})$/);
  if (m) {
    await recordReferral(db, tgId, m[1]).catch(() => {});
    return sendMainMenu(env, db, chatId, isAdmin(env, from.id), await welcomeText(db));
  }
  if (/^\/start(\s|$)/.test(text)) {
    return sendMainMenu(env, db, chatId, isAdmin(env, from.id), await welcomeText(db));
  }
  if (/^\/menu(@\S+)?(\s|$)/i.test(text)) return sendMainMenu(env, db, chatId, isAdmin(env, from.id), null);
  if (/^\/plans(\s|$)/.test(text)) return sendPlans(env, db, chatId);
  m = text.match(/^\/gift(?:@\S+)?\s+(\d{3,20})\s*$/i);
  if (m) return giftStart(env, db, tgId, m[1]);
  if (/^\/gift(?:@\S+)?\s*$/i.test(text)) return reply("🎁 برای خرید هدیه جدید، شناسه عددی دریافت‌کننده را بفرست: /gift 123456789\nگیرنده باید قبلاً ربات را شروع کرده باشد. پرداخت فقط با کیف پول است.");
  if (/^\/gifts(?:@\S+)?\s*$/i.test(text)) return giftList(env, db, tgId);
  if (/^\/points(?:@\S+)?\s*$/i.test(text)) return sendPoints(env, db, chatId, tgId);
  if (/^\/server(@\S+)?(\s|$)/i.test(text)) return sendServerShop(env, chatId);
  m = text.match(/^\/wallet(?:@\S+)?(?:\s+([\s\S]+))?$/i);
  if (m) return sendWallet(env, db, chatId, tgId, (m[1] || "").trim());
  if (/^\/config(@\S+)?(\s|$)/i.test(text)) return cfgStart(env, db, chatId, tgId);
  if (/^\/configs(@\S+)?(\s|$)/i.test(text)) return sendMyConfigs(env, db, chatId, tgId);
  if (/^\/invite(\s|$)/.test(text)) return sendInvite(env, db, chatId, tgId);
  m = text.match(/^\/code(?:\s+(\S+))?$/i);
  if (m) return applyCode(env, db, chatId, tgId, m[1] || "");
  if (/^\/support(\s|$)/.test(text)) return reply(SUPPORT_HELP);
  // /id: آی‌دی عددی تلگرام خودت رو نشون می‌ده (برای تنظیم ADMIN_TG_ID)
  if (/^\/(id|myid)(@\S+)?(\s|$)/i.test(text)) {
    return reply(`🆔 آی‌دی عددی تو: ${tgId}\n` + (isAdmin(env, from.id)
      ? "✅ این آی‌دی با ADMIN_TG_ID یکیه؛ تو ادمینی."
      : "ℹ️ اگه این حساب ادمینه، این عدد رو (فقط عدد، بدون @ و فاصله) توی ADMIN_TG_ID بذار و دوباره امتحان کن."));
  }
  if (/^\/me(@\S+)?(\s|$)/i.test(text)) return sendMyStatus(env, db, chatId, tgId);
  m = text.match(/^\/health(?:@\S+)?\s+([a-z]{2})\s+(ok|degraded|down)(?:\s+([\s\S]{1,200}))?\s*$/i);
  if (m) {
    if (!isAdmin(env, from.id)) return reply(NOT_ADMIN);
    const code = m[1].toLowerCase(), level = m[2].toLowerCase();
    if (!BOT_COUNTRIES.some(c => c.code === code)) return reply("لوکیشن نامعتبر است.");
    const note = String(m[3] || "").trim().slice(0, 200);
    await db.prepare("INSERT INTO location_status(code,level,note,updated) VALUES(?,?,?,?) ON CONFLICT(code) DO UPDATE SET level=excluded.level,note=excluded.note,updated=excluded.updated").bind(code, level, note, Date.now()).run();
    await audit(db, "tg:" + tgId, "location_status", code, level);
    return reply("✅ وضعیت دستی لوکیشن ذخیره شد. این وضعیت تست زنده نیست.");
  }
  m = text.match(/^\/dm(?:@\S+)?\s+(\d{3,20})\s+([\s\S]+)$/i);
  if (m) {
    if (!isAdmin(env, from.id)) return reply(NOT_ADMIN);
    const result = await sendDirectUserMessage(env, db, m[1], m[2], "tg:" + tgId);
    return reply(result.ok ? "✅ پیام اختصاصی ارسال شد." : "⚠️ " + result.error);
  }
  m = text.match(/^\/user(?:@\S+)?\s+(\d{3,20})\s*$/i);
  if (m) return isAdmin(env, from.id) ? adminBotUser(env, db, chatId, m[1]) : reply(NOT_ADMIN);
  if (/^\/(panel|admin)(@\S+)?(\s|$)/i.test(text)) return isAdmin(env, from.id) ? adminPanelMenu(env, db, chatId, origin) : reply(NOT_ADMIN);
  m = text.match(/^\/tickets(?:@\S+)?(?:\s+(open|closed|all))?\s*$/i);
  if (m) {
    if (!isAdmin(env, from.id)) return reply(NOT_ADMIN);
    const code = { open: "o", closed: "c", all: "a" }[(m[1] || "open").toLowerCase()];
    return ticketsList(env, db, chatId, code);
  }
  m = text.match(/^\/reply(?:@\S+)?\s+(\d{1,12})\s+([\s\S]+)$/i);
  if (m) {
    if (!isAdmin(env, from.id)) return reply(NOT_ADMIN);
    const body = m[2].trim().slice(0, 3500);
    if (!body) return reply("متن پاسخ خالیه. مثال: /reply 12 سلام");
    const res = await ticketReply(env, db, Number(m[1]), body);
    return reply(res.error ? "⚠️ " + res.error
      : res.delivered ? `✅ پاسخ برای تیکت #${m[1]} فرستاده شد.`
      : "⚠️ پاسخ ذخیره شد ولی به کاربر نرسید (احتمالاً ربات رو بلاک کرده).");
  }
  if (!text || text.startsWith("/")) return reply(UNKNOWN_CMD);
  if (isAdmin(env, from.id)) return reply("برای پاسخ به یک تیکت، روی اعلان همون تیکت Reply کن یا از پنل استفاده کن.");
  return supportMessage(env, db, msg, text);
}

async function handleCallback(env, db, cq, origin) {
  const answer = (text = "") => tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text }).catch(() => {});
  const data = String(cq.data || "");
  const chatId = cq.message && cq.message.chat ? cq.message.chat.id : cq.from.id;
  const chk = data.match(/^chk:([a-f0-9]{24})$/);
  if (chk) {
    await answer();
    return verifyLogin(env, db, chk[1], cq.from, cq.from.id);
  }
  const giftChoice = data.match(/^gf:s:([a-f0-9]{16}):([a-z0-9_]{1,16})$/);
  if (giftChoice) { await answer(); return giftChoose(env, db, String(cq.from.id), giftChoice[1], giftChoice[2]); }
  const giftAction = data.match(/^gf:([par]):([a-f0-9]{16})$/);
  if (giftAction) { await answer(); return giftAction[1] === "p" ? giftPay(env, db, String(cq.from.id), giftAction[2]) : giftDecide(env, db, String(cq.from.id), giftAction[2], giftAction[1] === "a"); }
  const serverSelect = data.match(/^sv:([a-z]+)$/);
  if (serverSelect) { await answer(); return serverChoose(env, db, chatId, String(cq.from.id), serverSelect[1]); }
  const serverUsers = data.match(/^su:([a-f0-9]{16}):([123])$/);
  if (serverUsers) { await answer(); return serverChooseUsers(env, db, chatId, String(cq.from.id), serverUsers[1], Number(serverUsers[2])); }
  const walletPayment = data.match(/^wp:([a-f0-9]{16})$/);
  if (walletPayment) { await answer(); return payWallet(env, db, chatId, String(cq.from.id), walletPayment[1]); }
  const adminAction = data.match(/^ad:(stats|users|orders|order|user):(\d{1,20})?$/);
  if (adminAction) {
    if (!isAdmin(env, cq.from.id)) return answer("⛔ فقط ادمین");
    await answer();
    return adminBotAction(env, db, chatId, adminAction[1], adminAction[2]);
  }
  const serverDecision = data.match(/^sd:([ard]):(\d{1,12})$/);
  if (serverDecision) return serverDecide(env, db, cq, Number(serverDecision[2]), serverDecision[1], answer);
  if (data.startsWith("menu:")) {
    await db.prepare("DELETE FROM server_drafts WHERE tg_id=? AND stage IN ('volume','days','users')").bind(String(cq.from.id)).run();
    await db.prepare("UPDATE bot_state SET awaiting='' WHERE tg_id=? AND awaiting!=''").bind(String(cq.from.id)).run().catch(() => {});
  }
  if (data === "menu:server") { await answer(); return sendServerShop(env, chatId); }
  if (data === "menu:configs") { await answer(); return sendMyConfigs(env, db, chatId, String(cq.from.id)); }
  if (data === "menu:points") { await answer(); return sendPoints(env, db, chatId, String(cq.from.id)); }
  if (data === "pts:r") { await answer("در حال تبدیل…"); return pointsRedeem(env, db, chatId, String(cq.from.id)); }
  if (data === "menu:gift") { await answer(); return tg(env, "sendMessage", { chat_id: cq.from.id, text: "🎁 برای خرید اشتراک جدید برای دوستت بفرست: /gift شناسه_عددی\nگیرنده باید قبلاً ربات را شروع کرده باشد. پرداخت از کیف پول است؛ هدیه تا تأیید گیرنده فعال نمی‌شود. فهرست هدایا: /gifts" }).catch(() => {}); }
  if (data === "menu:code") { await answer(); return tg(env, "sendMessage", { chat_id: chatId, text: "برای ثبت کد تخفیف بفرست:\n/code کد_تخفیف" }).catch(() => {}); }
  if (data === "menu:admin" || data === "menu:tickets") {
    if (!isAdmin(env, cq.from.id)) return answer("⛔ فقط ادمین");
    await answer();
    return data === "menu:admin" ? adminPanelMenu(env, db, chatId, origin) : ticketsList(env, db, chatId, "o");
  }
  if (data === "menu:plans") { await answer(); return sendPlans(env, db, chatId); }
  if (data === "menu:invite") { await answer(); return sendInvite(env, db, chatId, String(cq.from.id)); }
  if (data === "menu:support") { await answer(); return tg(env, "sendMessage", { chat_id: chatId, text: SUPPORT_HELP }).catch(() => {}); }
  const buy = data.match(/^buy:([a-z0-9_]{1,16})$/);
  if (buy) { await answer(); return choosePlan(env, db, chatId, String(cq.from.id), buy[1]); }
  const wal = data.match(/^wal:([01])$/);
  if (wal) { await answer("پرداخت ترکیبی غیرفعال است؛ دوباره پلن را انتخاب کنید."); return; }
  const wc = data.match(/^wc:(\d{4,9})$/);
  if (wc) { await answer(); return startTopup(env, db, chatId, String(cq.from.id), Number(wc[1])); }
  if (data === "menu:wallet") { await answer(); return sendWallet(env, db, chatId, String(cq.from.id), ""); }
  const dec = data.match(/^(rc|rj|rw):(\d{1,12})(?::([a-z0-9_]{1,16}))?$/);
  if (dec) return adminDecide(env, db, cq, dec[1], Number(dec[2]), dec[3] || "", answer);
  if (data === "menu:me") { await answer(); return sendMyStatus(env, db, chatId, String(cq.from.id)); }
  if (data === "menu:config") { await answer(); return cfgStart(env, db, chatId, String(cq.from.id)); }
  const cff = data.match(/^cff:(\d{1,12})$/);
  if (cff) return sendStoredConfig(env, db, cq, Number(cff[1]), chatId, answer);
  if (data.startsWith("cf:")) return cfgCallback(env, db, cq, data, chatId, answer);
  const tkl = data.match(/^tk:l:([oca])$/);
  if (tkl) {
    if (!isAdmin(env, cq.from.id)) return answer("⛔ فقط ادمین");
    await answer();
    return ticketsList(env, db, chatId, tkl[1]);
  }
  const tkv = data.match(/^tk:([vcoqs]):(\d{1,12})(?::(\d))?$/);
  if (tkv) {
    if (!isAdmin(env, cq.from.id)) return answer("⛔ فقط ادمین");
    const act = tkv[1], id = Number(tkv[2]);
    if (act === "v") { await answer(); return ticketView(env, db, chatId, id); }
    if (act === "c" || act === "o") {
      const ok = await ticketSetStatus(env, db, id, act === "c" ? "closed" : "open", "bot");
      await answer(ok ? (act === "c" ? "بسته شد" : "دوباره باز شد") : "تیکت پیدا نشد");
      return ticketView(env, db, chatId, id);
    }
    if (act === "q") { await answer(); return quickReplyMenu(env, chatId, id); }
    const i = Number(tkv[3]);
    if (!QUICK_REPLIES[i]) return answer("گزینه‌ی نامعتبر");
    const res = await ticketReply(env, db, id, QUICK_REPLIES[i]);
    await answer(res.error ? res.error : res.delivered ? "ارسال شد" : "ذخیره شد؛ به کاربر نرسید");
    return ticketView(env, db, chatId, id);
  }
  await answer();
}

/* ---------------- ربات: پنل ادمین، تیکت‌ها و حساب کاربر ---------------- */
const NOT_ADMIN = "⛔ این دستور فقط برای ادمین پنله.";
const TICKET_IDLE_MS = 72 * 3600000; // ادمین جواب داده و کاربر ۷۲ ساعت جواب نداده → تیکت بسته می‌شه
const QUICK_REPLIES = [
  "سلام 🌷 پیامت رو دیدم و دارم بررسی می‌کنم. به‌زودی جواب می‌دم.",
  "برای ساخت کانفیگ، از سایت وارد شو و از بخش ساخت استفاده کن. اگه خطا گرفتی، متنش رو همین‌جا بفرست.",
  "پرداختت رو بررسی کردم. اگه اشتراکت هنوز فعال نشده، رسید پرداخت رو همین‌جا بفرست.",
  "آیا مشکلت برطرف شد؟ اگه بله، این تیکت رو می‌بندم. اگه نه، همین‌جا بنویس.",
  "ممنون از صبرت. هر وقت سوالی داشتی دوباره همین‌جا بنویس.",
];

// پنل ادمین: لینک پنل + لینک ورود خودکار یک‌بار مصرف (توکن مثل ورود با تلگرام، ۱۰ دقیقه)
async function adminPanelMenu(env, db, chatId, origin) {
  const now = Date.now(), t = randHex(12);
  await db.batch([
    db.prepare("DELETE FROM admin_tokens WHERE created<?").bind(now - 3600000),
    db.prepare("INSERT INTO admin_tokens(token,created,verified) VALUES(?,?,1)").bind(t, now),
  ]);
  const open = await db.prepare("SELECT COUNT(*) n FROM tickets WHERE status='open'").first();
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: `🛠 پنل مدیریت IMRC\n🎫 تیکت‌های باز: ${fa(open ? open.n : 0)}\n\nلینک «ورود خودکار» یک‌بار مصرفه و ۱۰ دقیقه اعتبار داره.`,
    reply_markup: { inline_keyboard: [
      [{ text: "🖥 باز کردن پنل", url: origin + "/admin.html" }],
      [{ text: "🔐 ورود خودکار به پنل", url: origin + "/api/admin/tg/auto?t=" + t }],
      [{ text: "📊 آمار مدیریت", callback_data: "ad:stats:" }, { text: "👥 کاربران", callback_data: "ad:users:" }],
      [{ text: "🛒 سفارش‌های سرور", callback_data: "ad:orders:" }],
      [{ text: "🎫 تیکت‌های باز", callback_data: "tk:l:o" }],
    ] },
  }).catch(() => {});
}

// ابزار مدیریت در ربات؛ هر ورودی و callback قبل از رسیدن به این توابع ادمین را کنترل می‌کند.
async function adminBotAction(env, db, chatId, action, arg) {
  if (action === "stats") {
    const [users, tickets, receipts, orders, subs] = await db.batch([
      db.prepare("SELECT COUNT(*) n FROM users"), db.prepare("SELECT COUNT(*) n FROM tickets WHERE status='open'"),
      db.prepare("SELECT COUNT(*) n FROM receipts WHERE status='pending'"),
      db.prepare("SELECT COUNT(*) n FROM server_orders WHERE status IN ('pending','approved')"),
      db.prepare("SELECT COUNT(*) n FROM subs WHERE until>?").bind(Date.now()),
    ]);
    const n = x => (x.results && x.results[0] ? x.results[0].n : 0);
    return tg(env, "sendMessage", { chat_id: chatId, text: `📊 آمار مدیریت\n👥 کاربران: ${fa(n(users))}\n⭐ اشتراک فعال: ${fa(n(subs))}\n🎫 تیکت باز: ${fa(n(tickets))}\n🧾 رسید در انتظار: ${fa(n(receipts))}\n🛒 سفارش سرور باز: ${fa(n(orders))}` });
  }
  if (action === "users") {
    const rows = (await db.prepare("SELECT tg_id FROM users ORDER BY created DESC LIMIT 10").all()).results || [];
    return tg(env, "sendMessage", { chat_id: chatId, text: "👥 آخرین کاربران؛ برای جستجوی شناسه عددی هم بفرستید:\n/user 123456789",
      reply_markup: { inline_keyboard: rows.map(r => [{ text: `👤 ${r.tg_id}`, callback_data: `ad:user:${r.tg_id}` }]) } });
  }
  if (action === "user") return adminBotUser(env, db, chatId, arg);
  if (action === "orders") {
    const rows = (await db.prepare("SELECT id,tg_id,product,amount,status FROM server_orders WHERE status IN ('pending','approved') ORDER BY id DESC LIMIT 15").all()).results || [];
    return tg(env, "sendMessage", { chat_id: chatId, text: rows.length ? "🛒 سفارش‌های باز سرور (۱۵ مورد اخیر):" : "🛒 سفارش باز سرور وجود ندارد.",
      reply_markup: { inline_keyboard: rows.map(r => [{ text: `#${r.id} • ${SERVER_PRODUCTS[r.product]?.name || r.product} • ${r.status === 'approved' ? 'آماده تحویل' : 'بررسی رسید'}`, callback_data: `ad:order:${r.id}` }]) } });
  }
  if (action === "order") {
    const o = await db.prepare("SELECT * FROM server_orders WHERE id=?").bind(Number(arg)).first();
    if (!o) return tg(env, "sendMessage", { chat_id: chatId, text: "سفارش پیدا نشد." });
    let note = o.status === 'approved' ? "✅ آماده تحویل" : o.status === 'pending' ? "⏳ در انتظار تأیید رسید" : o.status;
    if (o.status === 'approved' && !o.admin_msg_id && o.payment_token) note += (await sendWalletOrderToAdmin(env, db, o)) ? "\nپیام تحویل دوباره ارسال شد." : "\n⚠️ ارسال پیام تحویل ناموفق بود؛ دوباره تلاش کنید.";
    return tg(env, "sendMessage", { chat_id: chatId, text: `🛒 سفارش #${o.id}\n🆔 مشتری: ${o.tg_id}\n${serverDetails(o)}\nوضعیت: ${note}\n\nبرای رسیدهای کارت‌به‌کارت از پیام رسید اولیه استفاده کنید.` });
  }
}
async function adminBotUser(env, db, chatId, id) {
  if (!/^\d{3,20}$/.test(String(id))) return;
  const u = await db.prepare("SELECT tg_id,created FROM users WHERE tg_id=?").bind(String(id)).first();
  if (!u) return tg(env, "sendMessage", { chat_id: chatId, text: "کاربر پیدا نشد." });
  const sub = await db.prepare("SELECT until FROM subs WHERE tg_id=?").bind(String(id)).first();
  const ban = await db.prepare("SELECT reason FROM bans WHERE tg_id=?").bind(String(id)).first();
  const balance = await walletBalance(db, id);
  const expiry = sub && sub.until > Date.now() ? new Date(sub.until).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" }) : "غیرفعال";
  return tg(env, "sendMessage", { chat_id: chatId, text: `👤 کاربر ${id}\n⭐ اشتراک: ${expiry}\n💼 موجودی: ${fa(balance)} تومان\n🚫 وضعیت: ${ban ? "مسدود" : "فعال"}\n\nبرای ارسال پیام اختصاصی بنویسید:\n/dm ${id} متن پیام\n\nبرای تغییر موجودی، اشتراک یا وضعیت از پنل وب استفاده کنید.` });
}

// ارسال به یک کاربر شناخته‌شده؛ متن محرمانه در گزارش فعالیت ثبت نمی‌شود.
async function sendDirectUserMessage(env, db, id, raw, actor) {
  const text = String(raw || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (!/^\d{3,20}$/.test(String(id)) || !text || text.length > 3500) return { ok: false, error: "شناسه یا متن پیام نامعتبر است (حداکثر ۳۵۰۰ کاراکتر)." };
  if (!env.BOT_TOKEN) return { ok: false, error: "توکن ربات تنظیم نشده است." };
  const user = await db.prepare("SELECT tg_id FROM users WHERE tg_id=?").bind(String(id)).first();
  if (!user) return { ok: false, error: "کاربر در سامانه پیدا نشد." };
  if (!(await rateOk(db, "admin_direct:" + actor, 30, 60000))) return { ok: false, error: "تعداد پیام زیاد است؛ کمی صبر کنید." };
  const result = await tg(env, "sendMessage", { chat_id: String(id), text }).catch(() => null);
  await audit(db, actor, result?.ok ? "direct_message" : "direct_message_failed", String(id), "پیام اختصاصی").catch(() => {});
  return result?.ok ? { ok: true } : { ok: false, error: "پیام به کاربر نرسید؛ ممکن است ربات را مسدود کرده باشد." };
}
async function adminDirectMessage(request, env) {
  let b; try { b = await request.json(); } catch { return json({ error: "ورودی نامعتبر" }, 400); }
  if (!b || typeof b.text !== "string" || typeof b.tg_id !== "string") return json({ error: "ورودی نامعتبر" }, 400);
  const result = await sendDirectUserMessage(env, await getDB(env), b.tg_id, b.text, "admin");
  return result.ok ? json(result) : json({ error: result.error }, 400);
}

// GET /api/admin/tg/auto?t=…  → سشن ادمین + هدایت به پنل (فقط توکنی که ربات برای ADMIN_TG_ID ساخته)
async function adminTgAuto(env, url) {
  const token = url.searchParams.get("t") || "";
  const fail = (msg) => new Response(msg, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  if (!/^[a-f0-9]{24}$/.test(token)) return fail("لینک معتبر نیست.");
  const db = await getDB(env);
  const now = Date.now();
  const del = await db.prepare("DELETE FROM admin_tokens WHERE token=? AND verified=1 AND created>?")
    .bind(token, now - TOKEN_MS).run();
  if (!(del.meta && del.meta.changes)) return fail("این لینک منقضی شده یا قبلاً استفاده شده. دوباره /panel رو در ربات بزن.");
  const sid = randHex(16);
  await db.batch([
    db.prepare("INSERT INTO admin_sessions(sid,created) VALUES(?,?)").bind(sid, now),
    db.prepare("DELETE FROM admin_sessions WHERE created<?").bind(now - ADMIN_SESSION_MS),
  ]);
  await audit(db, "admin", "login_bot", "", "ورود خودکار از ربات");
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/admin.html",
      "Set-Cookie": `imrc_admin=${sid}; Path=/; Max-Age=${ADMIN_SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Strict`,
    },
  });
}

// لیست تیکت‌ها: mode = o (باز) | c (بسته) | a (همه)
async function ticketsList(env, db, chatId, mode) {
  const where = mode === "c" ? "t.status='closed'" : mode === "a" ? "1=1" : "t.status='open'";
  const rows = (await db.prepare(`SELECT t.id,t.name,t.status,
      (SELECT text FROM ticket_msgs m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) last
    FROM tickets t WHERE ${where} ORDER BY t.updated DESC LIMIT 10`).all()).results || [];
  const label = mode === "c" ? "بسته" : mode === "a" ? "همه" : "باز";
  const kb = rows.map((t) => [{ text: `#${t.id} ${t.name || "-"}: ${String(t.last || "").slice(0, 28)}`, callback_data: "tk:v:" + t.id }]);
  kb.push([{ text: "🟢 باز", callback_data: "tk:l:o" }, { text: "⚪️ بسته", callback_data: "tk:l:c" }, { text: "📋 همه", callback_data: "tk:l:a" }]);
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: rows.length ? `🎫 تیکت‌های ${label} (حداکثر ۱۰ مورد اخیر)` : `🎫 تیکتی در دسته‌ی «${label}» نیست.`,
    reply_markup: { inline_keyboard: kb },
  }).catch(() => {});
}

async function ticketView(env, db, chatId, id) {
  const t = await db.prepare("SELECT id,tg_id,name,username,status FROM tickets WHERE id=?").bind(id).first();
  if (!t) return tg(env, "sendMessage", { chat_id: chatId, text: "تیکت پیدا نشد." }).catch(() => {});
  const rows = (await db.prepare("SELECT sender,text FROM ticket_msgs WHERE ticket_id=? ORDER BY id DESC LIMIT 6").bind(id).all()).results || [];
  let body = rows.reverse().map((m) => `${m.sender === "admin" ? "🛠 ادمین" : "👤 کاربر"}: ${m.text}`).join("\n\n");
  if (body.length > 3000) body = "…" + body.slice(-3000);
  const text = `🎫 تیکت #${t.id} — ${t.status === "open" ? "🟢 باز" : "⚪️ بسته"}\n${t.name || "-"}${t.username ? " (@" + t.username + ")" : ""}\n🆔 ${t.tg_id}\n\n${body}\n\nبرای پاسخ: /reply ${t.id} متن شما`;
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: text.slice(0, 4000),
    reply_markup: { inline_keyboard: [
      [{ text: "⚡ پاسخ آماده", callback_data: "tk:q:" + t.id }],
      [t.status === "open" ? { text: "✅ بستن", callback_data: "tk:c:" + t.id } : { text: "🔁 بازکردن", callback_data: "tk:o:" + t.id }],
      [{ text: "🔙 لیست", callback_data: "tk:l:o" }],
    ] },
  }).catch(() => {});
}

async function quickReplyMenu(env, chatId, id) {
  const kb = QUICK_REPLIES.map((t, i) => [{ text: t.slice(0, 40) + "…", callback_data: `tk:s:${id}:${i}` }]);
  kb.push([{ text: "🔙 برگشت به تیکت", callback_data: "tk:v:" + id }]);
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: `⚡ کدوم پاسخ آماده برای تیکت #${id} فرستاده بشه؟`,
    reply_markup: { inline_keyboard: kb },
  }).catch(() => {});
}

// تغییر وضعیت تیکت (از ربات)؛ با بسته شدن، کاربر هم خبردار می‌شه
async function ticketSetStatus(env, db, id, status, actor) {
  const t = await db.prepare("SELECT tg_id FROM tickets WHERE id=?").bind(id).first();
  if (!t) return false;
  await db.prepare("UPDATE tickets SET status=?, updated=? WHERE id=?").bind(status, Date.now(), id).run();
  await audit(db, "admin", status === "closed" ? "ticket_close" : "ticket_open", String(id), actor || "bot");
  if (status === "closed") {
    await tg(env, "sendMessage", { chat_id: t.tg_id, text: `🎫 تیکت #${id} بسته شد. هر وقت لازم داشتی دوباره همین‌جا بنویس.` }).catch(() => {});
  }
  return true;
}

// تیکت‌هایی که ادمین آخرین نفر جواب داده و ۷۲ ساعت گذشته → بسته (cron)
async function autoCloseTickets(env) {
  const db = await getDB(env);
  const now = Date.now();
  const rows = (await db.prepare(`SELECT t.id,t.tg_id FROM tickets t
      WHERE t.status='open' AND t.updated<?
        AND (SELECT sender FROM ticket_msgs m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1)='admin'
      ORDER BY t.updated LIMIT 20`).bind(now - TICKET_IDLE_MS).all()).results || [];
  for (const t of rows) {
    await db.prepare("UPDATE tickets SET status='closed', updated=? WHERE id=? AND status='open'").bind(now, t.id).run();
    await audit(db, "system", "ticket_autoclose", String(t.id), "۷۲ ساعت بدون پاسخ کاربر");
    await tg(env, "sendMessage", { chat_id: t.tg_id, text: `🎫 تیکت #${t.id} به‌خاطر بی‌پاسخ ماندن بسته شد. هر وقت سوالی داشتی، همین‌جا بنویس.` }).catch(() => {});
  }
}

// «حساب من»: اشتراک، اعتبار دعوت و تیکت‌های باز
async function sendMyStatus(env, db, chatId, tgId) {
  const now = Date.now();
  const sub = await db.prepare("SELECT until FROM subs WHERE tg_id=?").bind(tgId).first();
  const w = await db.prepare("SELECT balance FROM wallet WHERE tg_id=?").bind(tgId).first();
  const open = await db.prepare("SELECT COUNT(*) n FROM tickets WHERE tg_id=? AND status='open'").bind(tgId).first();
  const q = await quotaInfo(db, tgId);
  let subLine = "❌ اشتراک فعال نداری. برای خرید از /plans استفاده کن.";
  if (sub && sub.until > now) {
    const days = Math.max(1, Math.ceil((sub.until - now) / 86400000));
    subLine = `✅ اشتراک فعال تا ${new Date(sub.until).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" })} (${fa(days)} روز مونده)`;
  }
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: `👤 حساب من\n\n${subLine}\n💼 کیف پول: ${fa(w ? w.balance : 0)} تومان (شامل اعتبار دعوت)\n🎫 تیکت‌های باز: ${fa(open ? open.n : 0)}\n🧮 کانفیگ ${PERIOD_TXT[q.period] || "امروز"}: ${fa(q.used)} از ${fa(q.limit)}`,
  }).catch(() => {});
}

async function verifyAdminLogin(env, db, token, from, chatId) {
  const reply = (t) => tg(env, "sendMessage", { chat_id: chatId, text: t }).catch(() => {});
  if (!isAdmin(env, from.id)) return reply("⛔ این لینک فقط برای ادمین پنله.");
  const res = await db.prepare("UPDATE admin_tokens SET verified=1 WHERE token=? AND verified=0 AND created>?")
    .bind(token, Date.now() - TOKEN_MS).run();
  return reply(res.meta && res.meta.changes ? "✅ ورود ادمین تأیید شد. به مرورگر برگرد." : "⌛ این لینک منقضی شده. دوباره از پنل امتحان کن.");
}

// اولین ورود به سایت: کاربر رو ثبت می‌کنه و اگه با لینک دعوت اومده، به دعوت‌کننده جایزه می‌ده
async function onFirstLogin(env, db, tgId) {
  await db.prepare("INSERT OR IGNORE INTO users(tg_id,created,logged) VALUES(?,?,0)").bind(tgId, Date.now()).run();
  const up = await db.prepare("UPDATE users SET logged=1 WHERE tg_id=? AND logged=0").bind(tgId).run();
  if (!(up.meta && up.meta.changes)) return;
  const ref = await db.prepare("SELECT referrer FROM refs WHERE invitee=? AND rewarded=0").bind(tgId).first();
  if (!ref) return;
  await db.prepare("UPDATE refs SET rewarded=1 WHERE invitee=?").bind(tgId).run();
  const st = await getSettings(db);
  const known = await db.prepare("SELECT 1 x FROM users WHERE tg_id=?").bind(ref.referrer).first();
  if (!known) return;
  const lines = ["🎁 یکی از دوستانت با لینکت وارد پنل شد!"];
  if (st.ref_days > 0) {
    const until = await grantSub(db, ref.referrer, st.ref_days);
    const when = new Date(until).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
    lines.push(`${fa(st.ref_days)} روز اشتراک رایگان گرفتی. اعتبار اشتراکت تا ${when}`);
  }
  if (st.points_enabled && st.points_invite > 0) {
    await pointsAdd(db, ref.referrer, st.points_invite, "دعوت دوست");
    lines.push(`⭐ ${fa(st.points_invite)} امتیاز بابت دعوت به باشگاه امتیاز اضافه شد.`);
  }
  if (st.ref_credit > 0) {
    const bal = await walletCredit(db, ref.referrer, st.ref_credit, "پاداش دعوت");
    lines.push(`💳 ${fa(st.ref_credit)} تومان اعتبار به کیف پولت اضافه شد (موجودی: ${fa(bal)} تومان).`);
  }
  if (lines.length > 1) await tg(env, "sendMessage", { chat_id: ref.referrer, text: lines.join("\n") }).catch(() => {});
}

async function recordReferral(db, invitee, referrer) {
  if (invitee === String(referrer)) return;
  const u = await db.prepare("SELECT logged FROM users WHERE tg_id=?").bind(invitee).first();
  if (u && u.logged) return; // قبلاً وارد پنل شده، دعوت حساب نمی‌شه
  await db.prepare("INSERT OR IGNORE INTO refs(invitee,referrer,ts,rewarded) VALUES(?,?,?,0)")
    .bind(invitee, String(referrer), Date.now()).run();
}

async function sendInvite(env, db, chatId, tgId) {
  const st = await getSettings(db);
  const bot = await botUsername(env);
  const cnt = (await db.prepare("SELECT COUNT(*) n FROM refs WHERE referrer=? AND rewarded=1").bind(String(tgId)).first()).n;
  const head = st.ref_days > 0
    ? `🎁 به ازای هر دوستی که با این لینک وارد پنل بشه، ${fa(st.ref_days)} روز اشتراک رایگان می‌گیری.`
    : "🎁 دعوت دوستان فعلاً فعال نیست.";
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: `${head}\n\n🔗 لینک تو:\nhttps://t.me/${bot}?start=ref_${tgId}\n\n👥 تا الان ${fa(cnt)} نفر دعوت کردی.`,
  }).catch(() => {});
}

// باشگاه امتیاز: پیش‌فرض غیرفعال است و ادمین نرخ و ارزش هر امتیاز را تعیین می‌کند.
async function pointsAdd(db, tgId, delta, reason) {
  if (!(delta > 0)) return 0;
  const id = String(tgId);
  await db.batch([
    db.prepare("INSERT INTO points(tg_id,balance) VALUES(?,?) ON CONFLICT(tg_id) DO UPDATE SET balance=balance+excluded.balance").bind(id, delta),
    db.prepare("INSERT INTO points_log(tg_id,ts,delta,reason) VALUES(?,?,?,?)").bind(id, Date.now(), delta, clean(reason, 80)),
  ]);
  return delta;
}
async function pointsBalance(db, tgId) {
  const r = await db.prepare("SELECT balance FROM points WHERE tg_id=?").bind(String(tgId)).first();
  return r ? Math.max(0, r.balance) : 0;
}
async function pointsAward(db, tgId, toman, reason) {
  try {
    const st = await getSettings(db);
    if (!st.points_enabled || !(toman > 0) || !st.points_rate) return 0;
    const pts = Math.floor((toman * st.points_rate) / 1000);
    return await pointsAdd(db, tgId, pts, reason);
  } catch { return 0; }
}
async function sendPoints(env, db, chatId, tgId) {
  const st = await getSettings(db);
  const bal = await pointsBalance(db, tgId);
  if (!st.points_enabled) return tg(env, "sendMessage", { chat_id: chatId, text: "⭐ باشگاه امتیاز فعلاً غیرفعال است." }).catch(() => {});
  const value = bal * st.points_value;
  const text = `⭐ باشگاه امتیاز\n\nموجودی: ${fa(bal)} امتیاز\nارزش فعلی: ${fa(value)} تومان اعتبار کیف پول\n\nبا هر ${fa(1000)} تومان خرید، ${fa(st.points_rate)} امتیاز و با هر دعوت موفق ${fa(st.points_invite)} امتیاز می‌گیری. حداقل تبدیل ${fa(st.points_min)} امتیاز است؛ امتیاز فقط به اعتبار کیف پول تبدیل می‌شود و قابل برداشت نقدی نیست.`;
  const kb = bal > 0 && bal >= st.points_min ? { inline_keyboard: [[{ text: `تبدیل ${fa(bal)} امتیاز به ${fa(value)} تومان`, callback_data: "pts:r" }]] } : undefined;
  return tg(env, "sendMessage", { chat_id: chatId, text, ...(kb ? { reply_markup: kb } : {}) }).catch(() => {});
}
async function pointsRedeem(env, db, chatId, tgId) {
  const st = await getSettings(db);
  const bal = await pointsBalance(db, tgId);
  const fail = (t) => tg(env, "sendMessage", { chat_id: chatId, text: t }).catch(() => {});
  if (!st.points_enabled) return fail("⭐ باشگاه امتیاز غیرفعال است.");
  if (bal <= 0 || bal < st.points_min) return fail(`⚠️ حداقل ${fa(st.points_min)} امتیاز برای تبدیل لازم است. موجودی: ${fa(bal)}`);
  const amount = bal * st.points_value, token = randHex(8), now = Date.now();
  const gate = "EXISTS(SELECT 1 FROM points_redeems WHERE token=? AND status='processing')";
  const res = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO points_redeems(token,tg_id,points,amount,status,created)
      SELECT ?,?,?,?, 'processing',? WHERE ?>=? AND EXISTS(SELECT 1 FROM points WHERE tg_id=? AND balance>=?)`)
      .bind(token, String(tgId), bal, amount, now, bal, st.points_min, String(tgId), bal),
    db.prepare(`UPDATE points SET balance=balance-? WHERE tg_id=? AND ${gate}`).bind(bal, String(tgId), token),
    db.prepare(`INSERT INTO wallet(tg_id,balance) SELECT ?,? WHERE ${gate} ON CONFLICT(tg_id) DO UPDATE SET balance=balance+excluded.balance`).bind(String(tgId), amount, token),
    db.prepare(`INSERT INTO wallet_log(tg_id,ts,delta,reason) SELECT ?,?,?,? WHERE ${gate}`).bind(String(tgId), now, amount, `تبدیل ${bal} امتیاز`, token),
    db.prepare(`INSERT INTO points_log(tg_id,ts,delta,reason) SELECT ?,?,?,? WHERE ${gate}`).bind(String(tgId), now, -bal, "تبدیل به اعتبار کیف پول", token),
    db.prepare("UPDATE points_redeems SET status='done' WHERE token=? AND status='processing'").bind(token),
  ]);
  if (!res[0].meta.changes) return fail("⚠️ تبدیل انجام نشد؛ موجودی امتیاز تغییر کرده است. دوباره تلاش کن.");
  const wallet = await walletBalance(db, tgId);
  return tg(env, "sendMessage", { chat_id: chatId, text: `✅ ${fa(bal)} امتیاز به ${fa(amount)} تومان اعتبار کیف پول تبدیل شد.\n💼 موجودی کیف پول: ${fa(wallet)} تومان` }).catch(() => {});
}

// خرید هدیه اشتراک جدید با کیف پول؛ پذیرش و برگشت وجه به صورت اتمیک انجام می‌شود.
async function giftMessage(env, id, text, extra = {}) {
  return tg(env, "sendMessage", { chat_id: id, text, ...extra }).catch(() => ({ ok: false }));
}
async function giftStart(env, db, buyer, recipient) {
  if (buyer === recipient || await isBanned(db, buyer) || await isBanned(db, recipient)) return giftMessage(env, buyer, "⚠️ گیرنده نامعتبر یا مسدود است.");
  if (!await db.prepare("SELECT tg_id FROM users WHERE tg_id=?").bind(recipient).first()) return giftMessage(env, buyer, "⚠️ گیرنده باید ابتدا ربات را شروع کند و شناسه عددی درست وارد شود.");
  const st = await getSettings(db), token = randHex(8), now = Date.now();
  await db.prepare("INSERT INTO gift_drafts(token,buyer,recipient,created) VALUES(?,?,?,?)").bind(token,buyer,recipient,now).run();
  return giftMessage(env, buyer, `🎁 خرید اشتراک جدید برای ${recipient}\nیک پلن انتخاب کن. پرداخت کامل از کیف پول پس از تأیید جداگانه انجام می‌شود.`, {reply_markup:{inline_keyboard:st.plans.map(p=>[{text:`${p.name} · ${fa(p.days)} روز · ${fa(p.price)} تومان`,callback_data:`gf:s:${token}:${p.key}`}])}});
}
async function giftChoose(env, db, buyer, token, key) {
  const draft = await db.prepare("SELECT * FROM gift_drafts WHERE token=? AND buyer=? AND created>?").bind(token,buyer,Date.now()-PENDING_MS).first();
  if (!draft || await db.prepare("SELECT token FROM gifts WHERE draft_token=?").bind(token).first()) return giftMessage(env,buyer,"⚠️ این انتخاب منقضی شده یا قبلاً پرداخت شده است؛ دوباره /gift را شروع کن.");
  const plan = (await getSettings(db)).plans.find(p=>p.key===key);
  if (!plan) return giftMessage(env,buyer,"⚠️ پلن در دسترس نیست.");
  const quote = randHex(8);
  await db.prepare("INSERT INTO gift_quotes(token,draft_token,buyer,recipient,plan,plan_name,days,amount,created) VALUES(?,?,?,?,?,?,?,?,?)").bind(quote,token,buyer,draft.recipient,plan.key,plan.name,plan.days,plan.price,Date.now()).run();
  return giftMessage(env,buyer,`🎁 اشتراک هدیه ${plan.name}، ${fa(plan.days)} روز برای ${draft.recipient}\n💰 مبلغ کامل: ${fa(plan.price)} تومان از کیف پول.\nگیرنده باید هدیه را بپذیرد؛ در صورت رد، مبلغ به کیف پول شما بازمی‌گردد.`,{reply_markup:{inline_keyboard:[[{text:"💼 تأیید و پرداخت کامل",callback_data:`gf:p:${quote}`}]]}});
}
async function giftPay(env, db, buyer, token) {
  const q = await db.prepare("SELECT * FROM gift_quotes WHERE token=? AND buyer=?").bind(token,buyer).first();
  if (!q) return giftMessage(env,buyer,"⚠️ صورت‌حساب پیدا نشد.");
  const now = Date.now(), active = "EXISTS(SELECT 1 FROM gifts WHERE token=? AND status='processing')";
  const res = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO gifts(token,draft_token,buyer,recipient,plan,plan_name,days,amount,status,created)
      SELECT q.token,q.draft_token,q.buyer,q.recipient,q.plan,q.plan_name,q.days,q.amount,'processing',? FROM gift_quotes q JOIN gift_drafts d ON d.token=q.draft_token AND d.buyer=q.buyer AND d.recipient=q.recipient
      WHERE q.token=? AND q.buyer=? AND q.created>? AND d.created>? AND q.buyer<>q.recipient AND q.days BETWEEN 1 AND 3650 AND q.amount BETWEEN 0 AND 100000000
      AND EXISTS(SELECT 1 FROM users WHERE tg_id=q.recipient) AND NOT EXISTS(SELECT 1 FROM bans WHERE tg_id IN (q.buyer,q.recipient))
      AND EXISTS(SELECT 1 FROM wallet WHERE tg_id=q.buyer AND balance>=q.amount)`)
      .bind(now,token,buyer,now-PENDING_MS,now-PENDING_MS),
    db.prepare(`UPDATE wallet SET balance=balance-? WHERE tg_id=? AND ${active}`).bind(q.amount,buyer,token),
    db.prepare(`INSERT INTO wallet_log(tg_id,ts,delta,reason) SELECT ?,?,?,? WHERE ${active}`).bind(buyer,now,-q.amount,`خرید هدیه #${token}`,token),
    db.prepare("UPDATE gifts SET status='pending' WHERE token=? AND status='processing'").bind(token),
  ]);
  if (!res[0].meta.changes) return giftMessage(env,buyer,"⚠️ پرداخت انجام نشد: موجودی کافی نیست یا صورت‌حساب منقضی/پرداخت شده است. وضعیت را با /gifts بررسی کن.");
  const sent = await giftInvite(env, q);
  return giftMessage(env,buyer,`✅ مبلغ ${fa(q.amount)} تومان پرداخت شد. هدیه در انتظار تأیید گیرنده است.${sent.ok ? "" : "\n⚠️ اعلان نرسید؛ گیرنده می‌تواند پس از شروع ربات با /gifts هدیه را ببیند."}`);
}
async function giftInvite(env, g) {
  return giftMessage(env,g.recipient,`🎁 یک اشتراک هدیه جدید از ${g.buyer} دریافت کردی: ${g.plan_name}، ${fa(g.days)} روز. فقط با پذیرش تو فعال می‌شود؛ رد هدیه مبلغ را به کیف پول خریدار برمی‌گرداند.`,{reply_markup:{inline_keyboard:[[{text:"✅ پذیرش هدیه",callback_data:`gf:a:${g.token}`},{text:"❌ رد هدیه",callback_data:`gf:r:${g.token}`}]]}});
}
async function giftDecide(env, db, recipient, token, accept) {
  const g = await db.prepare("SELECT * FROM gifts WHERE token=? AND recipient=?").bind(token,recipient).first();
  if (!g) return giftMessage(env,recipient,"⚠️ هدیه پیدا نشد.");
  const now=Date.now(), status=accept?"accepting":"refunding";
  const gate="EXISTS(SELECT 1 FROM gifts WHERE token=? AND status=?)";
  const stmts=[db.prepare(`UPDATE gifts SET status=?,decided=? WHERE token=? AND recipient=? AND status='pending' AND (?=0 OR NOT EXISTS(SELECT 1 FROM bans WHERE tg_id=?))`).bind(status,now,token,recipient,accept?1:0,recipient)];
  if (accept) {
    stmts.push(db.prepare(`INSERT INTO subs(tg_id,until) SELECT ?,? WHERE ${gate} ON CONFLICT(tg_id) DO UPDATE SET until=MAX(subs.until,?)+?`).bind(recipient,now+g.days*86400000,token,status,now,g.days*86400000));
  } else {
    stmts.push(db.prepare(`INSERT INTO wallet(tg_id,balance) SELECT ?,? WHERE ${gate} ON CONFLICT(tg_id) DO UPDATE SET balance=balance+excluded.balance`).bind(g.buyer,g.amount,token,status));
    stmts.push(db.prepare(`INSERT INTO wallet_log(tg_id,ts,delta,reason) SELECT ?,?,?,? WHERE ${gate}`).bind(g.buyer,now,g.amount,`بازگشت هدیه #${token}`,token,status));
  }
  stmts.push(db.prepare("UPDATE gifts SET status=? WHERE token=? AND status=?").bind(accept?"accepted":"rejected",token,status));
  const result=await db.batch(stmts);
  if (!result[0].meta.changes) return giftMessage(env,recipient,"⚠️ هدیه قبلاً بررسی شده یا امکان پذیرش وجود ندارد. وضعیت را با /gifts ببین.");
  await giftMessage(env,g.buyer,accept?`✅ گیرنده هدیه ${g.plan_name} را پذیرفت.`:`↩️ هدیه رد شد و ${fa(g.amount)} تومان به کیف پولت برگشت.`);
  return giftMessage(env,recipient,accept?`✅ هدیه پذیرفته شد و ${fa(g.days)} روز اشتراک به حساب تو اضافه شد.`:"✅ هدیه رد شد و مبلغ به کیف پول خریدار بازگشت.");
}
async function giftList(env, db, id) {
  const pending=(await db.prepare("SELECT * FROM gifts WHERE recipient=? AND status='pending' ORDER BY created DESC LIMIT 20").bind(id).all()).results || [];
  const sent=(await db.prepare("SELECT recipient,plan_name,days,status FROM gifts WHERE buyer=? ORDER BY created DESC LIMIT 20").bind(id).all()).results || [];
  await giftMessage(env,id,`🎁 هدیه‌های دریافتی منتظر پاسخ: ${fa(pending.length)}\nهدیه‌های ارسالی اخیر:\n${sent.map(g=>`• ${g.plan_name} برای ${g.recipient}: ${{pending:'منتظر پاسخ',accepted:'پذیرفته',rejected:'رد و بازگشت وجه'}[g.status]||'در حال پردازش'}`).join("\n") || "—"}`);
  for (const g of pending) await giftInvite(env,g);
}

// سفارش سرور: قیمت‌های فعلی فروشگاه به تومان، مستقل از تعداد روز.
// شماره از متن پرداخت تنظیم‌شده خوانده می‌شود تا دکمه و متن به حساب‌های متفاوت اشاره نکنند.
function paymentCardMatches(text) {
  return [...String(text || "").matchAll(/(?<![0-9۰-۹٠-٩])(?<![0-9۰-۹٠-٩][ \t-])(?:[0-9۰-۹٠-٩][ \t-]?){15}[0-9۰-۹٠-٩](?![ \t-]*[0-9۰-۹٠-٩])/g)];
}
function cardDigits(value) {
  return String(value).replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632)).replace(/[^0-9]/g, "");
}
function formatPaymentText(text) {
  return String(text || "").replace(/(?<![0-9۰-۹٠-٩])(?<![0-9۰-۹٠-٩][ \t-])(?:[0-9۰-۹٠-٩][ \t-]?){15}[0-9۰-۹٠-٩](?![ \t-]*[0-9۰-۹٠-٩])/g, card => `\u2066${cardDigits(card)}\u2069`);
}
function paymentCopyButtons(text, amount) {
  const cards = paymentCardMatches(text);
  const rows = [];
  if (cards.length === 1) rows.push([{ text: "📋 کپی شماره کارت", copy_text: { text: cardDigits(cards[0][0]) } }]);
  if (Number.isSafeInteger(amount) && amount >= 0 && Number.isSafeInteger(amount * 10)) rows.push([{ text: "📋 کپی مبلغ به ریال", copy_text: { text: String(amount * 10) } }]);
  return rows;
}

const SERVER_PRODUCTS = {
  multi: {
    name: "مولتی‌لوکیشن فول‌تانل", price: 15000,
    description: "🌍 اتصال به سرورهای چند کشور\n🌐 مناسب وب‌گردی، استفاده روزمره و سرویس‌های هوش مصنوعی\n🚫 امکان حذف تبلیغات یوتیوب\n⚡ سریع و باکیفیت\n👤 بدون محدودیت کاربر",
  },
  wire: {
    name: "اختصاصی WireGuard", price: 20000,
    description: "🌍 دو لوکیشن: 🇹🇷 ترکیه و 🇩🇪 آلمان\n⚡ سریع و قابل استفاده روی دستگاه‌های مختلف\n🎮 مناسب گیمینگ و استفاده روزمره\n👤 بدون محدودیت کاربر",
  },
  open: {
    name: "OpenVPN Gaming", price: 30000,
    description: "🌍 دو لوکیشن: 🇹🇷 ترکیه و 🇩🇪 آلمان\n⚡ سرور اختصاصی گیمینگ با OpenVPN\n📶 پینگ پایین و ریجستری بالا\n👤 بدون محدودیت کاربر",
  },
  unlimited: {
    name: "نامحدود چندسروره", prices: [175000, 287000, 385000],
    description: "🌍 چند سرور در لوکیشن‌های مختلف\n♾️ ترافیک نامحدود\n🌐 مناسب وب‌گردی، دانلود، سرویس‌های آنلاین و هوش مصنوعی\n📅 اعتبار ۳۰ روزه",
  },
};
const SERVER_DRAFT_MS = 86400000;
const SERVER_MIN_GB = 5;
const serverPrice = n => Number(n).toLocaleString("en-US");
const escapeTelegramHtml = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function cancelServerDraft(db, tgId) {
  await db.prepare("DELETE FROM server_drafts WHERE tg_id=?").bind(String(tgId)).run();
}
async function sendServerShop(env, chatId) {
  return tg(env, "sendMessage", {
    chat_id: chatId, text: "🛒 کدام سرور را می‌خواهید خریداری کنید؟",
    reply_markup: { inline_keyboard: Object.entries(SERVER_PRODUCTS).map(([key, p]) => [{ text: p.name, callback_data: "sv:" + key }]) },
  }).catch(() => {});
}
async function serverChoose(env, db, chatId, tgId, key) {
  const product = SERVER_PRODUCTS[key];
  if (!product) return;
  if (await isBanned(db, tgId)) return tg(env, "sendMessage", { chat_id: chatId, text: "⛔ دسترسی شما مسدود است." });
  const token = randHex(8);
  await db.batch([
    db.prepare("DELETE FROM pending_buy WHERE tg_id=?").bind(tgId),
    db.prepare("UPDATE bot_state SET awaiting='' WHERE tg_id=?").bind(tgId),
    db.prepare("INSERT INTO server_drafts(tg_id,token,product,stage,created) VALUES(?,?,?,?,?) ON CONFLICT(tg_id) DO UPDATE SET token=excluded.token,product=excluded.product,stage=excluded.stage,volume=NULL,days=NULL,users=NULL,amount=NULL,created=excluded.created")
      .bind(tgId, token, key, key === "unlimited" ? "users" : "volume", Date.now()),
  ]);
  if (key === "unlimited") return tg(env, "sendMessage", {
    chat_id: chatId, text: `📦 ${product.name}\n\n${product.description}\n\nتعداد کاربران را انتخاب کنید:`,
    reply_markup: { inline_keyboard: product.prices.map((price, i) => [{ text: `${fa(i + 1)} کاربر — ${serverPrice(price)} تومان`, callback_data: `su:${token}:${i + 1}` }]) },
  });
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `📦 ${product.name}\n\n${product.description}\n\n<b>💰 هر گیگ: ${serverPrice(product.price)} تومان</b>\n\nحجم دلخواه را به گیگابایت به صورت عدد صحیح بین ۵ تا ۱۰۰۰ بفرستید.` });
}
async function serverChooseUsers(env, db, chatId, tgId, token, users) {
  const d = await db.prepare("SELECT * FROM server_drafts WHERE tg_id=? AND token=? AND stage='users' AND created>?").bind(tgId, token, Date.now() - SERVER_DRAFT_MS).first();
  if (!d || d.product !== "unlimited" || !SERVER_PRODUCTS.unlimited.prices[users - 1]) return tg(env, "sendMessage", { chat_id: chatId, text: "این انتخاب منقضی شده؛ دوباره خرید سرور را شروع کنید." });
  const result = await db.prepare("UPDATE server_drafts SET users=?,days=30,amount=?,stage='receipt' WHERE tg_id=? AND token=? AND stage='users'").bind(users, SERVER_PRODUCTS.unlimited.prices[users - 1], tgId, token).run();
  if (result.meta.changes) return serverInvoice(env, db, chatId, tgId, token);
}
function serverInteger(text) {
  const normalized = text.trim().replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632));
  return /^\d{1,4}$/.test(normalized) ? Number(normalized) : NaN;
}
async function serverInput(env, db, msg, text) {
  const tgId = String(msg.from.id), chatId = msg.chat.id;
  const d = await db.prepare("SELECT * FROM server_drafts WHERE tg_id=? AND created>? AND stage IN ('volume','days')").bind(tgId, Date.now() - SERVER_DRAFT_MS).first();
  if (!d) return false;
  const n = serverInteger(text), min = d.stage === "volume" ? SERVER_MIN_GB : 1, max = d.stage === "volume" ? 1000 : 30;
  if (!Number.isInteger(n) || n < min || n > max) {
    await tg(env, "sendMessage", { chat_id: chatId, text: `⚠️ لطفاً یک عدد صحیح بین ${fa(min)} و ${fa(max)} بفرستید؛ برای خروج /start را بزنید.` });
    return true;
  }
  if (d.stage === "volume") {
    const result = await db.prepare("UPDATE server_drafts SET volume=?,stage='days' WHERE tg_id=? AND token=? AND stage='volume'").bind(n, tgId, d.token).run();
    if (result.meta.changes) await tg(env, "sendMessage", { chat_id: chatId, text: "📅 مدت سرویس را به روز، از ۱ تا ۳۰، به صورت عدد بفرستید. مدت روی قیمت تأثیر ندارد." });
  } else {
    const product = SERVER_PRODUCTS[d.product];
    if (d.volume < SERVER_MIN_GB) {
      await db.prepare("UPDATE server_drafts SET stage='volume',volume=NULL WHERE tg_id=? AND token=? AND stage='days'").bind(tgId, d.token).run();
      await tg(env, "sendMessage", { chat_id: chatId, text: "⚠️ حداقل حجم ۵ گیگابایت است؛ حجم را دوباره وارد کنید." });
      return true;
    }
    if (!product || !product.price || !d.volume) { await cancelServerDraft(db, tgId); return true; }
    const result = await db.prepare("UPDATE server_drafts SET days=?,amount=?,stage='receipt' WHERE tg_id=? AND token=? AND stage='days'").bind(n, d.volume * product.price, tgId, d.token).run();
    if (result.meta.changes) await serverInvoice(env, db, chatId, tgId, d.token);
  }
  return true;
}
function serverDetails(d, boldPrices = false) {
  const product = SERVER_PRODUCTS[d.product];
  if (!product) return "سرویس نامشخص";
  const priceLine = text => boldPrices ? `<b>${text}</b>` : text;
  return `📦 سرویس: ${product.name}\n${d.product === "unlimited" ? `👥 تعداد کاربر: ${fa(d.users)}\n♾️ حجم: نامحدود` : `📊 حجم: ${fa(d.volume)} گیگابایت\n${priceLine(`💵 قیمت هر گیگ: ${serverPrice(d.amount / d.volume)} تومان`)}`}\n📅 مدت: ${fa(d.days)} روز\n\n${priceLine(`💰 مبلغ نهایی: ${serverPrice(d.amount)} تومان`)}`;
}
async function serverInvoice(env, db, chatId, tgId, token) {
  const d = await db.prepare("SELECT * FROM server_drafts WHERE tg_id=? AND token=? AND stage='receipt'").bind(tgId, token).first();
  if (!d) return;
  const st = await getSettings(db);
  await db.prepare("INSERT OR IGNORE INTO wallet_quotes(token,tg_id,kind,amount,created) VALUES(?,?,'server',?,?)").bind(token, tgId, d.amount, Date.now()).run();
  const balance = await walletBalance(db, tgId);
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🧾 صورت‌حساب سفارش سرور\n━━━━━━━━━━━━━━━━\n${serverDetails(d, true)}\n━━━━━━━━━━━━━━━━\n💼 موجودی کیف پول: ${serverPrice(balance)} تومان\n\n${escapeTelegramHtml(formatPaymentText(st.pay_text))}\n\nقیمت بالا به تومان است؛ دکمه کپی مبلغ، معادل آن را به ریال کپی می‌کند.\nبا کیف پول کل مبلغ را پرداخت کنید یا بعد از پرداخت کارت‌به‌کارت عکس رسید را بفرستید. تحویل توسط پشتیبانی دستی است.`,
    reply_markup: { inline_keyboard: [[{ text: "💼 پرداخت کامل با کیف پول", callback_data: `wp:${token}` }], ...paymentCopyButtons(st.pay_text, d.amount)] },
  });
}
async function serverReceipt(env, db, msg) {
  const tgId = String(msg.from.id), chatId = msg.chat.id;
  const d = await db.prepare("SELECT * FROM server_drafts WHERE tg_id=?").bind(tgId).first();
  if (!d) return false;
  const reply = text => tg(env, "sendMessage", { chat_id: chatId, text }).catch(() => {});
  if (d.created <= Date.now() - SERVER_DRAFT_MS) {
    await cancelServerDraft(db, tgId);
    await reply("⚠️ سفارش سرور منقضی شده است؛ لطفاً دوباره خرید سرور را شروع کنید.");
    return true;
  }
  if (d.stage !== "receipt") { await reply("ابتدا انتخاب سرور، حجم و مدت را کامل کنید."); return true; }
  if (!env.ADMIN_TG_ID) { await reply("⚠️ پشتیبانی تنظیم نشده؛ رسید ارسال نشد."); return true; }
  if (await isBanned(db, tgId)) { await reply("⛔ دسترسی شما مسدود است."); return true; }
  const lock = await db.prepare("UPDATE server_drafts SET stage='sending' WHERE tg_id=? AND token=? AND stage='receipt'").bind(tgId, d.token).run();
  if (!lock.meta.changes) { await reply("رسید در حال بررسی است؛ دوباره ارسال نکنید."); return true; }
  const photo = msg.photo[msg.photo.length - 1];
  let id;
  try {
    const ins = await db.prepare("INSERT INTO server_orders(tg_id,product,volume,days,users,amount,file_id,status,created) VALUES(?,?,?,?,?,?,?,'sending',?)")
      .bind(tgId, d.product, d.volume, d.days, d.users, d.amount, photo.file_id, Date.now()).run();
    id = ins.meta.last_row_id;
    const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ").slice(0, 100);
    const caption = `🧾 صورت‌حساب سفارش سرور #${id}\n━━━━━━━━━━━━━━━━\n👤 مشتری: ${name || "—"}${msg.from.username ? " (@" + msg.from.username + ")" : ""}\n🆔 شناسه تلگرام: ${tgId}\n${serverDetails(d)}\n━━━━━━━━━━━━━━━━\nرسید را بررسی کنید. پس از تأیید، فایل‌ها و اطلاعات سرویس را با Reply به همین پیام بفرستید و سپس «تحویل داده شد» را بزنید.`;
    const sent = await tg(env, "sendPhoto", { chat_id: adminTgId(env), photo: photo.file_id, caption, reply_markup: { inline_keyboard: [[{ text: "✅ تأیید پرداخت", callback_data: `sd:a:${id}` }, { text: "❌ رد رسید", callback_data: `sd:r:${id}` }]] } });
    if (!sent.ok || !sent.result || !sent.result.message_id) throw new Error("invoice send failed");
    await db.prepare("UPDATE server_orders SET status='pending',admin_msg_id=? WHERE id=? AND status='sending'").bind(sent.result.message_id, id).run();
    await db.prepare("DELETE FROM server_drafts WHERE tg_id=? AND token=? AND stage='sending'").bind(tgId, d.token).run();
    await reply(`✅ رسید سفارش #${id} ثبت شد. پس از بررسی، پشتیبانی نتیجه و اطلاعات سرویس را ارسال می‌کند.`);
  } catch (e) {
    console.error("server receipt", e);
    if (id) await db.prepare("DELETE FROM server_orders WHERE id=? AND status='sending'").bind(id).run();
    await db.prepare("UPDATE server_drafts SET stage='receipt' WHERE tg_id=? AND token=? AND stage='sending'").bind(tgId, d.token).run();
    await reply("⚠️ ثبت رسید انجام نشد. لطفاً دوباره عکس رسید را بفرستید.");
  }
  return true;
}
async function serverDecide(env, db, cq, id, action, answer) {
  if (!isAdmin(env, cq.from.id)) return answer("⛔ فقط ادمین");
  const order = await db.prepare("SELECT * FROM server_orders WHERE id=?").bind(id).first();
  if (!order) return answer("سفارش پیدا نشد.");
  if (action === "d") {
    if (order.status !== "approved") return answer("این سفارش باز و تأییدشده نیست.");
    const count = await db.prepare("SELECT COUNT(*) n FROM server_deliveries WHERE order_id=?").bind(id).first();
    if (!count || !count.n) return answer("ابتدا فایل یا اطلاعات سرویس را با Reply به رسید ارسال کنید.");
    const res = await db.prepare("UPDATE server_orders SET status='delivered',delivered_at=? WHERE id=? AND status='approved'").bind(Date.now(), id).run();
    if (!res.meta.changes) return answer("این سفارش قبلاً بسته شده است.");
    const wantsNotice = await notificationEnabled(db, order.tg_id, "orders");
    const sent = wantsNotice ? await tg(env, "sendMessage", { chat_id: order.tg_id, text: `✅ سفارش سرور #${id} تحویل داده شد و بسته شد. فایل‌ها و اطلاعات سرویس در پیام‌های قبلی همین چت قرار دارند.` }).catch(() => ({ ok: false })) : { ok: true };
    if (!sent.ok) {
      await db.prepare("UPDATE server_orders SET status='approved',delivered_at=NULL WHERE id=? AND status='delivered'").bind(id).run();
      return answer("پیام به مشتری نرسید؛ سفارش باز ماند، دوباره تلاش کنید.");
    }
    await recordMiniNotice(db, order.tg_id, "order", `سفارش سرور #${id} تحویل داده شد.`).catch(() => {});
    await tg(env, "editMessageReplyMarkup", { chat_id: adminTgId(env), message_id: order.admin_msg_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return answer("سفارش تحویل و بسته شد ✅");
  }
  if (order.status !== "pending") return answer("سفارش قبلاً بررسی شده است.");
  const status = action === "a" ? "approved" : "rejected";
  const res = await db.prepare("UPDATE server_orders SET status=?,decided=?,decided_by=? WHERE id=? AND status='pending'").bind(status, Date.now(), String(cq.from.id), id).run();
  if (!res.meta.changes) return answer("قبلاً بررسی شده است.");
  const userNotice = action === "a" ? `✅ پرداخت سفارش سرور #${id} تأیید شد. پشتیبانی اطلاعات سرویس را برای شما ارسال می‌کند.` : `❌ رسید سفارش سرور #${id} تأیید نشد. برای پیگیری با پشتیبانی در ارتباط باشید.`;
  await recordMiniNotice(db, order.tg_id, "order", userNotice).catch(() => {});
  if (await notificationEnabled(db, order.tg_id, "orders")) await tg(env, "sendMessage", { chat_id: order.tg_id, text: userNotice }).catch(() => {});
  if (action === "a") {
    const m = cq.message;
    if (m) await tg(env, "editMessageCaption", {
      chat_id: m.chat.id, message_id: m.message_id,
      caption: `${m.caption || ""}\n\n✅ پرداخت تأیید شد؛ فایل‌ها یا متن را با Reply به همین پیام بفرستید و بعد «تحویل داده شد» را بزنید.`.slice(0, 1024),
      reply_markup: { inline_keyboard: [[{ text: "📦 تحویل داده شد", callback_data: `sd:d:${id}` }]] },
    }).catch(() => {});
  } else await stampReceipt(env, cq, "❌ رسید رد شد.");
  return answer(action === "a" ? "تأیید شد؛ فایل‌ها را با Reply ارسال کنید." : "رد شد.");
}
async function serverDelivery(env, db, msg) {
  if (!msg.reply_to_message || !isAdmin(env, msg.from.id) || String(msg.chat.id) !== adminTgId(env)) return false;
  const order = await db.prepare("SELECT * FROM server_orders WHERE admin_msg_id=?").bind(msg.reply_to_message.message_id).first();
  if (!order) return false;
  const reply = (text, extra = {}) => tg(env, "sendMessage", { chat_id: msg.chat.id, text, ...extra }).catch(() => {});
  if (order.status !== "approved") { await reply("⚠️ فقط سفارش تأییدشده و باز می‌تواند تحویل بگیرد."); return true; }
  if (!msg.text && !msg.document && !msg.photo) { await reply("⚠️ فقط متن، فایل یا عکس را به رسید Reply کنید."); return true; }
  const existing = await db.prepare("SELECT order_id FROM server_deliveries WHERE source_chat=? AND source_message=?").bind(String(msg.chat.id), msg.message_id).first();
  if (existing) { await reply("این پیام قبلاً ارسال شده است."); return true; }
  const sent = await tg(env, "copyMessage", { chat_id: order.tg_id, from_chat_id: msg.chat.id, message_id: msg.message_id }).catch(() => ({ ok: false }));
  if (!sent.ok) { await reply("⚠️ ارسال به مشتری ناموفق بود؛ فایل یا پیام را دوباره Reply کنید."); return true; }
  const kind = msg.document ? "document" : msg.photo ? "photo" : "text";
  const fileId = msg.document ? msg.document.file_id : msg.photo ? msg.photo[msg.photo.length - 1].file_id : null;
  const fileName = msg.document ? String(msg.document.file_name || "file").slice(0, 120) : msg.photo ? "photo.jpg" : null;
  await db.prepare("INSERT OR IGNORE INTO server_deliveries(order_id,source_chat,source_message,created,kind,file_id,file_name) VALUES(?,?,?,?,?,?,?)").bind(order.id, String(msg.chat.id), msg.message_id, Date.now(), kind, fileId, fileName).run();
  await reply(`✅ این پیام برای مشتری سفارش #${order.id} ارسال شد. فایل‌های دیگر را هم جداگانه به رسید Reply کنید؛ پس از ارسال همه، «تحویل داده شد» را بزنید.`, {
    reply_markup: { inline_keyboard: [[{ text: "📦 تحویل داده شد", callback_data: `sd:d:${order.id}` }]] },
  });
  return true;
}

// ===== کیف پول: شارژ با رسید (همون مسیر رسید پلن‌ها + تأیید ادمین) =====
const TOPUP_MIN = 50000, TOPUP_MAX = 10000000;
const TOPUP_PRESETS = [100000, 200000, 500000];
async function sendWallet(env, db, chatId, tgId, raw) {
  const reply = (t, extra = {}) => tg(env, "sendMessage", { chat_id: chatId, text: t, ...extra }).catch(() => {});
  if (raw) {
    const norm = String(raw).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[^0-9]/g, "");
    const n = Number(norm);
    if (!norm || n < TOPUP_MIN || n > TOPUP_MAX) return reply(`⚠️ مبلغ شارژ باید بین ${fa(TOPUP_MIN)} و ${fa(TOPUP_MAX)} تومان باشه.\nمثال: /wallet 150000`);
    return startTopup(env, db, chatId, tgId, n);
  }
  const bal = await walletBalance(db, tgId);
  return reply(`💼 کیف پول تو\n\nموجودی: ${fa(bal)} تومان\n\nبرای شارژ، یکی از مبلغ‌ها رو انتخاب کن.\nمبلغ دلخواه: /wallet 150000`, {
    reply_markup: { inline_keyboard: TOPUP_PRESETS.map((a) => [{ text: `➕ ${fa(a)} تومان`, callback_data: "wc:" + a }]) },
  });
}
async function startTopup(env, db, chatId, tgId, amount) {
  const reply = (t, extra = {}) => tg(env, "sendMessage", { chat_id: chatId, text: t, ...extra }).catch(() => {});
  await cancelServerDraft(db, tgId);
  if (!(amount >= TOPUP_MIN && amount <= TOPUP_MAX)) return reply(`⚠️ مبلغ شارژ باید بین ${fa(TOPUP_MIN)} و ${fa(TOPUP_MAX)} تومان باشه.`);
  await db.prepare("INSERT INTO pending_buy(tg_id,plan,code,ts,topup) VALUES(?,NULL,NULL,?,?) ON CONFLICT(tg_id) DO UPDATE SET plan=NULL, code=NULL, topup=excluded.topup, ts=excluded.ts, use_wallet=0")
    .bind(tgId, Date.now(), amount).run();
  const st = await getSettings(db);
  return reply(`💼 شارژ کیف پول به مبلغ ${fa(amount)} تومان\n\n${formatPaymentText(st.pay_text)}\n\nمبلغ بالا به تومان است؛ دکمه کپی، مبلغ را به ریال کپی می‌کند.\nبعد از پرداخت، عکس رسید رو همین‌جا بفرست. بعد از تأیید ادمین، مبلغ به کیف پولت اضافه می‌شه.`, { reply_markup: { inline_keyboard: paymentCopyButtons(st.pay_text, amount) } });
}

async function sendPlans(env, db, chatId) {
  const st = await getSettings(db);
  const list = st.plans.map((p) => `• ${p.name} — ${fa(p.days)} روز: ${fa(p.price)} تومان`).join("\n");
  const kb = { inline_keyboard: st.plans.map((p) => [{ text: `${p.name} • ${fa(p.price)} تومان`, callback_data: "buy:" + p.key }]) };
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text: `💳 پلن‌های اشتراک:\n\n${list}\n\n${formatPaymentText(st.pay_text)}\n\nیکی از پلن‌ها رو انتخاب کن و بعد عکس رسید رو بفرست.`,
    reply_markup: kb,
  }).catch(() => {});
}

// کد تخفیف فعال (یا null)
// کد تخفیف عمومی یا شخصی فعال (یا null). کد شخصی فقط برای صاحبش معتبر است.
async function activeCode(db, code, tgId) {
  if (!code) return null;
  const now = Date.now();
  const r = await db.prepare("SELECT code,percent,max_uses,used,expires,active,0 min_amount,0 personal FROM discount_codes WHERE code=?").bind(code).first();
  if (r && r.active && !(r.expires && r.expires < now) && !(r.max_uses > 0 && r.used >= r.max_uses)) return r;
  if (!tgId) return null;
  const p = await db.prepare("SELECT code,percent,max_uses,used,expires,active,min_amount,1 personal FROM personal_codes WHERE code=? AND tg_id=?").bind(code, String(tgId)).first();
  if (p && p.active && !(p.expires && p.expires < now) && !(p.max_uses > 0 && p.used >= p.max_uses)) return p;
  return null;
}
// شرط حداقل مبلغ خرید کد شخصی؛ اگر برقرار نباشد کد اعمال نمی‌شود.
const codeApplies = (row, plan) => !!row && (!row.min_amount || plan.price >= row.min_amount);
const priceAfter = (plan, row) => (row ? Math.round(plan.price * (100 - row.percent) / 100) : plan.price);
async function pendingCode(db, tgId, plan) {
  const p = await db.prepare("SELECT code FROM pending_buy WHERE tg_id=? AND ts>?").bind(tgId, Date.now() - PENDING_MS).first();
  if (!p) return null;
  const row = await activeCode(db, p.code, tgId);
  return codeApplies(row, plan) ? row : null;
}

async function choosePlan(env, db, chatId, tgId, key) {
  await cancelServerDraft(db, tgId);
  const reply = (t, extra = {}) => tg(env, "sendMessage", { chat_id: chatId, text: t, ...extra }).catch(() => {});
  const st = await getSettings(db);
  const plan = st.plans.find((p) => p.key === key);
  if (!plan) return reply("این پلن دیگه وجود نداره. دوباره /plans رو بفرست.");
  await db.prepare("INSERT INTO pending_buy(tg_id,plan,code,ts) VALUES(?,?,NULL,?) ON CONFLICT(tg_id) DO UPDATE SET plan=excluded.plan, ts=excluded.ts, topup=0, use_wallet=0")
    .bind(tgId, key, Date.now()).run();
  const row = await pendingCode(db, tgId, plan);
  const price = priceAfter(plan, row);
  await reply(`✅ پلن «${plan.name}» (${fa(plan.days)} روز) انتخاب شد.\n💰 مبلغ: ${fa(price)} تومان${row ? ` (با کد ${row.code})` : ""}\n\n${formatPaymentText(st.pay_text)}\n\nمبلغ بالا به تومان است؛ دکمه کپی، مبلغ را به ریال کپی می‌کند.\nبعد از پرداخت، عکس رسید رو همین‌جا بفرست.`, { reply_markup: { inline_keyboard: paymentCopyButtons(st.pay_text, price) } });
  return walletOffer(env, db, chatId, tgId, plan, row);
}

async function applyCode(env, db, chatId, tgId, raw) {
  const reply = (t) => tg(env, "sendMessage", { chat_id: chatId, text: t }).catch(() => {});
  const code = String(raw).toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
  if (!code) return reply("کد تخفیف رو بعد از /code بنویس. مثلاً: /code ABC123");
  const row = await activeCode(db, code, tgId);
  if (!row) return reply("❌ این کد معتبر نیست، منقضی شده یا مخصوص حساب دیگری است.");
  await db.prepare("INSERT INTO pending_buy(tg_id,plan,code,ts) VALUES(?,NULL,?,?) ON CONFLICT(tg_id) DO UPDATE SET code=excluded.code, ts=excluded.ts, topup=0")
    .bind(tgId, code, Date.now()).run();
  return reply(`🎟 کد «${code}» ثبت شد: ${fa(row.percent)}٪ تخفیف.\nحالا پلن رو از /plans انتخاب کن و رسید رو بفرست.`);
}

// کاربر عکس رسید می‌فرسته → برای ادمین فوروارد با دکمه‌ی تأیید هر پلن
async function handleReceipt(env, db, msg) {
  const chatId = msg.chat.id, from = msg.from, tgId = String(from.id);
  const reply = (t) => tg(env, "sendMessage", { chat_id: chatId, text: t }).catch(() => {});
  if (!env.ADMIN_TG_ID) return reply("پشتیبانی فعلاً در دسترس نیست. کمی بعد دوباره امتحان کن.");
  if (await isBanned(db, tgId)) return reply("⛔ دسترسی تو به پنل مسدود شده.");
  const open = await db.prepare("SELECT COUNT(*) n FROM receipts WHERE tg_id=? AND status='pending'").bind(tgId).first();
  if (open.n >= 3) return reply("⏳ سه رسید قبلی‌ت هنوز بررسی نشدن. لطفاً صبر کن.");

  const st = await getSettings(db);
  const pend = await db.prepare("SELECT plan,code,use_wallet,topup,ts FROM pending_buy WHERE tg_id=? AND ts>?").bind(tgId, Date.now() - PENDING_MS).first();
  if (!pend || (!pend.plan && !(pend.topup > 0))) return reply("⚠️ ابتدا پلن اشتراک یا مبلغ شارژ را انتخاب کنید و سپس رسید بفرستید.");
  const isTopup = !!(pend.topup > 0);
  const plan = !isTopup && pend.plan ? st.plans.find((p) => p.key === pend.plan) || null : null;
  if (!isTopup && !plan) return reply("⚠️ پلن انتخاب‌شده معتبر نیست؛ دوباره پلن را انتخاب کنید.");
  // گرفتن اتمیک پیش‌نویس مانع تأیید هم‌زمان رسید و پرداخت کیف پول می‌شود.
  const claimed = await db.prepare("DELETE FROM pending_buy WHERE tg_id=? AND ts=? AND plan IS ? AND topup IS ?").bind(tgId, pend.ts, pend.plan, pend.topup).run();
  if (!claimed.meta.changes) return reply("⚠️ این سفارش تغییر کرده یا قبلاً پرداخت شده است؛ دوباره انتخاب کنید.");
  const codeRow = isTopup ? null : await activeCode(db, pend.code, tgId);
  const amount = isTopup ? Number(pend.topup) : plan ? priceAfter(plan, codeRow) : null;
  const walletUsed = 0; // پرداخت ترکیبی برای سفارش‌های جدید پشتیبانی نمی‌شود.
  const photo = msg.photo[msg.photo.length - 1];

  const ins = await db.prepare("INSERT INTO receipts(tg_id,ts,file_id,plan,amount,code,status,wallet_used,kind) VALUES(?,?,?,?,?,?,'pending',?,?)")
    .bind(tgId, Date.now(), photo.file_id, plan ? plan.key : null, amount, codeRow ? codeRow.code : null, walletUsed, isTopup ? "wallet" : "sub").run();
  const id = ins.meta.last_row_id;

  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  const caption = isTopup ? `💼 شارژ کیف پول #${id}\n👤 ${name || "-"}${from.username ? " (@" + from.username + ")" : ""}\n🆔 ${tgId}\n💰 مبلغ: ${fa(amount)} تومان\n\nبعد از بررسی رسید، مبلغ به کیف پول کاربر اضافه می‌شه:` : `🧾 رسید #${id}\n👤 ${name || "-"}${from.username ? " (@" + from.username + ")" : ""}\n🆔 ${tgId}\n📦 پلن: ${plan ? `${plan.name} (${fa(plan.days)} روز)` : "انتخاب نشده"}\n💰 مبلغ: ${amount !== null ? fa(amount) + " تومان" : "—"}${codeRow ? "\n🎟 کد: " + codeRow.code : ""}\n\nیکی از پلن‌ها رو برای تأیید بزن:`;
  const kb = isTopup ? { inline_keyboard: [[{ text: "✅ تأیید شارژ", callback_data: `rw:${id}` }], [{ text: "❌ رد", callback_data: `rj:${id}` }]] } : {
    inline_keyboard: [
      ...st.plans.map((p) => [{ text: `✅ تأیید ${p.name} (${fa(p.days)} روز)`, callback_data: `rc:${id}:${p.key}` }]),
      [{ text: "❌ رد", callback_data: `rj:${id}` }],
    ],
  };
  const r = await tg(env, "sendPhoto", { chat_id: env.ADMIN_TG_ID, photo: photo.file_id, caption, reply_markup: kb }).catch(() => ({ ok: false }));
  if (!r.ok) {
    await db.prepare("DELETE FROM receipts WHERE id=?").bind(id).run();
    await db.prepare("INSERT OR IGNORE INTO pending_buy(tg_id,plan,code,ts,use_wallet,topup) VALUES(?,?,?,?,?,?)")
      .bind(tgId, pend.plan, pend.code, pend.ts, 0, pend.topup).run();
    return reply("⚠️ رسیدت ارسال نشد. چند دقیقه دیگه دوباره بفرست.");
  }
  return reply(isTopup
    ? `✅ رسیدت ثبت شد (#${id}).\nبعد از تأیید ادمین، مبلغ به کیف پولت اضافه می‌شه.`
    : `✅ رسیدت ثبت شد (#${id}).\nبعد از بررسی، اشتراکت فعال می‌شه و خبرش رو می‌گیری.`);
}

// ادمین روی دکمه‌ی زیر رسید می‌زنه
async function adminDecide(env, db, cq, action, id, planKey, answer) {
  if (!isAdmin(env, cq.from.id)) return answer("⛔ فقط ادمین می‌تونه این رو بزنه.");
  const rec = await db.prepare("SELECT * FROM receipts WHERE id=?").bind(id).first();
  if (!rec) return answer("رسید پیدا نشد.");
  if (rec.status !== "pending") return answer(`این رسید قبلاً بررسی شده (${rec.status}).`);
  const now = Date.now(), by = String(cq.from.id);

  if (action === "rc" && rec.kind === "wallet") return answer("این رسید شارژ کیف پوله؛ دکمه‌ی «تأیید شارژ» رو بزن.");
  if (action === "rw") {
    if (rec.kind !== "wallet") return answer("این رسید مربوط به شارژ کیف پول نیست.");
    const done = await db.prepare("UPDATE receipts SET status='approved', decided=?, decided_by=? WHERE id=? AND status='pending'").bind(now, by, id).run();
    if (!done.meta.changes) return answer("قبلاً بررسی شده.");
    const bal = await walletCredit(db, rec.tg_id, rec.amount, `شارژ کیف پول #${id}`);
    await audit(db, "tg:" + by, "wallet_topup", String(rec.tg_id), `${rec.amount} • رسید #${id}`);
    await tg(env, "sendMessage", {
      chat_id: rec.tg_id,
      text: `💼 کیف پولت به مبلغ ${fa(rec.amount)} تومان شارژ شد.\nموجودی فعلی: ${fa(bal)} تومان\n\nموقع خرید اشتراک می‌تونی از موجودی استفاده کنی.`,
    }).catch(() => {});
    await stampReceipt(env, cq, `✅ کیف پول شارژ شد: ${fa(rec.amount)} تومان`);
    return answer("شارژ شد ✅");
  }

  if (action === "rj") {
    const res = await db.prepare("UPDATE receipts SET status='rejected', decided=?, decided_by=? WHERE id=? AND status='pending'").bind(now, by, id).run();
    if (!res.meta.changes) return answer("قبلاً بررسی شده.");
    await audit(db, "tg:" + by, "receipt_reject", String(rec.tg_id), "رسید #" + id);
    await tg(env, "sendMessage", { chat_id: rec.tg_id, text: "❌ رسیدت تأیید نشد. اگه فکر می‌کنی اشتباهه، به @IMRC_support پیام بده." }).catch(() => {});
    await stampReceipt(env, cq, "❌ رد شد");
    return answer("رد شد.");
  }

  const st = await getSettings(db);
  const plan = st.plans.find((p) => p.key === planKey);
  if (!plan) return answer("پلن نامعتبره.");
  // مبلغ ثبت‌شده‌ی رسید فقط وقتی معتبره که همون پلنی باشه که ادمین تأیید می‌کنه؛ وگرنه قیمت پلن تأییدشده (با کد) حساب می‌شه
  const gross = rec.amount !== null && rec.plan === plan.key ? rec.amount : priceAfter(plan, await activeCode(db, rec.code, rec.tg_id));
  // اعتبار کیف پول: فقط موقع تأیید کم می‌شه (رد شدن رسید اعتبار رو دست‌نخورده نگه می‌داره)
  const applied = Math.min(rec.wallet_used || 0, gross, await walletBalance(db, rec.tg_id));
  const amount = gross - applied;
  const res = await db.prepare("UPDATE receipts SET status='approved', plan=?, amount=?, decided=?, decided_by=? WHERE id=? AND status='pending'")
    .bind(plan.key, amount, now, by, id).run();
  if (!res.meta.changes) return answer("قبلاً بررسی شده.");
  if (applied > 0) await walletDebit(db, rec.tg_id, applied, `رسید #${id}`);
  await audit(db, "tg:" + by, "receipt_approve", String(rec.tg_id), `${plan.key} ${amount}${applied ? " • اعتبار " + applied : ""}`);
  if (rec.code) {
    await db.prepare("UPDATE discount_codes SET used=used+1 WHERE code=? AND (max_uses=0 OR used<max_uses)").bind(rec.code).run();
    await db.prepare("UPDATE personal_codes SET used=used+1 WHERE code=? AND tg_id=? AND (max_uses=0 OR used<max_uses)").bind(rec.code, String(rec.tg_id)).run();
  }
  const until = await grantSub(db, rec.tg_id, plan.days);
  const pts = await pointsAward(db, rec.tg_id, amount, `خرید اشتراک #${id}`);
  const when = new Date(until).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
  await tg(env, "sendMessage", {
    chat_id: rec.tg_id,
    text: fill(st.msg_approved, { plan: plan.name, days: fa(plan.days), date: when }) + (pts ? `\n⭐ ${fa(pts)} امتیاز به باشگاه امتیاز اضافه شد.` : ""),
  }).catch(() => {});
  await sendPush(env, db, rec.tg_id, { title: "✅ پرداخت تأیید شد", body: `پلن ${plan.name}: ${fa(plan.days)} روز اشتراک`, url: "/" }).catch(() => {});
  await stampReceipt(env, cq, `✅ تأیید شد: ${plan.name} (${fa(plan.days)} روز)`);
  return answer("اشتراک فعال شد ✅");
}

// حذف دکمه‌ها از پیام ادمین و ثبت نتیجه روی همون پیام
async function stampReceipt(env, cq, note) {
  const m = cq.message;
  if (!m) return;
  await tg(env, "editMessageCaption", {
    chat_id: m.chat.id,
    message_id: m.message_id,
    caption: `${m.caption || ""}\n\n${note}`.slice(0, 1000),
    reply_markup: { inline_keyboard: [] },
  }).catch(() => {});
}

/* ---------------- settings / quota ---------------- */
const DEFAULTS = {
  free_limit: "1",
  sub_limit: "20",
  free_countries: "tr,de,ae",
  buy_text: "سقف ساخت کانفیگ رایگان امروز تموم شد.\nبرای ساخت بیشتر، اشتراک تهیه کن:\n\n💳 از ربات تلگرام پلن رو انتخاب کن (/plans) و بعد از پرداخت، عکس رسید رو همان‌جا بفرست.",
  pay_text: "💳 شماره کارت: 6219861498296879\n👤 به نام: امیر رزاقی ساعی (بانک سامان)",
  plans: "w|هفتگی|7|50000\nm|ماهانه|30|150000\nq|سه‌ماهه|90|400000",
  ref_days: "2",
  ref_credit: "0",
  remind_days: "3",
  admin_notify: "1",
  status_level: "ok",
  status_note: "",
  msg_welcome: "",
  msg_reminder: "⏰ اشتراکت {days} روز دیگه تموم می‌شه (تا {date}).\nبرای تمدید، /plans رو بفرست.",
  points_enabled: "0",
  points_rate: "0",
  points_value: "1",
  points_invite: "0",
  points_min: "100",
  msg_approved: "⭐ پرداختت تأیید شد!\nپلن {plan}: {days} روز اشتراک.\nاعتبار تا {date}\n\nحالا برگرد به پنل و کانفیگ بساز.",
};
const STATUS_LEVELS = new Set(["ok", "degraded", "down"]);
const PLAN_KEY = /^[a-z0-9_]{1,16}$/;
// هر خط: کلید|نام|روز|قیمت(تومان)
function parsePlans(text) {
  const out = [];
  for (const line of String(text || "").split(/\n/)) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split("|").map((s) => s.trim());
    if (parts.length !== 4) throw new Error("هر پلن باید به شکل کلید|نام|روز|قیمت باشه");
    const [key, name, days, price] = parts;
    const d = parseInt(days), p = parseInt(price);
    if (!PLAN_KEY.test(key)) throw new Error(`کلید پلن «${key}» نامعتبره (فقط حروف انگلیسی کوچک، عدد و _)`);
    if (!name || name.length > 30) throw new Error(`نام پلن «${key}» نامعتبره`);
    if (!(d >= 1 && d <= 3650)) throw new Error(`تعداد روز پلن «${key}» باید بین ۱ تا ۳۶۵۰ باشه`);
    if (!(p >= 0 && p <= 100000000)) throw new Error(`قیمت پلن «${key}» نامعتبره`);
    if (out.some((x) => x.key === key)) throw new Error(`کلید تکراری: ${key}`);
    out.push({ key, name: name.replace(/[<>]/g, ""), days: d, price: p });
  }
  if (!out.length || out.length > 6) throw new Error("بین ۱ تا ۶ پلن لازمه");
  return out;
}
const plansToText = (plans) => plans.map((p) => `${p.key}|${p.name}|${p.days}|${p.price}`).join("\n");
async function getSettings(db) {
  const rows = (await db.prepare("SELECT k,v FROM settings").all()).results || [];
  const o = { ...DEFAULTS };
  for (const r of rows) if (r.k in DEFAULTS) o[r.k] = r.v;
  let plans;
  try { plans = parsePlans(o.plans); } catch (e) { plans = parsePlans(DEFAULTS.plans); }
  return {
    free_limit: Math.max(0, parseInt(o.free_limit) || 0),
    sub_limit: Math.max(0, parseInt(o.sub_limit) || 0),
    free_countries: String(o.free_countries).toLowerCase().replace(/[^a-z,]/g, ""),
    buy_text: String(o.buy_text),
    pay_text: String(o.pay_text),
    ref_days: Math.min(365, Math.max(0, parseInt(o.ref_days) || 0)),
    ref_credit: Math.min(10000000, Math.max(0, parseInt(o.ref_credit) || 0)),
    remind_days: Math.min(30, Math.max(0, parseInt(o.remind_days) || 0)),
    admin_notify: o.admin_notify !== "0",
    status_level: STATUS_LEVELS.has(o.status_level) ? o.status_level : "ok",
    status_note: String(o.status_note || "").slice(0, 200),
    msg_welcome: String(o.msg_welcome || "").slice(0, 1000),
    msg_reminder: String(o.msg_reminder || DEFAULTS.msg_reminder),
    msg_approved: String(o.msg_approved || DEFAULTS.msg_approved),
    points_enabled: o.points_enabled === "1",
    points_rate: Math.min(1000, Math.max(0, parseInt(o.points_rate) || 0)),
    points_value: Math.min(1000, Math.max(1, parseInt(o.points_value) || 1)),
    points_invite: Math.min(100000, Math.max(0, parseInt(o.points_invite) || 0)),
    points_min: Math.min(1000000, Math.max(0, parseInt(o.points_min) || 0)),
    plans,
    plans_text: plansToText(plans),
  };
}
const dayStartOf = (now) => Math.floor((now + TEHRAN) / 86400000) * 86400000 - TEHRAN;

const PERIODS = { day: "روز", week: "هفته", month: "ماه" };
function g2j(gy, gm, gd) {
  const g = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let jy = gy > 1600 ? 979 : 0; gy -= gy > 1600 ? 1600 : 621;
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days = 365 * gy + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100) + Math.floor((gy2 + 399) / 400) - 80 + gd + g[gm - 1];
  jy += 33 * Math.floor(days / 12053); days %= 12053;
  jy += 4 * Math.floor(days / 1461); days %= 1461;
  if (days > 365) { jy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return [jm, jd];
}
// شروع دوره به وقت ایران: روز / هفته (از شنبه) / ماه شمسی
function periodStartOf(now, period) {
  const ds = dayStartOf(now);
  if (period === "week") {
    const dow = new Date(now + TEHRAN).getUTCDay(); // 0=یکشنبه ... 6=شنبه
    return ds - ((dow + 1) % 7) * 86400000;
  }
  if (period === "month") {
    const t = new Date(now + TEHRAN);
    const jd = g2j(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())[1];
    return ds - (jd - 1) * 86400000;
  }
  return ds;
}

async function quotaInfo(db, tgId) {
  const now = Date.now();
  const id = String(tgId);
  const st = await getSettings(db);
  const sub = await db.prepare("SELECT until FROM subs WHERE tg_id=?").bind(id).first();
  const subActive = !!(sub && sub.until > now);
  const ul = await db.prepare("SELECT lim,period,unlock,until FROM user_limits WHERE tg_id=?").bind(id).first();
  const custom = !!(ul && (!ul.until || ul.until > now));
  const period = custom && PERIODS[ul.period] ? ul.period : "day";
  const baseLimit = custom ? ul.lim : (subActive ? st.sub_limit : st.free_limit);
  const occasion = await db.prepare("SELECT bonus,starts,ends FROM occasion_quota WHERE id=1").first();
  const bonus = occasion && occasion.starts <= now && now < occasion.ends ? occasion.bonus : 0;
  const limit = baseLimit + bonus;
  const periodStart = periodStartOf(now, period);
  const used = (await db.prepare("SELECT COUNT(*) n FROM config_log WHERE tg_id=? AND ts>=?").bind(id, periodStart).first()).n;
  const unlock = subActive || (custom && !!ul.unlock);
  return {
    used, limit, baseLimit, bonus, remaining: Math.max(0, limit - used), period, periodStart,
    custom, unlock, sub: subActive, sub_until: subActive ? sub.until : null,
    buy_text: st.buy_text, free_countries: st.free_countries,
  };
}

async function me(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  const db = await getDB(env);
  if (!(await isMember(env, db, sess.tg_id))) return json({ error: "join" }, 403);
  const q = await quotaInfo(db, sess.tg_id);
  return json({ name: sess.name, username: sess.username, ...q, free_countries: q.free_countries.split(",").filter(Boolean) });
}

async function memberCheck(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  const db = await getDB(env);
  return json({ ok: await isMember(env, db, sess.tg_id, true) });
}

/* ---------------- config generation (server side) ---------------- */
const P4 = { fr: "51.158", de: "138.201", ae: "94.200", tr: "45.32", iq: "185.66", fi: "65.108", jp: "160.16", us: "104.248", sa: "185.25", gb: "51.140", kr: "141.164", om: "185.93" };
const P6 = {
  fr: ["2a01:4f8:1:abcd"], de: ["2a01:4f8:1:4321"], ae: ["2a0c:4b00:1234:5678"], tr: ["2a0c:4b00:aaaa:bbbb"],
  jp: ["2400:8901:abcd:1234"], us: ["2604:a880:4:abcd"], sa: ["2a0c:4b00:5a00:1234"], gb: ["2a00:23c8:abcd:1234"],
};
const rnd = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
function wgKey() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  b[0] &= 248; b[31] &= 127; b[31] |= 64;
  let bin = ""; for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin);
}
const addr4 = (c) => `${P4[c] || "94.100"}.${rnd(255)}.${rnd(255)}`;
function addr6(c) {
  const a = P6[c] || ["2a0c:4b00:cccc:dddd"];
  const h = () => rnd(65536).toString(16).padStart(4, "0");
  return `${a[rnd(a.length)]}:${h()}:${h()}:${h()}:${h()}`;
}
function buildConfig({ region, dns, mtu, mode, role }) {
  const v4 = addr4(region), v6 = addr6(region);
  let iface = `PrivateKey = ${wgKey()}\nAddress = ${v4}/32, ${v6}/128`;
  if (dns) iface += `\nDNS = ${dns}`;
  if (mtu) iface += `\nMTU = ${mtu}`;
  const now = new Date().toISOString().slice(0, 10);
  return `# IMRC CODM Pro Ultra Config\n# Game Mode: ${mode.toUpperCase()} | Role: ${role.toUpperCase()}\n# Built: ${now}\n# Optimized for Call of Duty Mobile\n\n[Interface]\n${iface}\n\n[Peer]\nPublicKey = ${wgKey()}\nEndpoint = ${v4}:51820\n# LowLatency=true | PacketPriority=game`;
}
const MODES = new Set(["ranked", "br", "mp"]);
const ROLES = new Set(["attacker", "defender", "support"]);

// وقتی کاربر به سقف می‌رسه، ادمین یک بار در هر دوره خبر می‌گیره
async function capAlert(env, db, sess, q) {
  const r = await db.prepare("INSERT OR IGNORE INTO cap_alerts(tg_id,period_start) VALUES(?,?)").bind(String(sess.tg_id), q.periodStart).run();
  if (!(r.meta && r.meta.changes)) return;
  const who = sess.name || (sess.username ? "@" + sess.username : String(sess.tg_id));
  await notifyAdmin(env, db, `🚧 ${who} (${sess.tg_id}) به سقف ${fa(q.limit)} کانفیگ در ${PERIODS[q.period]} رسید.`);
}

async function createConfig(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  let b;
  try { b = JSON.parse(await request.text()); } catch { return json({ error: "bad" }, 400); }
  const r = await issueConfig(env, sess, b, { cf: request.cf, ua: request.headers.get("User-Agent") || "", ip: request.headers.get("CF-Connecting-IP") || "" });
  return json(r.body, r.status);
}

// هسته‌ی ساخت کانفیگ؛ پنل و ربات هر دو از اینجا رد می‌شن، پس همه‌ی محدودیت‌ها یکی‌اند.
// نمک هش IP: هرگز ثابت عمومی نباشد. اولویت: IP_SALT → ADMIN_PASSWORD → BOT_TOKEN (همه‌ی این‌ها secret هستند)
function ipSalt(env) {
  return String(env.IP_SALT || env.ADMIN_PASSWORD || env.BOT_TOKEN || "");
}
async function issueConfig(env, sess, b, meta) {
  const json = (body, status = 200) => ({ status, body });
  const region = String(b.region || "").toLowerCase();
  if (!/^[a-z]{2}$/.test(region)) return json({ error: "کشور نامعتبر است" }, 400);
  const dns = b.dns ? String(b.dns) : "";
  if (dns && !/^[0-9a-fA-F:.,\s]{3,80}$/.test(dns)) return json({ error: "DNS نامعتبر است" }, 400);
  let mtu = "";
  if (b.mtu) { const n = parseInt(b.mtu); if (!(n >= 576 && n <= 1500)) return json({ error: "MTU نامعتبر است" }, 400); mtu = String(n); }
  const mode = MODES.has(b.mode) ? b.mode : "ranked";
  const role = ROLES.has(b.role) ? b.role : "attacker";
  const name = imrcName(b.name);

  const db = await getDB(env);
  const now = Date.now();
  if (!(await isMember(env, db, sess.tg_id))) return json({ error: "join", message: `برای استفاده باید عضو کانال ${CHANNEL} باشی.` }, 403);
  if (!(await rateOk(db, "cfg:" + String(sess.tg_id), 30, 60000))) return json({ error: "rate", message: "خیلی سریع درخواست دادی؛ چند ثانیه صبر کن." }, 429);
  const q = await quotaInfo(db, sess.tg_id);
  if (!q.unlock) {
    const locked = (what) => json({ error: "premium", message: `${what} مخصوص کاربران اشتراکه.\n\n${q.buy_text}` }, 403);
    if (!q.free_countries.split(",").includes(region)) return locked("این کشور");
    if (dns && !FREE_DNS.includes(dns.replace(/\s+/g, " ").trim())) return locked("این DNS");
    if (mtu && !MTU_PRESETS.includes(mtu)) return locked("MTU دلخواه");
  }
  // ثبت اتمیک: فقط اگر هنوز سهمیه مونده باشه
  const ins = await db.prepare(
    `INSERT INTO config_log(tg_id,ts,region)
     SELECT ?,?,? WHERE (SELECT COUNT(*) FROM config_log WHERE tg_id=? AND ts>=?) < ? +
       COALESCE((SELECT bonus FROM occasion_quota WHERE id=1 AND starts<=? AND ends>?),0)`
  ).bind(String(sess.tg_id), now, region, String(sess.tg_id), q.periodStart, q.baseLimit, now, now).run();
  const ok = ins && ins.meta ? ins.meta.changes > 0 : false;
  if (!ok) {
    await capAlert(env, db, sess, q).catch(() => {});
    return json({ error: "limit", message: q.buy_text, used: q.used, limit: q.limit, period: q.period, sub: q.sub, custom: q.custom, unlock: q.unlock }, 429);
  }

  const vid = "tg" + String(sess.tg_id).replace(/[^0-9]/g, "");
  const ua = meta.ua || "";
  const ipHash = await sha((meta.ip || "") + ipSalt(env));
  const batchRes = await db.batch([
    db.prepare(
      `INSERT INTO visitors(vid,first_seen,last_seen,country,city,device,ip_hash,visits,configs,actions,last_name,tg_id,tg_name,tg_username)
       VALUES(?,?,?,?,?,?,?,0,1,0,?,?,?,?)
       ON CONFLICT(vid) DO UPDATE SET last_seen=excluded.last_seen, configs=configs+1,
         last_name=COALESCE(excluded.last_name,last_name),
         tg_id=excluded.tg_id, tg_name=excluded.tg_name, tg_username=excluded.tg_username`
    ).bind(vid, now, now, (meta.cf && meta.cf.country) || "", (meta.cf && meta.cf.city) || "", device(ua), ipHash,
      name || null, String(sess.tg_id), sess.name || "", sess.username || ""),
    db.prepare("INSERT INTO events(ts,vid,type,name,region,mode,role,detail) VALUES(?,?,?,?,?,?,?,?)")
      .bind(now, vid, "config", name, region, mode, role, ""),
  ]);
  const config = buildConfig({ region, dns, mtu, mode, role });
  // فایل کامل کانفیگ ۳۰ روز نگه داشته می‌شه (پنل و ربات هر دو از همین‌جا رد می‌شن)
  const evId = batchRes && batchRes[1] && batchRes[1].meta ? batchRes[1].meta.last_row_id : null;
  await db.prepare("INSERT INTO config_files(event_id,tg_id,ts,expires,name,region,body) VALUES(?,?,?,?,?,?,?)")
    .bind(evId, String(sess.tg_id), now, now + CONFIG_FILE_MS, name || "IMRC", region, config).run();
  return json({ config, name, region, mode, role, used: q.used + 1, limit: q.limit, remaining: Math.max(0, q.limit - q.used - 1), period: q.period, sub: q.sub, sub_until: q.sub_until, custom: q.custom, unlock: q.unlock });
}

/* ---------------- /api/track ---------------- */
const TYPES = new Set(["visit", "ping", "action"]);
async function track(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return new Response(null, { status: 401 });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2000) return new Response(null, { status: 413 });
    body = JSON.parse(raw);
  } catch { return new Response(null, { status: 400 }); }
  const type = body && body.type;
  const data = (body && body.data) || {};
  if (!TYPES.has(type)) return new Response(null, { status: 400 });

  const db = await getDB(env);
  const now = Date.now();
  const vid = "tg" + String(sess.tg_id).replace(/[^0-9]/g, "");
  const ua = request.headers.get("User-Agent") || "";
  const ipHash = await sha((request.headers.get("CF-Connecting-IP") || "") + ipSalt(env));
  const country = (request.cf && request.cf.country) || "";
  const city = (request.cf && request.cf.city) || "";
  const name = type === "config" ? imrcName(data.name) : "";
  const dv = type === "visit" ? 1 : 0, dc = type === "config" ? 1 : 0, da = type === "action" ? 1 : 0;

  const stmts = [
    db.prepare(
      `INSERT INTO visitors(vid,first_seen,last_seen,country,city,device,ip_hash,visits,configs,actions,last_name,tg_id,tg_name,tg_username)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(vid) DO UPDATE SET
         last_seen=excluded.last_seen, country=excluded.country, city=excluded.city,
         device=excluded.device, ip_hash=excluded.ip_hash,
         visits=visits+excluded.visits, configs=configs+excluded.configs, actions=actions+excluded.actions,
         last_name=COALESCE(excluded.last_name,last_name),
         tg_id=excluded.tg_id, tg_name=excluded.tg_name, tg_username=excluded.tg_username`
    ).bind(vid, now, now, country, city, device(ua), ipHash, dv, dc, da, name || null,
      String(sess.tg_id), sess.name || "", sess.username || ""),
  ];
  if (type !== "ping") {
    stmts.push(
      db.prepare("INSERT INTO events(ts,vid,type,name,region,mode,role,detail) VALUES(?,?,?,?,?,?,?,?)").bind(
        now, vid, type, type === "config" ? name : clean(data.name),
        clean(data.region, 8), clean(data.mode, 16), clean(data.role, 16), clean(data.detail, 60))
    );
  }
  await db.batch(stmts);
  return new Response(null, { status: 204 });
}

/* ---------------- /api/admin/* ---------------- */
const ADMIN_SESSION_MS = 7 * 86400000;
const LOCK_IP = { max: 5, win: 15 * 60000, lock: 15 * 60000 };          // ۵ رمز اشتباه از یک IP → ۱۵ دقیقه قفل
const LOCK_GLOBAL = { max: 30, win: 60 * 60000, lock: 30 * 60000 };    // ۳۰ اشتباه کل در ساعت → ۳۰ دقیقه قفل رمز برای همه

async function lockedUntil(db, keys) {
  const now = Date.now();
  let until = 0;
  for (const k of keys) {
    const r = await db.prepare("SELECT locked_until FROM auth_fails WHERE k=?").bind(k).first();
    if (r && r.locked_until > now) until = Math.max(until, r.locked_until);
  }
  return until;
}
async function bumpFail(db, k, o) {
  const now = Date.now();
  const r = await db.prepare("SELECT fails,first FROM auth_fails WHERE k=?").bind(k).first();
  let fails = 1, first = now;
  if (r && now - r.first < o.win) { fails = r.fails + 1; first = r.first; }
  let locked = 0;
  if (fails >= o.max) { locked = now + o.lock; fails = 0; first = now; }
  await db.prepare("INSERT INTO auth_fails(k,fails,first,locked_until) VALUES(?,?,?,?) ON CONFLICT(k) DO UPDATE SET fails=excluded.fails, first=excluded.first, locked_until=excluded.locked_until")
    .bind(k, fails, first, locked).run();
}

// ورود ادمین: کوکی نشست (از تلگرام) یا Bearer با رمز. رمز اشتباه قفل می‌شه.
async function adminAuth(request, env) {
  if (!env.ADMIN_PASSWORD && !env.ADMIN_TG_ID) return json({ error: "ADMIN_PASSWORD یا ADMIN_TG_ID تنظیم نشده" }, 500);
  const db = await getDB(env);
  const sid = cookie(request, "imrc_admin");
  if (/^[a-f0-9]{32}$/.test(sid)) {
    const row = await db.prepare("SELECT created FROM admin_sessions WHERE sid=?").bind(sid).first();
    if (row && Date.now() - row.created < ADMIN_SESSION_MS) return null;
  }
  const auth = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!env.ADMIN_PASSWORD || !auth) return json({ error: "login" }, 401);
  const ipKey = "ip:" + (await sha(request.headers.get("CF-Connecting-IP") || "none"));
  const until = await lockedUntil(db, [ipKey, "global"]);
  if (until) {
    const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
    return json({ error: `به‌خاطر تلاش‌های زیاد قفل شده. ${fa(mins)} دقیقه دیگه امتحان کن.`, locked: true }, 429);
  }
  if (safeEq(auth, env.ADMIN_PASSWORD)) {
    await db.prepare("DELETE FROM auth_fails WHERE k=?").bind(ipKey).run();
    return null;
  }
  await bumpFail(db, ipKey, LOCK_IP);
  await bumpFail(db, "global", LOCK_GLOBAL);
  return json({ error: "رمز اشتباه است" }, 401);
}

// ورود ادمین با تلگرام
async function adminTgStart(env) {
  if (!env.ADMIN_TG_ID || !env.BOT_TOKEN) return json({ error: "ADMIN_TG_ID یا BOT_TOKEN تنظیم نشده" }, 500);
  const db = await getDB(env);
  const now = Date.now(), token = randHex(12);
  await db.batch([
    db.prepare("DELETE FROM admin_tokens WHERE created<?").bind(now - 3600000),
    db.prepare("INSERT INTO admin_tokens(token,created,verified) VALUES(?,?,0)").bind(token, now),
  ]);
  const bot = await botUsername(env);
  return json({ token, url: `https://t.me/${bot}?start=adm_${token}` });
}

async function adminTgCheck(env, url) {
  const token = url.searchParams.get("token") || "";
  if (!/^[a-f0-9]{24}$/.test(token)) return json({ status: "expired" });
  const db = await getDB(env);
  const now = Date.now();
  const row = await db.prepare("SELECT created,verified FROM admin_tokens WHERE token=?").bind(token).first();
  if (!row || now - row.created > TOKEN_MS) return json({ status: "expired" });
  if (!row.verified) return json({ status: "pending" });
  const sid = randHex(16);
  await db.batch([
    db.prepare("INSERT INTO admin_sessions(sid,created) VALUES(?,?)").bind(sid, now),
    db.prepare("DELETE FROM admin_sessions WHERE created<?").bind(now - ADMIN_SESSION_MS),
    db.prepare("DELETE FROM admin_tokens WHERE token=?").bind(token),
  ]);
  return json({ status: "ok" }, 200, {
    "Set-Cookie": `imrc_admin=${sid}; Path=/; Max-Age=${ADMIN_SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Strict`,
  });
}

async function adminLogout(request, env) {
  const sid = cookie(request, "imrc_admin");
  if (/^[a-f0-9]{32}$/.test(sid)) {
    const db = await getDB(env);
    await db.prepare("DELETE FROM admin_sessions WHERE sid=?").bind(sid).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": "imrc_admin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict" });
}

async function adminCodes(request, env) {
  const db = await getDB(env);
  if (request.method === "GET") {
    const r = await db.prepare("SELECT code,percent,max_uses,used,expires,active,created FROM discount_codes ORDER BY created DESC LIMIT 200").all();
    const p = await db.prepare("SELECT code,tg_id,percent,max_uses,used,expires,min_amount,active,created FROM personal_codes ORDER BY created DESC LIMIT 200").all();
    return json({ codes: r.results || [], personal: p.results || [] });
  }
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const code = String(b.code || "").toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return json({ error: "کد باید ۳ تا ۳۲ کاراکتر انگلیسی یا عدد باشه" }, 400);
  if (b.disable !== undefined) {
    await audit(db, "admin", b.disable ? "code_disable" : "code_enable", code, "");
    await db.prepare("UPDATE discount_codes SET active=? WHERE code=?").bind(b.disable ? 0 : 1, code).run();
    await db.prepare("UPDATE personal_codes SET active=? WHERE code=?").bind(b.disable ? 0 : 1, code).run();
    return json({ ok: true });
  }
  const pct = parseInt(b.percent), max = parseInt(b.max_uses) || 0, days = parseInt(b.days) || 0;
  if (!(pct >= 1 && pct <= 100)) return json({ error: "درصد تخفیف باید بین ۱ تا ۱۰۰ باشه" }, 400);
  if (!(max >= 0 && max <= 100000) || !(days >= 0 && days <= 3650)) return json({ error: "مقادیر نامعتبره" }, 400);
  const exp = days ? Date.now() + days * 86400000 : null;
  const owner = String(b.tg_id || "").replace(/[^0-9]/g, "");
  if (b.tg_id !== undefined && b.tg_id !== "" && !/^[0-9]{3,20}$/.test(owner)) return json({ error: "شناسه کاربر نامعتبره" }, 400);
  const minAmount = parseInt(b.min_amount) || 0;
  if (!(minAmount >= 0 && minAmount <= 100000000)) return json({ error: "حداقل مبلغ خرید نامعتبره" }, 400);
  if (owner) {
    try {
      await db.prepare("INSERT INTO personal_codes(code,tg_id,percent,max_uses,used,expires,min_amount,active,created) VALUES(?,?,?,?,0,?,?,1,?)")
        .bind(code, owner, pct, max, exp, minAmount, Date.now()).run();
      await audit(db, "admin", "personal_code_create", owner, `${code} • ${pct}% • سقف ${max || "∞"}`);
    } catch { return json({ error: "این کد قبلاً ساخته شده" }, 409); }
    return json({ ok: true, code, tg_id: owner });
  }
  try {
    await db.prepare("INSERT INTO discount_codes(code,percent,max_uses,used,expires,active,created) VALUES(?,?,?,0,?,1,?)")
      .bind(code, pct, max, exp, Date.now()).run();
    await audit(db, "admin", "code_create", code, `${pct}% • سقف ${max || "∞"}`);
  } catch { return json({ error: "این کد قبلاً ساخته شده" }, 409); }
  return json({ ok: true, code });
}

// افزودن روز اشتراک (اگر از قبل اشتراک داره، روی تاریخ فعلی اضافه می‌شه)
async function grantSub(db, tgId, days) {
  const now = Date.now();
  const cur = await db.prepare("SELECT until FROM subs WHERE tg_id=?").bind(String(tgId)).first();
  const until = Math.max(now, (cur && cur.until) || 0) + days * 86400000;
  await db.prepare("INSERT INTO subs(tg_id,until) VALUES(?,?) ON CONFLICT(tg_id) DO UPDATE SET until=excluded.until")
    .bind(String(tgId), until).run();
  return until;
}
async function adminStats(env) {
  const db = await getDB(env);
  const now = Date.now();
  const dayStart = Math.floor((now + TEHRAN) / 86400000) * 86400000 - TEHRAN;
  const from14 = dayStart - 13 * 86400000;
  const P = (q, ...b) => db.prepare(q).bind(...b);
  const [tot, online, today, daily, regions, modes, visitors, events] = await db.batch([
    P("SELECT COUNT(*) v, COALESCE(SUM(visits),0) vis, COALESCE(SUM(configs),0) c, COALESCE(SUM(actions),0) a FROM visitors"),
    P("SELECT COUNT(*) n FROM visitors WHERE last_seen>?", now - 90000),
    P("SELECT (SELECT COUNT(*) FROM visitors WHERE last_seen>=?) v, (SELECT COUNT(*) FROM events WHERE type='config' AND ts>=?) c", dayStart, dayStart),
    P("SELECT CAST((ts+?)/86400000 AS INTEGER) d, COUNT(*) c FROM events WHERE type='config' AND ts>=? GROUP BY d ORDER BY d", TEHRAN, from14),
    P("SELECT region k, COUNT(*) c FROM events WHERE type='config' AND region<>'' GROUP BY region ORDER BY c DESC LIMIT 8"),
    P("SELECT mode k, COUNT(*) c FROM events WHERE type='config' AND mode<>'' GROUP BY mode ORDER BY c DESC LIMIT 8"),
    P("SELECT v.vid,v.first_seen,v.last_seen,v.country,v.city,v.device,v.visits,v.configs,v.actions,v.last_name,v.tg_id,v.tg_name,v.tg_username,s.until sub_until,b.tg_id banned,ul.lim ul_lim,ul.period ul_period,ul.unlock ul_unlock,ul.until ul_until FROM visitors v LEFT JOIN subs s ON s.tg_id=v.tg_id LEFT JOIN bans b ON b.tg_id=v.tg_id LEFT JOIN user_limits ul ON ul.tg_id=v.tg_id ORDER BY v.last_seen DESC LIMIT 100"),
    P("SELECT e.ts,e.vid,e.type,e.name,e.region,e.mode,e.role,e.detail,v.tg_name,v.tg_username FROM events e LEFT JOIN visitors v ON v.vid=e.vid ORDER BY e.id DESC LIMIT 60"),
  ]);
  return json({
    now, dayStart, tehran: TEHRAN,
    totals: tot.results[0], online: online.results[0].n, today: today.results[0],
    daily: daily.results, regions: regions.results, modes: modes.results,
    visitors: visitors.results, events: events.results,
    settings: await getSettings(db),
  });
}

async function adminSub(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const tgId = String(b.tg_id || "");
  const days = parseInt(b.days);
  if (!/^[0-9]{3,20}$/.test(tgId) || !(days >= 0 && days <= 3650)) return json({ error: "ورودی نامعتبر" }, 400);
  const db = await getDB(env);
  if (days === 0) {
    await audit(db, "admin", "sub_revoke", tgId, "");
    await db.prepare("DELETE FROM subs WHERE tg_id=?").bind(tgId).run();
    return json({ ok: true, until: null });
  }
  const until = await grantSub(db, tgId, days);
  await audit(db, "admin", "sub_grant", tgId, `${days} روز`);
  if (env.BOT_TOKEN) {
    const when = new Date(until).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
    await tg(env, "sendMessage", { chat_id: tgId, text: `⭐ اشتراکت فعال شد.\nتا تاریخ ${when} می‌تونی روزانه تا ${(await getSettings(db)).sub_limit} کانفیگ بسازی.` }).catch(() => {});
  }
  return json({ ok: true, until });
}

async function adminUserLimit(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const tgId = String(b.tg_id || "");
  if (!/^[0-9]{3,20}$/.test(tgId)) return json({ error: "ورودی نامعتبر" }, 400);
  const db = await getDB(env);
  if (b.reset) {
    await audit(db, "admin", "limit_reset", tgId, "");
    await db.prepare("DELETE FROM user_limits WHERE tg_id=?").bind(tgId).run();
    return json({ ok: true });
  }
  const lim = parseInt(b.limit), days = parseInt(b.days) || 0;
  const period = String(b.period || "");
  if (!(lim >= 0 && lim <= 1000) || !PERIODS[period] || !(days >= 0 && days <= 3650))
    return json({ error: "تعداد، دوره یا مدت نامعتبر است" }, 400);
  const unlock = b.unlock ? 1 : 0;
  const until = days ? Date.now() + days * 86400000 : null;
  await audit(db, "admin", "limit", tgId, `${lim} در ${PERIODS[period]}${unlock ? " + باز" : ""}${days ? " • " + days + " روز" : ""}`);
  await db.prepare(
    "INSERT INTO user_limits(tg_id,lim,period,unlock,until) VALUES(?,?,?,?,?) ON CONFLICT(tg_id) DO UPDATE SET lim=excluded.lim, period=excluded.period, unlock=excluded.unlock, until=excluded.until"
  ).bind(tgId, lim, period, unlock, until).run();
  if (env.BOT_TOKEN)
    await tg(env, "sendMessage", { chat_id: tgId, text: `⚙️ سقف ساخت کانفیگ تو تنظیم شد: ${lim} کانفیگ در هر ${PERIODS[period]}${unlock ? " (همه‌ی امکانات باز)" : ""}.` }).catch(() => {});
  return json({ ok: true, until });
}

async function adminBan(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const tgId = String(b.tg_id || "");
  if (!/^[0-9]{3,20}$/.test(tgId)) return json({ error: "ورودی نامعتبر" }, 400);
  const db = await getDB(env);
  await audit(db, "admin", b.ban ? "ban" : "unban", tgId, b.ban ? clean(b.reason, 100) : "");
  if (b.ban) {
    await db.batch([
      db.prepare("INSERT INTO bans(tg_id,reason,ts) VALUES(?,?,?) ON CONFLICT(tg_id) DO UPDATE SET reason=excluded.reason, ts=excluded.ts").bind(tgId, clean(b.reason, 100), Date.now()),
      db.prepare("DELETE FROM sessions WHERE tg_id=?").bind(tgId),
    ]);
    if (env.BOT_TOKEN) await tg(env, "sendMessage", { chat_id: tgId, text: "⛔ دسترسی تو به پنل مسدود شد." }).catch(() => {});
  } else {
    await db.prepare("DELETE FROM bans WHERE tg_id=?").bind(tgId).run();
    if (env.BOT_TOKEN) await tg(env, "sendMessage", { chat_id: tgId, text: "✅ مسدودیتت برداشته شد. می‌تونی دوباره وارد پنل بشی." }).catch(() => {});
  }
  return json({ ok: true });
}

async function adminOccasionQuota(request, env) {
  const db = await getDB(env);
  if (request.method === "GET") {
    const row = await db.prepare("SELECT bonus,starts,ends FROM occasion_quota WHERE id=1").first();
    return json(row || { bonus: 0, starts: 0, ends: 0 }, 200, { "Cache-Control": "no-store" });
  }
  let b; try { b = await request.json(); } catch { return json({ error: "invalid" }, 400); }
  if (!Number.isInteger(b.bonus) || b.bonus < 0 || b.bonus > 1000 || !Number.isSafeInteger(b.starts) || !Number.isSafeInteger(b.ends) ||
      (b.bonus > 0 && (b.starts < 1 || b.ends <= b.starts || b.ends - b.starts > 366 * 86400000)))
    return json({ error: "سهمیه یا بازه زمانی نامعتبر است (حداکثر ۳۶۶ روز)" }, 400);
  if (!b.bonus) { b.starts = 0; b.ends = 0; }
  await db.prepare("INSERT INTO occasion_quota(id,bonus,starts,ends) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET bonus=excluded.bonus,starts=excluded.starts,ends=excluded.ends").bind(b.bonus,b.starts,b.ends).run();
  await audit(db, "admin", "occasion_quota", "", `${b.bonus} ${b.starts} ${b.ends}`);
  return json({ ok: true }, 200, { "Cache-Control": "no-store" });
}

async function adminSettings(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const fl = parseInt(b.free_limit), sl = parseInt(b.sub_limit), rd = parseInt(b.ref_days);
  if (!(fl >= 0 && fl <= 1000) || !(sl >= 0 && sl <= 1000)) return json({ error: "سقف باید بین ۰ تا ۱۰۰۰ باشد" }, 400);
  if (!(rd >= 0 && rd <= 365)) return json({ error: "روز جایزه‌ی دعوت باید بین ۰ تا ۳۶۵ باشه" }, 400);
  const fc = String(b.free_countries || "").toLowerCase().replace(/[^a-z,]/g, "").replace(/,+/g, ",").replace(/^,|,$/g, "");
  if (!/^[a-z]{2}(,[a-z]{2})*$/.test(fc)) return json({ error: "کشورهای رایگان باید کد دو حرفی و با ویرگول جدا باشد (مثل tr,de,ae)" }, 400);
  const text = String(b.buy_text || "").replace(/[\u0000-\u0008]/g, "").trim().slice(0, 400) || DEFAULTS.buy_text;
  const payText = String(b.pay_text || "").replace(/[\u0000-\u0008]/g, "").trim().slice(0, 400) || DEFAULTS.pay_text;
  let plans;
  try { plans = parsePlans(String(b.plans || "")); } catch (e) { return json({ error: e.message }, 400); }
  const remind = parseInt(b.remind_days);
  if (!(remind >= 0 && remind <= 30)) return json({ error: "یادآوری باید بین ۰ تا ۳۰ روز باشه" }, 400);
  const stLevel = String(b.status_level || "ok");
  if (!STATUS_LEVELS.has(stLevel)) return json({ error: "وضعیت سرویس نامعتبره" }, 400);
  const stNote = String(b.status_note || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, 200);
  const refCredit = b.ref_credit === undefined ? 0 : parseInt(b.ref_credit);
  if (!(refCredit >= 0 && refCredit <= 10000000)) return json({ error: "اعتبار دعوت باید بین ۰ تا ۱۰٬۰۰۰٬۰۰۰ تومان باشه" }, 400);
  const num = (v, min, max, fallback) => { const n = parseInt(v); return n >= min && n <= max ? n : fallback; };
  const pRate = b.points_rate === undefined ? 0 : parseInt(b.points_rate);
  const pValue = b.points_value === undefined ? 1 : parseInt(b.points_value);
  const pInvite = b.points_invite === undefined ? 0 : parseInt(b.points_invite);
  const pMin = b.points_min === undefined ? 100 : parseInt(b.points_min);
  if (!(pRate >= 0 && pRate <= 1000) || !(pValue >= 1 && pValue <= 1000) || !(pInvite >= 0 && pInvite <= 100000) || !(pMin >= 0 && pMin <= 1000000))
    return json({ error: "تنظیمات باشگاه امتیاز نامعتبر است" }, 400);
  const clr = (v, n) => String(v || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
  const msgWelcome = clr(b.msg_welcome, 1000);
  const msgReminder = clr(b.msg_reminder, 1000) || DEFAULTS.msg_reminder;
  const msgApproved = clr(b.msg_approved, 1000) || DEFAULTS.msg_approved;
  const db = await getDB(env);
  const up = (k, v) => db.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v);
  await audit(db, "admin", "settings", "", "تنظیمات بروزرسانی شد");
  await db.batch([
    up("ref_credit", String(refCredit)),
    up("msg_welcome", msgWelcome),
    up("msg_reminder", msgReminder),
    up("msg_approved", msgApproved),
    up("free_limit", String(fl)),
    up("sub_limit", String(sl)),
    up("free_countries", fc),
    up("buy_text", text),
    up("plans", plansToText(plans)),
    up("pay_text", payText),
    up("ref_days", String(rd)),
    up("remind_days", String(remind)),
    up("admin_notify", b.admin_notify ? "1" : "0"),
    up("status_level", stLevel),
    up("status_note", stNote),
    up("points_enabled", b.points_enabled ? "1" : "0"),
    up("points_rate", String(pRate)),
    up("points_value", String(pValue)),
    up("points_invite", String(pInvite)),
    up("points_min", String(pMin)),
  ]);
  return json({ ok: true });
}

async function adminWebhook(request, env) {
  if (!env.BOT_TOKEN) return json({ error: "BOT_TOKEN تنظیم نشده" }, 500);
  if (!env.TG_WEBHOOK_SECRET) return json({ error: "TG_WEBHOOK_SECRET تنظیم نشده" }, 500);
  const url = new URL(request.url);
  const me = await tg(env, "getMe");
  if (!me.ok) return json({ error: "BOT_TOKEN نامعتبر است" }, 400);
  const r = await tg(env, "setWebhook", {
    url: url.origin + "/api/tg/webhook",
    secret_token: env.TG_WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  const commands = await syncBotCommands(env);
  const profile = await syncBotProfile(env);
  return json({ ok: !!r.ok, bot: me.result.username, description: r.description || "", commands, profile }, r.ok ? 200 : 400);
}

/* ---------------- پشتیبانی (تیکت) ---------------- */
const TICKET_RATE = { max: 5, win: 600000 }; // حداکثر ۵ پیام در ۱۰ دقیقه از هر کاربر

async function supportMessage(env, db, msg, text) {
  const chatId = msg.chat.id, from = msg.from, tgId = String(from.id);
  const reply = (t) => tg(env, "sendMessage", { chat_id: chatId, text: t }).catch(() => {});
  if (text.length > 1000) return reply("پیامت خیلی طولانیه (حداکثر ۱۰۰۰ کاراکتر).");
  if (!env.ADMIN_TG_ID) return reply("پشتیبانی فعلاً در دسترس نیست.");
  if (await isBanned(db, tgId)) return reply("⛔ دسترسی تو مسدود شده.");
  const recent = await db.prepare(
    "SELECT COUNT(*) n FROM ticket_msgs m JOIN tickets t ON t.id=m.ticket_id WHERE t.tg_id=? AND m.sender='user' AND m.ts>?"
  ).bind(tgId, Date.now() - TICKET_RATE.win).first();
  if (recent.n >= TICKET_RATE.max) return reply("⏳ پیام‌های زیادی فرستادی. چند دقیقه دیگه دوباره بفرست.");

  const now = Date.now();
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  let t = await db.prepare("SELECT id FROM tickets WHERE tg_id=? AND status='open' ORDER BY id DESC LIMIT 1").bind(tgId).first();
  if (!t) {
    const r = await db.prepare("INSERT INTO tickets(tg_id,name,username,status,created,updated) VALUES(?,?,?,'open',?,?)")
      .bind(tgId, name, from.username || "", now, now).run();
    t = { id: r.meta.last_row_id };
  }
  const mr = await db.prepare("INSERT INTO ticket_msgs(ticket_id,sender,text,ts) VALUES(?,?,?,?)").bind(t.id, "user", text, now).run();
  await db.prepare("UPDATE tickets SET updated=? WHERE id=?").bind(now, t.id).run();

  const cap = `🎫 تیکت #${t.id} — ${name || "-"}${from.username ? " (@" + from.username + ")" : ""}\n🆔 ${tgId}\n\n${text}\n\nبرای پاسخ، روی همین پیام Reply کن یا از پنل پاسخ بده.`;
  const sent = await tg(env, "sendMessage", { chat_id: env.ADMIN_TG_ID, text: cap }).catch(() => ({ ok: false }));
  if (sent.ok) await db.prepare("UPDATE ticket_msgs SET admin_msg_id=? WHERE id=?").bind(sent.result.message_id, mr.meta.last_row_id).run();
  return reply(`✅ پیامت برای پشتیبانی ثبت شد (تیکت #${t.id}). به‌زودی جواب می‌گیری.`);
}

// پاسخ ادمین (از پنل یا Reply تلگرام) → ارسال به کاربر
async function ticketReply(env, db, id, text) {
  const t = await db.prepare("SELECT id,tg_id FROM tickets WHERE id=?").bind(id).first();
  if (!t) return { error: "تیکت پیدا نشد", status: 404 };
  const now = Date.now();
  await db.prepare("INSERT INTO ticket_msgs(ticket_id,sender,text,ts) VALUES(?,?,?,?)").bind(id, "admin", text, now).run();
  await db.prepare("UPDATE tickets SET status='open', updated=? WHERE id=?").bind(now, id).run();
  await recordMiniNotice(db, t.tg_id, "support", `پاسخ جدید برای تیکت #${id} ثبت شد.`).catch(() => {});
  const enabled = await notificationEnabled(db, t.tg_id, "ticket");
  const r = enabled ? await tg(env, "sendMessage", { chat_id: t.tg_id, text: `💬 پاسخ پشتیبانی (تیکت #${id}):\n\n${text}` }).catch(() => ({ ok: false })) : { ok: false };
  return { ok: true, delivered: !!r.ok, notifications_disabled: !enabled };
}

async function adminReplyFromTelegram(env, db, msg, text) {
  const row = await db.prepare("SELECT ticket_id FROM ticket_msgs WHERE admin_msg_id=? AND sender='user'").bind(msg.reply_to_message.message_id).first();
  if (!row) return false;
  const res = await ticketReply(env, db, row.ticket_id, text.slice(0, 3500));
  await tg(env, "sendMessage", {
    chat_id: msg.chat.id,
    text: res.notifications_disabled ? `✅ پاسخ تیکت #${row.ticket_id} ذخیره شد؛ اعلان تلگرام توسط کاربر خاموش است.` : res.delivered ? `✅ پاسخ برای تیکت #${row.ticket_id} فرستاده شد.` : `⚠️ پاسخ ذخیره شد ولی به کاربر نرسید (احتمالاً ربات رو بلاک کرده).`,
  }).catch(() => {});
  return true;
}

async function adminTickets(env, url) {
  const db = await getDB(env);
  const status = url.searchParams.get("status") === "closed" ? "closed" : "open";
  const r = await db.prepare(`SELECT t.id,t.tg_id,t.name,t.username,t.status,t.updated,
      (SELECT text FROM ticket_msgs m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) last,
      (SELECT sender FROM ticket_msgs m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) last_sender
    FROM tickets t WHERE t.status=? ORDER BY t.updated DESC LIMIT 100`).bind(status).all();
  return json({ tickets: r.results || [] });
}

async function adminTicket(request, env, url) {
  const db = await getDB(env);
  if (request.method === "GET") {
    const id = parseInt(url.searchParams.get("id"));
    if (!(id > 0)) return json({ error: "bad" }, 400);
    const t = await db.prepare("SELECT id,tg_id,name,username,status,updated FROM tickets WHERE id=?").bind(id).first();
    if (!t) return json({ error: "تیکت پیدا نشد" }, 404);
    const msgs = await db.prepare("SELECT sender,text,ts FROM ticket_msgs WHERE ticket_id=? ORDER BY id").bind(id).all();
    return json({ ticket: t, messages: msgs.results || [] });
  }
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const id = parseInt(b.id);
  if (!(id > 0)) return json({ error: "bad" }, 400);
  if (b.action === "close") {
    await audit(db, "admin", "ticket_close", String(id), "");
    await db.prepare("UPDATE tickets SET status='closed', updated=? WHERE id=?").bind(Date.now(), id).run();
    return json({ ok: true });
  }
  if (b.action === "reply") {
    const text = String(b.text || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
    if (!text || text.length > 3500) return json({ error: "متن پاسخ باید بین ۱ تا ۳۵۰۰ کاراکتر باشه" }, 400);
    await audit(db, "admin", "ticket_reply", String(id), text.slice(0, 80));
    const res = await ticketReply(env, db, id, text);
    if (res.error) return json({ error: res.error }, res.status);
    return json({ ok: true, delivered: res.delivered, notifications_disabled: res.notifications_disabled });
  }
  return json({ error: "عملیات نامعتبر" }, 400);
}

/* ---------------- پشتیبانی آنلاین (گفتگوی داخل پنل) ---------------- */
const CHAT_MAX = 1000;
const chatClean = (v) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\r\n?/g, "\n").trim();
const chatRow = (r) => ({ id: r.id, from: r.sender === "admin" ? "admin" : "user", text: r.text, ts: r.ts });

// کاربر: فهرست پیام‌های خودش؛ ?read=1 یعنی پاسخ‌های ادمین دیده شد
async function chatUserGet(request, env, url) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  const db = await getDB(env);
  const uid = String(sess.tg_id);
  if (url.searchParams.get("read") === "1") {
    await db.prepare("UPDATE chat_msgs SET read_user=1 WHERE tg_id=? AND sender='admin' AND read_user=0").bind(uid).run();
  }
  const rows = (await db.prepare("SELECT id,sender,text,ts FROM chat_msgs WHERE tg_id=? ORDER BY id DESC LIMIT 100").bind(uid).all()).results || [];
  const unread = (await db.prepare("SELECT COUNT(*) n FROM chat_msgs WHERE tg_id=? AND sender='admin' AND read_user=0").bind(uid).first()).n;
  return json({ messages: rows.reverse().map(chatRow), unread });
}

async function chatUserPost(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const text = chatClean(b.text);
  if (!text) return json({ error: "پیامت خالیه." }, 400);
  if (text.length > CHAT_MAX) return json({ error: `پیام حداکثر ${CHAT_MAX} کاراکتر می‌تونه باشه.` }, 400);
  const db = await getDB(env);
  const uid = String(sess.tg_id);
  if (!(await isMember(env, db, uid))) return json({ error: "join", message: `برای استفاده باید عضو کانال ${CHANNEL} باشی.` }, 403);
  if (!(await rateOk(db, "chat:" + uid, 15, 60000))) return json({ error: "rate", message: "پیام‌های زیادی فرستادی؛ یک دقیقه صبر کن." }, 429);
  const now = Date.now();
  const r = await db.prepare("INSERT INTO chat_msgs(tg_id,sender,name,text,ts,read_user,read_admin) VALUES(?,?,?,?,?,1,0)")
    .bind(uid, "user", sess.name || "", text, now).run();
  if (adminTgId(env)) {
    const who = (sess.name || "کاربر") + (sess.username ? " (@" + sess.username + ")" : "") + " — " + uid;
    await tg(env, "sendMessage", { chat_id: adminTgId(env), text: `💬 پیام جدید در پشتیبانی آنلاین\n👤 ${who}\n\n${text.slice(0, 300)}\n\nپاسخ: پنل مدیریت ← پشتیبانی آنلاین` }).catch(() => {});
  }
  return json({ ok: true, message: { id: r.meta.last_row_id, from: "user", text, ts: now } });
}

// ادمین: فهرست گفتگوها با تعداد پیام خوانده‌نشده
async function chatAdminThreads(env, url) {
  const db = await getDB(env);
  const q = String(url.searchParams.get("q") || "").replace(/\D/g, "").slice(0, 20);
  const where = q ? "WHERE c.tg_id LIKE ?" : "";
  const sql = `SELECT c.tg_id, MAX(c.id) last_id, MAX(c.ts) last_ts,
      SUM(CASE WHEN c.sender='user' AND c.read_admin=0 THEN 1 ELSE 0 END) unread,
      (SELECT text FROM chat_msgs m WHERE m.tg_id=c.tg_id ORDER BY m.id DESC LIMIT 1) last_text,
      (SELECT sender FROM chat_msgs m WHERE m.tg_id=c.tg_id ORDER BY m.id DESC LIMIT 1) last_sender,
      (SELECT name FROM chat_msgs m WHERE m.tg_id=c.tg_id AND m.sender='user' ORDER BY m.id DESC LIMIT 1) name
    FROM chat_msgs c ${where} GROUP BY c.tg_id ORDER BY last_id DESC LIMIT 100`;
  const st = db.prepare(sql);
  const r = q ? await st.bind("%" + q + "%").all() : await st.all();
  const total = (await db.prepare("SELECT COUNT(*) n FROM chat_msgs WHERE sender='user' AND read_admin=0").first()).n;
  return json({ threads: r.results || [], unread_total: total });
}

async function chatAdminGet(env, url) {
  const db = await getDB(env);
  const uid = String(url.searchParams.get("tg") || "").replace(/\D/g, "");
  if (!uid) return json({ error: "کاربر مشخص نیست" }, 400);
  await db.prepare("UPDATE chat_msgs SET read_admin=1 WHERE tg_id=? AND sender='user' AND read_admin=0").bind(uid).run();
  const rows = (await db.prepare("SELECT id,sender,text,ts FROM chat_msgs WHERE tg_id=? ORDER BY id DESC LIMIT 200").bind(uid).all()).results || [];
  const who = await db.prepare("SELECT name FROM chat_msgs WHERE tg_id=? AND sender='user' ORDER BY id DESC LIMIT 1").bind(uid).first();
  return json({ tg_id: uid, name: who ? who.name : "", banned: await isBanned(db, uid), messages: rows.reverse().map(chatRow) });
}

async function chatAdminReply(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const uid = String(b.tg || "").replace(/\D/g, "");
  const text = chatClean(b.text);
  if (!uid) return json({ error: "کاربر مشخص نیست" }, 400);
  if (!text || text.length > CHAT_MAX) return json({ error: `متن پاسخ باید بین ۱ تا ${CHAT_MAX} کاراکتر باشه` }, 400);
  const db = await getDB(env);
  if (!(await db.prepare("SELECT 1 x FROM chat_msgs WHERE tg_id=? LIMIT 1").bind(uid).first())) return json({ error: "گفتگویی با این کاربر وجود نداره" }, 404);
  const now = Date.now();
  const r = await db.prepare("INSERT INTO chat_msgs(tg_id,sender,name,text,ts,read_user,read_admin) VALUES(?,?,?,?,?,0,1)")
    .bind(uid, "admin", "", text, now).run();
  await audit(db, "admin", "chat_reply", uid, text.slice(0, 80));
  const sent = await tg(env, "sendMessage", { chat_id: uid, text: `💬 پاسخ پشتیبانی IMRC:\n\n${text}\n\nبرای ادامه‌ی گفتگو وارد پنل شو و بخش «پشتیبانی» را باز کن.` }).catch(() => ({ ok: false }));
  return json({ ok: true, message: { id: r.meta.last_row_id, from: "admin", text, ts: now }, delivered: !!sent.ok });
}

/* ---------------- یادآوری انقضا (Cron) ---------------- */
const REMIND_BATCH = 15;
async function runReminders(env) {
  if (!env.BOT_TOKEN) return;
  const db = await getDB(env);
  const st = await getSettings(db);
  const now = Date.now();
  const rows = (await db.prepare(
    `SELECT s.tg_id, s.until FROM subs s LEFT JOIN reminders r ON r.tg_id=s.tg_id LEFT JOIN reminder_settings ns ON ns.tg_id=s.tg_id
     WHERE s.until>? AND COALESCE(ns.days,?)>0 AND s.until<=?+COALESCE(ns.days,?)*86400000 AND (r.until IS NULL OR r.until<>s.until)
       AND s.tg_id NOT IN (SELECT tg_id FROM bans)
     ORDER BY s.until LIMIT ?`
  ).bind(now, st.remind_days, now, st.remind_days, REMIND_BATCH).all()).results || [];
  for (const r of rows) {
    const days = Math.max(1, Math.ceil((r.until - now) / 86400000));
    const when = new Date(r.until).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
    const res = await tg(env, "sendMessage", {
      chat_id: r.tg_id,
      text: fill(st.msg_reminder, { days: fa(days), date: when }),
      reply_markup: { inline_keyboard: [[{ text: "💳 تمدید اشتراک", callback_data: "menu:plans" }]] },
    }).catch(() => ({ ok: false }));
    if (res.ok) await recordMiniNotice(db, r.tg_id, "reminder", `اشتراک شما ${fa(days)} روز دیگر منقضی می‌شود.`).catch(() => {});
    if (res.ok) await sendPush(env, db, r.tg_id, { title: "⏰ یادآوری اشتراک", body: `اشتراکت ${fa(days)} روز دیگه تموم می‌شه`, url: "/" }).catch(() => {});
    if (res.error_code === 429) break;
    // موفق یا کاربر بلاکمون کرده → دیگه تکرار نشه
    if (res.ok || res.error_code === 403) {
      await db.prepare("INSERT INTO reminders(tg_id,until) VALUES(?,?) ON CONFLICT(tg_id) DO UPDATE SET until=excluded.until")
        .bind(r.tg_id, r.until).run();
    }
  }
}

/* ---------------- پیام همگانی (Cron) ---------------- */
const BROADCAST_BATCH = 15;
const BC_TARGETS = ["all", "sub", "free", "new7", "expiring7"];
// گیرنده‌ها: همه‌ی کاربرهای ربات / فقط دارای اشتراک / فقط بدون اشتراک (ادمین و بن‌شده‌ها حذف)
function audience(target, now, adminId) {
  let sql = "tg_id<>? AND tg_id NOT IN (SELECT tg_id FROM bans)";
  const p = [String(adminId || "")];
  if (target === "sub") { sql += " AND tg_id IN (SELECT tg_id FROM subs WHERE until>?)"; p.push(now); }
  if (target === "free") { sql += " AND tg_id NOT IN (SELECT tg_id FROM subs WHERE until>?)"; p.push(now); }
  if (target === "new7") { sql += " AND created>=?"; p.push(now - 7 * 86400000); }
  if (target === "expiring7") { sql += " AND tg_id IN (SELECT tg_id FROM subs WHERE until>? AND until<=?)"; p.push(now, now + 7 * 86400000); }
  return { sql, p };
}

async function runBroadcasts(env) {
  if (!env.BOT_TOKEN) return;
  const db = await getDB(env);
  const bc = await db.prepare("SELECT * FROM broadcasts WHERE status='running' ORDER BY id LIMIT 1").first();
  if (!bc) return;
  const a = audience(bc.target, Date.now(), env.ADMIN_TG_ID);
  const rows = (await db.prepare(`SELECT tg_id FROM users WHERE ${a.sql} AND tg_id>? ORDER BY tg_id LIMIT ?`)
    .bind(...a.p, bc.cursor || "", BROADCAST_BATCH).all()).results || [];
  if (!rows.length) {
    await db.prepare("UPDATE broadcasts SET status='done', finished=? WHERE id=?").bind(Date.now(), bc.id).run();
    const d = await db.prepare("SELECT sent,failed FROM broadcasts WHERE id=?").bind(bc.id).first();
    await notifyAdmin(env, db, `📣 پیام همگانی #${bc.id} تموم شد.\n✅ ارسال شد: ${fa(d.sent)}\n❌ ناموفق: ${fa(d.failed)}`);
    return;
  }
  let sent = 0, failed = 0, cursor = bc.cursor || "";
  for (const r of rows) {
    const res = await tg(env, "sendMessage", { chat_id: r.tg_id, text: bc.text }).catch(() => ({ ok: false }));
    if (res.ok) sent++;
    else if (res.error_code === 429) break; // محدودیت تلگرام: دفعه‌ی بعد از همین‌جا ادامه می‌ده
    else failed++;
    cursor = r.tg_id;
  }
  await db.prepare("UPDATE broadcasts SET sent=sent+?, failed=failed+?, cursor=? WHERE id=?").bind(sent, failed, cursor, bc.id).run();
}

async function adminBroadcasts(request, env) {
  const db = await getDB(env);
  if (request.method === "GET") {
    const r = await db.prepare("SELECT id,text,target,status,total,sent,failed,created,finished FROM broadcasts ORDER BY id DESC LIMIT 20").all();
    return json({ broadcasts: r.results || [] });
  }
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  if (b.cancel) {
    await audit(db, "admin", "broadcast_cancel", String(parseInt(b.id) || 0), "");
    await db.prepare("UPDATE broadcasts SET status='cancelled', finished=? WHERE id=? AND status='running'").bind(Date.now(), parseInt(b.id) || 0).run();
    return json({ ok: true });
  }
  const text = String(b.text || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (!text || text.length > 3500) return json({ error: "متن باید بین ۱ تا ۳۵۰۰ کاراکتر باشه" }, 400);
  if (!BC_TARGETS.includes(b.target)) return json({ error: "گروه گیرنده نامعتبره" }, 400);
  const now = Date.now();
  const a = audience(b.target, now, env.ADMIN_TG_ID);
  const cnt = await db.prepare(`SELECT COUNT(*) n FROM users WHERE ${a.sql}`).bind(...a.p).first();
  if (!cnt.n) return json({ error: "هیچ گیرنده‌ای برای این گروه نیست" }, 400);
  await audit(db, "admin", "broadcast_create", b.target, `${cnt.n} گیرنده`);
  const res = await db.prepare("INSERT INTO broadcasts(text,target,status,total,sent,failed,cursor,created) VALUES(?,?, 'running',?,0,0,'',?)")
    .bind(text, b.target, cnt.n, now).run();
  return json({ ok: true, id: res.meta.last_row_id, total: cnt.n });
}

/* ---------------- گزارش، کاربران، خروجی (فاز ۳) ---------------- */
const USER_PAGE = 50;
const USER_FILTERS = ["all", "sub", "expired", "never", "banned", "new7", "inactive30"];
const USER_COLS = `v.vid,v.first_seen,v.last_seen,v.country,v.city,v.device,v.visits,v.configs,v.actions,v.last_name,v.tg_id,v.tg_name,v.tg_username,s.until sub_until,b.tg_id banned,ul.lim ul_lim,ul.period ul_period,ul.unlock ul_unlock,ul.until ul_until`;
const USER_FROM = "FROM visitors v LEFT JOIN subs s ON s.tg_id=v.tg_id LEFT JOIN bans b ON b.tg_id=v.tg_id LEFT JOIN user_limits ul ON ul.tg_id=v.tg_id";
const userStatus = (r, now) => (r.banned ? "مسدود" : r.sub_until > now ? "اشتراک فعال" : r.sub_until ? "منقضی" : "رایگان");
const fmtDate = (ms) => (ms ? new Date(ms + TEHRAN).toISOString().slice(0, 16).replace("T", " ") : "");

// فیلتر + جستجو. q بدون % و _ (تا LIKE بی‌اثر بشه)
function userWhere(url, now) {
  const f = url.searchParams.get("filter");
  const filter = USER_FILTERS.includes(f) ? f : "all";
  const q = String(url.searchParams.get("q") || "").replace(/[%_\\]/g, "").trim().slice(0, 40);
  const like = q ? `%${q}%` : "";
  let cond = { sql: "1=1", p: [] };
  if (filter === "sub") cond = { sql: "s.until > ?", p: [now] };
  if (filter === "expired") cond = { sql: "s.until IS NOT NULL AND s.until <= ?", p: [now] };
  if (filter === "never") cond = { sql: "s.until IS NULL", p: [] };
  if (filter === "banned") cond = { sql: "b.tg_id IS NOT NULL", p: [] };
  if (filter === "new7") cond = { sql: "v.first_seen >= ?", p: [now - 7 * 86400000] };
  if (filter === "inactive30") cond = { sql: "v.last_seen < ?", p: [now - 30 * 86400000] };
  return {
    sql: `${cond.sql} AND (? = '' OR v.tg_name LIKE ? OR v.tg_username LIKE ? OR v.last_name LIKE ? OR v.tg_id LIKE ? OR v.city LIKE ?)`,
    p: [...cond.p, q, like, like, like, like, like],
  };
}

async function adminUsers(env, url) {
  const db = await getDB(env);
  const now = Date.now();
  const w = userWhere(url, now);
  const page = Math.max(0, parseInt(url.searchParams.get("page")) || 0);
  const total = (await db.prepare(`SELECT COUNT(*) n ${USER_FROM} WHERE ${w.sql}`).bind(...w.p).first()).n;
  const rows = (await db.prepare(`SELECT ${USER_COLS} ${USER_FROM} WHERE ${w.sql} ORDER BY v.last_seen DESC LIMIT ? OFFSET ?`)
    .bind(...w.p, USER_PAGE, page * USER_PAGE).all()).results || [];
  return json({
    users: rows.map((r) => ({ ...r, status: userStatus(r, now) })),
    total, page, pages: Math.max(1, Math.ceil(total / USER_PAGE)),
  });
}

// ---- گزارش درآمد: روزها و ماه‌های شمسی به وقت تهران ----
const JFMT = new Intl.DateTimeFormat("en-u-ca-persian", { year: "numeric", month: "numeric", timeZone: "UTC" });
const JLABEL = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric", month: "long", timeZone: "UTC" });
const DLABEL = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { day: "numeric", month: "short", timeZone: "UTC" });
const dayDate = (d) => new Date(d * 86400000 + 12 * 3600000); // ظهر همون روز تهران (بی‌خطر از مرز تاریخ)
const jKey = (d) => {
  const p = JFMT.formatToParts(dayDate(d));
  return Number(p.find((x) => x.type === "year").value) * 100 + Number(p.find((x) => x.type === "month").value);
};

async function buildReport(db, now) {
  const today = Math.floor((now + TEHRAN) / 86400000);
  const from = (today - 400) * 86400000 - TEHRAN;
  const P = (q, ...b) => db.prepare(q).bind(...b);
  const [rev, rej, cfg, usr, tot] = await db.batch([
    P("SELECT CAST((decided+?)/86400000 AS INTEGER) d, COALESCE(SUM(amount),0) a, COUNT(*) n FROM receipts WHERE status='approved' AND decided>=? GROUP BY d", TEHRAN, from),
    P("SELECT CAST((decided+?)/86400000 AS INTEGER) d, COUNT(*) n FROM receipts WHERE status='rejected' AND decided>=? GROUP BY d", TEHRAN, from),
    P("SELECT CAST((ts+?)/86400000 AS INTEGER) d, COUNT(*) n FROM config_log WHERE ts>=? GROUP BY d", TEHRAN, from),
    P("SELECT CAST((created+?)/86400000 AS INTEGER) d, COUNT(*) n FROM users WHERE created>=? GROUP BY d", TEHRAN, from),
    P("SELECT COALESCE(SUM(amount),0) a, COUNT(*) n FROM receipts WHERE status='approved'"),
  ]);
  const day = {};
  const at = (d) => (day[d] ||= { amount: 0, n: 0, rej: 0, cfg: 0, usr: 0 });
  for (const r of rev.results) { const x = at(r.d); x.amount = r.a; x.n = r.n; }
  for (const r of rej.results) at(r.d).rej = r.n;
  for (const r of cfg.results) at(r.d).cfg = r.n;
  for (const r of usr.results) at(r.d).usr = r.n;

  const daily = [];
  for (let d = today - 29; d <= today; d++) {
    const x = at(d);
    daily.push({ d, label: DLABEL.format(dayDate(d)), amount: x.amount, n: x.n });
  }
  const months = new Map();
  for (let d = today - 400; d <= today; d++) {
    const k = jKey(d);
    if (!months.has(k)) months.set(k, { key: k, label: JLABEL.format(dayDate(d)), amount: 0, n: 0, rej: 0, cfg: 0, usr: 0 });
    const m = months.get(k), x = day[d];
    if (x) { m.amount += x.amount; m.n += x.n; m.rej += x.rej; m.cfg += x.cfg; m.usr += x.usr; }
  }
  const monthly = [...months.values()].slice(-12).reverse();
  const cur = monthly[0];
  const t = day[today] || { amount: 0, n: 0 };
  return {
    daily, monthly,
    today: { amount: t.amount, n: t.n },
    month: { amount: cur.amount, n: cur.n },
    total: { amount: tot.results[0].a, n: tot.results[0].n },
  };
}

// ---- خروجی CSV (با BOM تا اکسل فارسی رو درست باز کنه) ----
function csvResponse(name, headers, rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return String(v);
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // جلوگیری از اجرای فرمول توسط اکسل
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const body = "\uFEFF" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}

async function adminExport(env, url) {
  const type = url.searchParams.get("type");
  const db = await getDB(env);
  const now = Date.now();
  const stamp = new Date(now + TEHRAN).toISOString().slice(0, 10);
  if (type === "users") {
    const w = userWhere(url, now);
    const rows = (await db.prepare(`SELECT ${USER_COLS} ${USER_FROM} WHERE ${w.sql} ORDER BY v.last_seen DESC LIMIT 20000`).bind(...w.p).all()).results || [];
    return csvResponse(`users-${stamp}.csv`,
      ["آیدی تلگرام", "نام", "یوزرنیم", "کشور", "شهر", "دستگاه", "اولین بازدید", "آخرین فعالیت", "تعداد کانفیگ", "وضعیت اشتراک", "اشتراک تا", "سقف اختصاصی"],
      rows.map((r) => [
        r.tg_id, r.tg_name || r.last_name || "", r.tg_username || "", r.country, r.city, r.device,
        fmtDate(r.first_seen), fmtDate(r.last_seen), r.configs, userStatus(r, now),
        r.sub_until ? fmtDate(r.sub_until) : "",
        r.ul_lim != null && (!r.ul_until || r.ul_until > now) ? `${r.ul_lim} در ${PERIODS[r.ul_period] || ""}` : "",
      ]));
  }
  if (type === "receipts") {
    const rows = (await db.prepare(`SELECT r.id, r.tg_id, r.ts, r.decided, r.plan, r.amount, r.code, r.status, r.decided_by, v.tg_name
      FROM receipts r LEFT JOIN visitors v ON v.tg_id=r.tg_id ORDER BY r.id DESC LIMIT 20000`).all()).results || [];
    return csvResponse(`receipts-${stamp}.csv`,
      ["شماره رسید", "آیدی تلگرام", "نام", "زمان ارسال", "زمان بررسی", "پلن", "مبلغ (تومان)", "کد تخفیف", "وضعیت", "بررسی‌کننده"],
      rows.map((r) => [r.id, r.tg_id, r.tg_name || "", fmtDate(r.ts), fmtDate(r.decided), r.plan || "", r.amount ?? "", r.code || "", r.status, r.decided_by || ""]));
  }
  if (type === "monthly") {
    const rep = await buildReport(db, now);
    return csvResponse(`monthly-${stamp}.csv`,
      ["ماه (شمسی)", "درآمد (تومان)", "تعداد پرداخت", "رسید رد‌شده", "کاربر جدید", "کانفیگ ساخته‌شده"],
      rep.monthly.map((m) => [m.label, m.amount, m.n, m.rej, m.usr, m.cfg]));
  }
  return json({ error: "نوع خروجی نامعتبره" }, 400);
}

/* ---------------- وضعیت سرویس و سابقه‌ی کانفیگ (فاز ۴) ---------------- */
const HEARTBEAT_MAX_AGE = 3 * 60000; // اگه کرون بیشتر از این ساکت باشه، مشکوک می‌شه
const SEVERITY = { ok: 0, degraded: 1, down: 2 };
const worst = (list) => list.reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a), "ok");

async function heartbeat(db) {
  await db.prepare("INSERT INTO settings(k,v) VALUES('cron_ts',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v")
    .bind(String(Date.now())).run();
}

// وضعیت عمومی: بدون ورود قابل مشاهده است، پس فقط اطلاعات عمومی برمی‌گردونه
async function serviceStatus(env) {
  const now = Date.now();
  let db = null, dbOk = false, dbMs = null;
  try {
    db = await getDB(env);
    const t0 = Date.now();
    await db.prepare("SELECT 1 x").first();
    dbOk = true;
    dbMs = Date.now() - t0;
  } catch (e) { dbOk = false; }

  const dbStatus = !dbOk ? "down" : dbMs > 1500 ? "degraded" : "ok";
  let cronStatus = "degraded";
  if (dbOk) {
    const row = await db.prepare("SELECT v FROM settings WHERE k='cron_ts'").first();
    if (row && now - Number(row.v) <= HEARTBEAT_MAX_AGE) cronStatus = "ok";
  }
  const st = dbOk ? await getSettings(db) : { status_level: "ok", status_note: "" };
  const components = [
    { id: "api", status: "ok" },
    { id: "database", status: dbStatus, ms: dbOk ? dbMs : null },
    { id: "cron", status: cronStatus },
  ];
  const notice = st.status_level !== "ok" || st.status_note
    ? { level: st.status_level, text: st.status_note } : null;
  let incident = null;
  if (dbOk) {
    const inc = await db.prepare("SELECT id,title,level,body,started FROM incidents WHERE resolved IS NULL ORDER BY started DESC LIMIT 1").first();
    if (inc) incident = { id: inc.id, title: inc.title, level: inc.level, body: inc.body || "", started: inc.started };
  }
  return {
    overall: worst([...components.map((c) => c.status), st.status_level, incident ? incident.level : "ok"]),
    updated: now,
    components,
    notice,
    incident,
  };
}

// سابقه‌ی ساخت کانفیگ‌های همین حساب (فقط زمان و تنظیمات؛ کلید خصوصی ذخیره نمی‌شه)
async function configHistory(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  const db = await getDB(env);
  const vid = "tg" + String(sess.tg_id).replace(/[^0-9]/g, "");
  const rows = (await db.prepare(
    `SELECT e.ts,e.region,e.mode,e.role,e.name,f.id AS file_id,f.expires AS file_expires
     FROM events e LEFT JOIN config_files f ON f.event_id=e.id AND f.expires>?
     WHERE e.vid=? AND e.type='config' ORDER BY e.ts DESC, e.id DESC LIMIT 50`
  ).bind(Date.now(), vid).all()).results || [];
  return json({ items: rows });
}

// ---- فایل کانفیگ ذخیره‌شده (۳۰ روز) ----
function safeFileName(name, region) {
  const base = String(name || "IMRC").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "IMRC";
  return `${base}_${String(region || "").replace(/[^a-z]/g, "")}.conf`;
}
function configFileResponse(row) {
  return new Response(row.body, { headers: {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Disposition": `attachment; filename="${safeFileName(row.name, row.region)}"`,
    "Cache-Control": "no-store",
  } });
}
// فقط صاحب فایل می‌تونه بگیره، و بعد از ۳۰ روز اصلاً در دسترس نیست
async function configFile(request, env, id) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  const db = await getDB(env);
  const row = await db.prepare("SELECT name,region,body FROM config_files WHERE id=? AND tg_id=? AND expires>?")
    .bind(id, String(sess.tg_id), Date.now()).first();
  if (!row) return json({ error: "not_found", message: "این فایل پیدا نشد یا بیش از ۳۰ روز از ساختش گذشته." }, 404);
  return configFileResponse(row);
}
async function purgeConfigFiles(env) {
  const db = await getDB(env);
  const now = Date.now();
  await db.prepare("DELETE FROM config_files WHERE expires<?").bind(now).run();
  await db.prepare("DELETE FROM file_alerts WHERE ts<?").bind(now - 40 * 86400000).run();
}

// ویژه‌ی مشترکین: ۳ روز قبل از حذف فایل، یک بار یادآوری تلگرام (برای هر فایل فقط یک بار)
async function notifyExpiringFiles(env) {
  const db = await getDB(env);
  const now = Date.now();
  const rows = (await db.prepare(
    `SELECT f.id,f.tg_id,f.name,f.region,f.expires FROM config_files f
     JOIN subs s ON s.tg_id=f.tg_id AND s.until>?
     WHERE f.expires>? AND f.expires<=? AND NOT EXISTS (SELECT 1 FROM file_alerts a WHERE a.file_id=f.id)
     LIMIT 50`
  ).bind(now, now, now + 3 * 86400000).all()).results || [];
  for (const r of rows) {
    await db.prepare("INSERT OR IGNORE INTO file_alerts(file_id,ts) VALUES(?,?)").bind(r.id, now).run();
    const days = Math.max(1, Math.ceil((r.expires - now) / 86400000));
    await tg(env, "sendMessage", { chat_id: r.tg_id, text: `⏳ فایل کانفیگ ${r.name || "IMRC"}_${r.region} تا ${fa(days)} روز دیگه حذف می‌شه.\nاگه لازمه، از /configs دوباره دانلودش کن.` }).catch(() => {});
  }
}
async function adminConfigFiles(env, url) {
  const db = await getDB(env);
  const now = Date.now();
  const q = String(url.searchParams.get("q") || "").replace(/[%_]/g, "").trim().slice(0, 40);
  const page = Math.max(0, parseInt(url.searchParams.get("page")) || 0);
  const like = `%${q}%`;
  const stat = await db.prepare("SELECT COUNT(*) n, COALESCE(SUM(length(body)),0) bytes FROM config_files WHERE expires>?").bind(now).first();
  const rows = (await db.prepare(
    `SELECT f.id,f.tg_id,f.ts,f.expires,f.name,f.region,length(f.body) size,
       (SELECT tg_name FROM visitors WHERE tg_id=f.tg_id ORDER BY last_seen DESC LIMIT 1) AS tg_name
     FROM config_files f
     WHERE f.expires>? AND (? = '' OR f.tg_id LIKE ? OR f.name LIKE ?)
     ORDER BY f.id DESC LIMIT 50 OFFSET ?`
  ).bind(now, q, like, like, page * 50).all()).results || [];
  return json({ total: stat ? stat.n : 0, bytes: stat ? stat.bytes : 0, page, items: rows });
}
async function adminConfigFile(env, id) {
  const db = await getDB(env);
  const row = await db.prepare("SELECT name,region,body FROM config_files WHERE id=? AND expires>?").bind(id, Date.now()).first();
  if (!row) return json({ error: "این فایل پیدا نشد یا منقضی شده" }, 404);
  return configFileResponse(row);
}
async function adminConfigFileDelete(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const id = parseInt(b.id) || 0;
  if (!id) return json({ error: "شناسه نامعتبره" }, 400);
  const db = await getDB(env);
  const row = await db.prepare("SELECT tg_id,name,region FROM config_files WHERE id=?").bind(id).first();
  if (!row) return json({ error: "این فایل پیدا نشد" }, 404);
  await db.prepare("DELETE FROM config_files WHERE id=?").bind(id).run();
  await audit(db, "admin", "config_file_delete", String(row.tg_id), `#${id} • ${row.name || "-"}_${row.region || ""}`);
  return json({ ok: true });
}

// صفحه‌های استاتیک جدید (/status و /help) از فایل‌های Public سرو می‌شن
async function pageAsset(request, env, path) {
  const url = new URL(request.url);
  return env.ASSETS.fetch(new Request(url.origin + path, { headers: request.headers }));
}

/* ---------------- ممیزی، محدودیت نرخ، نگهداری، عملیات گروهی (فاز ۵) ---------------- */
const fill = (t, vars) => String(t).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
async function welcomeText(db) {
  const st = await getSettings(db);
  return st.msg_welcome || WELCOME;
}

// ثبت هر اقدام ادمین (بدون خطا بر اقدام اصلی)
async function audit(db, actor, action, target, detail) {
  await db.prepare("INSERT INTO audit_log(ts,actor,action,target,detail) VALUES(?,?,?,?,?)")
    .bind(Date.now(), String(actor || "admin").slice(0, 40), String(action).slice(0, 40), String(target || "").slice(0, 80), String(detail || "").slice(0, 300))
    .run().catch(() => {});
}

// true = مجاز؛ false = بیشتر از سقف در همین پنجره‌ی زمانی
async function rateOk(db, key, limit, windowMs) {
  const start = Math.floor(Date.now() / windowMs) * windowMs;
  await db.prepare("INSERT INTO rate_limits(k,n,win) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN win=? THEN n+1 ELSE 1 END, win=?")
    .bind(key, start, start, start).run();
  const row = await db.prepare("SELECT n FROM rate_limits WHERE k=?").bind(key).first();
  return !row || row.n <= limit;
}

// امنیت: هدرها برای همه‌ی پاسخ‌ها. CSP فعلاً Report-Only است چون پنل به Google/Cloudflare (تست پینگ) وصل می‌شه
const CSP_REPORT = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://www.google.com https://www.cloudflare.com https://one.one.one.one",
  "media-src 'self' data: blob:",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");
function secureHeaders(res, request) {
  const h = new Headers(res.headers);
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  const miniPage = request && ["/mini", "/mini.html"].includes(new URL(request.url).pathname);
  if (miniPage) {
    h.delete("X-Frame-Options");
    h.set("Content-Security-Policy", "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org");
  } else h.set("X-Frame-Options", "DENY");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (!miniPage) h.set("Content-Security-Policy-Report-Only", CSP_REPORT);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

async function logoutAll(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  const db = await getDB(env);
  await db.prepare("DELETE FROM sessions WHERE tg_id=?").bind(String(sess.tg_id)).run();
  return json({ ok: true }, 200, { "Set-Cookie": "imrc_sess=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" });
}

// نگهداری: داده‌های قدیمی و موقت پاک می‌شن؛ کاربر، اشتراک، رسید و تیکت دست‌نخورده می‌مونن
async function runRetention(env) {
  const db = await getDB(env);
  const now = Date.now(), day = 86400000;
  const jobs = [
    ["events", "DELETE FROM events WHERE ts<?", now - 365 * day],
    ["audit_log", "DELETE FROM audit_log WHERE ts<?", now - 730 * day],
    ["sessions", "DELETE FROM sessions WHERE created<?", now - SESSION_MS],
    ["cap_alerts", "DELETE FROM cap_alerts WHERE period_start<?", now - 60 * day],
    ["rate_limits", "DELETE FROM rate_limits WHERE win<?", now - day],
    ["reminders", "DELETE FROM reminders WHERE until<?", now - 30 * day],
    ["uptime_samples", "DELETE FROM uptime_samples WHERE ts<?", now - 90 * day],
    ["chat_msgs", "DELETE FROM chat_msgs WHERE ts<?", now - 180 * day],
  ];
  const res = await db.batch(jobs.map(([, sql, v]) => db.prepare(sql).bind(v)));
  const out = { at: now };
  jobs.forEach(([k], i) => { out[k] = res[i].meta ? res[i].meta.changes : 0; });
  await db.prepare("INSERT INTO settings(k,v) VALUES('retention_last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v")
    .bind(JSON.stringify(out)).run();
  return out;
}
// Cron هر دقیقه صدا زده می‌شه؛ فقط در دقیقه‌ی ۰۴:۰۰ به وقت تهران اجرا می‌شه
async function maybeRetention(env) {
  const minute = Math.floor((Date.now() + TEHRAN) / 60000) % 1440;
  if (minute !== 240) return;
  await runRetention(env);
}
async function adminRetention(env, method) {
  const db = await getDB(env);
  if (method === "POST") return json({ ok: true, result: await runRetention(env) });
  const row = await db.prepare("SELECT v FROM settings WHERE k='retention_last'").first();
  return json({ last: row ? JSON.parse(row.v) : null });
}

async function adminAudit(env, url) {
  const db = await getDB(env);
  const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get("limit")) || 200));
  const rows = (await db.prepare("SELECT ts,actor,action,target,detail FROM audit_log ORDER BY id DESC LIMIT ?").bind(limit).all()).results || [];
  return json({ items: rows });
}

// پشتیبان: کلید، سشن و توکن‌ها عمداً نیستن
const BACKUP_TABLES = ["settings", "discount_codes", "subs", "bans", "user_limits", "receipts", "refs", "tickets", "ticket_msgs", "broadcasts", "users", "visitors", "reminders", "reminder_settings", "occasion_quota", "points", "points_log", "points_redeems", "personal_codes", "gifts", "notification_preferences", "mini_notices", "game_profiles", "mini_config_presets", "wallet", "wallet_log", "incidents"];
async function adminBackup(env) {
  const db = await getDB(env);
  const out = { exported: new Date().toISOString(), version: 1, tables: {} };
  for (const t of BACKUP_TABLES) {
    const rows = (await db.prepare(`SELECT * FROM ${t}`).all()).results || [];
    out.tables[t] = t === "settings" ? rows.filter((r) => r.k !== "cron_ts" && r.k !== "retention_last") : rows;
  }
  await audit(db, "admin", "backup", "", BACKUP_TABLES.join(","));
  const stamp = new Date(Date.now() + TEHRAN).toISOString().slice(0, 10);
  return new Response(JSON.stringify(out, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="imrc-backup-${stamp}.json"`,
      "Cache-Control": "no-store",
    },
  });
}

// شاخص‌های رشد: فعال روزانه/هفتگی/ماهانه، و نگهداری کاربرهای ۷ تا ۱۴ روز پیش
async function adminInsights(env) {
  const db = await getDB(env);
  const now = Date.now(), day = 86400000;
  const one = (sql, ...b) => db.prepare(sql).bind(...b).first();
  const [dau, wau, mau, new7, cohort, payers, tg] = await Promise.all([
    one("SELECT COUNT(*) n FROM visitors WHERE last_seen>=?", now - day),
    one("SELECT COUNT(*) n FROM visitors WHERE last_seen>=?", now - 7 * day),
    one("SELECT COUNT(*) n FROM visitors WHERE last_seen>=?", now - 30 * day),
    one("SELECT COUNT(*) n FROM visitors WHERE first_seen>=?", now - 7 * day),
    one("SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN last_seen>=? THEN 1 ELSE 0 END),0) kept FROM visitors WHERE first_seen>=? AND first_seen<?", now - 7 * day, now - 14 * day, now - 7 * day),
    one("SELECT COUNT(DISTINCT tg_id) n FROM receipts WHERE status='approved'"),
    one("SELECT COUNT(*) n FROM visitors WHERE tg_id IS NOT NULL AND tg_id<>''"),
  ]);
  const size = cohort.n || 0, kept = cohort.kept || 0;
  return json({
    dau: dau.n, wau: wau.n, mau: mau.n, new7: new7.n,
    retention7: { size, kept, pct: size ? Math.round((kept / size) * 100) : null },
    payers: payers.n, tg_users: tg.n,
  });
}

async function adminReferrals(env) {
  const db = await getDB(env);
  const rows = (await db.prepare(`SELECT r.referrer, COUNT(*) n, COALESCE(SUM(r.rewarded),0) rewarded, MAX(v.tg_name) name, MAX(v.tg_username) username
    FROM refs r LEFT JOIN visitors v ON v.tg_id=r.referrer GROUP BY r.referrer ORDER BY n DESC LIMIT 20`).all()).results || [];
  return json({ top: rows });
}

// عملیات گروهی روی نتیجه‌ی فیلتر کاربران؛ اول پیش‌نمایش (dry_run)، بعد اجرا با همان تعداد (expect)
const BULK_MAX = 500;
const BULK_ACTIONS = ["grant", "ban", "unban"];
async function adminBulk(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  if (!BULK_ACTIONS.includes(b.action)) return json({ error: "عملیات نامعتبره" }, 400);
  const days = parseInt(b.days) || 0;
  if (b.action === "grant" && !(days >= 1 && days <= 3650)) return json({ error: "تعداد روز باید بین ۱ تا ۳۶۵۰ باشه" }, 400);
  const db = await getDB(env);
  const url = new URL("https://panel.local/?filter=" + encodeURIComponent(b.filter || "all") + "&q=" + encodeURIComponent(b.q || ""));
  const w = userWhere(url, Date.now());
  const where = `${w.sql} AND v.tg_id IS NOT NULL AND v.tg_id<>''`;
  const cnt = (await db.prepare(`SELECT COUNT(*) n ${USER_FROM} WHERE ${where}`).bind(...w.p).first()).n;
  if (b.dry_run) return json({ count: cnt, max: BULK_MAX });
  if (cnt === 0) return json({ error: "کاربری برای این فیلتر پیدا نشد" }, 400);
  if (cnt > BULK_MAX) return json({ error: `بیشتر از ${fa(BULK_MAX)} کاربر انتخاب شده؛ فیلتر رو محدودتر کن`, count: cnt }, 400);
  if (b.expect !== cnt) return json({ error: "تعداد کاربرها تغییر کرده؛ دوباره پیش‌نمایش بگیر", count: cnt }, 409);
  // ادمین هیچ‌وقت در مسدودسازی گروهی نمی‌ره (قفل‌کردن خودش)؛ شمارش پیش‌نمایش تغییر نمی‌کنه تا expect معتبر بمونه
  const ids = ((await db.prepare(`SELECT DISTINCT v.tg_id ${USER_FROM} WHERE ${where}`).bind(...w.p).all()).results || [])
    .map((r) => String(r.tg_id))
    .filter((id) => !(b.action === "ban" && isAdmin(env, id)));
  const now = Date.now();
  const chunk = 40;
  if (b.action === "grant") {
    const cur = new Map();
    for (let i = 0; i < ids.length; i += chunk) {
      const part = ids.slice(i, i + chunk);
      const rows = (await db.prepare(`SELECT tg_id,until FROM subs WHERE tg_id IN (${part.map(() => "?").join(",")})`).bind(...part).all()).results || [];
      rows.forEach((r) => cur.set(String(r.tg_id), r.until));
    }
    const stmts = ids.map((id) => {
      const until = Math.max(now, cur.get(id) || 0) + days * 86400000;
      return db.prepare("INSERT INTO subs(tg_id,until) VALUES(?,?) ON CONFLICT(tg_id) DO UPDATE SET until=excluded.until").bind(id, until);
    });
    for (let i = 0; i < stmts.length; i += chunk) await db.batch(stmts.slice(i, i + chunk));
  } else if (b.action === "ban") {
    const reason = clean(b.reason, 100) || "عملیات گروهی";
    const stmts = [];
    for (const id of ids) {
      stmts.push(db.prepare("INSERT INTO bans(tg_id,reason,ts) VALUES(?,?,?) ON CONFLICT(tg_id) DO UPDATE SET reason=excluded.reason, ts=excluded.ts").bind(id, reason, now));
      stmts.push(db.prepare("DELETE FROM sessions WHERE tg_id=?").bind(id));
    }
    for (let i = 0; i < stmts.length; i += chunk) await db.batch(stmts.slice(i, i + chunk));
  } else {
    const stmts = ids.map((id) => db.prepare("DELETE FROM bans WHERE tg_id=?").bind(id));
    for (let i = 0; i < stmts.length; i += chunk) await db.batch(stmts.slice(i, i + chunk));
  }
  await audit(db, "admin", "bulk_" + b.action, "", `${fa(ids.length)} کاربر${b.action === "grant" ? " • " + fa(days) + " روز" : ""} • فیلتر: ${b.filter || "all"}${b.q ? " • جستجو: " + String(b.q).slice(0, 30) : ""}`);
  return json({ ok: true, affected: ids.length });
}

// پرداخت نقدی/دستی: رسید تأییدشده ثبت و اشتراک فعال می‌شه (مبلغ پیش‌فرض قیمت پلنه)
async function adminManualPayment(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const tgId = String(b.tg_id || "");
  if (!/^[0-9]{3,20}$/.test(tgId)) return json({ error: "آیدی تلگرام نامعتبره" }, 400);
  const db = await getDB(env);
  const st = await getSettings(db);
  const plan = st.plans.find((p) => p.key === String(b.plan || ""));
  if (!plan) return json({ error: "پلن نامعتبره" }, 400);
  const amount = b.amount === "" || b.amount === undefined || b.amount === null ? plan.price : parseInt(b.amount);
  if (!(amount >= 0 && amount <= 100000000)) return json({ error: "مبلغ نامعتبره" }, 400);
  const note = clean(b.note, 80);
  const now = Date.now();
  const ins = await db.prepare("INSERT INTO receipts(tg_id,ts,file_id,plan,amount,code,status,decided,decided_by) VALUES(?,?,?,?,?,?,'approved',?,?)")
    .bind(tgId, now, "manual", plan.key, amount, null, now, "panel").run();
  const until = await grantSub(db, tgId, plan.days);
  await audit(db, "admin", "manual_payment", tgId, `${plan.key} • ${fa(amount)} تومان${note ? " • " + note : ""}`);
  if (env.BOT_TOKEN) {
    const when = new Date(until).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
    await tg(env, "sendMessage", { chat_id: tgId, text: `✅ پرداختت ثبت شد و اشتراکت فعال شد.\nپلن ${plan.name}: ${fa(plan.days)} روز.\nاعتبار تا ${when}` }).catch(() => {});
  }
  return json({ ok: true, until, receipt: ins.meta.last_row_id });
}

/* ---------------- کیف پول اعتبار دعوت (فاز ۵) ---------------- */
// اعتبار فقط با دعوت (ref_credit) شارژ می‌شه و موقع تأیید رسید خرج می‌شه؛ مبلغ نقدی رسید = قیمت − اعتبار
async function walletBalance(db, tgId) {
  const r = await db.prepare("SELECT balance FROM wallet WHERE tg_id=?").bind(String(tgId)).first();
  return r ? Math.max(0, r.balance) : 0;
}
async function walletCredit(db, tgId, amount, reason) {
  await db.prepare("INSERT INTO wallet(tg_id,balance) VALUES(?,?) ON CONFLICT(tg_id) DO UPDATE SET balance=balance+excluded.balance")
    .bind(String(tgId), amount).run();
  await db.prepare("INSERT INTO wallet_log(tg_id,ts,delta,reason) VALUES(?,?,?,?)").bind(String(tgId), Date.now(), amount, clean(reason, 80)).run();
  return walletBalance(db, tgId);
}
async function walletDebit(db, tgId, amount, reason) {
  const res = await db.prepare("UPDATE wallet SET balance=balance-? WHERE tg_id=? AND balance>=?").bind(amount, String(tgId), amount).run();
  if (!(res.meta && res.meta.changes)) return false;
  await db.prepare("INSERT INTO wallet_log(tg_id,ts,delta,reason) VALUES(?,?,?,?)").bind(String(tgId), Date.now(), -amount, clean(reason, 80)).run();
  return true;
}

// همه تغییرات مالی یک تراکنش D1 هستند؛ توکن یکتا از کسر دوباره جلوگیری می‌کند.
async function payWallet(env, db, chatId, tgId, token) {
  const reply = text => tg(env, "sendMessage", { chat_id: chatId, text }).catch(() => {});
  if (await isBanned(db, tgId)) return reply("⛔ دسترسی شما مسدود است.");
  const q = await db.prepare("SELECT * FROM wallet_quotes WHERE token=? AND tg_id=?").bind(token, tgId).first();
  if (!q) return reply("⚠️ این صورت‌حساب معتبر نیست؛ دوباره خرید را شروع کنید.");
  if (q.kind === "server" && !adminTgId(env)) return reply("⚠️ پشتیبانی تنظیم نشده؛ پرداخت انجام نشد.");
  const now = Date.now();
  const active = "EXISTS(SELECT 1 FROM wallet_payments WHERE token=? AND status='processing')";
  const results = await db.batch([
    db.prepare("INSERT OR IGNORE INTO wallet(tg_id,balance) VALUES(?,0)").bind(tgId),
    db.prepare(`INSERT OR IGNORE INTO wallet_payments(token,tg_id,kind,amount,status,created)
      SELECT q.token,q.tg_id,q.kind,q.amount,'processing',? FROM wallet_quotes q
      WHERE q.token=? AND q.tg_id=? AND q.created>? AND q.amount>=0
      AND (SELECT balance FROM wallet WHERE tg_id=q.tg_id)>=q.amount
      AND ((q.kind='server' AND EXISTS(SELECT 1 FROM server_drafts d WHERE d.tg_id=q.tg_id AND d.token=q.token AND d.stage='receipt' AND d.created>? AND d.amount=q.amount))
        OR (q.kind='sub' AND EXISTS(SELECT 1 FROM pending_buy p WHERE p.tg_id=q.tg_id AND p.plan=q.plan AND p.ts=q.pending_ts AND p.ts>? AND COALESCE(p.code,'')=COALESCE(q.code,''))
          AND (q.code IS NULL OR EXISTS(SELECT 1 FROM discount_codes c WHERE c.code=q.code AND c.active=1 AND c.percent=q.percent AND (c.expires IS NULL OR c.expires=0 OR c.expires>?) AND (c.max_uses=0 OR c.used<c.max_uses))
            OR EXISTS(SELECT 1 FROM personal_codes c WHERE c.code=q.code AND c.tg_id=q.tg_id AND c.active=1 AND c.percent=q.percent AND (c.expires IS NULL OR c.expires=0 OR c.expires>?) AND (c.max_uses=0 OR c.used<c.max_uses)))))`)
      .bind(now, token, tgId, now-PENDING_MS, now-SERVER_DRAFT_MS, now-PENDING_MS, now, now),
    db.prepare(`UPDATE wallet SET balance=balance-? WHERE tg_id=? AND ${active}`).bind(q.amount, tgId, token),
    db.prepare(`INSERT INTO wallet_log(tg_id,ts,delta,reason) SELECT ?,?,?,? WHERE ${active}`).bind(tgId, now, -q.amount, `خرید ${q.kind} #${token}`, token),
    db.prepare(`INSERT INTO subs(tg_id,until) SELECT ?,? WHERE ${active} AND ?='sub'
      ON CONFLICT(tg_id) DO UPDATE SET until=MAX(subs.until,?)+?`).bind(tgId, now+(q.days || 0)*86400000, token, q.kind, now, (q.days || 0)*86400000),
    db.prepare(`UPDATE discount_codes SET used=used+1 WHERE code=? AND ${active} AND ?='sub'`).bind(q.code, token, q.kind),
    db.prepare(`UPDATE personal_codes SET used=used+1 WHERE code=? AND tg_id=? AND ${active} AND ?='sub'`).bind(q.code, tgId, token, q.kind),
    db.prepare(`INSERT INTO server_orders(tg_id,product,volume,days,users,amount,file_id,status,created,payment_token)
      SELECT d.tg_id,d.product,d.volume,d.days,d.users,d.amount,'','approved',?,? FROM server_drafts d WHERE d.tg_id=? AND d.token=? AND d.stage='receipt' AND ${active}`)
      .bind(now, token, tgId, token, token),
    db.prepare(`DELETE FROM server_drafts WHERE tg_id=? AND token=? AND ${active}`).bind(tgId, token, token),
    db.prepare(`DELETE FROM pending_buy WHERE tg_id=? AND ts=? AND ${active} AND ?='sub'`).bind(tgId, q.pending_ts, token, q.kind),
    db.prepare("UPDATE wallet_payments SET status='paid' WHERE token=? AND status='processing'").bind(token),
  ]);
  if (!results[1].meta.changes) return reply("⚠️ پرداخت انجام نشد: موجودی کافی نیست یا صورت‌حساب/کد تخفیف منقضی یا قبلاً پرداخت شده است. دوباره خرید را شروع کنید.");
  if (q.kind === "sub") {
    const pts = await pointsAward(db, tgId, q.amount, `خرید اشتراک با کیف پول`);
    return reply(`✅ اشتراک شما با کیف پول پرداخت و فعال شد. مبلغ: ${fa(q.amount)} تومان.${pts ? `\n⭐ ${fa(pts)} امتیاز به باشگاه امتیاز اضافه شد.` : ""}`);
  }
  const order = await db.prepare("SELECT * FROM server_orders WHERE payment_token=?").bind(token).first();
  if (order) {
    const sent = await sendWalletOrderToAdmin(env, db, order);
    return reply(`✅ مبلغ ${serverPrice(q.amount)} تومان از کیف پول کسر شد. سفارش سرور #${order.id} ثبت شد و پشتیبانی آن را دستی تحویل می‌دهد.${sent ? "" : "\n⚠️ ارسال اعلان به ادمین ناموفق بود؛ سفارش در بخش سفارش‌های پنل مدیریت ثبت است."}`);
  }
}
async function sendWalletOrderToAdmin(env, db, order) {
  if (order.admin_msg_id) return true;
  const text = `🧾 سفارش سرور #${order.id} — پرداخت کامل با کیف پول\n🆔 مشتری: ${order.tg_id}\n${serverDetails(order)}\n\nپرداخت انجام شده است. برای تحویل دستی، فایل‌ها را با Reply به همین پیام بفرستید و بعد «تحویل داده شد» را بزنید.`;
  const sent = await tg(env, "sendMessage", { chat_id: adminTgId(env), text, reply_markup: { inline_keyboard: [[{ text: "📦 تحویل داده شد", callback_data: `sd:d:${order.id}` }]] } }).catch(() => ({ ok: false }));
  if (!sent.ok || !sent.result?.message_id) return false;
  await db.prepare("UPDATE server_orders SET admin_msg_id=? WHERE id=? AND admin_msg_id IS NULL").bind(sent.result.message_id, order.id).run();
  return true;
}

// پرداخت اشتراک فقط به صورت کامل؛ هر دکمه به پیش‌فاکتور و زمان انتخاب پلن محدود است.
async function walletOffer(env, db, chatId, tgId, plan, row) {
  const pend = await db.prepare("SELECT ts FROM pending_buy WHERE tg_id=? AND plan=?").bind(tgId, plan.key).first();
  if (!pend) return;
  const token = randHex(8), amount = priceAfter(plan, row), balance = await walletBalance(db, tgId);
  await db.prepare("INSERT INTO wallet_quotes(token,tg_id,kind,amount,plan,days,code,percent,pending_ts,created) VALUES(?,?,'sub',?,?,?,?,?,?,?)")
    .bind(token, tgId, amount, plan.key, plan.days, row ? row.code : null, row ? row.percent : null, pend.ts, Date.now()).run();
  return tg(env, "sendMessage", { chat_id: chatId, text: `💼 موجودی کیف پول: ${fa(balance)} تومان\n💰 مبلغ کامل: ${fa(amount)} تومان\nپرداخت ترکیبی امکان‌پذیر نیست.`,
    reply_markup: { inline_keyboard: [[{ text: "💼 پرداخت کامل با کیف پول", callback_data: `wp:${token}` }]] } }).catch(() => {});
}

async function adminWallets(env) {
  const db = await getDB(env);
  const items = (await db.prepare(`SELECT w.tg_id, w.balance, MAX(v.tg_name) name FROM wallet w
    LEFT JOIN visitors v ON v.tg_id=w.tg_id WHERE w.balance>0 GROUP BY w.tg_id ORDER BY w.balance DESC LIMIT 50`).all()).results || [];
  const tot = await db.prepare("SELECT COALESCE(SUM(balance),0) s, COUNT(*) n FROM wallet WHERE balance>0").first();
  return json({ items, total: tot.s, holders: tot.n });
}

async function adminWalletAdjust(request, env) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const tgId = String(b.tg_id || "");
  if (!/^[0-9]{3,20}$/.test(tgId)) return json({ error: "آیدی تلگرام نامعتبره" }, 400);
  const delta = parseInt(b.delta);
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 10000000) return json({ error: "مبلغ باید عدد غیرصفر تا ۱۰٬۰۰۰٬۰۰۰ تومان باشه" }, 400);
  const reason = clean(b.reason, 80) || "تنظیم دستی";
  const db = await getDB(env);
  let bal;
  if (delta < 0) {
    if (!(await walletDebit(db, tgId, -delta, "ادمین: " + reason))) return json({ error: "موجودی کافی نیست" }, 400);
    bal = await walletBalance(db, tgId);
  } else {
    bal = await walletCredit(db, tgId, delta, "ادمین: " + reason);
  }
  await audit(db, "admin", "wallet_adjust", tgId, `${fa(delta)} تومان • ${reason}`);
  return json({ ok: true, balance: bal });
}

/* ---------------- آپ‌تایم و حوادث (فاز ۵) ---------------- */
// هر ۵ دقیقه (روی دقیقه‌ی مضرب ۵ کرون) یک نمونه: ۱ = دیتابیس سالم و زیر ۱٫۵ ثانیه
// دقیقه‌هایی که کرون نبوده نمونه ندارن و در درصد آپ‌تایم «خاموش» حساب می‌شن
const SAMPLE_MS = 5 * 60000;
const UPTIME_DAYS = 30;
async function sampleUptime(env) {
  const now = Date.now();
  if (Math.floor(now / 60000) % 5 !== 0) return;
  const db = await getDB(env);
  let ok = 0;
  try {
    const t0 = Date.now();
    await db.prepare("SELECT 1 x").first();
    ok = Date.now() - t0 <= 1500 ? 1 : 0;
  } catch (e) { ok = 0; }
  const ts = Math.floor(now / SAMPLE_MS) * SAMPLE_MS;
  await db.prepare("INSERT OR REPLACE INTO uptime_samples(ts,ok) VALUES(?,?)").bind(ts, ok).run();
}

async function uptimeSummary(db, now) {
  const since = now - UPTIME_DAYS * 86400000;
  const first = await db.prepare("SELECT MIN(ts) m FROM uptime_samples").first();
  const rows = (await db.prepare("SELECT ts, ok FROM uptime_samples WHERE ts>=? ORDER BY ts").bind(since).all()).results || [];
  const start = first && first.m ? Math.max(since, first.m) : now;
  const expected = Math.max(1, Math.floor((now - start) / SAMPLE_MS) + 1);
  const okCount = rows.reduce((a, r) => a + (r.ok ? 1 : 0), 0);
  const pct = rows.length ? Math.min(100, Math.round((okCount / expected) * 10000) / 100) : null;
  // میله‌های روزانه بر اساس روز تهران
  const perDay = new Map();
  for (const r of rows) {
    const d = Math.floor((r.ts + TEHRAN) / 86400000);
    const e = perDay.get(d) || { ok: 0, total: 0 };
    e.total++; if (r.ok) e.ok++;
    perDay.set(d, e);
  }
  const today = Math.floor((now + TEHRAN) / 86400000);
  const bars = [];
  for (let d = today - UPTIME_DAYS + 1; d <= today; d++) {
    const e = perDay.get(d);
    bars.push({ date: new Date(d * 86400000).toISOString().slice(0, 10), pct: e ? Math.round((e.ok / e.total) * 1000) / 10 : null });
  }
  return { pct, samples: rows.length, expected, bars };
}

async function statusHistory(env) {
  const db = await getDB(env);
  const now = Date.now();
  const up = await uptimeSummary(db, now);
  const inc = (await db.prepare("SELECT id,title,level,body,started,resolved FROM incidents ORDER BY started DESC LIMIT 20").all()).results || [];
  return json({ days: UPTIME_DAYS, uptime: up.pct, bars: up.bars, incidents: inc, updated: now }, 200, { "Cache-Control": "no-store" });
}

async function adminIncidents(request, env) {
  const db = await getDB(env);
  if (request.method === "GET") {
    const items = (await db.prepare("SELECT id,title,level,body,started,resolved FROM incidents ORDER BY started DESC LIMIT 100").all()).results || [];
    const up = await uptimeSummary(db, Date.now());
    return json({ items, uptime: up.pct, samples: up.samples, expected: up.expected });
  }
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const now = Date.now();
  if (b.action === "create") {
    const title = clean(b.title, 120);
    if (!title) return json({ error: "عنوان حادثه لازمه" }, 400);
    if (!["degraded", "down"].includes(b.level)) return json({ error: "سطح حادثه باید degraded یا down باشه" }, 400);
    const body = clean(b.body, 600);
    const r = await db.prepare("INSERT INTO incidents(title,level,body,started,resolved) VALUES(?,?,?,?,NULL)")
      .bind(title, b.level, body, now).run();
    await audit(db, "admin", "incident_create", String(r.meta.last_row_id), `${b.level} • ${title}`);
    await pushAll(env, db, { title: b.level === "down" ? "🔴 قطعی سرویس" : "🟠 اختلال در سرویس", body: title.slice(0, 120), url: "/status.html" });
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const id = parseInt(b.id);
  if (!(id > 0)) return json({ error: "شماره حادثه نامعتبره" }, 400);
  if (b.action === "resolve") {
    const res = await db.prepare("UPDATE incidents SET resolved=? WHERE id=? AND resolved IS NULL").bind(now, id).run();
    if (!res.meta.changes) return json({ error: "حادثه پیدا نشد یا قبلاً بسته شده" }, 400);
    await audit(db, "admin", "incident_resolve", String(id), "");
    await pushAll(env, db, { title: "🟢 مشکل سرویس برطرف شد", body: "وضعیت سرویس به حالت عادی برگشت.", url: "/status.html" });
    return json({ ok: true });
  }
  if (b.action === "delete") {
    await db.prepare("DELETE FROM incidents WHERE id=?").bind(id).run();
    await audit(db, "admin", "incident_delete", String(id), "");
    return json({ ok: true });
  }
  return json({ error: "عملیات نامعتبره" }, 400);
}

/* ---------------- اعلان مرورگر / Web Push (فاز ۵) ---------------- */
// کلیدها از Secrets کلودفلر: VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY (base64url) و VAPID_SUBJECT (mailto: یا https:)
// بدون کلید، همه‌ی این بخش خاموشه و دکمه‌ی اعلان در پنل نشون داده نمی‌شه.
const b64u = {
  dec: (s) => {
    const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
    const pad = t.length % 4 ? t + "====".slice(t.length % 4) : t;
    return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
  },
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
};
const concatBytes = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((a, x) => a + x.length, 0));
  let o = 0;
  for (const x of arrs) { out.set(x, o); o += x.length; }
  return out;
};
const enc8 = new TextEncoder();
function vapidKeys(env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return { pub: env.VAPID_PUBLIC_KEY, priv: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || "mailto:panel@example.com" };
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}

// RFC 8291 (aes128gcm). opts فقط برای تست با بردار استاندارد: salt و asPair ثابت
async function encryptPayload(uaPub, authSecret, plaintext, opts = {}) {
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const asPair = opts.asPair || (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]));
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", asPair.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPair.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concatBytes(enc8.encode("WebPush: info\0"), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc8.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc8.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const padded = concatBytes(plaintext, new Uint8Array([2])); // یک رکورد، delimiter = 2
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, padded));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concatBytes(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

async function vapidJwt(env, aud) {
  const k = vapidKeys(env);
  const pub = b64u.dec(k.pub);
  const key = await crypto.subtle.importKey("jwk",
    { kty: "EC", crv: "P-256", d: k.priv, x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)) },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64u.enc(enc8.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u.enc(enc8.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: k.subject })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc8.encode(head + "." + body));
  return `${head}.${body}.${b64u.enc(sig)}`;
}

async function sendPush(env, db, tgId, payload) {
  if (!vapidKeys(env)) return 0;
  const subs = (await db.prepare("SELECT endpoint,p256dh,auth FROM push_subs WHERE tg_id=?").bind(String(tgId)).all()).results || [];
  let sent = 0;
  for (const s of subs) {
    try {
      const jwt = await vapidJwt(env, new URL(s.endpoint).origin);
      const body = await encryptPayload(b64u.dec(s.p256dh), b64u.dec(s.auth), enc8.encode(JSON.stringify(payload)));
      const r = await fetch(s.endpoint, {
        method: "POST",
        headers: { TTL: "3600", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}` },
        body,
      });
      if (r.status === 404 || r.status === 410) await db.prepare("DELETE FROM push_subs WHERE endpoint=?").bind(s.endpoint).run();
      else if (r.ok) sent++;
    } catch (e) { /* شبکه یا کلید خراب: این دستگاه رد می‌شه */ }
  }
  return sent;
}

// اعلان وضعیت به همه دستگاه‌های عضو (بدون شناسه کاربر در پیام)
async function pushAll(env, db, payload) {
  if (!vapidKeys(env)) return 0;
  const subs = (await db.prepare("SELECT endpoint,p256dh,auth FROM push_subs ORDER BY created DESC LIMIT 500").all()).results || [];
  let sent = 0;
  for (const s of subs) {
    try {
      const jwt = await vapidJwt(env, new URL(s.endpoint).origin);
      const body = await encryptPayload(b64u.dec(s.p256dh), b64u.dec(s.auth), enc8.encode(JSON.stringify(payload)));
      const r = await fetch(s.endpoint, {
        method: "POST",
        headers: { TTL: "3600", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}` },
        body,
      });
      if (r.status === 404 || r.status === 410) await db.prepare("DELETE FROM push_subs WHERE endpoint=?").bind(s.endpoint).run();
      else if (r.ok) sent++;
    } catch (e) { /* دستگاه نامعتبر رد می‌شود */ }
  }
  return sent;
}

async function pushKey(env) {
  if (!vapidKeys(env)) return json({ error: "push_off" }, 503, { "Cache-Control": "no-store" });
  return json({ key: env.VAPID_PUBLIC_KEY }, 200, { "Cache-Control": "no-store" });
}

async function pushSubscribe(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  if (!vapidKeys(env)) return json({ error: "push_off" }, 503);
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const endpoint = String(b.endpoint || "");
  const p256dh = String((b.keys && b.keys.p256dh) || "");
  const auth = String((b.keys && b.keys.auth) || "");
  if (!/^https:\/\/\S{10,500}$/.test(endpoint)) return json({ error: "آدرس اعلان نامعتبره" }, 400);
  let uaPub, authB;
  try { uaPub = b64u.dec(p256dh); authB = b64u.dec(auth); } catch { return json({ error: "کلید اعلان نامعتبره" }, 400); }
  if (uaPub.length !== 65 || uaPub[0] !== 4 || authB.length !== 16) return json({ error: "کلید اعلان نامعتبره" }, 400);
  const db = await getDB(env);
  const tg = String(sess.tg_id);
  await db.prepare(`INSERT INTO push_subs(endpoint,tg_id,p256dh,auth,created) VALUES(?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET tg_id=excluded.tg_id, p256dh=excluded.p256dh, auth=excluded.auth, created=excluded.created`)
    .bind(endpoint, tg, p256dh, auth, Date.now()).run();
  // هر کاربر حداکثر ۵ دستگاه؛ قدیمی‌ترها حذف
  await db.prepare("DELETE FROM push_subs WHERE tg_id=? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE tg_id=? ORDER BY created DESC LIMIT 5)")
    .bind(tg, tg).run();
  return json({ ok: true });
}

async function pushUnsubscribe(request, env) {
  const sess = await getSession(env, request);
  if (!sess) return json({ error: "login" }, 401);
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad" }, 400); }
  const db = await getDB(env);
  await db.prepare("DELETE FROM push_subs WHERE endpoint=? AND tg_id=?").bind(String(b.endpoint || ""), String(sess.tg_id)).run();
  return json({ ok: true });
}

// فقط برای تست‌های خودکار
export const __test = { encryptPayload, vapidJwt, b64u };


/* ---------------- router ---------------- */
export default {
  // اجرای هر دقیقه (wrangler.jsonc → triggers): یادآوری انقضا و ارسال پیام همگانی
  async scheduled(event, env) {
    try { await heartbeat(await getDB(env)); } catch (e) { console.error("heartbeat", e); }
    try { await maybeRetention(env); } catch (e) { console.error("retention", e); }
    try { await sampleUptime(env); } catch (e) { console.error("uptime", e); }
    try { await runReminders(env); } catch (e) { console.error("reminders", e); }
    try { await runBroadcasts(env); } catch (e) { console.error("broadcasts", e); }
    try { await autoCloseTickets(env); } catch (e) { console.error("tickets", e); }
    try { await purgeConfigFiles(env); } catch (e) { console.error("config files", e); }
    try { await notifyExpiringFiles(env); } catch (e) { console.error("file alerts", e); }
  },
  async fetch(request, env) {
    return secureHeaders(await this.route(request, env), request);
  },
  async route(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      if (p === "/api/mini" && request.method === "POST") return await miniApi(request, env);
      if (p === "/api/auth/start" && request.method === "POST") return await authStart(env, request);
      if (p === "/api/auth/check" && request.method === "GET") return await authCheck(env, url);
      if (p === "/api/tg/webhook" && request.method === "POST") return await tgWebhook(request, env);
      if (p === "/api/track" && request.method === "POST") return await track(request, env);
      if (p === "/api/admin/direct-message" && request.method === "POST") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminDirectMessage(request, env); }
      if (p === "/api/admin/stats" && request.method === "GET") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminStats(env);
      }
      if (p === "/api/logout-all" && request.method === "POST") return await logoutAll(request, env);
      if (p === "/api/status/history" && request.method === "GET") return await statusHistory(env);
      if (p === "/api/push/key" && request.method === "GET") return await pushKey(env);
      if (p === "/api/push/subscribe" && request.method === "POST") return await pushSubscribe(request, env);
      if (p === "/api/push/unsubscribe" && request.method === "POST") return await pushUnsubscribe(request, env);
      if (p === "/api/admin/incidents" && (request.method === "GET" || request.method === "POST")) { const bad = await adminAuth(request, env); if (bad) return bad; return await adminIncidents(request, env); }
      if (p === "/api/admin/wallets" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminWallets(env); }
      if (p === "/api/admin/wallet" && request.method === "POST") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminWalletAdjust(request, env); }
      if (p === "/api/admin/audit" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminAudit(env, url); }
      if (p === "/api/admin/backup" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminBackup(env); }
      if (p === "/api/admin/retention" && (request.method === "GET" || request.method === "POST")) { const bad = await adminAuth(request, env); if (bad) return bad; return await adminRetention(env, request.method); }
      if (p === "/api/admin/insights" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminInsights(env); }
      if (p === "/api/admin/referrals" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminReferrals(env); }
      if (p === "/api/admin/bulk" && request.method === "POST") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminBulk(request, env); }
      if (p === "/api/admin/manual-payment" && request.method === "POST") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminManualPayment(request, env); }
      if (p === "/api/status" && request.method === "GET") return json(await serviceStatus(env), 200, { "Cache-Control": "no-store" });
      const cfm = p.match(/^\/api\/configs\/file\/(\d{1,12})$/);
      if (cfm && request.method === "GET") return await configFile(request, env, Number(cfm[1]));
      if (p === "/api/admin/config-files" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminConfigFiles(env, url); }
      const acf = p.match(/^\/api\/admin\/config-file\/(\d{1,12})$/);
      if (acf && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminConfigFile(env, Number(acf[1])); }
      if (p === "/api/admin/config-file/delete" && request.method === "POST") { const bad = await adminAuth(request, env); if (bad) return bad; return await adminConfigFileDelete(request, env); }
      if (p === "/api/chat" && request.method === "GET") return await chatUserGet(request, env, url);
      if (p === "/api/chat" && request.method === "POST") return await chatUserPost(request, env);
      if (p === "/api/configs/history" && request.method === "GET") return await configHistory(request, env);
      if ((p === "/status" || p === "/help") && request.method === "GET") return await pageAsset(request, env, p + ".html");
      if (p === "/api/me" && request.method === "GET") return await me(request, env);
      if (p === "/api/member/check" && request.method === "GET") return await memberCheck(request, env);
      if (p === "/api/admin/userlimit" && request.method === "POST") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminUserLimit(request, env);
      }
      if (p === "/api/admin/ban" && request.method === "POST") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminBan(request, env);
      }
      if (p === "/api/config/create" && request.method === "POST") return await createConfig(request, env);
      if (p === "/api/admin/sub" && request.method === "POST") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminSub(request, env);
      }
      if (p === "/api/admin/occasion-quota" && (request.method === "GET" || request.method === "POST")) { const bad = await adminAuth(request, env); if (bad) return bad; return await adminOccasionQuota(request, env); }
      if (p === "/api/admin/settings" && request.method === "POST") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminSettings(request, env);
      }
      if (p === "/api/admin/webhook" && request.method === "POST") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminWebhook(request, env);
      }
      if (p === "/api/admin/users" && request.method === "GET") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminUsers(env, url);
      }
      if (p === "/api/admin/report" && request.method === "GET") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return json(await buildReport(await getDB(env), Date.now()));
      }
      if (p === "/api/admin/export" && request.method === "GET") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminExport(env, url);
      }
      if (p === "/api/admin/chat/threads" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await chatAdminThreads(env, url); }
      if (p === "/api/admin/chat" && request.method === "GET") { const bad = await adminAuth(request, env); if (bad) return bad; return await chatAdminGet(env, url); }
      if (p === "/api/admin/chat/reply" && request.method === "POST") { const bad = await adminAuth(request, env); if (bad) return bad; return await chatAdminReply(request, env); }
      if (p === "/api/admin/tickets" && request.method === "GET") {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminTickets(env, url);
      }
      if (p === "/api/admin/ticket" && (request.method === "GET" || request.method === "POST")) {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminTicket(request, env, url);
      }
      if ((p === "/api/admin/broadcasts" && request.method === "GET") || (p === "/api/admin/broadcast" && request.method === "POST")) {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminBroadcasts(request, env);
      }
      if (p === "/api/admin/tg/start" && request.method === "POST") return await adminTgStart(env);
      if (p === "/api/admin/tg/check" && request.method === "GET") return await adminTgCheck(env, url);
      if (p === "/api/admin/tg/auto" && request.method === "GET") return await adminTgAuto(env, url);
      if (p === "/api/admin/logout" && request.method === "POST") return await adminLogout(request, env);
      if (p === "/api/admin/codes" && (request.method === "GET" || request.method === "POST")) {
        const bad = await adminAuth(request, env); if (bad) return bad;
        return await adminCodes(request, env);
      }
      if (p.startsWith("/api/")) return new Response(null, { status: 405 });

      // پنل اصلی فقط برای کاربر واردشده
      if (p === "/" || p === "/index.html" || p === "/index") {
        const sess = await getSession(env, request);
        if (!sess) return Response.redirect(url.origin + "/login.html", 302);
        if (!(await isMember(env, await getDB(env), sess.tg_id))) return Response.redirect(url.origin + "/login.html?join=1", 302);
        const res = await env.ASSETS.fetch(new Request(url.origin + "/", { headers: request.headers }));
        const h = new Headers(res.headers);
        h.set("Cache-Control", "no-store");
        return new Response(res.body, { status: res.status, headers: h });
      }
      // پنل مدیریت ادمین
      if (p === "/admin" || p === "/admin/") {
        return env.ASSETS.fetch(new Request(url.origin + "/admin.html", { headers: request.headers }));
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      return json({ error: String((e && e.message) || e) }, 500);
    }
  },
};
