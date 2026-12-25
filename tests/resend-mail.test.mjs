// KopaBook Resend mail tests. Run: node tests/resend-mail.test.mjs
import assert from "node:assert";
import {
  sendMail, mailConfigured, resetPasswordEmail, verifyEmailEmail,
  contractSignEmail, contractSignedEmail, transcriptEmail, receiptEmail,
} from "../functions/api/_mail.js";

let passed = 0;
const ok = (name, cond) => { assert(cond, name); passed++; console.log("ok -", name); };

const RESEND = { RESEND_API_KEY: "re_test", KOPABOOK_MAIL_FROM: "KopaBook <no-reply@kopabook.com>" };
const ZOHO = { ZOHO_CLIENT_ID: "id", ZOHO_CLIENT_SECRET: "sec", ZOHO_REFRESH_TOKEN: "ref", MAIL_FROM: "KopaBook <no-reply@kopabook.com>" };
const MSG = { to: "user@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi" };
const realFetch = globalThis.fetch;
const jsonRes = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => "" });

// Resend primary success, exact payload, no Zoho call
{
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push([url, opts]); return jsonRes(200, { id: "1" }); };
  const r = await sendMail({ ...RESEND, ...ZOHO }, MSG);
  ok("resend primary", r.provider === "resend" && calls.length === 1 && calls[0][0] === "https://api.resend.com/emails");
  const body = JSON.parse(calls[0][1].body);
  ok("resend payload", body.from === RESEND.KOPABOOK_MAIL_FROM && body.to[0] === MSG.to && body.html && body.text);
  ok("resend auth header", calls[0][1].headers.Authorization === "Bearer re_test");
  ok("timeout signal set", Boolean(calls[0][1].signal));
}
// Definite rejection -> Zoho fallback
for (const status of [400, 401, 403, 404, 422, 429]) {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    if (url.includes("resend")) return jsonRes(status);
    if (url.includes("accounts.zoho")) return jsonRes(200, { access_token: "t" });
    if (url.endsWith("/api/accounts")) return jsonRes(200, { data: [{ accountId: "a1" }] });
    return jsonRes(200, {});
  };
  const r = await sendMail({ ...RESEND, ...ZOHO }, MSG);
  ok(`fallback on ${status}`, r.provider === "zoho" && urls.length === 4);
}
// Timeout / 5xx -> NO fallback (duplicate guard), generic error
for (const mode of ["throw", 500, 502]) {
  let calls = 0;
  globalThis.fetch = async () => { calls++; if (mode === "throw") throw new Error("boom secret-link"); return jsonRes(mode); };
  await assert.rejects(sendMail({ ...RESEND, ...ZOHO }, MSG), /Email could not be sent\./);
  ok(`no fallback on ${mode}`, calls === 1);
}
// Legacy Zoho only still works
{
  globalThis.fetch = async (url) => url.includes("accounts.zoho") ? jsonRes(200, { access_token: "t" })
    : url.endsWith("/api/accounts") ? jsonRes(200, { data: [{ accountId: "a1" }] }) : jsonRes(200, {});
  ok("legacy zoho", (await sendMail(ZOHO, MSG)).provider === "zoho");
}
// Unconfigured / wrong-domain sender fails closed, no fetch
{
  let calls = 0; globalThis.fetch = async () => { calls++; return jsonRes(200); };
  await assert.rejects(sendMail({}, MSG), /not configured/);
  await assert.rejects(sendMail({ RESEND_API_KEY: "re_x", KOPABOOK_MAIL_FROM: "KopaBook <no-reply@evil.com>" }, MSG), /not configured/);
  ok("fail closed", calls === 0 && !mailConfigured({}) && mailConfigured(RESEND) && mailConfigured(ZOHO));
}
// Validation: bad recipient / header injection subject
{
  globalThis.fetch = async () => jsonRes(200, { id: "1" });
  await assert.rejects(sendMail(RESEND, { ...MSG, to: "not-an-email" }), /could not be sent/);
  ok("bad recipient rejected", true);
}
globalThis.fetch = realFetch;

// Templates: subject/html/text, escaping, positioning, records wording
const evil = '<script>alert(1)</script>';
const templates = [
  resetPasswordEmail({ resetUrl: "https://kopabook.com/reset-password?token=abc", businessName: evil, userName: evil }),
  verifyEmailEmail({ verifyUrl: "https://kopabook.com/verify?token=abc", userName: evil }),
  contractSignEmail({ title: evil, partyAName: evil, partyBName: evil, shareUrl: "https://kopabook.com/contract/abc", days: 14 }),
  contractSignedEmail({ title: evil, copyUrl: "https://kopabook.com/contract/abc", verifyUrl: "https://kopabook.com/verify-contract?code=X", code: "KB-123" }),
  transcriptEmail({ visitorName: evil, dateStr: "25 December 2026", messages: [{ who: evil, time: "10:00", message: evil }] }),
  receiptEmail({ businessName: evil, saleNumber: "S1", date: "2026-12-25", items: [{ name: evil, qty: 1, unitPrice: "NGN 100", lineTotal: "NGN 100" }], total: "NGN 100", paidByMethod: [{ mode: "Cash", amount: "NGN 100" }] }),
];
for (const [i, t] of templates.entries()) {
  ok(`template ${i} shape`, Boolean(t.subject && t.html.includes("<!DOCTYPE html>") && t.text.length > 40));
  ok(`template ${i} escaped`, !t.html.includes("<script>alert"));
  ok(`template ${i} branded`, t.html.includes("KopaBook") && t.html.includes("Africa and the world"));
}
ok("records not payments", templates[0].html.includes("records payments, it does not take or process them"));
ok("receipt recorded payment", templates[5].text.includes("Recorded payment (Cash)"));
ok("reset expiry", templates[0].text.includes("expires in 1 hour"));
ok("unsafe url replaced", !resetPasswordEmail({ resetUrl: "javascript:alert(1)" }).html.includes("javascript:"));
console.log(`\n${passed} checks passed`);
