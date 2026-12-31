// Celebration wish preferences for the signed-in account holder.
// GET  -> current preferences (defaults: general+national on,
//         religious off until explicitly opted in).
// POST { general?, national?, religious?: string[], timezone? }
// Religious wishes are opt-in only; nothing is inferred.
import { json, getAuthContext } from "./_utils";
import { normalizePrefs, validTimezone, RELIGIOUS_KEYS } from "./_celebrations";

async function loadPrefs(db, userId) {
  const row = await db.prepare(
    "SELECT general, national, religious_json, timezone FROM celebration_prefs WHERE user_id = ?"
  ).bind(userId).first();
  return normalizePrefs(row);
}

export async function onRequestGet(context) {
  const auth = await getAuthContext(context);
  if (!auth) return json({ ok: false, message: "Not signed in." }, 401);
  const prefs = await loadPrefs(context.env.KOPABOOK_DB, auth.user.id);
  return json({ ok: true, preferences: {
    general: prefs.general === 1,
    national: prefs.national === 1,
    religious: prefs.religious,
    religiousOptions: RELIGIOUS_KEYS,
    timezone: prefs.timezone || auth.business?.timezone || "Africa/Lagos",
    country: auth.business?.country || "Nigeria",
    sendTimeLocal: "10:00",
  } });
}

export async function onRequestPost(context) {
  const auth = await getAuthContext(context);
  if (!auth) return json({ ok: false, message: "Not signed in." }, 401);
  const body = await context.request.json().catch(() => ({}));
  const db = context.env.KOPABOOK_DB;
  const current = await loadPrefs(db, auth.user.id);
  const general = body.general === undefined ? current.general : (body.general ? 1 : 0);
  const national = body.national === undefined ? current.national : (body.national ? 1 : 0);
  let religious = current.religious;
  if (body.religious !== undefined) {
    if (!Array.isArray(body.religious)) {
      return json({ ok: false, message: "Religious wishes must be a list." }, 400);
    }
    religious = [...new Set(body.religious.filter((k) => RELIGIOUS_KEYS.includes(k)))];
  }
  let timezone = current.timezone;
  if (body.timezone !== undefined) {
    timezone = String(body.timezone || "").trim() || null;
    if (timezone && !validTimezone(timezone)) {
      return json({ ok: false, message: "That timezone is not recognised." }, 400);
    }
  }
  await db.prepare(
    `INSERT INTO celebration_prefs (user_id, general, national, religious_json, timezone, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET general = excluded.general,
       national = excluded.national, religious_json = excluded.religious_json,
       timezone = excluded.timezone, updated_at = datetime('now')`
  ).bind(auth.user.id, general, national, JSON.stringify(religious), timezone).run();
  // Turning everything off also suppresses the address; turning any
  // wish back on lifts a self-unsubscribe suppression.
  const { sha256Hex } = await import("./_mail");
  const emailHash = await sha256Hex(String(auth.user.email || "").trim().toLowerCase());
  if (!general && !national && !religious.length) {
    await db.prepare(
      "INSERT OR IGNORE INTO celebration_suppressions (email_hash, user_id, reason) VALUES (?, ?, 'unsubscribe')"
    ).bind(emailHash, auth.user.id).run();
  } else {
    await db.prepare(
      "DELETE FROM celebration_suppressions WHERE email_hash = ? AND reason = 'unsubscribe'"
    ).bind(emailHash).run();
  }
  return json({ ok: true, preferences: {
    general: general === 1, national: national === 1, religious,
    timezone: timezone || auth.business?.timezone || "Africa/Lagos",
  } });
}
