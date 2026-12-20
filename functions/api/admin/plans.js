// /api/admin/plans — platform admin only. View and set subscription fees.
import { json, getAuthContext, toSqliteDate } from "../_utils";
import { requirePlatformAdmin, adminError, auditAdmin, rateLimitAdminWrite } from "./overview";

const VALID = [
  ["starter", "monthly"],
  ["starter", "yearly"],
  ["pro", "monthly"],
  ["pro", "yearly"],
];

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const adminDenied = await requirePlatformAdmin(context, auth);
    if (adminDenied) return adminDenied;

    const rows = await context.env.KOPABOOK_DB.prepare(
      `SELECT tier, billing_cycle, amount_kobo, currency, active, updated_at
       FROM subscription_plans ORDER BY tier, billing_cycle`
    ).all();
    return json({ ok: true, plans: rows.results || [] });
  } catch (error) {
    return adminError(context, "Could not load plans.", 500);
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
    const tier = String(body.tier || "").toLowerCase();
    const cycle = String(body.cycle || "").toLowerCase();
    const amountNgn = Number(body.amount_ngn);

    if (!VALID.some(([t, c]) => t === tier && c === cycle)) {
      return json({ ok: false, message: "Invalid plan." }, 400);
    }
    if (!Number.isFinite(amountNgn) || amountNgn <= 0) {
      return json({ ok: false, message: "Enter a valid amount in naira." }, 400);
    }

    const amount_kobo = Math.round(amountNgn * 100);
    await context.env.KOPABOOK_DB.prepare(
      `UPDATE subscription_plans SET amount_kobo = ?, updated_at = ?
       WHERE tier = ? AND billing_cycle = ?`
    ).bind(amount_kobo, toSqliteDate(), tier, cycle).run();

    await auditAdmin(context, auth, "plan.price.update", "subscription_plan", null, { tier, cycle, amount_kobo });
    return json({ ok: true, message: `Price updated: ${tier} ${cycle} is now NGN ${amountNgn.toLocaleString()}.` });
  } catch (error) {
    return adminError(context, "Could not update the price.", 500);
  }
}
