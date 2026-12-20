// Platform announcements, founder only. Table platform_announcements
// (migration 0068). Users read active ones via /api/announcements.
// POST { action: "create", title, body, starts_at, ends_at }
// POST { action: "deactivate" | "activate", id, reason }
import { json, getAuthContext, toSqliteDate } from "../_utils";
import { requirePlatformAdmin, adminError, auditAdmin, rateLimitAdminWrite } from "./overview";

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const denied = await requirePlatformAdmin(context, auth);
    if (denied) return denied;
    try {
      const rows = await context.env.KOPABOOK_DB.prepare(
        `SELECT id, title, body, is_active, starts_at, ends_at, created_by, created_at
         FROM platform_announcements ORDER BY id DESC LIMIT 50`
      ).all();
      return json({ ok: true, connected: true, announcements: rows.results || [] });
    } catch {
      return json({ ok: true, connected: false, announcements: [],
        message: "Not connected. Apply migration 0068 to enable announcements." });
    }
  } catch {
    return adminError(context, "Could not load announcements.", 500);
  }
}

export async function onRequestPost(context) {
  try {
    const auth = await getAuthContext(context);
    const denied = await requirePlatformAdmin(context, auth);
    if (denied) return denied;
    const limited = await rateLimitAdminWrite(context, auth);
    if (limited) return limited;
    const body = await context.request.json().catch(() => ({}));
    const action = String(body.action || "");
    const db = context.env.KOPABOOK_DB;
    if (action === "create") {
      const title = String(body.title || "").trim().slice(0, 120);
      const text = String(body.body || "").trim().slice(0, 1000);
      if (title.length < 3 || text.length < 3) {
        return adminError(context, "Title and message are required.", 400);
      }
      const starts = String(body.starts_at || "").trim() || toSqliteDate();
      const ends = String(body.ends_at || "").trim() || null;
      let result;
      try {
        result = await db.prepare(
          `INSERT INTO platform_announcements (title, body, is_active, starts_at, ends_at, created_by)
           VALUES (?, ?, 1, ?, ?, ?)`
        ).bind(title, text, starts, ends, auth.user.id).run();
      } catch {
        return adminError(context, "Announcements are not connected. Apply migration 0068 first.", 503);
      }
      const id = result && result.meta ? result.meta.last_row_id : null;
      await auditAdmin(context, auth, "announcement.create", "platform_announcement", id, { title });
      return json({ ok: true, message: "Announcement published.", id });
    }
    if (action === "deactivate" || action === "activate") {
      const id = Number(body.id);
      const reason = String(body.reason || "").trim();
      if (!id) return adminError(context, "Missing announcement.", 400);
      if (reason.length < 3) return adminError(context, "A reason is required for this action.", 400);
      const active = action === "activate" ? 1 : 0;
      let result;
      try {
        result = await db.prepare(
          `UPDATE platform_announcements SET is_active = ? WHERE id = ?`
        ).bind(active, id).run();
      } catch {
        return adminError(context, "Announcements are not connected. Apply migration 0068 first.", 503);
      }
      if (!result || !result.meta || Number(result.meta.changes || 0) === 0) {
        return adminError(context, "Announcement not found.", 404);
      }
      await auditAdmin(context, auth, "announcement." + action, "platform_announcement", id, { reason });
      return json({ ok: true, message: active ? "Announcement switched on." : "Announcement switched off." });
    }
    return adminError(context, "Unknown action.", 400);
  } catch {
    return adminError(context, "Could not save the announcement.", 500);
  }
}
