// /api/admin/accounts — platform admin only. List, set tier, suspend.
// GET  /api/admin/accounts?userId=123 -> one account: the user, their
//        subscription, every business membership with its role, and their
//        last 10 subscription payments. Roles are shown, never changed here:
//        business roles are managed by each business owner on the Staff page,
//        and the platform-admin flag is a database-level grant, not a button.
import { json, getAuthContext, toSqliteDate } from "../_utils";
import { requirePlatformAdmin, adminError, auditAdmin, rateLimitAdminWrite } from "./overview";
import { LIMITS } from "../billing";

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const adminDenied = await requirePlatformAdmin(context, auth, ["founder", "operations"]);
    if (adminDenied) return adminDenied;

    const url = new URL(context.request.url);
    const userId = Number(url.searchParams.get("userId") || 0);
    const db = context.env.KOPABOOK_DB;

    if (userId) {
      const user = await db.prepare(
        `SELECT id, email, full_name, phone, role, status, is_platform_admin, created_at
         FROM users WHERE id = ? LIMIT 1`
      ).bind(userId).first();
      if (!user) return json({ ok: false, message: "Account not found." }, 404);
      const subscription = await db.prepare(
        `SELECT tier, status, billing_cycle, current_period_start, current_period_end, updated_at
         FROM account_subscriptions WHERE user_id = ? LIMIT 1`
      ).bind(userId).first();
      const memberships = await db.prepare(
        `SELECT bm.business_id, bm.role, bm.suspended, b.name, b.business_type, b.status
         FROM business_members bm
         LEFT JOIN businesses b ON b.id = bm.business_id
         WHERE bm.user_id = ? ORDER BY bm.id ASC LIMIT 100`
      ).bind(userId).all();
      const payments = await db.prepare(
        `SELECT id, tier, billing_cycle, amount_kobo, currency, payment_method, status, paid_at
         FROM subscription_payments WHERE user_id = ? ORDER BY id DESC LIMIT 10`
      ).bind(userId).all();
      return json({
        ok: true,
        user,
        subscription: subscription || null,
        businesses: memberships.results || [],
        payments: payments.results || [],
      });
    }

    const q = String(url.searchParams.get("q") || "").trim();

    let sql = `SELECT u.id, u.email, u.full_name, u.status, u.is_platform_admin, u.created_at,
              COALESCE(s.tier, 'free') AS tier, COALESCE(s.status, 'active') AS sub_status,
              s.billing_cycle, s.current_period_end,
              (SELECT COUNT(*) FROM businesses b WHERE b.owner_user_id = u.id) AS businesses,
              (SELECT COALESCE(SUM(p.amount_kobo), 0) FROM subscription_payments p WHERE p.user_id = u.id AND p.status = 'paid') AS paid_kobo
       FROM users u LEFT JOIN account_subscriptions s ON s.user_id = u.id`;
    const params = [];
    if (q) {
      sql += ` WHERE u.email LIKE ? OR u.full_name LIKE ?`;
      params.push(`%${q}%`, `%${q}%`);
    }
    sql += ` ORDER BY u.id DESC LIMIT 100`;

    const rows = await context.env.KOPABOOK_DB.prepare(sql).bind(...params).all();
    return json({ ok: true, accounts: rows.results || [] });
  } catch (error) {
    return adminError(context, "Could not load accounts.", 500);
  }
}

export async function onRequestPost(context) {
  try {
    const auth = await getAuthContext(context);
    const adminDenied = await requirePlatformAdmin(context, auth, ["founder", "operations"]);
    if (adminDenied) return adminDenied;

    const limited = await rateLimitAdminWrite(context, auth);
    if (limited) return limited;
    const body = await context.request.json().catch(() => ({}));
    const action = String(body.action || "");
    const userId = Number(body.userId);
    if (!userId) return json({ ok: false, message: "Missing user." }, 400);

    const db = context.env.KOPABOOK_DB;
    const now = toSqliteDate();

    if (action === "set_tier") {
      const tier = String(body.tier || "").toLowerCase();
      const cycle = String(body.cycle || "manual").toLowerCase();
      if (!LIMITS[tier]) return json({ ok: false, message: "Invalid tier." }, 400);
      // Never demote yourself out of admin.
      if (userId === auth.user.id && tier === "free") {
        return json({ ok: false, message: "You cannot remove your own Pro tier." }, 400);
      }
      await db.prepare(
        `INSERT INTO account_subscriptions (user_id, tier, status, billing_cycle, updated_at, current_period_start)
         VALUES (?, ?, 'active', ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET tier = excluded.tier, status = 'active',
           billing_cycle = excluded.billing_cycle, updated_at = excluded.updated_at,
           current_period_start = excluded.current_period_start`
      ).bind(userId, tier, cycle, now, now).run();
      await auditAdmin(context, auth, "account.set_tier", "user", userId, { tier, cycle });
      return json({ ok: true, message: `Tier set to ${tier}.` });
    }

    if (action === "suspend" || action === "unsuspend") {
      if (auth.platformRole !== "founder") return adminError(context, "Only the founder can suspend an account.", 403);
      const reason = String(body.reason || "").trim();
      if (reason.length < 3) return adminError(context, "A reason is required for this action.", 400);
      if (userId === auth.user.id) {
        return json({ ok: false, message: "You cannot suspend yourself." }, 400);
      }
      const status = action === "suspend" ? "suspended" : "active";
      await db.prepare(`UPDATE users SET status = ? WHERE id = ?`).bind(status, userId).run();
      await auditAdmin(context, auth, action === "suspend" ? "account.suspend" : "account.unsuspend", "user", userId, { reason });
      return json({ ok: true, message: action === "suspend" ? "Account suspended." : "Account reactivated." });
    }

    return json({ ok: false, message: "Unknown action." }, 400);
  } catch (error) {
    return adminError(context, "Admin action failed.", 500);
  }
}
