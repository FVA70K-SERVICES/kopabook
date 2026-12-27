// POST /api/auth/connect/confirm — the signed-in account confirms (or
// cancels) linking the Connect identity held in the pending row.
// Confirming writes exactly one identity_links row; cancelling writes
// nothing. Unique constraints refuse a sub already linked elsewhere
// or a second Connect account on this user: conflict, never merge.
import { json, getAuthContext } from "../../_utils.js";
import {
  readPending, deletePending, clearPendingCookieHeader, auditConnect,
  connectRateLimit, CONNECT_PROVIDER,
} from "../_connect.js";

export async function onRequestPost(context) {
  const db = context.env.KOPABOOK_DB;
  try {
    if (!(await connectRateLimit(context, "confirm", 20, 3600000))) {
      return json({ ok: false, message: "Too many attempts. Please try again later." }, 429);
    }
    const auth = await getAuthContext(context).catch(() => null);
    if (!auth) return json({ ok: false, message: "Sign in first." }, 401);
    const row = await readPending(db, context.request);
    if (!row || row.kind !== "link" || Number(row.user_id) !== Number(auth.user.id)) {
      return json({ ok: false, message: "This link step has expired. Start again from Settings." }, 410);
    }
    const body = await context.request.json().catch(() => ({}));
    if (body.cancel) {
      await deletePending(db, context.request);
      return json({ ok: true, cancelled: true, returnTo: row.return_to || "/app/settings" },
        200, { "Set-Cookie": clearPendingCookieHeader() });
    }
    if (body.confirm !== true) {
      return json({ ok: false, message: "Confirm to link this FVA Connect account." }, 400);
    }
    try {
      await db.prepare(
        `INSERT INTO identity_links (provider, sub, user_id, email_at_link) VALUES (?, ?, ?, ?)`
      ).bind(CONNECT_PROVIDER, row.sub, auth.user.id, row.email || null).run();
    } catch {
      await deletePending(db, context.request);
      return json({
        ok: false,
        message: "That FVA Connect account is already linked to a KopaBook account, or this account already has one linked. Nothing was changed.",
      }, 409, { "Set-Cookie": clearPendingCookieHeader() });
    }
    await deletePending(db, context.request);
    await auditConnect(context, auth.user.id,
      auth.business ? auth.business.id : null, "auth.connect.link", { method: "settings-confirm" });
    return json({ ok: true, linked: true, returnTo: row.return_to || "/app/settings" },
      200, { "Set-Cookie": clearPendingCookieHeader() });
  } catch {
    return json({ ok: false, message: "Could not link right now. Please try again." }, 500);
  }
}
