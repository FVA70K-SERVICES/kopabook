// One-click unsubscribe from celebration wishes (token link in every
// celebration email + List-Unsubscribe-Post). Token is stored hashed;
// the link never exposes the account email. Important account mail
// (password reset, receipts) is unaffected.
import { sha256Hex } from "../_mail";

function page(title, body) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} - KopaBook</title></head>
<body style="margin:0;background:#eef4ee;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<main style="max-width:520px;margin:48px auto;background:#fff;border:1px solid #dce6dc;border-radius:20px;padding:32px;">
<h1 style="color:#14532d;font-size:22px;margin:0 0 12px;">${title}</h1>
<p style="color:#334155;font-size:15px;line-height:1.65;">${body}</p>
<p><a href="https://kopabook.com" style="color:#166534;font-weight:700;">Open KopaBook</a></p>
</main></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function unsubToken(env, userId) {
  const key = String(env.KOPABOOK_MAIL_KEY || "");
  if (!key) return null;
  const cryptoKey = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", cryptoKey,
    new TextEncoder().encode(`celebrations-unsubscribe:${userId}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${userId}.${hex}`;
}

async function unsubscribe(context, token) {
  const m = String(token || "").match(/^(\d+)\.([a-f0-9]{64})$/);
  if (!m) return false;
  const expected = await unsubToken(context.env, Number(m[1]));
  if (!expected || expected !== token) return false;
  const db = context.env.KOPABOOK_DB;
  const row = await db.prepare(
    "SELECT id AS user_id, email FROM users WHERE id = ?"
  ).bind(Number(m[1])).first();
  if (!row) return false;
  const emailHash = await sha256Hex(String(row.email || "").trim().toLowerCase());
  await db.prepare(
    "INSERT OR IGNORE INTO celebration_suppressions (email_hash, user_id, reason) VALUES (?, ?, 'unsubscribe')"
  ).bind(emailHash, row.user_id).run();
  await db.prepare(
    `INSERT INTO celebration_prefs (user_id, general, national, religious_json, updated_at)
     VALUES (?, 0, 0, '[]', datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET general = 0, national = 0,
       religious_json = '[]', updated_at = datetime('now')`
  ).bind(row.user_id).run();
  return true;
}

export async function onRequestGet(context) {
  const token = new URL(context.request.url).searchParams.get("token") || "";
  const ok = await unsubscribe(context, token).catch(() => false);
  return ok
    ? page("You are unsubscribed", "You will no longer receive celebration wishes from KopaBook. Important account messages, like password resets and receipts, will still be sent. You can turn wishes back on any time in your KopaBook settings.")
    : page("Link not recognised", "This unsubscribe link is not valid. Sign in to KopaBook and open Settings to manage celebration wishes, or email info@kopabook.com and we will remove you.");
}

export async function onRequestPost(context) {
  // RFC 8058 one-click: token in query string, body ignored.
  const token = new URL(context.request.url).searchParams.get("token") || "";
  const ok = await unsubscribe(context, token).catch(() => false);
  return new Response(ok ? "unsubscribed" : "not recognised", { status: ok ? 200 : 400 });
}
