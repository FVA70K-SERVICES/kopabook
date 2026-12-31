// Shared mail + token helpers for the Cloudflare Workers runtime.
//
// Primary provider: Resend. Pages Production secrets:
//   RESEND_API_KEY (sending access, restricted to kopabook.com)
//   KOPABOOK_MAIL_FROM (e.g. "KopaBook <no-reply@kopabook.com>")
// Fallback provider: Zoho Mail OAuth2, used only when Resend
// definitely rejected the send (400/401/403/404/422/429) so a
// timeout or 5xx can never duplicate a reset or contract email:
//   ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN,
//   KOPABOOK_ZOHO_MAIL_FROM (falls back to legacy MAIL_FROM),
//   ZOHO_DC (optional, default "com").
// Legacy Zoho-only setup keeps working when Resend is absent.
// Provider response bodies, codes, links and secrets are never
// returned in errors or logged.
export async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const TIMEOUT_MS = 8000;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function bareAddress(from) {
  const m = String(from || "").match(/<([^>]+)>/);
  return (m ? m[1] : String(from || "")).trim().toLowerCase();
}
function resendReady(env) {
  const from = bareAddress(env.KOPABOOK_MAIL_FROM);
  return Boolean(env.RESEND_API_KEY && EMAIL_RE.test(from)
    && (from.endsWith("@kopabook.com") || from.endsWith(".kopabook.com")));
}
function zohoFrom(env) {
  return env.KOPABOOK_ZOHO_MAIL_FROM || env.MAIL_FROM || "";
}
function zohoReady(env) {
  return Boolean(env.ZOHO_CLIENT_ID && env.ZOHO_CLIENT_SECRET
    && env.ZOHO_REFRESH_TOKEN && EMAIL_RE.test(bareAddress(zohoFrom(env))));
}
export function mailConfigured(env) {
  return resendReady(env) || zohoReady(env);
}

class MailError extends Error {
  constructor(status) {
    super("Email could not be sent.");
    this.status = status || 0;
  }
}

async function sendResend(env, { to, subject, html, text, replyTo, headers }) {
  let res;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.KOPABOOK_MAIL_FROM,
        to: [to],
        subject,
        ...(html ? { html } : {}),
        ...(text ? { text } : {}),
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(headers ? { headers } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new MailError(0); // timeout/network: may have sent, never fall back
  }
  if (!res.ok) throw new MailError(res.status);
  const data = await res.json().catch(() => ({}));
  return { provider: "resend", id: data.id || null };
}

async function zohoAccessToken(env) {
  const dc = String(env.ZOHO_DC || "com").replace(/^\./, "").replace(/[^a-z]/g, "") || "com";
  let res;
  try {
    res = await fetch(`https://accounts.zoho.${dc}/oauth/v2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: env.ZOHO_CLIENT_ID,
        client_secret: env.ZOHO_CLIENT_SECRET,
        refresh_token: env.ZOHO_REFRESH_TOKEN,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch { throw new MailError(0); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new MailError(res.status);
  return { token: data.access_token, dc };
}

async function sendZoho(env, { to, subject, html, text }) {
  const { token, dc } = await zohoAccessToken(env);
  let acct;
  try {
    acct = await fetch(`https://mail.zoho.${dc}/api/accounts`, {
      headers: { Authorization: `Zoho-oauthtoken ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch { throw new MailError(0); }
  const acctData = await acct.json().catch(() => ({}));
  const accountId = acctData?.data?.[0]?.accountId;
  if (!accountId) throw new MailError(acct.status);
  let res;
  try {
    res = await fetch(`https://mail.zoho.${dc}/api/accounts/${accountId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fromAddress: bareAddress(zohoFrom(env)),
        toAddress: to,
        subject,
        content: html || text,
        mailFormat: html ? "html" : "plaintext",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch { throw new MailError(0); }
  if (!res.ok) throw new MailError(res.status);
  return { provider: "zoho" };
}

// Send one transactional email. Resend primary; Zoho fallback only
// after a definite Resend rejection, never after timeout/5xx.
export async function sendMail(env, { to, subject, html, text, replyTo, headers }) {
  const recipient = String(to || "").trim();
  const cleanSubject = String(subject || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  if (!EMAIL_RE.test(recipient) || !cleanSubject || (!html && !text)) {
    throw new Error("Email could not be sent.");
  }
  const msg = { to: recipient, subject: cleanSubject, html, text, replyTo, headers };
  if (resendReady(env)) {
    try {
      return await sendResend(env, msg);
    } catch (e) {
      const definite = [400, 401, 403, 404, 422, 429].includes(e.status);
      if (!definite || !zohoReady(env)) throw new Error("Email could not be sent.");
      return sendZoho(env, msg);
    }
  }
  if (zohoReady(env)) return sendZoho(env, msg);
  throw new Error("Email is not configured yet.");
}

// ---------- Premium templates (HTML + plain text) ----------

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
function safeUrl(u) {
  try {
    const url = new URL(String(u || ""));
    return url.protocol === "https:" ? url.toString() : "https://kopabook.com";
  } catch { return "https://kopabook.com"; }
}

// Email-client-safe shell: tables + inline CSS, no external assets,
// readable with images off, 44px+ button, preheader for inbox lists.
function shell({ preheader, heading, bodyHtml, cta }) {
  const button = cta ? `
        <tr><td align="center" style="padding:8px 32px 24px;">
          <a href="${escapeHtml(safeUrl(cta.url))}" style="display:inline-block;background:#166534;color:#ffffff;font-size:16px;font-weight:700;line-height:1;text-decoration:none;padding:16px 36px;border-radius:12px;">${escapeHtml(cta.label)}</a>
        </td></tr>` : "";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:#eef4ee;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader || "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef4ee;padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dce6dc;border-radius:20px;overflow:hidden;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<tr><td style="background:#14532d;padding:26px 32px;">
  <div style="color:#ffffff;font-size:24px;font-weight:800;letter-spacing:-.02em;">KopaBook</div>
  <div style="color:#bbf7d0;font-size:13px;margin-top:4px;">The business book for Africa and the world</div>
</td></tr>
<tr><td style="padding:30px 32px 6px;">
  <h1 style="margin:0 0 14px;color:#14532d;font-size:23px;line-height:1.25;">${escapeHtml(heading)}</h1>
  ${bodyHtml}
</td></tr>
${button}
<tr><td style="background:#f7faf7;border-top:1px solid #e5ece5;padding:18px 32px;">
  <p style="margin:0;color:#6b7a6b;font-size:12px;line-height:1.7;">KopaBook records your sales, stock, debts, expenses, projects and contracts. It records payments, it does not take or process them.<br>
  <a href="https://kopabook.com" style="color:#166534;font-weight:600;">kopabook.com</a> &middot; Need help? <a href="mailto:info@kopabook.com" style="color:#166534;">info@kopabook.com</a></p>
</td></tr>
</table>
<p style="margin:16px 0 0;color:#8a978a;font-size:11px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">This is a system email from KopaBook. Please do not reply with passwords or codes.</p>
</td></tr></table></body></html>`;
}
const p = (html) => `<p style="margin:0 0 16px;color:#334155;font-size:15px;line-height:1.65;">${html}</p>`;
const note = (html) => `<p style="margin:0 0 16px;color:#64748b;font-size:13px;line-height:1.65;">${html}</p>`;
const fallbackLink = (url) => note(`Button not working? Copy this link into your browser:<br><a href="${escapeHtml(safeUrl(url))}" style="color:#166534;word-break:break-all;">${escapeHtml(safeUrl(url))}</a>`);
const textFooter = "\n\n- KopaBook\nThe business book for Africa and the world\nkopabook.com\nNeed help? info@kopabook.com";

export function resetPasswordEmail({ resetUrl, businessName, userName }) {
  const subject = "Reset your KopaBook password";
  const name = String(userName || "").trim() || "there";
  const biz = String(businessName || "").trim();
  const showBiz = biz && biz.toLowerCase() !== "kopabook";
  const text = `Hello ${name},\n\nSomeone asked to reset the password for your KopaBook account${showBiz ? ` for ${biz}` : ""}.\n\nChoose a new password here (works once, expires in 1 hour):\n${safeUrl(resetUrl)}\n\nIf you did not ask for this, ignore this email. Your password will stay the same.${textFooter}`;
  const html = shell({
    preheader: "Choose a new KopaBook password. Link expires in 1 hour.",
    heading: "Reset your password",
    bodyHtml: p(`Hello ${escapeHtml(name)},`)
      + p(`Someone asked to reset the password for your KopaBook account${showBiz ? ` for <strong>${escapeHtml(biz)}</strong>` : ""}. Tap the button to choose a new one.`)
      + note("This link works once and expires in 1 hour. If you did not ask for this, ignore this email and your password will stay the same. KopaBook will never ask for your password by email.")
      + fallbackLink(resetUrl),
    cta: { label: "Reset password", url: resetUrl },
  });
  return { subject, text, html };
}

export function verifyEmailEmail({ verifyUrl, userName }) {
  const subject = "Verify your KopaBook email";
  const name = String(userName || "").trim() || "there";
  const text = `Hello ${name},\n\nThanks for creating your KopaBook account. Confirm this email address:\n${safeUrl(verifyUrl)}\n\nThis link works once and expires in 24 hours. If you did not create a KopaBook account, ignore this email.${textFooter}`;
  const html = shell({
    preheader: "Confirm your email to finish setting up KopaBook.",
    heading: "Verify your email",
    bodyHtml: p(`Hello ${escapeHtml(name)},`)
      + p("Thanks for creating your KopaBook account. Tap the button to confirm this email address and keep your business book safe.")
      + note("This link works once and expires in 24 hours. If you did not create a KopaBook account, ignore this email.")
      + fallbackLink(verifyUrl),
    cta: { label: "Verify my email", url: verifyUrl },
  });
  return { subject, text, html };
}

export function contractSignEmail({ title, partyAName, partyBName, shareUrl, days }) {
  const subject = `Please read and sign: ${String(title || "Contract").slice(0, 120)}`;
  const text = `Hello ${partyBName || "there"},\n\n${partyAName || "A business"} sent you a contract to read and sign: ${title || "Contract"}. No KopaBook account is needed.\n\nOpen it here:\n${safeUrl(shareUrl)}\n\nThe link works for ${days} days. After signing, download your own signed copy and keep it outside KopaBook too.${textFooter}`;
  const html = shell({
    preheader: `${partyAName || "A business"} sent you a contract to read and sign.`,
    heading: "A contract is ready for you",
    bodyHtml: p(`Hello ${escapeHtml(partyBName || "there")},`)
      + p(`<strong>${escapeHtml(partyAName || "A business")}</strong> sent you a contract to read and sign: <strong>${escapeHtml(title || "Contract")}</strong>. No KopaBook account is needed.`)
      + note(`The link works for ${escapeHtml(days)} days. Read everything before you sign. After signing, download your own signed copy and keep it outside KopaBook too.`)
      + fallbackLink(shareUrl),
    cta: { label: "Open and sign the contract", url: shareUrl },
  });
  return { subject, text, html };
}

export function contractSignedEmail({ title, copyUrl, verifyUrl, code }) {
  const subject = `Signed copy: ${String(title || "Contract").slice(0, 120)}`;
  const text = `This contract is signed: ${title || "Contract"}.\n\nYour signed copy:\n${safeUrl(copyUrl)}\n\nVerification code: ${code}\nCheck it any time:\n${safeUrl(verifyUrl)}\n\nKeep your copy outside KopaBook too. Download the PDF from the link above.${textFooter}`;
  const html = shell({
    preheader: "Your signed contract copy is ready to download.",
    heading: "Contract signed",
    bodyHtml: p(`<strong>${escapeHtml(title || "Contract")}</strong> is signed. Your signed copy is ready.`)
      + p(`Verification code: <strong style="letter-spacing:.08em;">${escapeHtml(code)}</strong><br><a href="${escapeHtml(safeUrl(verifyUrl))}" style="color:#166534;">Check this signed copy</a>`)
      + note("Keep your copy outside KopaBook too. Download the PDF and store it somewhere safe.")
      + fallbackLink(copyUrl),
    cta: { label: "Open your signed copy", url: copyUrl },
  });
  return { subject, text, html };
}

export function transcriptEmail({ visitorName, dateStr, messages }) {
  const subject = `Your KopaBook chat transcript (${dateStr})`;
  const rows = (Array.isArray(messages) ? messages : []).map((m) => ({
    who: String(m.who || "Support"), time: String(m.time || ""), message: String(m.message || ""),
  }));
  const text = `Chat transcript - ${dateStr}\nVisitor: ${visitorName}\n\n`
    + rows.map((m) => `[${m.time}] ${m.who}: ${m.message}`).join("\n")
    + `\n\nQuestions? info@kopabook.com or WhatsApp +234 813 024 4617.${textFooter}`;
  const rowsHtml = rows.map((m) => `<tr>
      <td style="color:#94a3b8;font-size:12px;white-space:nowrap;vertical-align:top;padding:8px 10px 8px 0;">${escapeHtml(m.time)}</td>
      <td style="padding:8px 0;color:#334155;font-size:14px;line-height:1.55;border-bottom:1px solid #f1f5f1;"><strong style="color:#14532d;">${escapeHtml(m.who)}:</strong> ${escapeHtml(m.message)}</td>
    </tr>`).join("");
  const html = shell({
    preheader: `Your KopaBook support chat from ${dateStr}.`,
    heading: "Your chat transcript",
    bodyHtml: p(`${escapeHtml(dateStr)} &middot; ${escapeHtml(visitorName)}`)
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;">${rowsHtml}</table>`
      + note('Questions? Email <a href="mailto:info@kopabook.com" style="color:#166534;">info@kopabook.com</a> or WhatsApp +234 813 024 4617.'),
  });
  return { subject, text, html };
}

// Receipt email. Amounts arrive pre-formatted by the caller.
export function receiptEmail({ businessName, saleNumber, date, items, subtotal, discount, total, paidByMethod, change, balanceDue, dueDate, footer }) {
  const biz = String(businessName || "My Business").trim();
  const subject = `Receipt ${saleNumber || ""} — ${biz}`.trim();
  const itemLines = (Array.isArray(items) ? items : []).map((it) => {
    const qty = `${it.qty || 0}${it.unit ? " " + it.unit : ""}`;
    return { label: `${qty} x ${it.name || "Item"} — ${it.unitPrice || ""}${it.unit ? " / " + it.unit : ""}`, amount: it.lineTotal || "" };
  });
  const textLines = [biz, saleNumber ? `Receipt ${saleNumber}` : "Receipt"];
  if (date) textLines.push(date);
  textLines.push("");
  for (const it of itemLines) textLines.push(`${it.label} = ${it.amount}`);
  textLines.push("");
  if (subtotal && subtotal !== total) textLines.push(`Subtotal: ${subtotal}`);
  if (discount && !/^[^0-9]*0(\.00)?$/.test(String(discount))) textLines.push(`Discount: ${discount}`);
  textLines.push(`Total: ${total}`);
  if (Array.isArray(paidByMethod)) for (const pm of paidByMethod) textLines.push(`Recorded payment (${pm.mode || "Cash"}): ${pm.amount}`);
  if (change) textLines.push(`Change given: ${change}`);
  if (balanceDue) {
    textLines.push(`Balance due: ${balanceDue}`);
    if (dueDate) textLines.push(`Due date: ${dueDate}`);
  } else {
    textLines.push("Paid in full. Thank you for buying from us.");
  }
  if (footer) { textLines.push(""); textLines.push(String(footer)); }
  textLines.push("", "Recorded with KopaBook, the business book for Africa and the world.", "kopabook.com");
  const text = textLines.join("\n");

  const row = (label, value, strong) => `<tr>
      <td style="padding:7px 0;color:#475569;font-size:15px;">${escapeHtml(label)}</td>
      <td style="padding:7px 0;text-align:right;color:#0f172a;font-size:15px;${strong ? "font-weight:800;" : ""}">${escapeHtml(value)}</td>
    </tr>`;
  const itemRows = itemLines.map((it) => `<tr>
      <td style="padding:9px 0;color:#0f172a;font-size:15px;line-height:1.45;border-bottom:1px solid #eef2ee;">${escapeHtml(it.label)}</td>
      <td style="padding:9px 0;text-align:right;color:#0f172a;font-size:15px;font-weight:700;border-bottom:1px solid #eef2ee;white-space:nowrap;">${escapeHtml(it.amount)}</td>
    </tr>`).join("");
  const paidRows = (Array.isArray(paidByMethod) ? paidByMethod : [])
    .map((pm) => row(`Recorded payment (${pm.mode || "Cash"})`, pm.amount)).join("");
  const balanceBlock = balanceDue
    ? row("Balance due", balanceDue, true) + (dueDate ? row("Due date", dueDate) : "")
    : `<tr><td colspan="2" style="padding:12px 0 0;color:#15803d;font-size:15px;font-weight:700;">Paid in full. Thank you!</td></tr>`;
  const html = shell({
    preheader: `Receipt ${saleNumber || ""} from ${biz}, total ${total}.`,
    heading: biz,
    bodyHtml: p(`Receipt ${escapeHtml(saleNumber || "")}${date ? ` &middot; ${escapeHtml(date)}` : ""}`)
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemRows}</table>`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;">
          ${subtotal && subtotal !== total ? row("Subtotal", subtotal) : ""}
          ${discount ? row("Discount", discount) : ""}
          ${row("TOTAL", total, true)}${paidRows}
          ${change ? row("Change given", change) : ""}${balanceBlock}
        </table>`
      + (footer ? `<p style="margin:20px 0 16px;color:#64748b;font-size:14px;line-height:1.6;text-align:center;">${escapeHtml(footer)}</p>` : ""),
  });
  return { subject, text, html };
}

// Update/broadcast email to account holders. Individual send only, the
// recipient list is never exposed. Includes an opt-out instruction.
export function announcementEmail({ userName, heading, paragraphs }) {
  const first = String(userName || "").trim().split(/\s+/)[0] || "there";
  const lines = (Array.isArray(paragraphs) ? paragraphs : [])
    .map((t) => String(t || "").trim()).filter(Boolean).slice(0, 8);
  const subject = String(heading || "News from KopaBook").trim().slice(0, 120);
  const optOut = "You are receiving this because you have a KopaBook account. If you do not want update emails like this, email info@kopabook.com and we will remove you from update mail. Important account messages will still be sent.";
  const bodyHtml = p(`Dear ${escapeHtml(first)},`)
    + lines.map((t) => p(escapeHtml(t))).join("")
    + p("With warm wishes,<br><strong>Fortune Godson</strong><br>Founder, KopaBook")
    + note(escapeHtml(optOut));
  const html = shell({ preheader: subject, heading: title, bodyHtml,
    cta: { label: "Open KopaBook", url: "https://kopabook.com" } });
  const text = `Dear ${first},\n\n${lines.join("\n\n")}\n\nWith warm wishes,\nFortune Godson\nFounder, KopaBook\n\n${optOut}${textFooter}`;
  return { subject, text, html };
}

// Celebration wish email. Individual send only. Carries a real
// one-click unsubscribe link (token) plus a preferences link; the
// List-Unsubscribe headers are set by the caller via sendMail headers.
export function celebrationEmail({ subject: subjectIn, heading, paragraphs, unsubscribeUrl, preferencesUrl }) {
  const lines = (Array.isArray(paragraphs) ? paragraphs : [])
    .map((t) => String(t || "").trim()).filter(Boolean).slice(0, 8);
  const subject = String(subjectIn || heading || "Best wishes from KopaBook").trim().slice(0, 140);
  const title = String(heading || subject).trim().slice(0, 140);
  const optOut = "You are receiving this because you have a KopaBook account and celebration wishes are on. "
    + "You can turn them off any time; important account messages will still be sent.";
  const links = `<a href="${escapeHtml(safeUrl(unsubscribeUrl))}" style="color:#166534;font-weight:600;">Unsubscribe from celebration wishes</a>`
    + (preferencesUrl ? ` &middot; <a href="${escapeHtml(safeUrl(preferencesUrl))}" style="color:#166534;">Choose which wishes you receive</a>` : "");
  const bodyHtml = lines.map((t) => p(escapeHtml(t))).join("")
    + p("With warm wishes,<br><strong>Fortune Godson</strong><br>Founder, KopaBook")
    + note(`${escapeHtml(optOut)}<br>${links}`);
  const html = shell({ preheader: subject, heading: title, bodyHtml,
    cta: { label: "Open KopaBook", url: "https://kopabook.com" } });
  const text = `${lines.join("\n\n")}\n\nWith warm wishes,\nFortune Godson\nFounder, KopaBook\n\n${optOut}\nUnsubscribe: ${unsubscribeUrl}${preferencesUrl ? `\nPreferences: ${preferencesUrl}` : ""}${textFooter}`;
  return { subject, text, html };
}
