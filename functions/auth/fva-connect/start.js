// GET /auth/fva-connect/start?returnTo=/app/dashboard[&link=1]
// Begins Sign in with FVA Connect: state + nonce + PKCE S256, hashes
// stored server-side (single-use, 10 min), values in an HttpOnly
// cookie bound to this browser. Fails closed to the login page when
// discovery is down, so the password form is never disturbed.
import { getAuthContext } from "../../api/_utils.js";
import {
  discover, connectClientId, connectRedirectUri, connectRateLimit,
  ensureConnectTables, sha256Hex, randomToken, b64url, safeReturnTo,
  flowCookieHeader, loginErrorRedirect, redirectWithCookies, CONNECT_SCOPE,
} from "../../api/auth/_connect.js";

export async function onRequestGet(context) {
  try {
    if (!(await connectRateLimit(context, "start", 30, 3600000))) {
      return loginErrorRedirect("rate-limited");
    }
    const url = new URL(context.request.url);
    const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
    const linkMode = url.searchParams.get("link") === "1";
    let linkUserId = null;
    if (linkMode) {
      const auth = await getAuthContext(context).catch(() => null);
      if (!auth) return redirectWithCookies("/login?connect_error=sign-in-first", []);
      linkUserId = auth.user.id;
    }
    const doc = await discover(context.env); // throws when down: fail closed
    const db = context.env.KOPABOOK_DB;
    await ensureConnectTables(db);
    const state = randomToken(32);
    const nonce = randomToken(32);
    const verifier = randomToken(48);
    const challenge = b64url(await crypto.subtle.digest(
      "SHA-256", new TextEncoder().encode(verifier)));
    await db.prepare(
      `INSERT INTO connect_flows (state_hash, nonce_hash, verifier_hash, return_to, link_user_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(await sha256Hex(state), await sha256Hex(nonce), await sha256Hex(verifier),
      returnTo, linkUserId, Date.now() + 10 * 60 * 1000).run();
    // Opportunistic cleanup of expired flows.
    db.prepare(`DELETE FROM connect_flows WHERE expires_at < ?`).bind(Date.now()).run().catch(() => {});
    const authUrl = new URL(doc.authorization_endpoint);
    authUrl.search = new URLSearchParams({
      response_type: "code",
      client_id: connectClientId(context.env),
      redirect_uri: connectRedirectUri(context.env, context.request),
      scope: CONNECT_SCOPE,
      state, nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    return redirectWithCookies(authUrl.toString(),
      [flowCookieHeader({ state, nonce, verifier })]);
  } catch {
    return loginErrorRedirect("unavailable");
  }
}
