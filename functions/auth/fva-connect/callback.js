// GET /auth/fva-connect/callback?code&state
// Registered callback for the kopabook client (apex + www). Verifies
// the single-use flow, exchanges the code server-to-server with the
// PKCE verifier, validates the ID token against the provider JWKS,
// discards every token, then runs the linking decision tree. The
// local kopabook_session issued here is the same shape password login
// issues, so the PIN lock at the door and guest migration behave
// exactly as they do today.
import { getAuthContext } from "../../api/_utils.js";
import { timingSafeEqual } from "../../api/_webhook_security.js";
import {
  discover, validateIdToken, decideLink, connectClientId,
  connectRedirectUri, connectRateLimit, ensureConnectTables, sha256Hex,
  readFlowCookie, clearFlowCookieHeader, createPending, pendingCookieHeader,
  createConnectSession, auditConnect, redirectWithCookies,
  loginErrorRedirect, normaliseEmail, CONNECT_PROVIDER,
} from "../../api/auth/_connect.js";

export async function onRequestGet(context) {
  const db = context.env.KOPABOOK_DB;
  try {
    if (!(await connectRateLimit(context, "callback", 30, 3600000))) {
      return loginErrorRedirect("rate-limited");
    }
    const url = new URL(context.request.url);
    if (url.searchParams.get("error")) return loginErrorRedirect("cancelled");
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    const flow = readFlowCookie(context.request);
    if (!code || !flow || !timingSafeEqual(state, flow.state)) {
      return loginErrorRedirect("expired");
    }
    await ensureConnectTables(db);
    const row = await db.prepare(
      `SELECT * FROM connect_flows WHERE state_hash = ? LIMIT 1`
    ).bind(await sha256Hex(state)).first();
    // Single-use: the flow row dies here whatever happens next.
    if (row) {
      await db.prepare(`DELETE FROM connect_flows WHERE state_hash = ?`)
        .bind(row.state_hash).run().catch(() => {});
    }
    if (!row || Number(row.expires_at) < Date.now() ||
        !timingSafeEqual(await sha256Hex(flow.nonce), row.nonce_hash) ||
        !timingSafeEqual(await sha256Hex(flow.verifier), row.verifier_hash)) {
      return loginErrorRedirect("expired");
    }
    const returnTo = row.return_to || "/app/dashboard";

    const doc = await discover(context.env);
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: connectRedirectUri(context.env, context.request),
      client_id: connectClientId(context.env),
      code_verifier: flow.verifier,
    });
    if (context.env.CONNECT_CLIENT_SECRET) {
      form.set("client_secret", String(context.env.CONNECT_CLIENT_SECRET));
    }
    const tokenRes = await fetch(doc.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(8000),
    });
    if (!tokenRes.ok) return loginErrorRedirect("failed");
    const tokens = await tokenRes.json().catch(() => null);
    const claims = tokens && await validateIdToken(context.env, doc, tokens.id_token, flow.nonce);
    // Discard tokens: never stored, never sent to the browser. The
    // access token is revoked best-effort so nothing live is left over.
    if (tokens && tokens.access_token && doc.revocation_endpoint) {
      const revokeForm = new URLSearchParams({
        token: tokens.access_token, client_id: connectClientId(context.env),
      });
      if (context.env.CONNECT_CLIENT_SECRET) {
        revokeForm.set("client_secret", String(context.env.CONNECT_CLIENT_SECRET));
      }
      fetch(doc.revocation_endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: revokeForm,
        signal: AbortSignal.timeout(3000),
      }).catch(() => {});
    }
    if (!claims) return loginErrorRedirect("failed");

    const link = await db.prepare(
      `SELECT * FROM identity_links WHERE provider = ? AND sub = ? LIMIT 1`
    ).bind(CONNECT_PROVIDER, claims.sub).first();
    const auth = await getAuthContext(context).catch(() => null);
    const signedInUser = auth ? { id: auth.user.id } : null;
    // A link-mode flow must still belong to the signed-in account.
    if (row.link_user_id && (!signedInUser || Number(row.link_user_id) !== Number(signedInUser.id))) {
      return loginErrorRedirect("sign-in-first");
    }
    const userLink = signedInUser ? await db.prepare(
      `SELECT * FROM identity_links WHERE provider = ? AND user_id = ? LIMIT 1`
    ).bind(CONNECT_PROVIDER, signedInUser.id).first() : null;
    const email = normaliseEmail(claims.email);
    const existingByEmail = email ? await db.prepare(
      `SELECT id, status, email_verified_at, last_login_at FROM users WHERE email = ? LIMIT 1`
    ).bind(email).first() : null;

    const decision = decideLink({ claims, link, signedInUser, existingByEmail, userLink });

    if (decision.kind === "sign-in" || decision.kind === "auto-link") {
      const user = await db.prepare(
        `SELECT id, status, last_login_at FROM users WHERE id = ? LIMIT 1`
      ).bind(decision.userId).first();
      if (!user || user.status !== "active") return loginErrorRedirect("suspended");
      let notice = "";
      if (decision.kind === "auto-link") {
        try {
          await db.prepare(
            `INSERT INTO identity_links (provider, sub, user_id, email_at_link) VALUES (?, ?, ?, ?)`
          ).bind(CONNECT_PROVIDER, claims.sub, user.id, email).run();
        } catch {
          // Lost a race: if the link now points at this user, sign in;
          // anything else is a conflict, never a merge.
          const now = await db.prepare(
            `SELECT user_id FROM identity_links WHERE provider = ? AND sub = ? LIMIT 1`
          ).bind(CONNECT_PROVIDER, claims.sub).first();
          if (!now || Number(now.user_id) !== Number(user.id)) {
            return loginErrorRedirect("conflict");
          }
        }
        await auditConnect(context, user.id, null, "auth.connect.auto-link", { method: "both-emails-verified" });
        notice = "?connect_notice=auto-linked";
      } else {
        await auditConnect(context, user.id, null, "auth.connect.sign-in", null);
      }
      const cookie = await createConnectSession(context, user);
      const dest = notice
        ? returnTo + (returnTo.includes("?") ? "&connect_notice=auto-linked" : notice)
        : returnTo;
      return redirectWithCookies(dest, [cookie, clearFlowCookieHeader()]);
    }

    if (decision.kind === "confirm-link") {
      const token = await createPending(db, {
        kind: "link", claims, userId: decision.userId, returnTo,
      });
      return redirectWithCookies("/connect-link",
        [pendingCookieHeader(token), clearFlowCookieHeader()]);
    }

    if (decision.kind === "onboard") {
      const token = await createPending(db, {
        kind: "onboard", claims, userId: null, returnTo,
      });
      return redirectWithCookies("/connect-onboarding",
        [pendingCookieHeader(token), clearFlowCookieHeader()]);
    }

    // Conflict family: plain reason on the login page, password form
    // intact, no account created, no link written, nobody signed in.
    const reason = {
      "email-exists": "conflict",
      "linked-to-other": "conflict",
      "already-linked": "already-linked",
      "unverified": "unverified",
      "no-email": "unverified",
    }[decision.reason] || "failed";
    return loginErrorRedirect(reason);
  } catch {
    return loginErrorRedirect("failed");
  }
}
