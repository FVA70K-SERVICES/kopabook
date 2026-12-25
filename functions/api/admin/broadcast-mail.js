// Broadcast update email to eligible account holders, founder only.
// POST { campaign, heading, paragraphs[], dry_run? }
// Auth: founder platform-admin session, or header x-kopabook-mail-key
// matching env.KOPABOOK_MAIL_KEY (scheduler/operator key, fail-closed
// when unset). Individual sends only; no recipient list is exposed or
// returned. Idempotent per campaign+user via audit_logs: a user already
// sent this campaign is skipped, so a retry never double-sends.
// Eligible: status active, real-looking email, demo/test/example
// addresses excluded, one send per distinct email address.
import { json, getAuthContext } from "../_utils";
import { requirePlatformAdmin, adminError } from "./overview";
import { sendMail, announcementEmail, sha256Hex } from "../_mail";

const MAX_PER_RUN = 40;

async function keyAuthorised(context) {
  const expected = String(context.env.KOPABOOK_MAIL_KEY || "");
  const given = String(context.request.headers.get("x-kopabook-mail-key") || "");
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([sha256Hex(expected), sha256Hex(given)]);
  return a === b;
}

export async function onRequestPost(context) {
  try {
    const byKey = await keyAuthorised(context);
    let actorId = null;
    if (!byKey) {
      const auth = await getAuthContext(context);
      const denied = await requirePlatformAdmin(context, auth);
      if (denied) return denied;
      actorId = auth.user.id;
    }
    const body = await context.request.json().catch(() => ({}));
    const campaign = String(body.campaign || "").trim().slice(0, 60);
    const heading = String(body.heading || "").trim().slice(0, 120);
    const paragraphs = (Array.isArray(body.paragraphs) ? body.paragraphs : [])
      .map((t) => String(t || "").trim()).filter(Boolean).slice(0, 8);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(campaign) || heading.length < 3 || !paragraphs.length) {
      return adminError(context, "Campaign, heading and message are required.", 400);
    }
    const db = context.env.KOPABOOK_DB;
    const rows = (await db.prepare(
      `SELECT id, full_name, email FROM users
       WHERE status = 'active'
         AND email LIKE '%@%.%'
         AND lower(email) NOT LIKE '%test%'
         AND lower(email) NOT LIKE '%example%'
         AND lower(email) NOT LIKE '%demo%'
       ORDER BY id`
    ).all()).results || [];
    const seen = new Set();
    const eligible = rows.filter((u) => {
      const e = String(u.email || "").trim().toLowerCase();
      if (!e || seen.has(e)) return false;
      seen.add(e);
      return true;
    });
    const done = new Set(((await db.prepare(
      `SELECT entity_id FROM audit_logs
       WHERE action_type = ? AND entity_type = 'broadcast_mail'`
    ).bind(`broadcast.${campaign}`).all()).results || []).map((r) => r.entity_id));
    const pending = eligible.filter((u) => !done.has(u.id));
    if (body.dry_run) {
      return json({ ok: true, dry_run: true, campaign,
        eligible: eligible.length, already_sent: eligible.length - pending.length,
        pending: pending.length });
    }
    let sent = 0, failed = 0;
    for (const u of pending.slice(0, MAX_PER_RUN)) {
      try {
        const mail = announcementEmail({ userName: u.full_name, heading, paragraphs });
        await sendMail(context.env, { to: u.email, subject: mail.subject,
          html: mail.html, text: mail.text });
        await db.prepare(
          `INSERT INTO audit_logs (actor_user_id, action_type, entity_type, entity_id, metadata_json)
           VALUES (?, ?, 'broadcast_mail', ?, ?)`
        ).bind(actorId, `broadcast.${campaign}`, u.id,
          JSON.stringify({ heading })).run();
        sent++;
      } catch { failed++; }
    }
    return json({ ok: true, campaign, eligible: eligible.length,
      already_sent: eligible.length - pending.length, sent, failed,
      remaining: Math.max(0, pending.length - MAX_PER_RUN) });
  } catch {
    return adminError(context, "Broadcast mail could not run.", 500);
  }
}
