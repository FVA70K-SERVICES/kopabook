// GET /api/auth/connect/status — button gate + Settings state.
// configured is true only when provider discovery answers with the
// pinned issuer, so the button hides itself when Connect is down
// (fail closed, password login unaffected). Link details are only
// returned to the signed-in account they belong to.
import { json, getAuthContext } from "../../_utils.js";
import {
  connectConfigured, ensureConnectTables, maskEmail, CONNECT_PROVIDER,
} from "../_connect.js";

export async function onRequestGet(context) {
  const configured = await connectConfigured(context.env);
  const auth = await getAuthContext(context).catch(() => null);
  if (!auth) return json({ ok: true, configured, linked: false });
  let linked = false, emailAtLink = "", hasPassword = false;
  try {
    const db = context.env.KOPABOOK_DB;
    await ensureConnectTables(db);
    const link = await db.prepare(
      `SELECT email_at_link FROM identity_links WHERE provider = ? AND user_id = ? LIMIT 1`
    ).bind(CONNECT_PROVIDER, auth.user.id).first();
    linked = !!link;
    emailAtLink = link ? maskEmail(link.email_at_link) : "";
    const user = await db.prepare(
      `SELECT password_hash FROM users WHERE id = ? LIMIT 1`
    ).bind(auth.user.id).first();
    hasPassword = !!user && String(user.password_hash || "").startsWith("pbkdf2$");
  } catch { /* status stays honest-minimal on DB trouble */ }
  return json({ ok: true, configured, linked, emailAtLink, hasPassword });
}
