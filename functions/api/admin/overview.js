// Platform admin gate and shared admin helpers.
// Roles live only in the database (users.platform_role, migration 0068):
// founder (full), operations (subscriptions and manual review), support
// (support inbox and viewing businesses). No role flag is ever sent to a
// normal client. Unknown or missing role means no access: a signed-in
// non-team user gets a plain 404 that reveals nothing, a team member
// outside their role gets 403, signed-out gets 401. Before migration
// 0068 lands the column is absent and the legacy is_platform_admin flag
// maps to founder only, so the existing founder is never locked out by
// push order; once the column exists it is the only source of truth.
import { json, getAuthContext, audit } from "../_utils";

export const PLATFORM_ROLES = ["founder", "operations", "support"];

export function adminTrace() {
  try { return crypto.randomUUID().slice(0, 8); } catch { return Math.random().toString(36).slice(2, 10); }
}

export function adminError(context, message, status) {
  let path = "";
  try { path = new URL(context.request.url).pathname; } catch {}
  return json({ ok: false, message, trace: adminTrace(), path }, status);
}

export async function platformRole(context, auth) {
  if (!auth || !auth.user) return null;
  const db = context.env.KOPABOOK_DB;
  try {
    const row = await db.prepare(
      `SELECT is_platform_admin, platform_role FROM users WHERE id = ? LIMIT 1`
    ).bind(auth.user.id).first();
    if (!row) return null;
    return PLATFORM_ROLES.includes(row.platform_role) ? row.platform_role : null;
  } catch (e) {
    if (!/platform_role|no such column/i.test(String(e && e.message || e))) return null;
    try {
      const row = await db.prepare(
        `SELECT is_platform_admin FROM users WHERE id = ? LIMIT 1`
      ).bind(auth.user.id).first();
      return row && row.is_platform_admin ? "founder" : null;
    } catch { return null; }
  }
}

// Default founder only, so every existing caller (including Admin AI)
// stays founder-only unless it explicitly allows a team role.
export async function requirePlatformAdmin(context, auth, allowed) {
  if (!auth || !auth.user) return adminError(context, "Not signed in.", 401);
  const role = await platformRole(context, auth);
  auth.platformRole = role;
  if (!role) return adminError(context, "Not found.", 404);
  const allow = Array.isArray(allowed) && allowed.length ? allowed : ["founder"];
  if (!allow.includes(role)) return adminError(context, "Your team role cannot do this.", 403);
  return null;
}

// Append-only audit with actor and role on every admin write.
export async function auditAdmin(context, auth, action, entityType, entityId, metadata) {
  await audit(context, auth, action, entityType,
    Number.isFinite(Number(entityId)) ? Number(entityId) : null,
    { ...(metadata || {}), actor_user_id: auth.user.id, actor_role: auth.platformRole || null,
      entity_ref: entityId === undefined || entityId === null ? null : String(entityId) });
}

// Admin write rate limit: 60 writes per user per 5 minute window,
// counted in D1 (admin_write_rate, migration 0068). Fails closed: if
// the counter cannot be read or written the write is refused with 503.
export async function rateLimitAdminWrite(context, auth) {
  const windowStart = Math.floor(Date.now() / 300000) * 300;
  try {
    const db = context.env.KOPABOOK_DB;
    await db.prepare(
      `INSERT INTO admin_write_rate (user_id, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(user_id, window_start) DO UPDATE SET count = count + 1`
    ).bind(auth.user.id, windowStart).run();
    const row = await db.prepare(
      `SELECT count FROM admin_write_rate WHERE user_id = ? AND window_start = ?`
    ).bind(auth.user.id, windowStart).first();
    if (!row || Number(row.count) > 60) {
      return adminError(context, "Too many admin actions. Wait a few minutes and try again.", 429);
    }
    return null;
  } catch {
    return adminError(context, "Admin actions are paused until the rate counter is connected. Apply migration 0068 first.", 503);
  }
}

async function safeCount(db, sql) {
  try { const r = await db.prepare(sql).first(); return r ? Number(r.n || 0) : null; }
  catch { return null; }
}


export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const adminDenied = await requirePlatformAdmin(context, auth, ["founder", "operations"]);
    if (adminDenied) return adminDenied;

    const db = context.env.KOPABOOK_DB;

    const totals = await db.prepare(
      `SELECT
         (SELECT COUNT(*) FROM users) AS users,
         (SELECT COUNT(*) FROM users WHERE status = 'suspended') AS suspended,
         (SELECT COUNT(*) FROM businesses) AS businesses,
         (SELECT COUNT(*) FROM businesses WHERE status IS NULL OR status = 'active') AS active_businesses,
         (SELECT COUNT(*) FROM sales) AS sales,
         (SELECT COALESCE(SUM(total_amount), 0) FROM sales) AS sales_volume,
         (SELECT COUNT(*) FROM account_subscriptions WHERE tier != 'free' AND status = 'active') AS paying,
         (SELECT COALESCE(SUM(amount_kobo), 0) FROM subscription_payments WHERE status = 'paid') AS revenue_kobo,
         (SELECT COUNT(*) FROM account_subscriptions WHERE status = 'pending') AS pending_upgrades`
    ).first();

    const byTier = await db.prepare(
      `SELECT COALESCE(s.tier, 'free') AS tier, COUNT(*) AS n
       FROM users u LEFT JOIN account_subscriptions s ON s.user_id = u.id
       GROUP BY COALESCE(s.tier, 'free')`
    ).all();

    const recentUsers = await db.prepare(
      `SELECT u.id, u.email, u.full_name, u.created_at, COALESCE(s.tier, 'free') AS tier
       FROM users u LEFT JOIN account_subscriptions s ON s.user_id = u.id
       ORDER BY u.id DESC LIMIT 10`
    ).all();

    const recentPayments = await db.prepare(
      `SELECT p.id, u.email, p.tier, p.billing_cycle, p.amount_kobo, p.currency, p.country, p.payment_method, p.status, p.paid_at
       FROM subscription_payments p
       LEFT JOIN users u ON u.id = p.user_id
       ORDER BY p.id DESC LIMIT 20`
    ).all();

    // Newer surfaces, table-existence safe: a missing table reports
    // null and the UI labels it not connected. Never a fake zero.
    const guestMigrations = await safeCount(db, `SELECT COUNT(*) AS n FROM guest_migrations`);
    const supportOpen = await safeCount(db, `SELECT COUNT(*) AS n FROM support_cases WHERE status = 'open'`);
    const manualPending = await safeCount(db, `SELECT COUNT(*) AS n FROM manual_payments WHERE status = 'pending'`);
    let contractsByStatus = null;
    try {
      const rows = await db.prepare(`SELECT status, COUNT(*) AS n FROM contracts GROUP BY status`).all();
      contractsByStatus = {};
      for (const r of rows.results || []) contractsByStatus[r.status] = Number(r.n || 0);
    } catch { contractsByStatus = null; }

    return json({
      ok: true,
      totals: {
        users: totals.users,
        suspended: totals.suspended,
        businesses: totals.businesses,
        activeBusinesses: totals.active_businesses,
        sales: totals.sales,
        salesVolume: Math.round(Number(totals.sales_volume || 0) * 100) / 100,
        paying: totals.paying,
        revenue: Number(totals.revenue_kobo || 0) / 100,
        pendingUpgrades: totals.pending_upgrades,
        guestMigrations, supportOpen, manualPending, contractsByStatus,
      },
      byTier: byTier.results || [],
      recentUsers: recentUsers.results || [],
      recentPayments: recentPayments.results || [],
    });
  } catch (error) {
    return adminError(context, "Could not load admin overview.", 500);
  }
}
