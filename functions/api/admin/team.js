// Team role management, founder only, inside the hidden admin only.
// GET  /api/admin/team -> current team members with roles
// POST /api/admin/team { email, role, reason } role in
//      founder | operations | support | none (revoke)
// Guards: cannot change your own role, cannot remove the last founder,
// every change audited with actor, role and reason. Needs migration
// 0068; without the column this fails closed with a labelled 503.
import { json, getAuthContext } from "../_utils";
import { requirePlatformAdmin, adminError, auditAdmin, rateLimitAdminWrite, PLATFORM_ROLES } from "./overview";

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const denied = await requirePlatformAdmin(context, auth);
    if (denied) return denied;
    try {
      const rows = await context.env.KOPABOOK_DB.prepare(
        `SELECT id, email, full_name, platform_role, status FROM users
         WHERE platform_role IS NOT NULL ORDER BY platform_role, id`
      ).all();
      return json({ ok: true, connected: true, team: rows.results || [] });
    } catch {
      return json({ ok: true, connected: false, team: [],
        message: "Not connected. Apply migration 0068 to enable team roles." });
    }
  } catch {
    return adminError(context, "Could not load the team.", 500);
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
    const email = String(body.email || "").trim().toLowerCase();
    const role = String(body.role || "").trim().toLowerCase();
    const reason = String(body.reason || "").trim();
    if (!email || ![...PLATFORM_ROLES, "none"].includes(role)) {
      return adminError(context, "Send a valid email and role.", 400);
    }
    if (reason.length < 3) return adminError(context, "A reason is required for this action.", 400);
    const db = context.env.KOPABOOK_DB;
    let target;
    try {
      target = await db.prepare(
        `SELECT id, email, platform_role FROM users WHERE LOWER(email) = ? LIMIT 1`
      ).bind(email).first();
    } catch {
      return adminError(context, "Team roles are not connected. Apply migration 0068 first.", 503);
    }
    if (!target) return adminError(context, "No account with that email.", 404);
    if (target.id === auth.user.id) {
      return adminError(context, "You cannot change your own role.", 400);
    }
    if (target.platform_role === "founder" && role !== "founder") {
      const founders = await db.prepare(
        `SELECT COUNT(*) AS n FROM users WHERE platform_role = 'founder'`
      ).first();
      if (!founders || Number(founders.n) <= 1) {
        return adminError(context, "You cannot remove the last founder.", 400);
      }
    }
    const next = role === "none" ? null : role;
    await db.prepare(
      `UPDATE users SET platform_role = ?, is_platform_admin = ? WHERE id = ?`
    ).bind(next, next === "founder" ? 1 : 0, target.id).run();
    await auditAdmin(context, auth, "team.role." + (next ? "assign" : "revoke"), "user", target.id,
      { email: target.email, from: target.platform_role || null, to: next, reason });
    return json({ ok: true, message: next ? `Role set to ${next} for ${target.email}.` : `Team access removed for ${target.email}.` });
  } catch {
    return adminError(context, "Could not update the team role.", 500);
  }
}
