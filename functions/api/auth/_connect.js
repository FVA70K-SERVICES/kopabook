// Sign in with FVA Connect — KopaBook OIDC client (27 Dec 2026).
//
// Provider: issuer https://fvaconnect.com, Authorization Code + PKCE
// S256, pairwise sub, scopes "openid profile email" (NO offline_access
// on web). KopaBook is registered as the public client "kopabook" with
// callbacks https://kopabook.com/auth/fva-connect/callback and the www
// twin, so there is no client secret to hold; if the client is ever
// switched to confidential, set CONNECT_CLIENT_SECRET in Pages and the
// exchange sends it. CONNECT_ISSUER / CONNECT_CLIENT_ID may override
// the public defaults (tests point them at a mock issuer).
//
// Rules that must never bend (INVENTORY.md section 3):
// - identity key is the pairwise sub, never email;
// - auto-link only when BOTH emails are verified;
// - email match with either side unverified is a conflict, never a
//   merge and never a sign-in as the existing user;
// - tokens are discarded after claims are read (access token revoked
//   best-effort), never stored in D1, cookies or browser storage;
// - Connect proves identity only: no role, plan or business access is
//   granted from claims, and books/Paystack/AI are untouched.
import {
  getCookie, newSessionToken, toSqliteDate, sessionCookieHeader, audit,
} from "../_utils.js";
import { checkRateLimit, timingSafeEqual } from "../_webhook_security.js";
import { recordAppLockSignIn } from "./_app-lock.js";

export const CONNECT_PROVIDER = "fva-connect";
export const CONNECT_SCOPE = "openid profile email";
export const CONNECT_ONLY_PASSWORD_HASH = "!connect-only!";
export const FLOW_COOKIE = "kb_connect_flow";
export const PENDING_COOKIE = "kb_connect_pending";
const FLOW_TTL_MS = 10 * 60 * 1000;
const PENDING_TTL_MS = 30 * 60 * 1000;

export function connectIssuer(env) {
  return String(env.CONNECT_ISSUER || "https://fvaconnect.com").replace(/\/+$/, "");
}
export function connectClientId(env) {
  return String(env.CONNECT_CLIENT_ID || "kopabook");
}
// Exact registered redirect URI for the host the user is on. Any other
// host (preview, local) derives its own origin; the provider refuses
// unregistered URIs, which is the correct fail-closed behaviour there.
export function connectRedirectUri(env, request) {
  if (env.CONNECT_REDIRECT_URI) return String(env.CONNECT_REDIRECT_URI);
  const url = new URL(request.url);
  if (url.hostname === "kopabook.com" || url.hostname === "www.kopabook.com") {
    return `https://${url.hostname}/auth/fva-connect/callback`;
  }
  return `${url.origin}/auth/fva-connect/callback`;
}

export function clientIp(request) {
  const raw = request.headers.get("CF-Connecting-IP") ||
    String(request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() || "unknown";
  return raw.replace(/[^0-9a-zA-Z.:-]/g, "").slice(0, 64) || "unknown";
}
export async function connectRateLimit(context, kind, max, windowMs) {
  return checkRateLimit(context.env.KOPABOOK_DB, `connect_${kind}_${clientIp(context.request)}`, max, windowMs);
}

const enc = new TextEncoder();
export function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function b64urlDecode(str) {
  const s = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export async function sha256Hex(value) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(String(value)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
export function maskEmail(email) {
  const e = String(email || "");
  const at = e.indexOf("@");
  if (at < 1) return "";
  return `${e[0]}***${e.slice(at)}`;
}
export function normaliseEmail(email) {
  const e = String(email || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : "";
}
export function safeReturnTo(value) {
  const v = String(value || "");
  if (!v.startsWith("/") || v.startsWith("//") || v.includes("\\") || v.length > 200) return "/app/dashboard";
  if (!/^\/[A-Za-z0-9/_.\-]*(\?[A-Za-z0-9_=&.\-%]*)?$/.test(v)) return "/app/dashboard";
  return v;
}

// --- tables (migration 0072; self-heal once per isolate, app-lock style)
let tablesEnsured = false;
export async function ensureConnectTables(db) {
  if (tablesEnsured) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS identity_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL, sub TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    email_at_link TEXT, linked_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(provider, sub), UNIQUE(provider, user_id))`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS connect_flows (
    state_hash TEXT PRIMARY KEY, nonce_hash TEXT NOT NULL,
    verifier_hash TEXT NOT NULL, return_to TEXT NOT NULL DEFAULT '/app/dashboard',
    link_user_id INTEGER, expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS connect_pending (
    token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('onboard','link')),
    sub TEXT NOT NULL, email TEXT, name TEXT,
    email_verified INTEGER NOT NULL DEFAULT 0, user_id INTEGER,
    return_to TEXT NOT NULL DEFAULT '/app/dashboard',
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS connect_webhook_events (
    event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL,
    processed_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  tablesEnsured = true;
}

// --- discovery + JWKS (cached, issuer pinned, fail closed) -------------
let discoveryCache = null;
export async function discover(env, force = false) {
  const issuer = connectIssuer(env);
  if (!force && discoveryCache && discoveryCache.issuer === issuer &&
      Date.now() - discoveryCache.at < 3600e3) return discoveryCache.doc;
  const res = await fetch(`${issuer}/.well-known/openid-configuration`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error("connect_discovery_failed");
  const doc = await res.json().catch(() => null);
  if (!doc || doc.issuer !== issuer) throw new Error("connect_issuer_mismatch");
  for (const key of ["authorization_endpoint", "token_endpoint", "jwks_uri"]) {
    if (!String(doc[key] || "").startsWith(issuer + "/")) throw new Error("connect_endpoint_mismatch");
  }
  if (!Array.isArray(doc.code_challenge_methods_supported) ||
      !doc.code_challenge_methods_supported.includes("S256")) {
    throw new Error("connect_pkce_unsupported");
  }
  discoveryCache = { doc, issuer, at: Date.now() };
  return doc;
}
export async function connectConfigured(env) {
  try { await discover(env); return true; } catch { return false; }
}

let jwksCache = null;
async function jwks(env, doc, force = false) {
  if (!force && jwksCache && jwksCache.uri === doc.jwks_uri &&
      Date.now() - jwksCache.at < 3600e3) return jwksCache.keys;
  const res = await fetch(doc.jwks_uri, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error("connect_jwks_failed");
  const body = await res.json().catch(() => null);
  const keys = (body && Array.isArray(body.keys)) ? body.keys : [];
  if (!keys.length) throw new Error("connect_jwks_empty");
  jwksCache = { keys, uri: doc.jwks_uri, at: Date.now() };
  return keys;
}

// Validate an RS256 ID token against the provider JWKS: signature, iss,
// aud, exp/iat (60s skew), nonce. Returns claims or null. alg is pinned
// to RS256, so alg=none and HMAC confusion are refused by construction.
export async function validateIdToken(env, doc, idToken, expectedNonce) {
  try {
    const parts = String(idToken || "").split(".");
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (header.alg !== "RS256" || !header.kid) return null;
    let keys = await jwks(env, doc);
    let jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
    if (!jwk) { // key rotation: one forced refresh, then give up
      keys = await jwks(env, doc, true);
      jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
    }
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key,
      b64urlDecode(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== connectIssuer(env)) return null;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(connectClientId(env))) return null;
    if (!claims.sub || typeof claims.sub !== "string") return null;
    if (!Number.isFinite(claims.exp) || claims.exp < now - 60) return null;
    if (Number.isFinite(claims.iat) && claims.iat > now + 60) return null;
    if (expectedNonce && !timingSafeEqual(String(claims.nonce || ""), expectedNonce)) return null;
    return claims;
  } catch { return null; }
}

// --- linking decision (pure; unit-tested) -------------------------------
// link: identity_links row for (provider, sub) or null
// signedInUser: current local user (Settings linking) or null
// existingByEmail: local user with the claim email or null
// userLink: identity_links row for the signed-in user or null
export function decideLink({ claims, link, signedInUser, existingByEmail, userLink }) {
  const sub = String((claims && claims.sub) || "");
  if (!sub) return { kind: "error" };
  if (link) {
    if (signedInUser && Number(link.user_id) !== Number(signedInUser.id)) {
      return { kind: "conflict", reason: "linked-to-other" };
    }
    return { kind: "sign-in", userId: Number(link.user_id) };
  }
  if (signedInUser) {
    if (userLink) return { kind: "conflict", reason: "already-linked" };
    return { kind: "confirm-link", userId: Number(signedInUser.id) };
  }
  const email = normaliseEmail(claims.email);
  if (!email) return { kind: "conflict", reason: "no-email" };
  if (existingByEmail) {
    const bothVerified = claims.email_verified === true && !!existingByEmail.email_verified_at;
    if (bothVerified) return { kind: "auto-link", userId: Number(existingByEmail.id) };
    return { kind: "conflict", reason: "email-exists" };
  }
  if (claims.email_verified !== true) return { kind: "conflict", reason: "unverified" };
  return { kind: "onboard" };
}

// --- flow + pending cookies ---------------------------------------------
export function flowCookieHeader(flow) {
  const value = b64url(enc.encode(JSON.stringify(flow)));
  return `${FLOW_COOKIE}=${value}; Path=/auth/fva-connect; HttpOnly; SameSite=Lax; Secure; Max-Age=${FLOW_TTL_MS / 1000}`;
}
export function clearFlowCookieHeader() {
  return `${FLOW_COOKIE}=; Path=/auth/fva-connect; HttpOnly; SameSite=Lax; Secure; Max-Age=0`;
}
export function readFlowCookie(request) {
  try {
    const raw = getCookie(request, FLOW_COOKIE);
    if (!raw) return null;
    const flow = JSON.parse(new TextDecoder().decode(b64urlDecode(raw)));
    if (!flow.state || !flow.nonce || !flow.verifier) return null;
    return flow;
  } catch { return null; }
}
export function pendingCookieHeader(token) {
  return `${PENDING_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${PENDING_TTL_MS / 1000}`;
}
export function clearPendingCookieHeader() {
  return `${PENDING_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0`;
}
export async function createPending(db, { kind, claims, userId, returnTo }) {
  await ensureConnectTables(db);
  const token = randomToken(32);
  await db.prepare(
    `INSERT INTO connect_pending (token_hash, kind, sub, email, name, email_verified, user_id, return_to, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(await sha256Hex(token), kind, String(claims.sub),
    normaliseEmail(claims.email) || null,
    String(claims.name || "").trim().slice(0, 120) || null,
    claims.email_verified === true ? 1 : 0,
    userId || null, safeReturnTo(returnTo), Date.now() + PENDING_TTL_MS).run();
  return token;
}
export async function readPending(db, request) {
  const token = getCookie(request, PENDING_COOKIE);
  if (!token) return null;
  await ensureConnectTables(db);
  const row = await db.prepare(
    `SELECT * FROM connect_pending WHERE token_hash = ? LIMIT 1`
  ).bind(await sha256Hex(token)).first();
  if (!row || Number(row.expires_at) < Date.now()) return null;
  return row;
}
export async function deletePending(db, request) {
  const token = getCookie(request, PENDING_COOKIE);
  if (!token) return;
  try {
    await db.prepare(`DELETE FROM connect_pending WHERE token_hash = ?`)
      .bind(await sha256Hex(token)).run();
  } catch { /* expiry cleans it up */ }
}

// --- local session (exactly the password-login shape) -------------------
export async function createConnectSession(context, user) {
  const db = context.env.KOPABOOK_DB;
  const now = toSqliteDate();
  await recordAppLockSignIn(db, user.id, user.last_login_at ? 2 : 1);
  await db.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`).bind(now, user.id).run();
  const firstBiz = await db.prepare(
    `SELECT business_members.business_id FROM business_members
     INNER JOIN businesses ON businesses.id = business_members.business_id
     WHERE business_members.user_id = ?
       AND (businesses.status IS NULL OR businesses.status = 'active')
       AND (business_members.suspended IS NULL OR business_members.suspended = 0)
     ORDER BY business_members.id ASC LIMIT 1`
  ).bind(user.id).first();
  const token = newSessionToken();
  const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  await db.prepare(
    `INSERT INTO sessions (user_id, session_token, expires_at, last_seen_at, business_id)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(user.id, token, toSqliteDate(expires), now, firstBiz ? firstBiz.business_id : null).run();
  return sessionCookieHeader(token, 30 * 24 * 3600);
}

export async function auditConnect(context, userId, businessId, action, metadata) {
  await audit(context,
    { user: { id: Number(userId) }, business: businessId ? { id: Number(businessId) } : null },
    action, "identity_link", Number(userId), metadata || null);
}

export function redirectWithCookies(location, cookies) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const c of [].concat(cookies || [])) if (c) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}
export function loginErrorRedirect(reason) {
  return redirectWithCookies(`/login?connect_error=${encodeURIComponent(reason)}`,
    [clearFlowCookieHeader()]);
}
