// POST /api/auth/connect/complete — finish a brand-new Connect signup.
// Connect proved identity; this collects the business details through
// the same onboarding shape as email registration, then creates the
// user (unusable sentinel password hash: password login can never
// match it, and the owner can set a real password later via reset),
// the business, owner membership, default categories/payment modes,
// the identity link and the first session. Guest records on the phone
// then migrate through the existing guest prompt, untouched here.
import { json, toSqliteDate } from "../../_utils.js";
import { recordAppLockSignIn } from "../_app-lock.js";
import {
  readPending, deletePending, clearPendingCookieHeader, auditConnect,
  connectRateLimit, createConnectSession, CONNECT_PROVIDER,
  CONNECT_ONLY_PASSWORD_HASH,
} from "../_connect.js";

const DEFAULT_MODES = [["Cash", 1], ["Bank Transfer", 2], ["POS / Card", 3], ["USSD", 4], ["Credit", 5]];
const DEFAULT_CATEGORIES = ["Stock / Purchases", "Transport", "Rent", "Salaries", "Utilities", "Marketing", "Other"];

export async function onRequestPost(context) {
  const db = context.env.KOPABOOK_DB;
  try {
    if (!(await connectRateLimit(context, "complete", 10, 3600000))) {
      return json({ ok: false, message: "Too many attempts. Please try again later." }, 429);
    }
    const row = await readPending(db, context.request);
    if (!row || row.kind !== "onboard") {
      return json({ ok: false, message: "This sign-up step has expired. Please start again." }, 410);
    }
    const body = await context.request.json().catch(() => ({}));
    const businessName = String(body.businessName || "").trim().slice(0, 120);
    if (!businessName) return json({ ok: false, message: "Business name is required." }, 400);
    const fullName = String(body.fullName || row.name || "").trim().slice(0, 120);
    if (!fullName) return json({ ok: false, message: "Your name is required." }, 400);
    const email = String(row.email || "").trim().toLowerCase();
    if (!email || Number(row.email_verified) !== 1) {
      return json({ ok: false, message: "Verify your email in FVA Connect first, then try again." }, 409);
    }
    let username = String(body.username || "").trim().toLowerCase();
    if (username && !/^[a-z0-9_]{3,20}$/.test(username)) {
      return json({ ok: false, message: "Username must be 3 to 20 characters: letters, numbers and underscore only." }, 400);
    }

    // Races: link or email may have landed since the callback.
    const link = await db.prepare(
      `SELECT user_id FROM identity_links WHERE provider = ? AND sub = ? LIMIT 1`
    ).bind(CONNECT_PROVIDER, row.sub).first();
    if (link) {
      const user = await db.prepare(
        `SELECT id, status, last_login_at FROM users WHERE id = ? LIMIT 1`
      ).bind(link.user_id).first();
      await deletePending(db, context.request);
      if (!user || user.status !== "active") {
        return json({ ok: false, message: "This account is not active. Contact support." }, 403,
          { "Set-Cookie": clearPendingCookieHeader() });
      }
      const cookie = await createConnectSession(context, user);
      const headers = new Headers({ "Content-Type": "application/json" });
      headers.append("Set-Cookie", cookie);
      headers.append("Set-Cookie", clearPendingCookieHeader());
      return new Response(JSON.stringify({ ok: true, returnTo: row.return_to || "/app/dashboard" }),
        { status: 200, headers });
    }
    const taken = await db.prepare(`SELECT id FROM users WHERE email = ? LIMIT 1`).bind(email).first();
    if (taken) {
      return json({
        ok: false, conflict: true,
        message: "A KopaBook account already uses this email. Sign in with your KopaBook password first, then link FVA Connect in Settings.",
      }, 409);
    }
    if (username) {
      const takenU = await db.prepare(`SELECT id FROM users WHERE username = ? LIMIT 1`).bind(username).first();
      if (takenU) return json({ ok: false, message: "That username is taken. Try another." }, 409);
    }

    const now = toSqliteDate();
    const phone = String(body.phone || "").slice(0, 20) || null;
    let userResult;
    if (username) {
      userResult = await db.prepare(
        `INSERT INTO users (full_name, email, username, phone, password_hash, role, status, last_login_at, email_verified_at)
         VALUES (?, ?, ?, ?, ?, 'owner', 'active', ?, ?)`
      ).bind(fullName, email, username, phone, CONNECT_ONLY_PASSWORD_HASH, now, now).run();
    } else {
      userResult = await db.prepare(
        `INSERT INTO users (full_name, email, phone, password_hash, role, status, last_login_at, email_verified_at)
         VALUES (?, ?, ?, ?, 'owner', 'active', ?, ?)`
      ).bind(fullName, email, phone, CONNECT_ONLY_PASSWORD_HASH, now, now).run();
    }
    const userId = userResult.meta.last_row_id;
    await recordAppLockSignIn(db, userId, 1);

    const businessType = String(body.businessType || "general").slice(0, 40);
    const bizResult = await db.prepare(
      `INSERT INTO businesses (owner_user_id, name, business_type, custom_type, state, city, country, currency, timezone, plan_tier)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'free')`
    ).bind(userId, businessName, businessType,
      businessType === "other" && body.customType ? String(body.customType).trim().slice(0, 60) : null,
      String(body.state || "").slice(0, 60) || null,
      String(body.city || "").slice(0, 60) || null,
      String(body.country || "Nigeria").slice(0, 60),
      /^[A-Z]{3}$/.test(String(body.currency)) ? body.currency : "NGN",
      String(body.timezone || "Africa/Lagos").slice(0, 60)).run();
    const businessId = bizResult.meta.last_row_id;

    await db.prepare(
      `INSERT INTO business_members (business_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`
    ).bind(businessId, userId, now).run();
    for (const name of DEFAULT_CATEGORIES) {
      await db.prepare(
        `INSERT INTO expense_categories (business_id, name, is_default) VALUES (?, ?, 1)`
      ).bind(businessId, name).run();
    }
    for (const [modeName, sortOrder] of DEFAULT_MODES) {
      await db.prepare(
        `INSERT INTO payment_modes (business_id, name, sort_order) VALUES (?, ?, ?)`
      ).bind(businessId, modeName, sortOrder).run();
    }
    await db.prepare(
      `INSERT INTO identity_links (provider, sub, user_id, email_at_link) VALUES (?, ?, ?, ?)`
    ).bind(CONNECT_PROVIDER, row.sub, userId, email).run();
    await deletePending(db, context.request);
    await auditConnect(context, userId, businessId, "auth.connect.register",
      { businessType });

    const user = { id: userId, last_login_at: now };
    const cookie = await createConnectSession(context, user);
    const headers = new Headers({ "Content-Type": "application/json" });
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", clearPendingCookieHeader());
    return new Response(JSON.stringify({
      ok: true,
      user: { id: Number(userId), fullName, email, role: "owner" },
      business: { id: Number(businessId), name: businessName },
      returnTo: row.return_to || "/app/dashboard",
    }), { status: 201, headers });
  } catch {
    return json({ ok: false, message: "Could not finish sign-up. Please try again." }, 500);
  }
}
