// Sign in with FVA Connect client tests. Run: node tests/connect-sso.test.mjs
// Linking decision tree, returnTo allowlist, ID-token validation
// against a locally generated RSA key, webhook signature/idempotency.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  decideLink, safeReturnTo, validateIdToken, maskEmail, CONNECT_SCOPE,
} from "../functions/api/auth/_connect.js";
import { onRequestPost as webhook } from "../functions/api/auth/connect/webhook.js";

let passed = 0;
const ok = (name, cond) => { assert(cond, name); passed++; console.log("ok -", name); };

const claims = (over = {}) => ({ sub: "pairwise-1", email: "ada@example.com", email_verified: true, ...over });
const existing = (verified) => ({ id: 7, email_verified_at: verified ? "2026-12-01 00:00:00" : null });

// Linking tree (INVENTORY section 3)
ok("linked sub signs in", decideLink({ claims: claims(), link: { user_id: 7 } }).kind === "sign-in");
ok("linked sub, other signed-in user: conflict",
  decideLink({ claims: claims(), link: { user_id: 7 }, signedInUser: { id: 9 } }).reason === "linked-to-other");
ok("signed-in unlinked: confirm-link",
  decideLink({ claims: claims(), signedInUser: { id: 9 } }).kind === "confirm-link");
ok("signed-in already linked: conflict",
  decideLink({ claims: claims(), signedInUser: { id: 9 }, userLink: { user_id: 9 } }).reason === "already-linked");
ok("both verified: auto-link",
  decideLink({ claims: claims(), existingByEmail: existing(true) }).kind === "auto-link");
ok("local unverified: conflict, never merge",
  decideLink({ claims: claims(), existingByEmail: existing(false) }).reason === "email-exists");
ok("connect unverified: conflict, never merge",
  decideLink({ claims: claims({ email_verified: false }), existingByEmail: existing(true) }).reason === "email-exists");
ok("new verified: onboard", decideLink({ claims: claims() }).kind === "onboard");
ok("new unverified: no account on unverified email",
  decideLink({ claims: claims({ email_verified: false }) }).reason === "unverified");
ok("no email claim: conflict", decideLink({ claims: claims({ email: "" }) }).reason === "no-email");
ok("no sub: error", decideLink({ claims: claims({ sub: "" }) }).kind === "error");
ok("scope has no offline_access", CONNECT_SCOPE === "openid profile email");
ok("maskEmail", maskEmail("ada@example.com") === "a***@example.com");

// returnTo allowlist
ok("returnTo app path", safeReturnTo("/app/settings") === "/app/settings");
ok("returnTo external refused", safeReturnTo("https://evil.example") === "/app/dashboard");
ok("returnTo protocol-relative refused", safeReturnTo("//evil.example") === "/app/dashboard");
ok("returnTo backslash refused", safeReturnTo("/\\evil") === "/app/dashboard");

// ID token validation with a real RS256 signature
const pair = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
async function sign(payload, header = { alg: "RS256", kid: "test-1", typ: "JWT" }) {
  const h = b64u(JSON.stringify(header));
  const p = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey,
    new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(new Uint8Array(sig))}`;
}
const env = { CONNECT_ISSUER: "https://fvaconnect.com", CONNECT_CLIENT_ID: "kopabook" };
const doc = { jwks_uri: "https://fvaconnect.com/oauth/jwks.json" };
const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, json: async () => ({ keys: [{ ...pub, kid: "test-1" }] }) });
const now = Math.floor(Date.now() / 1000);
const good = { iss: env.CONNECT_ISSUER, aud: "kopabook", sub: "s1", exp: now + 600, iat: now, nonce: "n1" };
ok("valid id token", !!(await validateIdToken(env, doc, await sign(good), "n1")));
ok("wrong nonce refused", !(await validateIdToken(env, doc, await sign(good), "nope")));
ok("wrong aud refused", !(await validateIdToken(env, doc, await sign({ ...good, aud: "other" }), "n1")));
ok("wrong iss refused", !(await validateIdToken(env, doc, await sign({ ...good, iss: "https://evil.example" }), "n1")));
ok("expired refused", !(await validateIdToken(env, doc, await sign({ ...good, exp: now - 3600 }), "n1")));
ok("alg none refused", !(await validateIdToken(env, doc,
  `${b64u(JSON.stringify({ alg: "none", kid: "test-1" }))}.${b64u(JSON.stringify(good))}.`, "n1")));
const tampered = (await sign(good)).split(".");
tampered[1] = b64u(JSON.stringify({ ...good, sub: "attacker" }));
ok("tampered payload refused", !(await validateIdToken(env, doc, tampered.join("."), "n1")));
globalThis.fetch = realFetch;

// Webhook: signature, idempotency, sessions+link only
function mockDb() {
  const state = { events: new Set(), sessionsDeleted: 0, linksDeleted: 0, audits: 0 };
  return {
    state,
    prepare(sql) {
      return {
        bind(...args) { this.args = args; return this; },
        async run() {
          if (sql.includes("CREATE TABLE")) return { meta: { changes: 0 } };
          if (sql.includes("INSERT INTO connect_webhook_events")) {
            if (state.events.has(this.args[0])) return { meta: { changes: 0 } };
            state.events.add(this.args[0]); return { meta: { changes: 1 } };
          }
          if (sql.includes("DELETE FROM sessions")) state.sessionsDeleted++;
          if (sql.includes("DELETE FROM identity_links")) state.linksDeleted++;
          if (sql.includes("INSERT INTO audit_logs")) state.audits++;
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes("FROM identity_links")) return { user_id: 7 };
          return null;
        },
      };
    },
  };
}
async function signedWebhook(db, bodyObj, secret = "whsec-test", ts = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify(bodyObj);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key,
    new TextEncoder().encode(`${ts}.${body}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return webhook({
    env: { KOPABOOK_DB: db, CONNECT_WEBHOOK_SECRET: "whsec-test" },
    request: new Request("https://kopabook.com/api/auth/connect/webhook", {
      method: "POST", body,
      headers: { "X-FVA-Signature": `t=${ts},v1=${sig}`, "Content-Type": "application/json" },
    }),
  });
}
{
  const db = mockDb();
  const evt = { id: "evt_1", type: "user.revoked", client_id: "kopabook", data: { sub: "pairwise-1" } };
  const r1 = await signedWebhook(db, evt);
  ok("webhook revoked 200", r1.status === 200 && db.state.sessionsDeleted === 1 && db.state.linksDeleted === 1);
  const r2 = await signedWebhook(db, evt);
  ok("webhook duplicate idempotent", r2.status === 200 && db.state.sessionsDeleted === 1);
  const r3 = await signedWebhook(db, { ...evt, id: "evt_2" }, "wrong-secret");
  ok("webhook bad signature 401, no change", r3.status === 401 && db.state.sessionsDeleted === 1);
  const r4 = await signedWebhook(db, { ...evt, id: "evt_3" }, "whsec-test", Math.floor(Date.now() / 1000) - 3600);
  ok("webhook stale timestamp 401", r4.status === 401);
  const r5 = await webhook({
    env: { KOPABOOK_DB: db },
    request: new Request("https://kopabook.com/api/auth/connect/webhook", { method: "POST", body: "{}" }),
  });
  ok("webhook unconfigured fail-closed 503", r5.status === 503);
}

// Static guards
const cb = readFileSync(new URL("../functions/auth/fva-connect/callback.js", import.meta.url), "utf8");
ok("callback discards tokens (revoke, no storage)", cb.includes("revocation_endpoint") && !cb.includes("INSERT INTO sessions (user_id, session_token") || cb.includes("createConnectSession"));
ok("callback never requests offline_access", !cb.includes("offline_access"));
const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
ok("sw bypasses /auth/ navigations", sw.includes('startsWith("/auth/")') && sw.includes("kopabook-shell-v25"));
const btn = readFileSync(new URL("../src/components/ConnectButton.jsx", import.meta.url), "utf8");
ok("button label exact", btn.includes("Continue with FVA Connect"));
const css = readFileSync(new URL("../src/polish.css", import.meta.url), "utf8");
ok("button 48px", /\.kb-connect-btn\{[^}]*min-height:48px/.test(css));

console.log(`\nconnect-sso: ${passed} checks passed`);
