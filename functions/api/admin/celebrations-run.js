// Run due celebration wishes. Founder session or x-kopabook-mail-key
// header (scheduler), fail-closed when the key is unset. Called hourly
// by the kopabook-celebrations scheduler Worker; each user is mailed
// at/after 10:00 their local time on the event day, once per event
// per year, inside the daily cap. POST { dry_run?: boolean }.
import { json, getAuthContext, requirePlatformAdmin } from "../_utils";
import { sendMail, celebrationEmail, sha256Hex } from "../_mail";
import { eventsToday, normalizePrefs, celebrationMessage, DAILY_CAP } from "../_celebrations";
import { unsubToken } from "../celebrations/unsubscribe";

async function keyAuthorised(context) {
  const expected = String(context.env.KOPABOOK_MAIL_KEY || "");
  const given = String(context.request.headers.get("x-kopabook-mail-key") || "");
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([sha256Hex(expected), sha256Hex(given)]);
  return a === b;
}

export async function onRequestPost(context) {
  try {
    if (!(await keyAuthorised(context))) {
      const auth = await getAuthContext(context);
      const denied = requirePlatformAdmin(auth);
      if (denied) return denied;
    }
    const body = await context.request.json().catch(() => ({}));
    const dryRun = Boolean(body.dry_run);
    const db = context.env.KOPABOOK_DB;
    const now = new Date();

    const users = (await db.prepare(
      `SELECT u.id, u.full_name, u.email,
         (SELECT b.name FROM businesses b WHERE b.owner_user_id = u.id
            AND (b.status IS NULL OR b.status = 'active') ORDER BY b.id LIMIT 1) AS business_name,
         (SELECT b.country FROM businesses b WHERE b.owner_user_id = u.id
            AND (b.status IS NULL OR b.status = 'active') ORDER BY b.id LIMIT 1) AS country,
         (SELECT b.timezone FROM businesses b WHERE b.owner_user_id = u.id
            AND (b.status IS NULL OR b.status = 'active') ORDER BY b.id LIMIT 1) AS timezone,
         p.general, p.national, p.religious_json, p.timezone AS pref_timezone
       FROM users u LEFT JOIN celebration_prefs p ON p.user_id = u.id
       WHERE u.status = 'active' AND u.email LIKE '%@%.%'
         AND lower(u.email) NOT LIKE '%test%' AND lower(u.email) NOT LIKE '%example%'
         AND lower(u.email) NOT LIKE '%demo%'
       ORDER BY u.id`
    ).all()).results || [];

    const suppressed = new Set(((await db.prepare(
      "SELECT email_hash FROM celebration_suppressions"
    ).all()).results || []).map((r) => r.email_hash));
    const sentToday = Number((await db.prepare(
      "SELECT COUNT(*) AS c FROM celebration_sends WHERE status = 'sent' AND date(sent_at) = date('now')"
    ).first())?.c || 0);
    let budget = Math.max(0, DAILY_CAP - sentToday);

    const seenEmail = new Set();
    let eligible = 0, due = 0, sent = 0, failed = 0, skipped = 0;
    const byEvent = {};
    for (const u of users) {
      const email = String(u.email || "").trim().toLowerCase();
      if (!email || seenEmail.has(email)) continue;
      seenEmail.add(email);
      const emailHash = await sha256Hex(email);
      if (suppressed.has(emailHash)) { skipped++; continue; }
      const prefs = normalizePrefs(u.general === null && u.national === null
        && u.religious_json === null ? null : {
          general: u.general, national: u.national,
          religious_json: u.religious_json, timezone: u.pref_timezone,
        });
      const timezone = prefs.timezone || u.timezone || "Africa/Lagos";
      const events = eventsToday({ country: u.country || "Nigeria", prefs, timezone, now });
      for (const event of events) {
        eligible++;
        byEvent[event.eventKey] = (byEvent[event.eventKey] || 0) + 1;
        if (!event.due) continue;
        const existing = await db.prepare(
          "SELECT status, attempts, updated_at FROM celebration_sends WHERE event_key = ? AND user_id = ?"
        ).bind(event.eventKey, u.id).first();
        if (existing && existing.status !== "failed") { skipped++; continue; }
        if (existing && existing.attempts >= 3) { skipped++; continue; }
        due++;
        if (dryRun) continue;
        if (budget <= 0) { skipped++; continue; }
        // Claim before sending: primary key makes double-send impossible.
        let claimed;
        if (!existing) {
          claimed = await db.prepare(
            `INSERT OR IGNORE INTO celebration_sends
             (event_key, user_id, email_hash, status, scheduled_for)
             VALUES (?, ?, ?, 'sending', ?)`
          ).bind(event.eventKey, u.id, emailHash, event.sendAt.toISOString()).run();
        } else {
          claimed = await db.prepare(
            `UPDATE celebration_sends SET status = 'sending', attempts = attempts + 1,
             updated_at = datetime('now')
             WHERE event_key = ? AND user_id = ? AND status = 'failed' AND attempts < 3`
          ).bind(event.eventKey, u.id).run();
        }
        if (!claimed.meta?.changes) { skipped++; continue; }
        try {
          const token = await unsubToken(context.env, u.id);
          if (!token) throw new Error("not_configured");
          const unsubscribeUrl = `https://kopabook.com/api/celebrations/unsubscribe?token=${token}`;
          const msg = celebrationMessage(event, {
            firstName: String(u.full_name || "").trim().split(/\s+/)[0],
            businessName: u.business_name,
          });
          const mail = celebrationEmail({ ...msg, unsubscribeUrl,
            preferencesUrl: "https://kopabook.com/app/settings" });
          const result = await sendMail(context.env, {
            to: email, subject: mail.subject, html: mail.html, text: mail.text,
            headers: {
              "List-Unsubscribe": `<${unsubscribeUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          });
          await db.prepare(
            `UPDATE celebration_sends SET status = 'sent', sent_at = datetime('now'),
             message_id = ?, last_error = NULL, updated_at = datetime('now')
             WHERE event_key = ? AND user_id = ?`
          ).bind(result.id || result.provider || null, event.eventKey, u.id).run();
          sent++; budget--;
        } catch {
          await db.prepare(
            `UPDATE celebration_sends SET status = 'failed', last_error = 'send_failed',
             updated_at = datetime('now') WHERE event_key = ? AND user_id = ?`
          ).bind(event.eventKey, u.id).run().catch(() => {});
          failed++;
        }
      }
    }
    return json({ ok: true, dry_run: dryRun, users: users.length,
      eligible, due, sent, failed, skipped, byEvent,
      dailyCap: DAILY_CAP, sentTodayBefore: sentToday });
  } catch {
    return json({ ok: false, message: "Celebrations run could not complete." }, 500);
  }
}
