// GET /api/admin/audit-log: founder-only, read-only audit viewer.
// Filters: actor (user id), action (exact action_type), from, to (dates).
import { json, getAuthContext } from "../_utils";
import { requirePlatformAdmin, adminError } from "./overview";

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const denied = await requirePlatformAdmin(context, auth);
    if (denied) return denied;
    const url = new URL(context.request.url);
    const where = [];
    const params = [];
    const actor = Number(url.searchParams.get("actor") || 0);
    if (actor) { where.push("a.actor_user_id = ?"); params.push(actor); }
    const action = String(url.searchParams.get("action") || "").trim().slice(0, 80);
    if (action) { where.push("a.action_type = ?"); params.push(action); }
    const from = String(url.searchParams.get("from") || "").trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push("a.created_at >= ?"); params.push(from); }
    const to = String(url.searchParams.get("to") || "").trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push("a.created_at < date(?, '+1 day')"); params.push(to); }
    const sql = `SELECT a.id, a.actor_user_id, u.email AS actor_email, a.business_id,
        a.action_type, a.entity_type, a.entity_id, a.metadata_json, a.created_at
      FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY a.id DESC LIMIT 100`;
    const rows = await context.env.KOPABOOK_DB.prepare(sql).bind(...params).all();
    return json({ ok: true, entries: rows.results || [] });
  } catch {
    return adminError(context, "Could not load the audit log.", 500);
  }
}
