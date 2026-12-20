// GET /api/announcements: active platform announcements for signed-in
// users, shown as a banner in the app shell. Fails soft to an empty
// list before migration 0068 lands. No admin data in this response.
import { json, getAuthContext, toSqliteDate } from "./_utils";

export async function onRequestGet(context) {
  const auth = await getAuthContext(context);
  if (!auth || !auth.user) return json({ ok: false, message: "Not signed in." }, 401);
  try {
    const now = toSqliteDate();
    const rows = await context.env.KOPABOOK_DB.prepare(
      `SELECT id, title, body, starts_at, ends_at FROM platform_announcements
       WHERE is_active = 1 AND starts_at <= ? AND (ends_at IS NULL OR ends_at >= ?)
       ORDER BY id DESC LIMIT 5`
    ).bind(now, now).all();
    return json({ ok: true, connected: true, announcements: rows.results || [] });
  } catch {
    return json({ ok: true, connected: false, announcements: [] });
  }
}
