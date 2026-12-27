// POST /api/auth/connect/unlink — remove the Connect link from the
// signed-in account. Refused when Connect is the only sign-in method
// (no password set): set a password first, so nobody locks themselves
// out. Unlinking deletes only the link row; account, books and the
// Connect account itself are untouched.
import { json, getAuthContext } from "../../_utils.js";
import {
  ensureConnectTables, auditConnect, connectRateLimit, CONNECT_PROVIDER,
} from "../_connect.js";

export async function onRequestPost(context) {
  const db = context.env.KOPABOOK_DB;
  try {
    if (!(await connectRateLimit(context, "unlink", 20, 3600000))) {
      return json({ ok: false, message: "Too many attempts. Please try again later." }, 429);
    }
    const auth = await getAuthContext(context).catch(() => null);
    if (!auth) return json({ ok: false, message: "Sign in first." }, 401);
    await ensureConnectTables(db);
    const user = await db.prepare(
      `SELECT password_hash FROM users WHERE id = ? LIMIT 1`
    ).bind(auth.user.id).first();
    const hasPassword = !!user && String(user.password_hash || "").startsWith("pbkdf2$");
    if (!hasPassword) {
      return json({
        ok: false,
        message: "FVA Connect is your only sign-in method. Set a password first (Forgot password on the sign-in page), then unlink.",
      }, 409);
    }
    const res = await db.prepare(
      `DELETE FROM identity_links WHERE provider = ? AND user_id = ?`
    ).bind(CONNECT_PROVIDER, auth.user.id).run();
    if (!res.meta || res.meta.changes !== 1) {
      return json({ ok: false, message: "No FVA Connect account is linked." }, 404);
    }
    await auditConnect(context, auth.user.id,
      auth.business ? auth.business.id : null, "auth.connect.unlink", null);
    return json({ ok: true, unlinked: true });
  } catch {
    return json({ ok: false, message: "Could not unlink right now. Please try again." }, 500);
  }
}
