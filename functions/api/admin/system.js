// GET /api/admin/system: founder-only system health. Booleans only for
// provider configuration, never a secret value, never a key edit path.
// Paystack status is read-only here by design.
import { json, getAuthContext } from "../_utils";
import { requirePlatformAdmin, adminError } from "./overview";

async function safeCount(db, sql) {
  try { const r = await db.prepare(sql).first(); return r ? Number(r.n || 0) : null; }
  catch { return null; }
}

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const denied = await requirePlatformAdmin(context, auth);
    if (denied) return denied;
    const db = context.env.KOPABOOK_DB;
    let dbReachable = false;
    try { await db.prepare(`SELECT 1 AS ok`).first(); dbReachable = true; } catch {}
    const counts = {
      users: await safeCount(db, `SELECT COUNT(*) AS n FROM users`),
      businesses: await safeCount(db, `SELECT COUNT(*) AS n FROM businesses`),
      sales: await safeCount(db, `SELECT COUNT(*) AS n FROM sales`),
      auditLogs: await safeCount(db, `SELECT COUNT(*) AS n FROM audit_logs`),
      announcements: await safeCount(db, `SELECT COUNT(*) AS n FROM platform_announcements`),
      guestMigrations: await safeCount(db, `SELECT COUNT(*) AS n FROM guest_migrations`),
      contracts: await safeCount(db, `SELECT COUNT(*) AS n FROM contracts`),
    };
    return json({
      ok: true,
      dbReachable,
      counts,
      providers: {
        paystackConfigured: !!context.env.PAYSTACK_SECRET_KEY,
        aiConfigured: !!(context.env.GEMINI_API_KEY || context.env.GEMINI_PAID_API_KEY || context.env.AI),
      },
      // No platform settings or feature-flag table exists in the code,
      // so there is nothing honest to toggle. Labelled, not faked.
      featureFlags: { connected: false, note: "Not connected. No platform settings table exists yet." },
    });
  } catch {
    return adminError(context, "Could not load system health.", 500);
  }
}
