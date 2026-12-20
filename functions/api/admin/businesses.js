// /api/admin/businesses — platform admin only. All businesses on the platform.
//
// GET  /api/admin/businesses                 -> list (100 newest)
// GET  /api/admin/businesses?businessId=123  -> one business: owner, members,
//                                              counts, last 5 sales
// POST /api/admin/businesses { businessId, action: "suspend" | "restore" }
//      suspend sets businesses.status = 'suspended'; restore sets it back to
//      'active'. The 'suspended' value is already honoured across the app:
//      businesses/switch.js refuses to switch into a suspended business, and
//      getAuthContext() never picks a suspended business as the active one,
//      so a suspended business's owner and staff cannot trade in it until
//      the platform admin restores it. The owner cannot defeat a suspension:
//      businesses/close.js refuses to close a suspended business and
//      businesses/reopen.js only lets the platform admin restore one.
//      The acting admin can never suspend their own business: that would
//      lock the only platform-admin account out of every admin endpoint
//      (they all require an active business in requireAuth).
import { json, getAuthContext } from "../_utils";
import { requirePlatformAdmin, adminError, auditAdmin, rateLimitAdminWrite } from "./overview";

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const adminDenied = await requirePlatformAdmin(context, auth, ["founder", "operations", "support"]);
    if (adminDenied) return adminDenied;

    const url = new URL(context.request.url);
    const businessId = Number(url.searchParams.get("businessId") || 0);
    const db = context.env.KOPABOOK_DB;

    if (businessId) {
      const business = await db.prepare(
        `SELECT b.id, b.name, b.business_type, b.country, b.currency, b.status, b.created_at,
                b.owner_user_id, u.email AS owner_email, u.full_name AS owner_name,
                COALESCE(s.tier, 'free') AS owner_tier,
                (SELECT COUNT(*) FROM sales WHERE business_id = b.id) AS sales,
                (SELECT COUNT(*) FROM products WHERE business_id = b.id AND is_active = 1) AS products,
                (SELECT COUNT(*) FROM business_members WHERE business_id = b.id) AS staff
         FROM businesses b
         LEFT JOIN users u ON u.id = b.owner_user_id
         LEFT JOIN account_subscriptions s ON s.user_id = u.id
         WHERE b.id = ? LIMIT 1`
      ).bind(businessId).first();
      if (!business) return json({ ok: false, message: "Business not found." }, 404);
      const members = await db.prepare(
        `SELECT bm.user_id, bm.role, bm.suspended, u.email, u.full_name
         FROM business_members bm
         LEFT JOIN users u ON u.id = bm.user_id
         WHERE bm.business_id = ? ORDER BY bm.id ASC LIMIT 100`
      ).bind(businessId).all();
      const recentSales = await db.prepare(
        `SELECT id, total_amount, created_at FROM sales
         WHERE business_id = ? ORDER BY id DESC LIMIT 5`
      ).bind(businessId).all();
      return json({
        ok: true,
        business,
        members: members.results || [],
        recentSales: recentSales.results || [],
      });
    }

    const rows = await db.prepare(
      `SELECT b.id, b.name, b.business_type, b.country, b.currency, b.status, b.created_at,
              u.email AS owner_email, u.full_name AS owner_name,
              COALESCE(s.tier, 'free') AS owner_tier,
              (SELECT COUNT(*) FROM sales WHERE business_id = b.id) AS sales,
              (SELECT COUNT(*) FROM products WHERE business_id = b.id AND is_active = 1) AS products,
              (SELECT COUNT(*) FROM business_members WHERE business_id = b.id) AS staff
       FROM businesses b
       LEFT JOIN users u ON u.id = b.owner_user_id
       LEFT JOIN account_subscriptions s ON s.user_id = u.id
       ORDER BY b.id DESC LIMIT 100`
    ).all();
    return json({ ok: true, businesses: rows.results || [] });
  } catch (error) {
    return adminError(context, "Could not load businesses.", 500);
  }
}

export async function onRequestPost(context) {
  try {
    const auth = await getAuthContext(context);
    const adminDenied = await requirePlatformAdmin(context, auth);
    if (adminDenied) return adminDenied;

    const limited = await rateLimitAdminWrite(context, auth);
    if (limited) return limited;
    const body = await context.request.json().catch(() => ({}));
    const reason = String(body.reason || "").trim();
    if (reason.length < 3) return adminError(context, "A reason is required for this action.", 400);
    const businessId = Number(body.businessId);
    const action = String(body.action || "");
    if (!businessId) return json({ ok: false, message: "Missing business." }, 400);
    if (action !== "suspend" && action !== "restore") {
      return json({ ok: false, message: "Unknown action." }, 400);
    }

    const db = context.env.KOPABOOK_DB;
    const business = await db.prepare(
      `SELECT id, name, status, owner_user_id FROM businesses WHERE id = ? LIMIT 1`
    ).bind(businessId).first();
    if (!business) return json({ ok: false, message: "Business not found." }, 404);

    if (action === "suspend") {
      if (business.status === "suspended") {
        return json({ ok: false, message: "This business is already suspended." }, 400);
      }
      // Never suspend your own business: every admin endpoint needs an
      // active business on the acting account (requireAuth), so suspending
      // the admin's only business would lock the admin out of the admin.
      if (business.owner_user_id === auth.user.id) {
        return json({ ok: false, message: "You cannot suspend your own business. Close it from its own Settings instead." }, 400);
      }
      await db.prepare(`UPDATE businesses SET status = 'suspended' WHERE id = ?`).bind(businessId).run();
      await auditAdmin(context, auth, "business.suspend", "business", businessId, { name: business.name, reason });
      return json({ ok: true, message: `Business "${business.name}" suspended. Its owner and staff cannot trade in it until it is restored.`, business: { id: businessId, status: "suspended" } });
    }

    // restore
    if (action === "restore") {
      if (business.status !== "suspended") {
        return json({ ok: false, message: "Only a suspended business can be restored here. A closed business is reopened by its owner." }, 400);
      }
      await db.prepare(`UPDATE businesses SET status = 'active' WHERE id = ?`).bind(businessId).run();
      await auditAdmin(context, auth, "business.restore", "business", businessId, { name: business.name, reason });
      return json({ ok: true, message: `Business "${business.name}" restored to active.`, business: { id: businessId, status: "active" } });
    }

    return json({ ok: false, message: "Unknown action." }, 400);
  } catch (error) {
    return adminError(context, "Admin action failed.", 500);
  }
}
