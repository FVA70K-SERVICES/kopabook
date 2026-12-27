// POST /api/auth/connect/webhook — FVA Connect event receiver.
// Provider signs with X-FVA-Signature: t=<unix>,v1=<hmac-sha256 hex
// over "<t>.<raw body>">. Verified constant-time with a 5-minute
// replay window, idempotent by event id. user.revoked / user.deleted
// revoke KopaBook sessions and remove the link ONLY: the account,
// books, records and any subscription are never touched by a webhook.
// Fail closed (503) until CONNECT_WEBHOOK_SECRET is set in Pages from
// the provider registration; bad signatures get 401, no state change.
import { json } from "../../_utils.js";
import { timingSafeEqual } from "../../_webhook_security.js";
import {
  ensureConnectTables, auditConnect, CONNECT_PROVIDER,
} from "../_connect.js";

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function onRequestPost(context) {
  const secret = context.env.CONNECT_WEBHOOK_SECRET;
  if (!secret) return json({ ok: false, message: "Webhook not configured." }, 503);
  const raw = await context.request.text().catch(() => "");
  const header = context.request.headers.get("X-FVA-Signature") || "";
  const parts = Object.fromEntries(header.split(",").map((p) => {
    const i = p.indexOf("=");
    return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1).trim()] : [p.trim(), ""];
  }));
  const ts = Number(parts.t);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300 || !parts.v1) {
    return json({ ok: false, message: "Bad signature." }, 401);
  }
  const expected = await hmacHex(String(secret), `${parts.t}.${raw}`);
  if (!timingSafeEqual(expected, String(parts.v1).toLowerCase())) {
    return json({ ok: false, message: "Bad signature." }, 401);
  }
  let event;
  try { event = JSON.parse(raw); } catch {
    return json({ ok: false, message: "Bad payload." }, 400);
  }
  const eventId = String(event.id || "");
  const type = String(event.type || "");
  const sub = String((event.data && event.data.sub) || "");
  if (!eventId || !type) return json({ ok: false, message: "Bad payload." }, 400);
  if (event.client_id && event.client_id !== (context.env.CONNECT_CLIENT_ID || "kopabook")) {
    return json({ ok: true, ignored: true });
  }

  const db = context.env.KOPABOOK_DB;
  await ensureConnectTables(db);
  // Idempotent claim: a duplicate delivery changes nothing twice.
  const claim = await db.prepare(
    `INSERT INTO connect_webhook_events (event_id, event_type) VALUES (?, ?)
     ON CONFLICT(event_id) DO NOTHING`
  ).bind(eventId, type).run();
  if (!claim.meta || claim.meta.changes !== 1) {
    return json({ ok: true, duplicate: true });
  }

  if ((type === "user.revoked" || type === "user.deleted") && sub) {
    const link = await db.prepare(
      `SELECT user_id FROM identity_links WHERE provider = ? AND sub = ? LIMIT 1`
    ).bind(CONNECT_PROVIDER, sub).first();
    if (link) {
      await db.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(link.user_id).run();
      await db.prepare(
        `DELETE FROM identity_links WHERE provider = ? AND sub = ?`
      ).bind(CONNECT_PROVIDER, sub).run();
      await auditConnect(context, link.user_id, null,
        type === "user.deleted" ? "auth.connect.webhook.deleted" : "auth.connect.webhook.revoked",
        { eventId });
    }
  }
  // ping / email.changed / unknown types: acknowledged, no state change.
  // email.changed never rewrites the local email or re-links anything.
  return json({ ok: true });
}
